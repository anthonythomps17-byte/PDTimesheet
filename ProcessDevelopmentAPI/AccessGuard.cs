using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;

// Applies AccessRules to every /api request. The person's roles are read from the database each time rather
// than from their sign-in, which lasts weeks: a role taken away, or an account deactivated, stops at once.
public static class AccessGuard
{
    public static void UseAccessRules(this WebApplication app) =>
        app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments("/api"), branch => branch.Use(async (ctx, next) =>
        {
            // No endpoint: nothing there, or the browser asking what's allowed (CORS). Neither has data
            if (ctx.GetEndpoint() is not RouteEndpoint endpoint || endpoint.Metadata.GetMetadata<IAllowAnonymous>() != null) { await next(ctx); return; }
            var need = AccessRules.Need(ctx.Request.Method, endpoint.RoutePattern.RawText ?? "");
            if (need == Access.Public) { await next(ctx); return; }

            var db = ctx.RequestServices.GetRequiredService<AppDbContext>();
            var id = FeatureAuth.UserId(ctx.User);
            if (ctx.User.Identity?.IsAuthenticated != true || id == null || !await db.Users.AnyAsync(u => u.UserId == id && u.IsActive))
            {
                await Deny(ctx, 401, "Your sign-in has ended. Please sign in again.");
                return;
            }

            var roles = await db.UserRoles.Where(ur => ur.UserId == id).Join(db.Roles, ur => ur.RoleId, r => r.RoleId, (ur, r) => r.RoleName).ToListAsync();
            var claims = ctx.User.Claims.Where(c => c.Type is not (ClaimTypes.Role or "role" or "roles")).Concat(roles.Select(r => new Claim(ClaimTypes.Role, r)));
            ctx.User = new ClaimsPrincipal(new ClaimsIdentity(claims, ctx.User.Identity.AuthenticationType));

            var allowed = roles.Any(AccessRules.IsManagerRole) || need switch
            {
                Access.SignedIn => true,
                Access.Self => RouteId(ctx, "userId") == id,
                Access.Lead => RouteId(ctx, "projectId") is { } project && await db.Projects.AnyAsync(p => p.ProjectId == project && p.ProjectManagerUserId == id),
                _ => false
            };
            if (allowed) await next(ctx);
            else await Deny(ctx, 403, "Only managers and admins can see or change this.");
        }));

    static int? RouteId(HttpContext ctx, string name) =>
        int.TryParse(ctx.Request.RouteValues[name]?.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : null;

    static Task Deny(HttpContext ctx, int status, string message)
    {
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { success = false, message });
    }
}
