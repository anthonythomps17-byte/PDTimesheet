using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// CLAUDE ACCESS (MCP) — who is calling /mcp, and what they may do.
// A request carries the person's key in X-PD-Key; the key decides the user for every tool, and
// the McpAccess flag must be on. Each tool also needs its own feature (MyTasks / Meetings), and
// every call is written to admin.McpAuditLog. Keys are made and revoked on My Dashboard.
// ============================================================

public class ApiKey
{
    public int       Id         { get; set; }
    public int       UserId     { get; set; }
    public string    KeyHash    { get; set; } = "";
    public string    KeyPrefix  { get; set; } = "";
    public string    Label      { get; set; } = "";
    public DateTime  CreatedAt  { get; set; } = DateTime.UtcNow;
    public DateTime? LastUsedAt { get; set; }
    public bool      Revoked    { get; set; }
    public DateTime? RevokedAt  { get; set; }
}

public class McpAuditEntry
{
    public int      Id       { get; set; }
    public int?     UserId   { get; set; }
    public int?     ApiKeyId { get; set; }
    public string   Tool     { get; set; } = "";
    public DateTime CalledAt { get; set; } = DateTime.UtcNow;
    public bool     Success  { get; set; }
    public string?  Detail   { get; set; }
}

public class ApiKeyCreateRequest { public string? Label { get; set; } }

public static class McpModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<ApiKey>(e =>
        {
            e.ToTable("ApiKeys", "admin");
            e.HasKey(x => x.Id);
            e.Property(x => x.KeyHash).HasMaxLength(64).IsFixedLength().IsUnicode(false).IsRequired();
            e.Property(x => x.KeyPrefix).HasMaxLength(12).IsRequired();
            e.Property(x => x.Label).HasMaxLength(100).IsRequired();
            e.HasIndex(x => x.KeyHash).IsUnique();
        });
        mb.Entity<McpAuditEntry>(e =>
        {
            e.ToTable("McpAuditLog", "admin");
            e.HasKey(x => x.Id);
            e.Property(x => x.Tool).HasMaxLength(100).IsRequired();
            e.Property(x => x.Detail).HasMaxLength(500);
        });
    }
}

// The person a tool call is for, and a reply to Claude
public record McpCaller(int UserId, bool Manager, int? KeyId);
public record McpReply(string Text, bool Ok = true, string? Detail = null)
{
    public static McpReply Fail(string text, string? detail = null) => new(text, false, detail ?? text);
}

public static class McpAccess
{
    const string KeyIdItem = "PdKeyId";

