using System.Collections.Concurrent;
using System.Globalization;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;

// ============================================================
// WEEKLY BUDGET TASKS — Team Overview made accountable.
// Each person's planned hours on a project (ProjectAllocations) are spread over the weeks they're on
// it that are still to come (BudgetRules). That week's share is one task per person per project in
// My Work ("PD-003-26 Line trials — 5 h this week", Source = Budget), kept up to date as time is
// booked and rolled on to the next week rather than copied. Capacity adds the week's project hours
// to their other planned work and meetings and compares it with the hours they have that week.
// Needs add_budget_tasks.sql (Source 'Budget' in CK_Tasks_Source).
// ============================================================

// PhaseId: the phase the weekly task is for. PotPhaseId: set when these are hours set on a phase
// (their own budget), null for the project's planned hours.
public record BudgetLine(int UserId, int ProjectId, string Code, string Name, int? PhaseId, BudgetPlan Plan, decimal BookedThisWeek,
    int? PotPhaseId = null, string? PotName = null, DateTime? EstimateAsOf = null);

// One thing on the Team Overview risk list (BudgetOps.Risks). Hours: the weekly rate, overrun or
// most hours short; Remaining: hours left; Weeks: weeks affected; FirstWeek: the first of them.
public record BudgetRisk(string Kind, string Level, int PersonId, int? ProjectId, string? Code, string? Name,
    decimal Hours, decimal Remaining, int Weeks, string? FirstWeek, bool Estimate);

public record CapacityProject(int ProjectId, string Code, string Name, decimal Hours);
public record CapacityWeek(int PersonId, string WeekStart, decimal ProjectHours, List<CapacityProject> Projects,
    decimal PlannedHours, decimal BusyHours, decimal AvailableHours, decimal DemandHours, bool Over, decimal ShortBy);

public static class BudgetOps
{
    static readonly string[] NonProjectTypes = { "Admin", "Training", "DepartmentSupport" };
    static readonly ConcurrentDictionary<int, SemaphoreSlim> Locks = new();
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // appsettings "Budget": { "Tasks": false } (or --Budget:Tasks=false) stops the weekly tasks being
    // made or changed; Team Overview still shows the spread and capacity
    public static bool TasksOn(IConfiguration config) => !string.Equals(config["Budget:Tasks"], "false", StringComparison.OrdinalIgnoreCase);

    // Open projects (not complete, inactive or on hold) with dates: these are the ones that ask for hours
    static bool Asks(Project p) => p.IsActive && p.StartDate != null && p.TargetEndDate != null
        && p.Status is not ("Complete" or "Inactive" or "On Hold" or "Cancelled");

    static readonly IConfiguration NoConfig = new ConfigurationBuilder().Build();

