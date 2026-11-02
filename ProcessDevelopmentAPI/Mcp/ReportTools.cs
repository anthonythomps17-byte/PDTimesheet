using System.ComponentModel;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE TOOLS — hours and spend summaries. Hours come from timesheets (anyone with Claude
// access sees their own; managers can see anyone's). Spend comes from cost reports and needs
// the manager role plus the separate McpCost flag; labour cost is only ever totalled per
// project or month, so no one's rate can be read off a row.
// ============================================================

[McpServerToolType]
public static class ReportTools
{
    static ILogger Log(ILoggerFactory f) => f.CreateLogger("Mcp");

    static readonly string[] TimeDims = { "project", "phase", "person", Rollup.Week, Rollup.Month };
    static readonly string[] CostDims = { "project", "supplier", "category", Rollup.Month };

    static string WorkTypeLabel(string? wt) => wt switch
    {
        "DepartmentSupport" => "Department Support",
        null or "" => "Other",
        _ => wt
    };

    // from/to as typed; both default to this month so far
    static bool TryRange(string? from, string? to, out DateTime start, out DateTime end, out string? error)
    {
        var today = DateTime.Today;
        start = new DateTime(today.Year, today.Month, 1);
        end = today;
        error = null;
        if (!McpText.TryPastDate(from, today, out var f)) error = $"Couldn't read the from date \"{from}\".";
        else if (!McpText.TryPastDate(to, today, out var t)) error = $"Couldn't read the to date \"{to}\".";
        else
        {
            if (f != null) start = f.Value;
            if (t != null) end = t.Value;
            else if (f != null && f > today) end = f.Value;
            if (start > end) error = "The from date is after the to date.";
        }
        return error == null;
    }

    static string Range(DateTime a, DateTime b) => a == b ? $"{a:dd/MM/yyyy}" : $"{a:dd/MM/yyyy} to {b:dd/MM/yyyy}";

    // A project by name or part of it, open or closed
    static async Task<(Project? Project, string? Problem)> FindProject(AppDbContext db, string text)
    {
        var all = await db.Projects.AsNoTracking().ToListAsync();
        var match = ProjectMatcher.Match(text, all.Select(p => (p.ProjectId, p.ProjectName)));
        if (match.Kind == ProjectMatchKind.Single) return (all.First(p => p.ProjectId == match.ProjectId), null);
        if (match.Kind == ProjectMatchKind.None) return (null, $"No project matches \"{text}\".");
        var names = all.Where(p => p.ProjectName.Contains(text.Trim(), StringComparison.OrdinalIgnoreCase)).Select(p => p.ProjectName).Take(10);
        return (null, $"\"{text}\" matches {match.Count} projects: {string.Join("; ", names)}. Which one?");
    }

    [McpServerTool(Name = "pd_get_time_summary", ReadOnly = true, Title = "Hours summary")]
    [Description(McpText.Intro + "Totals hours booked on PD timesheets for a date range, grouped by project, phase, person, week or month " +
                 "(or two of them, e.g. \"project, month\"), with each row's share and the total. Also compares estimated and actual hours " +
                 "on tasks completed in the range, and lists open tasks overrunning their estimate (logged + hours left over the estimate). Your own hours by default; managers can ask for another person or everyone. " +
                 "Convert phrases like \"this month\" or \"last week\" into from/to dates. " + McpText.Scope)]
    public static Task<string> GetTimeSummary(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("Project name or part of it. Leave out for all work.")] string? project = null,
        [Description("me (default), a person's name, or everyone. Anyone but you needs the manager role.")] string? person = null,
        [Description("First day: 2026-10-01, 01/10/2026, yesterday or a weekday. Default: the 1st of this month.")] string? from = null,
        [Description("Last day, inclusive. Default: today.")] string? to = null,
        [Description("project, phase, person, week or month, or two of them separated by a comma. Default project.")] string? groupBy = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_time_summary", null, async c =>
        {
            if (!TryRange(from, to, out var start, out var end, out var rangeError)) return McpReply.Fail(rangeError!);
            if (!Rollup.TryDimensions(groupBy, TimeDims, "project", out var dims, out var dimError)) return McpReply.Fail(dimError!);

            // Whose hours
            var who = (person ?? "").Trim();
            List<int>? userIds;
            string whoText;
            if (who.Length == 0 || who.Equals("me", StringComparison.OrdinalIgnoreCase) || who.Equals("mine", StringComparison.OrdinalIgnoreCase))
            {
                userIds = new List<int> { c.UserId };
                whoText = "your hours";
            }
            else if (new[] { "everyone", "all", "team", "everybody" }.Contains(who.ToLowerInvariant()))
            {
                if (!c.Manager) return McpReply.Fail("Only managers can see other people's hours.", "not a manager");
                userIds = null;
                whoText = "everyone's hours";
            }
            else
            {
                var people = await db.Users.AsNoTracking().Where(u => u.IsActive).Select(u => new { u.UserId, u.FullName }).ToListAsync();
                var m = PeopleMatcher.Match(who, people.Select(p => (p.UserId, p.FullName)));
                if (m.Kind == PersonMatchKind.Ambiguous) return McpReply.Fail($"\"{who}\" could be {string.Join(" or ", m.Candidates)}. Which one?");
                if (m.Kind == PersonMatchKind.None) return McpReply.Fail($"No PD person matches \"{who}\".");
                if (m.Id != c.UserId && !c.Manager) return McpReply.Fail("Only managers can see other people's hours.", "not a manager");
                userIds = new List<int> { m.Id!.Value };
                whoText = m.Id == c.UserId ? "your hours" : $"{people.First(p => p.UserId == m.Id).FullName}'s hours";
            }

            Project? proj = null;
            if (!string.IsNullOrWhiteSpace(project))
            {
                (proj, var problem) = await FindProject(db, project);
                if (proj == null) return McpReply.Fail(problem!);
            }
            var projectId = proj?.ProjectId;

            var entries = await db.TimesheetEntries.AsNoTracking()
                .Where(e => e.EntryDate >= start && e.EntryDate <= end && (projectId == null || e.ProjectId == projectId))
                .Join(db.TimesheetWeeks.AsNoTracking(), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { e, w.UserId })
                .Where(x => userIds == null || userIds.Contains(x.UserId))
                .Select(x => new { x.e.EntryDate, x.e.Hours, x.e.ProjectId, x.e.WorkType, x.UserId })
                .ToListAsync();

            var projectIds = entries.Where(e => e.ProjectId != null).Select(e => e.ProjectId!.Value).Distinct().ToList();
            var projectNames = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
            var phases = dims.Contains("phase")
                ? await db.ProjectPhases.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).OrderBy(p => p.SortOrder).ToListAsync()
                : new List<ProjectPhase>();
            var ids = entries.Select(e => e.UserId).Distinct().ToList();
            var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);

            var items = entries.Select(e => new RollupItem(e.EntryDate, e.Hours, new Dictionary<string, string>
            {
                ["project"] = e.ProjectId != null ? projectNames.GetValueOrDefault(e.ProjectId.Value, "Unknown project") : WorkTypeLabel(e.WorkType),
                ["phase"] = e.ProjectId == null ? "-"
                    : phases.FirstOrDefault(p => p.ProjectId == e.ProjectId && p.StartDate.Date <= e.EntryDate.Date && p.EndDate.Date >= e.EntryDate.Date)?.PhaseName ?? "No phase",
                ["person"] = names.GetValueOrDefault(e.UserId, "Unknown")
            })).ToList();

            var total = items.Sum(i => i.Value);
            var lines = new List<string> { $"{char.ToUpperInvariant(whoText[0])}{whoText[1..]}{(proj != null ? $" on {proj.ProjectName}" : "")}, {Range(start, end)}, by {string.Join(" and ", dims)}:" };
            if (items.Count == 0) lines.Add("No hours booked.");
            else
            {
                lines.AddRange(Rollup.Group(items, dims).Select(r => $"{r.Label} | {McpText.Hours(r.Value)} ({McpText.Share(r.Value, total)})"));
                lines.Add($"Total | {McpText.Hours(total)}");
            }

            // Estimated vs actual on tasks finished in the range
            var fromUtc = start.ToUniversalTime();
            var toUtc = end.AddDays(1).ToUniversalTime();
            var done = await db.Tasks.AsNoTracking()
                .Where(t => t.Status == TaskCodes.Done && t.EstHours != null && t.CompletedAt >= fromUtc && t.CompletedAt < toUtc && t.AssigneeId != null)
                .Where(t => userIds == null || userIds.Contains(t.AssigneeId!.Value))
                .Where(t => projectId == null || t.ProjectId == projectId)
                .Select(t => new { t.Id, t.Title, Est = t.EstHours!.Value })
                .ToListAsync();
            if (done.Count > 0)
            {
                var taskIds = done.Select(t => t.Id).ToList();
                var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && taskIds.Contains(e.TaskId.Value))
                    .GroupBy(e => e.TaskId!.Value).Select(g => new { Id = g.Key, Hours = g.Sum(e => e.Hours) })
                    .ToDictionaryAsync(g => g.Id, g => g.Hours);
                decimal Actual(int id) => logged.GetValueOrDefault(id);
                var est = done.Sum(t => t.Est);
                var act = done.Sum(t => Actual(t.Id));
                var diff = est == 0 ? "" : $" ({(act >= est ? "+" : "")}{McpText.Share(act - est, est)})";
                lines.Add($"Estimated vs actual on {done.Count} task{(done.Count == 1 ? "" : "s")} completed in the range: {McpText.Hours(est)} est, {McpText.Hours(act)} actual{diff}");
                lines.AddRange(done.OrderByDescending(t => Math.Abs(Actual(t.Id) - t.Est)).Take(10)
                    .Select(t => $"#{t.Id} | {t.Title} | {McpText.Hours(t.Est)} est | {McpText.Hours(Actual(t.Id))} actual"));
                if (done.Count > 10) lines.Add($"(and {done.Count - 10} more)");
            }

            // Open tasks heading over their estimate now: logged + hours left > estimate
            var open = await db.Tasks.AsNoTracking()
                .Where(t => !t.IsDraft && t.EstHours != null && t.AssigneeId != null && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .Where(t => userIds == null || userIds.Contains(t.AssigneeId!.Value))
                .Where(t => projectId == null || t.ProjectId == projectId)
                .Select(t => new { t.Id, t.Title, t.EstHours, t.RemainingHours, t.Status })
                .ToListAsync();
            if (open.Count > 0)
            {
                var openIds = open.Select(t => t.Id).ToList();
                var openLogged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && openIds.Contains(e.TaskId.Value))
                    .GroupBy(e => e.TaskId!.Value).Select(g => new { Id = g.Key, Hours = g.Sum(e => e.Hours) })
                    .ToDictionaryAsync(g => g.Id, g => g.Hours);
                var overruns = open
                    .Select(t => (t.Id, t.Title, F: EstimateRules.Figures(t.EstHours, openLogged.GetValueOrDefault(t.Id), t.RemainingHours, t.Status)))
                    .Where(x => x.F.State == EstimateRules.Overrunning)
                    .OrderByDescending(x => x.F.Variance).ToList();
                if (overruns.Count > 0)
                {
                    lines.Add($"Open tasks overrunning their estimate ({overruns.Count}):");
                    lines.AddRange(overruns.Take(10).Select(x =>
                        $"#{x.Id} | {x.Title} | {McpText.Hours(x.F.Est!.Value)} est | {McpText.Hours(x.F.Logged)} logged + {McpText.Hours(x.F.Remaining ?? 0)} left = {McpText.Hours(x.F.Forecast!.Value)} | {EstimateRules.Describe(x.F)}"));
                    if (overruns.Count > 10) lines.Add($"(and {overruns.Count - 10} more)");
                }
            }
            return new McpReply(string.Join("\n", lines));
        });

    [McpServerTool(Name = "pd_get_cost_summary", ReadOnly = true, Title = "Spend summary")]
    [Description(McpText.Intro + "For managers with cost access: spend from PD cost reports for a date range, grouped by project, supplier, category " +
                 "(CAPEX/OPEX) or month (or two of them), with each project's budget against spend to date and an OVERSPENT flag. " +
                 "With includeLabour, adds PD labour cost (logged hours x hourly rate). " + McpText.CostScope)]
    public static Task<string> GetCostSummary(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("Project name or part of it. Leave out for all spend.")] string? project = null,
        [Description("First day: 2026-04-01, 01/04/2026. Default: the 1st of this month.")] string? from = null,
        [Description("Last day, inclusive. Default: today.")] string? to = null,
        [Description("project, supplier, category or month, or two of them separated by a comma. Default project.")] string? groupBy = null,
        [Description("Add PD labour cost from logged hours (default false)")] bool includeLabour = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_cost_summary", FeatureKeys.McpCost, async c =>
        {
            if (!c.Manager) return McpReply.Fail("Only managers can see costs.", "not a manager");
            if (!TryRange(from, to, out var start, out var end, out var rangeError)) return McpReply.Fail(rangeError!);
            if (!Rollup.TryDimensions(groupBy, CostDims, "project", out var dims, out var dimError)) return McpReply.Fail(dimError!);

            Project? proj = null;
            if (!string.IsNullOrWhiteSpace(project))
            {
                (proj, var problem) = await FindProject(db, project);
                if (proj == null) return McpReply.Fail(problem!);
            }

            var projects = await db.Projects.AsNoTracking().ToListAsync();
            var byId = projects.ToDictionary(p => p.ProjectId);
            var byOrder = projects.Where(p => !string.IsNullOrWhiteSpace(p.InternalOrderNumber))
                .GroupBy(p => p.InternalOrderNumber!).ToDictionary(g => g.Key, g => g.First());

            var inRange = await db.CostReports.AsNoTracking().Where(r => r.RequisitionDate >= start && r.RequisitionDate <= end).ToListAsync();
            // One project per line: its own link first, else its internal order
            string ProjectOf(CostReport r) =>
                r.ProjectId != null && byId.TryGetValue(r.ProjectId.Value, out var p) ? p.ProjectName
                : r.InternalAccountNumber != null && byOrder.TryGetValue(r.InternalAccountNumber, out var o) ? o.ProjectName
                : "No project";
            var costLines = proj != null ? ProjectSpend.Lines(proj, inRange).ToList() : inRange;

            var items = costLines.Select(r => new RollupItem(r.RequisitionDate, r.Amount, new Dictionary<string, string>
            {
                ["project"] = proj?.ProjectName ?? ProjectOf(r),
                ["supplier"] = string.IsNullOrWhiteSpace(r.SupplierName) ? "Not specified" : r.SupplierName!,
                ["category"] = string.IsNullOrWhiteSpace(r.CostType) ? "Not specified" : r.CostType
            })).ToList();

            var notes = new List<string>();
            if (includeLabour)
            {
                var labour = await db.TimesheetEntries.AsNoTracking()
                    .Where(e => e.ProjectId != null && e.EntryDate >= start && e.EntryDate <= end && (proj == null || e.ProjectId == proj.ProjectId))
                    .Join(db.TimesheetWeeks.AsNoTracking(), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { e.EntryDate, e.Hours, e.ProjectId, w.UserId })
                    .Join(db.Users.AsNoTracking(), x => x.UserId, u => u.UserId, (x, u) => new { x.EntryDate, x.Hours, x.ProjectId, u.HourlyRate })
                    .ToListAsync();
                if (labour.Any(l => l.HourlyRate == null)) notes.Add("Some hours are from people with no hourly rate set, so they count as £0.");
                items.AddRange(labour.Select(l => new RollupItem(l.EntryDate, l.Hours * (l.HourlyRate ?? 0), new Dictionary<string, string>
                {
                    ["project"] = byId.TryGetValue(l.ProjectId!.Value, out var p) ? p.ProjectName : "Unknown project",
                    ["supplier"] = "PD labour",
                    ["category"] = "Labour"
                })));
            }

            var total = items.Sum(i => i.Value);
            var lines = new List<string> { $"Spend{(proj != null ? $" on {proj.ProjectName}" : "")}, {Range(start, end)}, by {string.Join(" and ", dims)}{(includeLabour ? ", including PD labour" : "")}:" };
            if (items.Count == 0) lines.Add("No spend recorded.");
            else
            {
                lines.AddRange(Rollup.Group(items, dims).Select(r => $"{r.Label} | {McpText.Money(r.Value)} ({McpText.Share(r.Value, total)})"));
                lines.Add($"Total | {McpText.Money(total)}");
            }

            // Budget against spend to date (cost reports, all time), as on the financial dashboard
            var budgeted = (proj != null ? new List<Project> { proj }
                    : items.Select(i => i.Labels["project"]).Distinct().Select(n => projects.FirstOrDefault(p => p.ProjectName == n)).OfType<Project>().ToList())
                .Where(p => (p.BudgetCost ?? 0) > 0).ToList();
            if (budgeted.Count > 0)
            {
                var orders = budgeted.Where(p => !string.IsNullOrWhiteSpace(p.InternalOrderNumber)).Select(p => p.InternalOrderNumber).ToList();
                var budgetIds = budgeted.Select(p => p.ProjectId).ToList();
                var allTime = await db.CostReports.AsNoTracking()
                    .Where(r => (r.ProjectId != null && budgetIds.Contains(r.ProjectId.Value)) || (r.InternalAccountNumber != null && orders.Contains(r.InternalAccountNumber)))
                    .ToListAsync();
                lines.Add("Budget vs spend to date (purchases, all time):");
                lines.AddRange(budgeted
                    .Select(p => (p, Spent: ProjectSpend.Lines(p, allTime).Sum(r => r.Amount)))
                    .OrderByDescending(x => x.Spent / x.p.BudgetCost!.Value)
                    .Take(15)
                    .Select(x => $"{x.p.ProjectName} | budget {McpText.Money(x.p.BudgetCost!.Value)} | spent {McpText.Money(x.Spent)} ({McpText.Share(x.Spent, x.p.BudgetCost.Value)})" +
                                 (x.Spent > x.p.BudgetCost.Value ? " | OVERSPENT" : "")));
            }
            lines.AddRange(notes);
            return new McpReply(string.Join("\n", lines));
        });
}
