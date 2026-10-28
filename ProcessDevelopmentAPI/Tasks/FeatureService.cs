using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

// ============================================================
// FEATURE FLAGS — features switched on per user from Admin, with a site-wide default.
// Enforced here (RequireFeature on route groups), not only by hiding nav items.
// ============================================================

public class FeatureService(AppDbContext db, IMemoryCache cache)
{
    static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(5);

    // Bumped when a default changes, so every user's cached set goes stale at once
    static int generation;

    static string CacheKey(int userId) => $"features:{Volatile.Read(ref generation)}:{userId}";

    public async Task<IReadOnlySet<string>> GetEnabledAsync(int userId)
    {
        var key = CacheKey(userId);
        if (cache.TryGetValue(key, out IReadOnlySet<string>? cached) && cached != null) return cached;

        var features  = await db.Features.AsNoTracking().Select(f => new { f.Key, f.DefaultOn }).ToListAsync();
        var overrides = await db.UserFeatures.AsNoTracking().Where(u => u.UserId == userId)
            .Select(u => new { u.FeatureKey, u.Enabled }).ToListAsync();

        IReadOnlySet<string> enabled = FeatureRules.Resolve(
            features.Select(f => (f.Key, f.DefaultOn)),
            overrides.Select(o => (o.FeatureKey, o.Enabled)));
        cache.Set(key, enabled, CacheFor);
        return enabled;
    }

    public async Task<bool> IsEnabledAsync(int userId, string key) =>
        (await GetEnabledAsync(userId)).Contains(key);

    // Which of these users have one feature, in two queries (e.g. action owners without My Tasks)
    public async Task<HashSet<int>> UsersWithAsync(string key, IEnumerable<int> userIds)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0) return new HashSet<int>();
        var defaultOn = await db.Features.AsNoTracking().Where(f => f.Key == key).Select(f => (bool?)f.DefaultOn).FirstOrDefaultAsync() ?? false;
        var overrides = await db.UserFeatures.AsNoTracking().Where(u => u.FeatureKey == key && ids.Contains(u.UserId))
            .ToDictionaryAsync(u => u.UserId, u => u.Enabled);
        return ids.Where(id => overrides.TryGetValue(id, out var on) ? on : defaultOn).ToHashSet();
    }

    public void Invalidate(int userId) => cache.Remove(CacheKey(userId));

    public static void InvalidateAll() => Interlocked.Increment(ref generation);
}

public static class FeatureAuth
{
    public static int? UserId(ClaimsPrincipal user) =>
        int.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    static IEnumerable<string> Roles(ClaimsPrincipal user) =>
        user.Claims.Where(c => c.Type == ClaimTypes.Role || c.Type == "role" || c.Type == "roles").Select(c => c.Value);

    public static bool IsAdmin(ClaimsPrincipal user) =>
        Roles(user).Any(r => r.Equals("Admin", StringComparison.OrdinalIgnoreCase));

    // Same as IsLeadOrAdmin in Program.cs
    public static bool IsManagerOrAdmin(ClaimsPrincipal user) =>
        Roles(user).Any(r => r.Equals("Admin", StringComparison.OrdinalIgnoreCase)
                          || r.Equals("Manager", StringComparison.OrdinalIgnoreCase));

    public static string Name(ClaimsPrincipal user) =>
        user.FindFirstValue("fullName") ?? user.Identity?.Name ?? "Unknown";

    public static IResult NotEnabled() =>
        Results.Problem(statusCode: 403, title: "Not enabled", detail: "This feature isn't enabled for your account.");

    // 403 for signed-in users without the feature. Use after RequireAuthorization().
    public static TBuilder RequireFeature<TBuilder>(this TBuilder builder, string featureKey)
        where TBuilder : IEndpointConventionBuilder =>
        builder.AddEndpointFilter(async (ctx, next) =>
        {
            var userId = UserId(ctx.HttpContext.User);
            if (userId == null) return Results.Unauthorized();
            var features = ctx.HttpContext.RequestServices.GetRequiredService<FeatureService>();
            if (!await features.IsEnabledAsync(userId.Value, featureKey)) return NotEnabled();
            return await next(ctx);
        });
}

public static class FeatureEndpoints
{
    public static void MapFeatures(this WebApplication app)
    {
        // The front end loads this once per page load to show or hide nav items
        app.MapGet("/api/me/features", async (ClaimsPrincipal user, FeatureService features) =>
        {
            var userId = FeatureAuth.UserId(user);
            if (userId == null) return Results.Unauthorized();
            return Results.Ok(new { features = (await features.GetEnabledAsync(userId.Value)).OrderBy(k => k) });
        }).RequireAuthorization();

        var admin = app.MapGroup("/api/admin").RequireAuthorization();

        // The grid: active users as rows, features as columns
        admin.MapGet("/features", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!FeatureAuth.IsAdmin(user)) return Forbidden();

            var features  = await db.Features.AsNoTracking().OrderBy(f => f.Name).ToListAsync();
            var overrides = await db.UserFeatures.AsNoTracking().ToListAsync();
            var users     = await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.FullName)
                .Select(u => new { u.UserId, u.FullName, u.Username }).ToListAsync();