    // Every budget a person has on an open project, spread from this week on: their planned hours
    // on the project (ProjectAllocations), and hours set for them on a phase (ProjectPhaseMembers,
    // e.g. an overrun phase). A phase's hours are their own pot: spread over that phase's weeks and
    // counted down only by time booked within its dates. The project's hours cover the rest of the
    // person's weeks and bookings. userIds null = everyone. Weeks with no working hours at all (a
    // shutdown, a week's holiday) are left out, so the share goes to the weeks they're in.
    public static async Task<List<BudgetLine>> Lines(AppDbContext db, DateTime today, ICollection<int>? userIds = null, IConfiguration? config = null)
    {
        var monday = BudgetRules.Monday(today);
        var allocQuery = db.ProjectAllocations.AsNoTracking().Where(a => a.AllocatedHours > 0);
        if (userIds != null) allocQuery = allocQuery.Where(a => userIds.Contains(a.UserId));
        var allocs = await allocQuery.GroupBy(a => new { a.UserId, a.ProjectId })
            .Select(g => new { g.Key.UserId, g.Key.ProjectId, Hours = g.Sum(a => a.AllocatedHours) }).ToListAsync();
        var phaseHoursQuery = db.ProjectPhaseMembers.AsNoTracking().Where(m => m.PlannedHours > 0);
        if (userIds != null) phaseHoursQuery = phaseHoursQuery.Where(m => userIds.Contains(m.UserId));
        var phaseHourIds = await phaseHoursQuery.Join(db.ProjectPhases.AsNoTracking(), m => m.ProjectPhaseId, ph => ph.ProjectPhaseId,
            (m, ph) => new { m.UserId, ph.ProjectId }).Distinct().ToListAsync();
        // Estimates to complete: the latest row per project x person (a NULL row clears it)
        var estQuery = db.ProjectEstimates.AsNoTracking();
        if (userIds != null) estQuery = estQuery.Where(e => userIds.Contains(e.UserId));
        var estimates = (await estQuery.ToListAsync())
            .GroupBy(e => (e.UserId, e.ProjectId))
            .Select(g => g.OrderByDescending(e => e.SetAt).ThenByDescending(e => e.ProjectEstimateId).First())
            .Where(e => e.HoursToComplete != null)
            .ToDictionary(e => (e.UserId, e.ProjectId));

        var pairs = allocs.Select(a => (a.UserId, a.ProjectId)).Concat(phaseHourIds.Select(x => (x.UserId, x.ProjectId)))
            .Concat(estimates.Keys).Distinct().ToList();
        if (pairs.Count == 0) return new();
        var active = (await db.Users.AsNoTracking().Where(u => u.IsActive).Select(u => u.UserId).ToListAsync()).ToHashSet();
        var projectIds = pairs.Select(x => x.ProjectId).Distinct().ToList();
        var projects = (await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToListAsync())
            .Where(Asks).ToDictionary(p => p.ProjectId);
        pairs = pairs.Where(x => active.Contains(x.UserId) && projects.ContainsKey(x.ProjectId)).ToList();
        if (pairs.Count == 0) return new();

        var shownIds = projects.Keys.ToList();
        var phases = await db.ProjectPhases.AsNoTracking().Where(ph => shownIds.Contains(ph.ProjectId))
            .OrderBy(ph => ph.SortOrder).ThenBy(ph => ph.StartDate).ToListAsync();
        var phaseIds = phases.Select(ph => ph.ProjectPhaseId).ToList();
        var members = await db.ProjectPhaseMembers.AsNoTracking().Where(m => phaseIds.Contains(m.ProjectPhaseId)).ToListAsync();

        var people = pairs.Select(x => x.UserId).Distinct().ToList();
        var booked = await db.TimesheetEntries.AsNoTracking()
            .Where(e => e.ProjectId != null && shownIds.Contains(e.ProjectId.Value) && !NonProjectTypes.Contains(e.WorkType))
            .Join(db.TimesheetWeeks.AsNoTracking().Where(w => people.Contains(w.UserId)), e => e.TimesheetWeekId, w => w.TimesheetWeekId,
                (e, w) => new { w.UserId, ProjectId = e.ProjectId!.Value, e.EntryDate, e.Hours })
            .GroupBy(x => new { x.UserId, x.ProjectId, x.EntryDate })
            .Select(g => new { g.Key.UserId, g.Key.ProjectId, g.Key.EntryDate, Hours = g.Sum(x => x.Hours) })
            .ToListAsync();

        // Hours each person has per week, from this week to the last week anyone's on a project (max 3 years)
        var lastEnd = projects.Values.Select(p => p.ForecastEndDate ?? p.TargetEndDate!.Value).Concat(projects.Values.Select(p => p.TargetEndDate!.Value))
            .Concat(phases.Select(ph => ph.EndDate)).DefaultIfEmpty(monday).Max();
        var weekCount = Math.Clamp((int)((BudgetRules.Monday(lastEnd) - monday).TotalDays / 7) + 1, 1, 156);
        var avail = await PlannerOps.AvailableByWeek(db, config ?? NoConfig, people, monday, weekCount);
        bool Working(int u, DateTime w) => w < monday || !avail.TryGetValue((u, w), out var h) || h > 0;

        var lines = new List<BudgetLine>();
        foreach (var (userId, projectId) in pairs)
        {
            var p = projects[projectId];
            var code = p.ProjectNumber ?? p.ProjectCode ?? $"#{p.ProjectId}";
            var mine = phases.Where(ph => ph.ProjectId == projectId && members.Any(m => m.ProjectPhaseId == ph.ProjectPhaseId && m.UserId == userId)).ToList();
            // Their own dates within a phase, if set; otherwise the whole phase
            (DateTime S, DateTime E) Win(ProjectPhase ph)
            {
                var m = members.First(x => x.ProjectPhaseId == ph.ProjectPhaseId && x.UserId == userId);
                return m.StartDate != null && m.EndDate != null ? (m.StartDate.Value.Date, m.EndDate.Value.Date) : (ph.StartDate.Date, ph.EndDate.Date);
            }
            IEnumerable<DateTime> WeeksOf(ProjectPhase ph) => BudgetRules.Weeks(Win(ph).S, Win(ph).E);
            var hoursOn = mine.ToDictionary(ph => ph.ProjectPhaseId,
                ph => members.First(m => m.ProjectPhaseId == ph.ProjectPhaseId && m.UserId == userId).PlannedHours ?? 0);
            var pots = mine.Where(ph => hoursOn[ph.ProjectPhaseId] > 0).ToList();   // phases with their own hours, by SortOrder
            var mineBooked = booked.Where(b => b.UserId == userId && b.ProjectId == projectId).ToList();
            // A booking belongs to the first phase-with-hours whose dates hold it, else to the project's hours
            int? PotOf(DateTime d) => pots.FirstOrDefault(ph => Win(ph).S <= d && Win(ph).E >= d)?.ProjectPhaseId;
            var phaseNow = mine.FirstOrDefault(ph => WeeksOf(ph).Contains(monday))?.ProjectPhaseId;

            BudgetLine Line(int? pot, string? potName, decimal hours, IEnumerable<DateTime> weeks)
            {
                var mineHere = mineBooked.Where(b => PotOf(b.EntryDate.Date) == pot).ToList();
                var before = mineHere.Where(b => b.EntryDate < monday).Sum(b => b.Hours);
                var thisWeek = mineHere.Where(b => b.EntryDate >= monday).Sum(b => b.Hours);
                var plan = BudgetRules.Spread(hours, weeks.Where(w => Working(userId, w)).ToList(), before, thisWeek, monday);
                return new BudgetLine(userId, projectId, code, p.ProjectName, pot ?? phaseNow, plan, thisWeek, pot, potName);
            }

            // An estimate to complete replaces the lot: the hours they still need from its date on,
            // spread over all their weeks on the project, plus the weeks up to the forecast finish
            // when the project has one past its end, counted down by time booked since
            if (estimates.TryGetValue((userId, projectId), out var est))
            {
                var asOf = est.AsOfDate.Date;
                var since = mineBooked.Where(b => b.EntryDate.Date >= asOf).ToList();
                var weeks = (mine.Count > 0 ? mine.SelectMany(ph => WeeksOf(ph)) : BudgetRules.Weeks(p.StartDate!.Value, p.TargetEndDate!.Value)).ToList();
                var planEnd = mine.Select(ph => Win(ph).E).Append(p.TargetEndDate!.Value.Date).Max();
                if (p.ForecastEndDate?.Date > planEnd)
                    weeks = weeks.Concat(BudgetRules.Weeks(planEnd.AddDays(1), p.ForecastEndDate.Value.Date)).Distinct().OrderBy(w => w).ToList();
                // Only weeks from this one on get hours; earlier ones are passed so that an estimate
                // with none left is flagged past the end (a risk) rather than quietly dropped
                var plan = BudgetRules.Spread(est.HoursToComplete!.Value, weeks.Where(w => Working(userId, w)).ToList(),
                    since.Where(b => b.EntryDate < monday).Sum(b => b.Hours), since.Where(b => b.EntryDate >= monday).Sum(b => b.Hours), monday);
                lines.Add(new BudgetLine(userId, projectId, code, p.ProjectName, phaseNow, plan,
                    since.Where(b => b.EntryDate >= monday).Sum(b => b.Hours), EstimateAsOf: asOf));
                continue;
            }

            foreach (var ph in pots)
                lines.Add(Line(ph.ProjectPhaseId, ph.PhaseName, hoursOn[ph.ProjectPhaseId], WeeksOf(ph)));

            var allocated = allocs.Where(a => a.UserId == userId && a.ProjectId == projectId).Sum(a => a.Hours);
            if (allocated > 0)
            {
                // The project's hours: the weeks of their phases without hours of their own (or the
                // project's weeks if they're on none), less the weeks a phase's own hours cover
                var plain = mine.Where(ph => hoursOn[ph.ProjectPhaseId] <= 0).ToList();
                var weeks = plain.Count > 0
                    ? plain.SelectMany(ph => WeeksOf(ph))
                    : BudgetRules.Weeks(p.StartDate!.Value, p.TargetEndDate!.Value);
                var potWeeks = pots.SelectMany(ph => WeeksOf(ph)).ToHashSet();
                lines.Add(Line(null, null, allocated, weeks.Where(w => !potWeeks.Contains(w))));
            }
        }
        return lines;
    }

