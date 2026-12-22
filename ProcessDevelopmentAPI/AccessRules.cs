// ============================================================
// WHO MAY CALL WHAT — one list for the whole API, applied before any endpoint runs (AccessGuard.cs).
// An /api address that isn't listed still needs a signed-in, active user, so a new one is never open
// by accident. Database-free, so it is unit tested in ProcessDevelopmentAPI.Tests.
// ============================================================

public enum Access
{
    Public,    // no sign-in
    SignedIn,
    Self,      // the {userId} in the address, or a manager or admin
    Lead,      // the project's own lead (they plan its hours), or a manager or admin
    Manager    // managers and admins
}

public static class AccessRules
{
    static readonly HashSet<string> Open = ["/api/health", "/api/auth/login", "/api/auth/change-password"];   // changing a password asks for the current one

    // Costs, other people's hours and pay, and running the app. Each covers everything under it.
    // /api/dashboard/overview, support-breakdown and standing-allocations answer anyone else with only their own (OwnOnly in Program.cs)
    static readonly string[] Managers =
    [
        "/api/costs", "/api/dashboard/team-report", "/api/dashboard/department", "/api/team-overview", "/api/overview", "/api/admin", "/api/reports", "/api/resource-loading",
        "/api/projects/analytics", "/api/projects/control-cards", "/api/projects/create", "/api/projects/deactivate", "/api/projects/reactivate",
        "/api/overtime/pending", "/api/overtime/all", "/api/overtime/decide", "/api/overtime/stats", "/api/overtime/balances",
        "/api/overtime/adjust-credit", "/api/overtime/report", "/api/overtime/pay-summary"
    ];

    static readonly string[] Selves = ["/api/timesheets/user/", "/api/timesheets/allocated-hours/user/", "/api/holidays/user/", "/api/extra-hours/user/", "/api/presence/user/", "/api/notifications/timesheet/"];

    static readonly HashSet<string> Leads = ["/api/projects/{projectId:int}/allocations", "/api/projects/{projectId:int}/spent-breakdown", "/api/projects/{projectId:int}/estimate"];

    // route: the pattern as mapped ("/api/holidays/user/{userId:int}"), not the address typed, so spelling it another way can't get round this
    public static Access Need(string method, string route)
    {
        route = "/" + route.Trim('/');
        bool Under(string prefix) => route.Equals(prefix, StringComparison.OrdinalIgnoreCase) || route.StartsWith(prefix + "/", StringComparison.OrdinalIgnoreCase);
        var get = method.Equals("GET", StringComparison.OrdinalIgnoreCase);
        if (Open.Contains(route)) return Access.Public;
        if (get && Under("/api/admin/manager-message")) return Access.SignedIn;   // shown to everyone at the top of the page
        if (!get && (Under("/api/settings") || Under("/api/standing-allocations"))) return Access.Manager;
        if (Managers.Any(Under)) return Access.Manager;
        if (Selves.Any(s => route.StartsWith(s, StringComparison.OrdinalIgnoreCase))) return Access.Self;
        return Leads.Contains(route) ? Access.Lead : Access.SignedIn;
    }

    public static bool IsManagerRole(string? role) =>
        "Admin".Equals(role, StringComparison.OrdinalIgnoreCase) || "Manager".Equals(role, StringComparison.OrdinalIgnoreCase);
}