            return Results.Ok(new
            {
                features = features.Select(f => new
                {
                    f.Key, f.Name, f.Description, f.DefaultOn,
                    enabledCount = users.Count(u => overrides.FirstOrDefault(o => o.UserId == u.UserId && o.FeatureKey == f.Key)?.Enabled ?? f.DefaultOn),
                    overrideCount = overrides.Count(o => o.FeatureKey == f.Key)
                }),
                users = users.Select(u => new
                {
                    u.UserId, u.FullName, u.Username,
                    // key -> true/false where the user has their own setting; missing = follows the default
                    overrides = overrides.Where(o => o.UserId == u.UserId).ToDictionary(o => o.FeatureKey, o => o.Enabled)
                })
            });
        });

        admin.MapPut("/users/{userId:int}/features/{key}", async (int userId, string key, FeatureUserToggleRequest r,
            ClaimsPrincipal user, AppDbContext db, FeatureService features, HttpContext http) =>
        {
            if (!FeatureAuth.IsAdmin(user)) return Forbidden();
            var feature = await db.Features.FindAsync(key);
            if (feature == null) return Results.NotFound(new { success = false, message = $"There's no feature called {key}." });
            var target = await db.Users.FindAsync(userId);
            if (target == null) return Results.NotFound(new { success = false, message = "User not found." });

            var row = await db.UserFeatures.FindAsync(userId, feature.Key);
            var was = row?.Enabled ?? feature.DefaultOn;
            if (row == null) db.UserFeatures.Add(row = new UserFeature { UserId = userId, FeatureKey = feature.Key });
            row.Enabled     = r.Enabled;
            row.ChangedById = FeatureAuth.UserId(user);
            row.ChangedAt   = DateTime.UtcNow;
            await db.SaveChangesAsync();
            features.Invalidate(userId);

            await Audit(db, user, http, "FeatureUser", $"{userId}:{feature.Key}", new { enabled = was }, new { enabled = r.Enabled });
            return Results.Ok(new
            {
                success = true,
                message = $"{feature.Name} {(r.Enabled ? "on" : "off")} for {target.FullName}. It takes effect on their next page load."
            });
        });

        // Set the default. ClearOverrides drops every user's own setting, so "Enable for all"
        // really means everyone.
        admin.MapPut("/features/{key}", async (string key, FeatureDefaultRequest r,
            ClaimsPrincipal user, AppDbContext db, HttpContext http) =>
        {
            if (!FeatureAuth.IsAdmin(user)) return Forbidden();
            var feature = await db.Features.FindAsync(key);
            if (feature == null) return Results.NotFound(new { success = false, message = $"There's no feature called {key}." });

            var was = feature.DefaultOn;
            feature.DefaultOn = r.DefaultOn;
            var cleared = 0;
            if (r.ClearOverrides)
            {
                var rows = await db.UserFeatures.Where(u => u.FeatureKey == feature.Key).ToListAsync();
                db.UserFeatures.RemoveRange(rows);
                cleared = rows.Count;
            }
            await db.SaveChangesAsync();
            FeatureService.InvalidateAll();

            await Audit(db, user, http, "FeatureDefault", feature.Key, new { defaultOn = was }, new { defaultOn = r.DefaultOn, cleared });
            return Results.Ok(new
            {
                success = true,
                message = r.ClearOverrides
                    ? $"{feature.Name} is now {(r.DefaultOn ? "on" : "off")} for everyone."
                    : $"{feature.Name} is now {(r.DefaultOn ? "on" : "off")} by default."
            });
        });
    }

    static IResult Forbidden() =>
        Results.Json(new { success = false, message = "Only admins can change feature access." }, statusCode: 403);

    // Best effort: a failed audit write must never undo the change it describes
    static async Task Audit(AppDbContext db, ClaimsPrincipal user, HttpContext http, string entityType, string entityId, object oldValues, object newValues)
    {
        try
        {
            db.AuditLog.Add(new AuditLog
            {
                UserId     = FeatureAuth.UserId(user),
                UserName   = FeatureAuth.Name(user),
                Action     = "Update",
                EntityType = entityType,
                EntityId   = entityId,
                OldValues  = System.Text.Json.JsonSerializer.Serialize(oldValues),
                NewValues  = System.Text.Json.JsonSerializer.Serialize(newValues),
                IpAddress  = http.Connection.RemoteIpAddress?.ToString(),
                CreatedAt  = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
        }
        catch
        {
            db.ChangeTracker.Clear();
        }
    }
}