    // One line per person × project: every pot of theirs on it added together. The pot name is kept
    // when one phase's own hours are all that's asked for this week (the weekly task says so).
    public static List<BudgetLine> ByProject(IEnumerable<BudgetLine> lines) =>
        lines.GroupBy(l => (l.UserId, l.ProjectId)).Select(g =>
        {
            var list = g.ToList();
            var asking = list.Where(l => l.Plan.ThisWeek > 0).ToList();
            var only = asking.Count == 1 ? asking[0] : null;
            if (list.Count == 1) return list[0];
            return list[0] with
            {
                Plan = BudgetRules.Combine(list.Select(l => l.Plan).ToList()),
                BookedThisWeek = list.Sum(l => l.BookedThisWeek),
                PhaseId = (only ?? list[0]).PhaseId,
                PotPhaseId = only?.PotPhaseId, PotName = only?.PotName
            };
        }).ToList();

    // ── The weekly tasks ─────────────────────────────────────────────────────

    // Bring one person's weekly budget tasks up to date: one task per project, this week's hours,
    // counted down by what's booked; rolled on (not copied) when a new week starts. Returns the
    // number of tasks added or changed. Never throws into the caller's request.
    public static async Task<int> SyncUser(AppDbContext db, int userId, DateTime today, ILogger? logger = null)
    {
        var gate = Locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync();
        try { return await SyncUserLocked(db, userId, today); }
        catch (Exception ex)
        {
            db.ChangeTracker.Clear();   // a failed insert must not ride along on the caller's next save
            logger?.LogWarning(ex, "Weekly budget tasks for user {UserId} couldn't be updated", userId);
            return 0;
        }
        finally { gate.Release(); }
    }