    static Task Deny(HttpContext ctx, int status, string message)
    {
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { error = message });
    }

    // In front of /mcp: X-PD-Key → that user (with their roles), only with McpAccess on
    public static void UsePdKeyForMcp(this WebApplication app, string path)
    {
        app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments(path), branch => branch.Use(async (ctx, next) =>
        {
            var key = ctx.Request.Headers[ApiKeyCodes.Header].FirstOrDefault();
            if (string.IsNullOrWhiteSpace(key))
            {
                await Deny(ctx, 401, $"Send your PD key in the {ApiKeyCodes.Header} header. Make one on My Dashboard in the PD platform.");
                return;
            }

            var db = ctx.RequestServices.GetRequiredService<AppDbContext>();
            var hash = ApiKeyCodes.Hash(key);
            var row = await db.ApiKeys.FirstOrDefaultAsync(k => k.KeyHash == hash && !k.Revoked);
            var user = row == null ? null : await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == row.UserId && u.IsActive);
            if (row == null || user == null)
            {
                await Deny(ctx, 401, "That PD key isn't valid or has been revoked.");
                return;
            }

            var features = ctx.RequestServices.GetRequiredService<FeatureService>();
            if (!await features.IsEnabledAsync(user.UserId, FeatureKeys.McpAccess))
            {
                await Deny(ctx, 403, "Claude access isn't enabled for your account. Ask an admin.");
                return;
            }

            var roles = await db.UserRoles.Where(ur => ur.UserId == user.UserId)
                .Join(db.Roles, ur => ur.RoleId, r => r.RoleId, (ur, r) => r.RoleName).ToListAsync();
            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, user.UserId.ToString()),
                new(ClaimTypes.Name, user.Username),
                new("fullName", user.FullName)
            };
            claims.AddRange(roles.Select(r => new Claim(ClaimTypes.Role, r)));
            ctx.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "PdKey"));
            ctx.Items[KeyIdItem] = row.Id;

            // At most one write a minute per key
            if (row.LastUsedAt == null || row.LastUsedAt < DateTime.UtcNow.AddMinutes(-1))
            {
                row.LastUsedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
            }
            await next();
        }));
    }

    public static readonly Dictionary<string, string> FeatureNames = new()
    {
        [FeatureKeys.MyTasks] = "My Tasks",
        [FeatureKeys.Meetings] = "Meetings",
        [FeatureKeys.McpCost] = "Claude cost access",
        [FeatureKeys.Planner] = "Week planner"
    };

    // Every tool goes through here: the caller, the tool's feature, the audit row, and a plain
    // message if anything throws (nothing internal goes back to Claude)
    public static async Task<string> Run(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILogger logger,
        string tool, string? feature, Func<McpCaller, Task<McpReply>> body)
    {
        var ctx = http.HttpContext;
        var userId = ctx == null ? null : FeatureAuth.UserId(ctx.User);
        var keyId = ctx?.Items[KeyIdItem] as int?;
        McpReply reply;
        if (userId == null)
            reply = McpReply.Fail("No PD user for this request.", "no user");
        else if (feature != null && !await features.IsEnabledAsync(userId.Value, feature))
            reply = McpReply.Fail($"{FeatureNames.GetValueOrDefault(feature, feature)} isn't enabled for your account. Ask an admin.", "feature off");
        else
        {
            try
            {
                reply = await body(new McpCaller(userId.Value, FeatureAuth.IsManagerOrAdmin(ctx!.User), keyId));
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "MCP tool {Tool} failed", tool);
                db.ChangeTracker.Clear();
                reply = McpReply.Fail("The PD platform hit an error doing that. Check the app before trying again.", ex.GetType().Name);
            }
        }

        try
        {
            db.McpAuditLog.Add(new McpAuditEntry
            {
                UserId = userId, ApiKeyId = keyId, Tool = tool, CalledAt = DateTime.UtcNow,
                Success = reply.Ok, Detail = reply.Detail is { Length: > 500 } d ? d[..500] : reply.Detail
            });
            await db.SaveChangesAsync();
        }
        catch (Exception ex)
        {
            db.ChangeTracker.Clear();
            logger.LogWarning(ex, "MCP audit write failed for {Tool}", tool);
        }
        return reply.Text;
    }

    // ── Keys, on My Dashboard (signed in with the normal PD login) ──────────
    public static void MapApiKeys(this WebApplication app)
    {
        var keys = app.MapGroup("/api/me/api-keys").RequireAuthorization().RequireFeature(FeatureKeys.McpAccess);

        keys.MapGet("", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            return Results.Ok(await db.ApiKeys.AsNoTracking().Where(k => k.UserId == me)
                .OrderBy(k => k.Revoked).ThenByDescending(k => k.CreatedAt)
                .Select(k => new { k.Id, k.Label, k.KeyPrefix, k.CreatedAt, k.LastUsedAt, k.Revoked, k.RevokedAt })
                .ToListAsync());
        });

        // The key is in this response only; the database keeps its hash
        keys.MapPost("", async (ApiKeyCreateRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var label = TaskOps.Clean(r.Label, 100) ?? "Claude Code on PC5";
            if (await db.ApiKeys.CountAsync(k => k.UserId == me && !k.Revoked) >= 5)
                return Results.BadRequest(new { success = false, message = "You already have 5 keys. Revoke one you don't use first." });

            var key = ApiKeyCodes.NewKey();
            var row = new ApiKey { UserId = me, KeyHash = ApiKeyCodes.Hash(key), KeyPrefix = ApiKeyCodes.Prefix(key), Label = label };
            db.ApiKeys.Add(row);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Key created. Copy it now: it won't be shown again.", row.Id, key, row.Label });
        });

        keys.MapPost("/{id:int}/revoke", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var row = await db.ApiKeys.FirstOrDefaultAsync(k => k.Id == id && k.UserId == me);
            if (row == null) return Results.NotFound(new { success = false, message = "Key not found." });
            if (!row.Revoked)
            {
                row.Revoked = true;
                row.RevokedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
            }
            return Results.Ok(new { success = true, message = $"\"{row.Label}\" revoked. Anything using it stops working now." });
        });
    }
}