    static async Task<int> SyncUserLocked(AppDbContext db, int userId, DateTime today)
    {
        var monday = BudgetRules.Monday(today);
        var friday = monday.AddDays(4);
        var now = DateTime.UtcNow;
        var lines = ByProject(await Lines(db, today, new[] { userId }));
        var tasks = await db.Tasks.Where(t => t.Source == BudgetRules.Source && t.AssigneeId == userId).OrderByDescending(t => t.Id).ToListAsync();
        var changed = 0;

        foreach (var line in lines)
        {
            var plan = line.Plan;
            var task = tasks.FirstOrDefault(t => t.ProjectId == line.ProjectId);
            if (plan.ThisWeek <= 0)
            {
                // Not one of their weeks, or the budget is used up: nothing to do this week
                if (task != null && TaskCodes.IsOpen(task.Status) && Close(task, plan, now, line.EstimateAsOf)) changed++;
                continue;
            }

            var title = BudgetRules.Title(line.Code, line.PotName != null ? $"{line.Name} · {line.PotName}" : line.Name, plan.ThisWeek);
            var notes = BudgetRules.Notes(plan, line.EstimateAsOf);
            if (task == null)
            {
                db.Tasks.Add(new TaskItem
                {
                    Title = title, Notes = notes, ProjectId = line.ProjectId, PhaseId = line.PhaseId,
                    AssigneeId = userId, CreatedById = userId, Source = BudgetRules.Source,
                    Status = plan.ThisWeekLeft > 0 ? TaskCodes.ToDo : TaskCodes.Done,
                    CompletedAt = plan.ThisWeekLeft > 0 ? null : now,
                    StartDate = monday, DueDate = friday, EstHours = plan.ThisWeek, RemainingHours = plan.ThisWeekLeft,
                    RemainingUpdatedAt = now, Priority = HandOffRules.Normal, CreatedAt = now, UpdatedAt = now
                });
                changed++;
                continue;
            }

            var before = (task.Title, task.Notes, task.Status, task.DueDate, task.EstHours, task.RemainingHours, task.PhaseId);
            if (task.DueDate?.Date != friday)
            {
                // A new week: the same task carries on with this week's hours
                task.StartDate = monday; task.DueDate = friday; task.EstLockedAt = null;
                task.Status = plan.ThisWeekLeft > 0 ? TaskCodes.ToDo : TaskCodes.Done;
                task.CompletedAt = plan.ThisWeekLeft > 0 ? null : now;
                task.BlockedReason = null;
            }
            else if (plan.ThisWeekLeft <= 0 && TaskCodes.IsOpen(task.Status) && task.Status != TaskCodes.WithOthers)
            {
                task.Status = TaskCodes.Done; task.CompletedAt = now;   // this week's hours are booked
            }
            task.Title = title; task.Notes = notes; task.PhaseId = line.PhaseId;
            task.EstHours = plan.ThisWeek;
            if (task.RemainingHours != plan.ThisWeekLeft) { task.RemainingHours = plan.ThisWeekLeft; task.RemainingUpdatedAt = now; }
            if (before != (task.Title, task.Notes, task.Status, task.DueDate, task.EstHours, task.RemainingHours, task.PhaseId))
            {
                task.UpdatedAt = now;
                changed++;
            }
        }

        // Taken off the project, or the project closed or went on hold: close its open weekly task
        var live = lines.Select(l => l.ProjectId).ToHashSet();
        foreach (var task in tasks.Where(t => t.ProjectId != null && !live.Contains(t.ProjectId.Value) && TaskCodes.IsOpen(t.Status)))
        {
            task.Status = TaskCodes.Cancelled; task.CompletedAt = null; task.UpdatedAt = now;
            changed++;
        }
        // Duplicates (shouldn't happen, but never leave two open for one project)
        foreach (var dup in tasks.GroupBy(t => t.ProjectId).SelectMany(g => g.Skip(1)).Where(t => TaskCodes.IsOpen(t.Status)))
        {
            dup.Status = TaskCodes.Cancelled; dup.UpdatedAt = now;
            changed++;
        }

        if (changed > 0) await db.SaveChangesAsync();
        return changed;
    }

    // Close a weekly task that has nothing to ask for this week. True if it changed.
    static bool Close(TaskItem task, BudgetPlan plan, DateTime now, DateTime? estimateAsOf = null)
    {
        task.Status = plan.Remaining <= 0 ? TaskCodes.Done : TaskCodes.Cancelled;
        task.CompletedAt = task.Status == TaskCodes.Done ? now : null;
        task.RemainingHours = 0; task.RemainingUpdatedAt = now;
        task.Notes = BudgetRules.Notes(plan, estimateAsOf);
        task.UpdatedAt = now;
        return true;
    }

    // Everyone who should have weekly tasks (planned hours on an open project), plus anyone with an
    // open one (so it closes), who has My Tasks switched on
    public static async Task<int> SyncAll(AppDbContext db, FeatureService features, DateTime today, ILogger? logger = null)
    {
        var ids = await db.ProjectAllocations.AsNoTracking().Where(a => a.AllocatedHours > 0).Select(a => a.UserId)
            .Union(db.Tasks.AsNoTracking().Where(t => t.Source == BudgetRules.Source && t.AssigneeId != null
                && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled).Select(t => t.AssigneeId!.Value))
            .Distinct().ToListAsync();
        var changed = 0;
        foreach (var id in ids)
            if (await features.IsEnabledAsync(id, FeatureKeys.MyTasks))
                changed += await SyncUser(db, id, today, logger);
        return changed;
    }

    // ── Risks ────────────────────────────────────────────────────────────────

    // More than this many hours a week on one project for one person is flagged (appsettings
    // "Budget": { "MaxWeeklyHours": 25 })
    public static decimal MaxWeeklyHours(IConfiguration config) =>
        decimal.TryParse(config["Budget:MaxWeeklyHours"], NumberStyles.Number, CultureInfo.InvariantCulture, out var h) && h > 0 ? h : 25m;

    // What needs a manager's attention, worst first:
    //   rate     – one person needs more than maxWeekly hours a week on one project
    //   pastEnd  – hours left but no weeks left: the end date has passed
    //   capacity – a person's weeks (next 8) where the work doesn't fit their hours
    //   overrun  – over the planned hours with no estimate to complete set
    public static List<BudgetRisk> Risks(IEnumerable<BudgetLine> pots, IEnumerable<CapacityWeek> weeks, decimal maxWeekly, DateTime today)
    {
        var risks = new List<BudgetRisk>();
        foreach (var l in ByProject(pots))
        {
            var p = l.Plan;
            var heavy = p.Weekly.Where(w => w.Value > maxWeekly).ToList();
            if (heavy.Count > 0)
                risks.Add(new BudgetRisk("rate", "high", l.UserId, l.ProjectId, l.Code, l.Name, heavy.Max(w => w.Value), p.Remaining,
                    heavy.Count, Ymd(heavy.Min(w => w.Key)), l.EstimateAsOf != null));
            if (p.PastEnd)
                risks.Add(new BudgetRisk("pastEnd", "high", l.UserId, l.ProjectId, l.Code, l.Name, 0, p.Remaining, 0, null, l.EstimateAsOf != null));
            if (p.Overrun > 0 && l.EstimateAsOf == null)
                risks.Add(new BudgetRisk("overrun", "info", l.UserId, l.ProjectId, l.Code, l.Name, p.Overrun, 0, 0, null, false));
        }
        var until = Ymd(BudgetRules.Monday(today).AddDays(7 * 8));
        foreach (var g in weeks.Where(w => w.Over && string.CompareOrdinal(w.WeekStart, until) < 0).GroupBy(w => w.PersonId))
            risks.Add(new BudgetRisk("capacity", "medium", g.Key, null, null, null, g.Max(w => w.ShortBy), 0, g.Count(), g.Min(w => w.WeekStart), false));
        var rank = new Dictionary<string, int> { ["high"] = 0, ["medium"] = 1, ["info"] = 2 };
        return risks.OrderBy(r => rank[r.Level]).ThenByDescending(r => r.Hours).ToList();
    }

    // ── Estimate to complete ─────────────────────────────────────────────────

    // Everyone on the project with their planned hours, booked hours, current estimate and what it
    // asks for a week, plus the estimate history, for the project card's Estimate tab
    public static async Task<object> EstimateView(AppDbContext db, IConfiguration config, Project project, bool canEdit, DateTime today)
    {
        var pid = project.ProjectId;
        var allocs = await db.ProjectAllocations.AsNoTracking().Where(a => a.ProjectId == pid).ToListAsync();
        var phaseIds = await db.ProjectPhases.AsNoTracking().Where(ph => ph.ProjectId == pid).Select(ph => ph.ProjectPhaseId).ToListAsync();
        var members = await db.ProjectPhaseMembers.AsNoTracking().Where(m => phaseIds.Contains(m.ProjectPhaseId)).ToListAsync();
        var rows = await db.ProjectEstimates.AsNoTracking().Where(e => e.ProjectId == pid).ToListAsync();
        var current = rows.GroupBy(e => e.UserId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(e => e.SetAt).ThenByDescending(e => e.ProjectEstimateId).First());
        var ids = allocs.Select(a => a.UserId).Concat(members.Select(m => m.UserId))
            .Concat(current.Where(c => c.Value.HoursToComplete != null).Select(c => c.Key)).Distinct().ToList();
        var nameIds = ids.Concat(rows.Where(r => r.SetByUserId != null).Select(r => r.SetByUserId!.Value)).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => nameIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId);
        ids = ids.Where(id => users.TryGetValue(id, out var u) && u.IsActive || current.ContainsKey(id)).ToList();

        var booked = await db.TimesheetEntries.AsNoTracking()
            .Where(e => e.ProjectId == pid && !NonProjectTypes.Contains(e.WorkType))
            .Join(db.TimesheetWeeks.AsNoTracking(), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { w.UserId, e.EntryDate, e.Hours })
            .ToListAsync();
        var lines = ByProject((await Lines(db, today, ids, config)).Where(l => l.ProjectId == pid)).ToDictionary(l => l.UserId);
        var thisMonday = BudgetRules.Monday(today);
        string Name(int? id) => id != null && users.TryGetValue(id.Value, out var u) ? u.FullName : "";

        var people = ids.Select(id =>
        {
            var est = current.GetValueOrDefault(id);
            var has = est?.HoursToComplete != null;
            var since = has ? booked.Where(b => b.UserId == id && b.EntryDate.Date >= est!.AsOfDate.Date).Sum(b => b.Hours) : 0;
            var line = lines.GetValueOrDefault(id);
            return new
            {
                id, name = Name(id),
                planned = allocs.Where(a => a.UserId == id).Sum(a => a.AllocatedHours),
                phaseHours = members.Where(m => m.UserId == id).Sum(m => m.PlannedHours ?? 0),
                booked = booked.Where(b => b.UserId == id).Sum(b => b.Hours),
                estimate = has ? new { hours = est!.HoursToComplete, asOf = Ymd(est.AsOfDate), setBy = Name(est.SetByUserId), bookedSince = since,
                                       left = Math.Max(0, est.HoursToComplete!.Value - since) } : null,
                weeksLeft = line?.Plan.WeeksLeft ?? 0,
                thisWeek = line?.Plan.ThisWeek ?? 0,
                perWeek = line?.Plan.Weekly.Values.DefaultIfEmpty(0).Max() ?? 0,
                pastEnd = line?.Plan.PastEnd ?? false
            };
        }).OrderByDescending(p => p.planned).ThenBy(p => p.name).ToList();

        return new
        {
            project = new
            {
                id = pid, code = project.ProjectNumber ?? project.ProjectCode ?? $"#{pid}", name = project.ProjectName,
                start = project.StartDate.HasValue ? Ymd(project.StartDate.Value) : null,
                end = project.TargetEndDate.HasValue ? Ymd(project.TargetEndDate.Value) : null,
                forecastEnd = project.ForecastEndDate.HasValue ? Ymd(project.ForecastEndDate.Value) : null,
                // No weeks left to spread an estimate over: past the end, with no forecast finish ahead
                ended = project.TargetEndDate.HasValue && (project.ForecastEndDate ?? project.TargetEndDate).Value.Date < today,
                budgetHours = project.BudgetHours
            },
            canEdit, today = Ymd(today), maxWeeklyHours = MaxWeeklyHours(config),
            people,
            history = rows.OrderByDescending(r => r.SetAt).ThenByDescending(r => r.ProjectEstimateId).Take(20).Select(r => new
            {
                person = Name(r.UserId), hours = r.HoursToComplete, asOf = Ymd(r.AsOfDate), setBy = Name(r.SetByUserId), r.Notes
            })
        };
    }

    // ── Capacity ─────────────────────────────────────────────────────────────

    // Per person per week from fromMonday: the weeks' project budget hours, plus their other
    // planned work (week-planner blocks, except blocks on a project whose budget hours already
    // count that week) and meetings, against the hours they have (working pattern less holidays).
    public static async Task<List<CapacityWeek>> Capacity(AppDbContext db, IConfiguration config, ICollection<int> userIds,
        DateTime fromMonday, int weekCount, DateTime today)
    {
        fromMonday = BudgetRules.Monday(fromMonday);
        var thisMonday = BudgetRules.Monday(today);
        var end = fromMonday.AddDays(7 * weekCount);
        var lines = ByProject(await Lines(db, today, userIds, config));
        var blocks = await db.TaskSchedules.AsNoTracking()
            .Where(b => userIds.Contains(b.UserId) && b.Start >= fromMonday && b.Start < end
                     && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed)
            .Join(db.Tasks.AsNoTracking(), b => b.TaskId, t => t.Id, (b, t) => new { b.UserId, b.Start, b.End, t.ProjectId, t.Source })
            .ToListAsync();
        var busy = await db.CalendarBusy.AsNoTracking().Where(b => userIds.Contains(b.UserId) && b.Start >= fromMonday && b.Start < end)
            .Select(b => new { b.UserId, b.Start, b.End }).ToListAsync();
        var available = await PlannerOps.AvailableByWeek(db, config, userIds, fromMonday, weekCount);

        var rows = new List<CapacityWeek>();
        foreach (var userId in userIds)
            for (var w = fromMonday; w < end; w = w.AddDays(7))
            {
                if (w < thisMonday) continue;   // the spread only looks forward
                var projects = lines.Where(l => l.UserId == userId).Select(l =>
                {
                    var asked = l.Plan.Weekly.GetValueOrDefault(w);
                    // This week: what's asked, or what's been booked if that's more
                    var hours = w == thisMonday ? Math.Max(asked, l.BookedThisWeek) : asked;
                    return new CapacityProject(l.ProjectId, l.Code, l.Name, BudgetRules.Round(hours));
                }).Where(p => p.Hours > 0).ToList();
                var counted = projects.Select(p => p.ProjectId).ToHashSet();
                var inWeek = blocks.Where(b => b.UserId == userId && b.Start >= w && b.Start < w.AddDays(7)).ToList();
                var other = inWeek.Where(b => b.Source != BudgetRules.Source && !(b.ProjectId != null && counted.Contains(b.ProjectId.Value))).ToList();
                var planned = other.Sum(b => PlannerRules.Hours(b.Start, b.End));
                var meetings = PlannerRules.MeetingHoursOutside(
                    busy.Where(b => b.UserId == userId && b.Start >= w && b.Start < w.AddDays(7)).Select(b => (b.Start, b.End)),
                    inWeek.Select(b => (b.Start, b.End)));
                var projectHours = projects.Sum(p => p.Hours);
                var avail = available.GetValueOrDefault((userId, w));
                var demand = BudgetRules.Round(projectHours + planned + meetings);
                if (demand == 0) continue;
                rows.Add(new CapacityWeek(userId, Ymd(w), projectHours, projects, BudgetRules.Round(planned), BudgetRules.Round(meetings),
                    BudgetRules.Round(avail), demand, BudgetRules.Over(demand, avail), BudgetRules.Round(Math.Max(0, demand - avail))));
            }
        return rows;
    }
}

public static partial class PlannerOps
{
    // Hours each person has in each week (working pattern less bank holidays and booked holidays),
    // the same as Week() gives, for several people and weeks in a handful of queries
    public static async Task<Dictionary<(int UserId, DateTime Monday), decimal>> AvailableByWeek(AppDbContext db, IConfiguration config,
        ICollection<int> userIds, DateTime fromMonday, int weekCount)
    {
        fromMonday = PlannerRules.Monday(fromMonday);
        var end = fromMonday.AddDays(7 * weekCount);
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).Select(u => new { u.UserId, u.WorkingPatternId }).ToListAsync();
        var patterns = await db.WorkingPatterns.AsNoTracking().Where(w => w.IsActive).ToListAsync();
        var fallback = patterns.FirstOrDefault(w => w.IsDefault);
        var bank = await db.BankHolidays.AsNoTracking().Where(b => b.HolidayDate >= fromMonday && b.HolidayDate < end).ToListAsync();
        var holidays = await db.HolidayRequests.AsNoTracking()
            .Where(h => userIds.Contains(h.UserId) && h.Status == "Booked" && h.StartDate < end && h.EndDate >= fromMonday).ToListAsync();
        var (start, close, lunchStart, lunchEnd) = (Time(config, "DayStart", "08:00"), Time(config, "DayEnd", "16:30"),
            Time(config, "LunchStart", "12:30"), Time(config, "LunchEnd", "13:00"));

        var result = new Dictionary<(int, DateTime), decimal>();
        foreach (var u in users)
        {
            var pattern = patterns.FirstOrDefault(p => p.WorkingPatternId == u.WorkingPatternId) ?? fallback;
            var workDays = Enumerable.Range(0, 7).Count(i => WorksOn(pattern, fromMonday.AddDays(i).DayOfWeek));
            var daily = workDays == 0 ? 0 : (pattern?.WeeklyHours ?? 37.5m) / workDays;
            for (var w = fromMonday; w < end; w = w.AddDays(7))
                result[(u.UserId, w)] = Enumerable.Range(0, 7).Select(i => w.AddDays(i)).Where(d => WorksOn(pattern, d.DayOfWeek)).Sum(d =>
                {
                    var hol = holidays.FirstOrDefault(h => h.UserId == u.UserId && h.StartDate.Date <= d && h.EndDate.Date >= d);
                    return PlannerRules.Day(d, start, close, lunchStart, lunchEnd, true, daily,
                        bank.FirstOrDefault(b => b.HolidayDate.Date == d)?.HolidayName, hol != null, hol?.IsHalfDay ?? false).AvailableHours;
                });
        }
        return result;
    }
}

// Timesheet changes (from any page, My Work, the planner or Claude) land here from
// AppDbContext.SaveChangesAsync; the service re-spreads those people's budgets a moment later.
// Every 15 minutes it also brings everyone up to date (new weeks, moved dates, new allocations).
public static class BudgetSyncQueue
{
    static readonly Channel<int> Weeks = Channel.CreateBounded<int>(new BoundedChannelOptions(5000) { FullMode = BoundedChannelFullMode.DropOldest });
    public static void TimesheetChanged(IEnumerable<int> timesheetWeekIds)
    {
        foreach (var id in timesheetWeekIds) Weeks.Writer.TryWrite(id);
    }
    // People whose budgets changed some other way (an estimate, moved dates): sent as -userId
    public static void PeopleChanged(IEnumerable<int> userIds)
    {
        foreach (var id in userIds) Weeks.Writer.TryWrite(-id);
    }
    // Everyone on a project (its team and phase members)
    public static async Task ProjectChanged(AppDbContext db, int projectId)
    {
        var ids = await db.ProjectAllocations.AsNoTracking().Where(a => a.ProjectId == projectId).Select(a => a.UserId)
            .Concat(db.ProjectPhaseMembers.AsNoTracking().Where(m => db.ProjectPhases.Any(ph => ph.ProjectPhaseId == m.ProjectPhaseId && ph.ProjectId == projectId)).Select(m => m.UserId))
            .Distinct().ToListAsync();
        PeopleChanged(ids);
    }
    public static ChannelReader<int> Reader => Weeks.Reader;
}

public sealed class BudgetSyncService(IServiceScopeFactory scopes, IConfiguration config, ILogger<BudgetSyncService> logger) : BackgroundService
{
    static readonly TimeSpan Every = TimeSpan.FromMinutes(15);

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!BudgetOps.TasksOn(config)) { logger.LogInformation("Weekly budget tasks are switched off (Budget:Tasks)"); return; }
        try { await Task.Delay(TimeSpan.FromSeconds(45), stop); } catch (OperationCanceledException) { return; }
        var nextFull = DateTime.UtcNow;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (DateTime.UtcNow >= nextFull)
                {
                    using var scope = scopes.CreateScope();
                    var changed = await BudgetOps.SyncAll(scope.ServiceProvider.GetRequiredService<AppDbContext>(),
                        scope.ServiceProvider.GetRequiredService<FeatureService>(), DateTime.Today, logger);
                    if (changed > 0) logger.LogInformation("Weekly budget tasks: {Count} added or updated", changed);
                    nextFull = DateTime.UtcNow + Every;
                }

                // Wait for timesheet changes (or the next full pass)
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(stop);
                var untilFull = nextFull - DateTime.UtcNow;
                wait.CancelAfter(untilFull > TimeSpan.Zero ? untilFull : TimeSpan.Zero);
                try { await BudgetSyncQueue.Reader.WaitToReadAsync(wait.Token); }
                catch (OperationCanceledException) when (!stop.IsCancellationRequested) { continue; }

                await Task.Delay(TimeSpan.FromSeconds(2), stop);   // let the saving request finish and gather a burst
                var weekIds = new HashSet<int>();
                while (BudgetSyncQueue.Reader.TryRead(out var id)) weekIds.Add(id);
                if (weekIds.Count == 0) continue;

                using var s = scopes.CreateScope();
                var db = s.ServiceProvider.GetRequiredService<AppDbContext>();
                var features = s.ServiceProvider.GetRequiredService<FeatureService>();
                var fromWeeks = weekIds.Where(i => i > 0).ToList();
                var userIds = (await db.TimesheetWeeks.AsNoTracking().Where(w => fromWeeks.Contains(w.TimesheetWeekId))
                    .Select(w => w.UserId).Distinct().ToListAsync(stop))
                    .Concat(weekIds.Where(i => i < 0).Select(i => -i)).Distinct().ToList();
                foreach (var id in userIds)
                    if (await features.IsEnabledAsync(id, FeatureKeys.MyTasks))
                        await BudgetOps.SyncUser(db, id, DateTime.Today, logger);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Weekly budget task sync failed; will retry");
                try { await Task.Delay(TimeSpan.FromMinutes(1), stop); } catch (OperationCanceledException) { return; }
            }
        }
    }
}
