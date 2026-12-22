using System.Globalization;
using Microsoft.EntityFrameworkCore;

// ============================================================
// The extra facts for Copilot, each only when it's ticked (/api/my-work/facts?include=...):
//   timesheets  hours by what they were spent on, this period and the one before, and the entries' notes
//   projects    hours against budget, forecast, phases and what issued meetings decided
//               (not a manager: your own hours on the project, and decisions from meetings you were in)
//   costs       budget, spend to date and spend this period, from the cost ledger. Managers only
//   team        each person's booked hours and their next weeks' planned work against their hours. Managers only
// Hourly rates, pay and the reasons for leave are never included.
// ============================================================

public static class CopilotFacts
{
    const int Weeks = 8, MaxNotes = 200;
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    static decimal Round(decimal d) => decimal.Round(d, 2);
    static string? Text(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    // who: whose timesheet. onlyThese: the projects were picked, so hours and people are limited to them.
    // end is the day after the period. Names: everyone named, for the page to turn into initials.
    public static async Task<(object Facts, List<string> Names)> Build(AppDbContext db, IConfiguration config, HashSet<string> sections, int who, bool manager,
        List<Project> projects, bool onlyThese, bool wholeDepartment, bool oneProject, bool onePerson, bool meetingsOn, DateTime start, DateTime end, DateTime today)
    {
        var ids = projects.Select(p => p.ProjectId).ToList();
        var people = await db.Users.AsNoTracking().ToDictionaryAsync(u => u.UserId, u => (u.FullName, u.IsActive));
        var named = new HashSet<int>();
        string Name(int id) { named.Add(id); return people.TryGetValue(id, out var u) ? u.FullName : "Someone"; }

        object? timesheets = null, detail = null, costs = null, team = null;

        if (sections.Contains(CopilotRules.Timesheets))
        {
            var before = CopilotRules.Before(start, end);
            var everyone = oneProject && manager;   // one project: who has booked to it
            var rows = await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= before && e.EntryDate < end && (!onlyThese || (e.ProjectId != null && ids.Contains(e.ProjectId.Value))))
                .Join(db.TimesheetWeeks.AsNoTracking().Where(w => everyone || w.UserId == who), e => e.TimesheetWeekId, w => w.TimesheetWeekId,
                    (e, w) => new { w.UserId, e.EntryDate, e.WorkType, e.ProjectId, e.DepartmentId, e.Hours, e.Notes }).ToListAsync();
            var used = rows.Where(r => r.ProjectId != null).Select(r => r.ProjectId!.Value).Distinct().ToList();
            var projectNames = await db.Projects.AsNoTracking().Where(p => used.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
            var departments = await db.Departments.AsNoTracking().ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName);
            string What(int? project, int? department, string type) =>
                project != null ? projectNames.GetValueOrDefault(project.Value, "Unknown project")
                : type == "DepartmentSupport" ? "Department support" + (department != null && departments.TryGetValue(department.Value, out var d) ? $": {d}" : "") : type;
            var now = rows.Where(r => r.EntryDate >= start).ToList();
            var earlier = rows.Where(r => r.EntryDate < start).ToList();
            var was = earlier.GroupBy(r => What(r.ProjectId, r.DepartmentId, r.WorkType)).ToDictionary(g => g.Key, g => g.Sum(r => r.Hours));
            var is_ = now.GroupBy(r => What(r.ProjectId, r.DepartmentId, r.WorkType)).ToDictionary(g => g.Key, g => g.Sum(r => r.Hours));
            var notes = now.Where(r => Text(r.Notes) != null).OrderBy(r => r.EntryDate).ToList();
            timesheets = new
            {
                everyone, before = Ymd(before), beforeTo = Ymd(start.AddDays(-1)),
                total = Round(now.Sum(r => r.Hours)), totalBefore = Round(earlier.Sum(r => r.Hours)),
                lines = is_.Keys.Union(was.Keys).Select(k => new { what = k, hours = Round(is_.GetValueOrDefault(k)), before = Round(was.GetValueOrDefault(k)) })
                    .OrderByDescending(x => x.hours).ThenBy(x => x.what),
                people = everyone ? now.GroupBy(r => r.UserId).Select(g => new { person = Name(g.Key), hours = Round(g.Sum(r => r.Hours)) }).OrderByDescending(x => x.hours) : null,
                notes = notes.TakeLast(MaxNotes).Select(r => new { date = Ymd(r.EntryDate), person = everyone ? Name(r.UserId) : null, what = What(r.ProjectId, r.DepartmentId, r.WorkType), hours = Round(r.Hours), text = Text(r.Notes) }),
                notesLeftOut = Math.Max(0, notes.Count - MaxNotes)
            };
        }

        if (sections.Contains(CopilotRules.Projects))
        {
            var booked = await db.TimesheetEntries.AsNoTracking().Where(e => e.ProjectId != null && ids.Contains(e.ProjectId.Value))
                .Join(db.TimesheetWeeks.AsNoTracking().Where(w => manager || w.UserId == who), e => e.TimesheetWeekId, w => w.TimesheetWeekId,
                    (e, w) => new { ProjectId = e.ProjectId!.Value, e.TaskId, e.Hours }).ToListAsync();
            var given = manager ? [] : (await db.ProjectAllocations.AsNoTracking().Where(a => a.UserId == who && ids.Contains(a.ProjectId)).ToListAsync())
                .GroupBy(a => a.ProjectId).ToDictionary(g => g.Key, g => g.Sum(a => a.AllocatedHours));
            var byTask = booked.Where(e => e.TaskId != null).GroupBy(e => e.TaskId!.Value).ToDictionary(g => g.Key, g => g.Sum(e => e.Hours));
            // Hours left on open tasks, as on the Projects page
            var left = (await db.Tasks.AsNoTracking().Where(t => (manager || t.AssigneeId == who) && t.ProjectId != null && ids.Contains(t.ProjectId.Value) && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                    .Select(t => new { t.Id, ProjectId = t.ProjectId!.Value, t.EstHours, t.RemainingHours }).ToListAsync())
                .GroupBy(t => t.ProjectId).ToDictionary(g => g.Key, g => g.Sum(t => t.RemainingHours ?? EstimateRules.DefaultRemaining(t.EstHours, byTask.GetValueOrDefault(t.Id)) ?? 0));
            var phases = await db.ProjectPhases.AsNoTracking().Where(p => ids.Contains(p.ProjectId)).ToListAsync();
            var decisions = !meetingsOn ? [] : await db.Meetings.AsNoTracking()
                .Where(m => m.ProjectId != null && ids.Contains(m.ProjectId.Value) && m.IssuedAt != null && (manager || m.CreatedById == who || db.MeetingAttendees.Any(a => a.MeetingId == m.Id && a.UserId == who)) && m.MeetingDate >= start && m.MeetingDate < end)
                .Join(db.MeetingDecisions, m => m.Id, d => d.MeetingId, (m, d) => new { ProjectId = m.ProjectId!.Value, m.MeetingDate, d.SortOrder, d.Text }).ToListAsync();
            detail = projects.Select(p =>
            {
                var done = booked.Where(e => e.ProjectId == p.ProjectId).Sum(e => e.Hours);
                return new
                {
                    p.ProjectId, start = p.StartDate != null ? Ymd(p.StartDate.Value) : null, target = p.TargetEndDate != null ? Ymd(p.TargetEndDate.Value) : null,
                    mine = !manager, budgetHours = manager ? p.BudgetHours : given.TryGetValue(p.ProjectId, out var planned) ? planned : null, bookedHours = Round(done), hoursLeft = Round(left.GetValueOrDefault(p.ProjectId)), forecastHours = Round(done + left.GetValueOrDefault(p.ProjectId)),
                    phases = phases.Where(f => f.ProjectId == p.ProjectId).OrderBy(f => f.SortOrder).ThenBy(f => f.StartDate)
                        .Select(f => new { name = f.PhaseName, start = Ymd(f.StartDate), end = Ymd(f.EndDate) }),
                    decisions = decisions.Where(d => d.ProjectId == p.ProjectId).OrderBy(d => d.MeetingDate).ThenBy(d => d.SortOrder).Select(d => new { date = Ymd(d.MeetingDate), d.Text })
                };
            }).ToList();
        }

        if (sections.Contains(CopilotRules.Costs) && manager)
        {
            var orders = projects.SelectMany(p => ProjectOrders.Parse(p.InternalOrderNumber)).Any();
            var ledger = await db.CostReports.AsNoTracking()
                .Where(c => (c.ProjectId != null && ids.Contains(c.ProjectId.Value)) || (orders && c.InternalAccountNumber != null) || (wholeDepartment && c.RequisitionDate >= start && c.RequisitionDate < end)).ToListAsync();
            bool InPeriod(CostReport c) => c.RequisitionDate >= start && c.RequisitionDate < end;
            static object Spend(ICollection<CostReport> lines) => new
            {
                total = Round(lines.Sum(c => c.Amount)), capex = Round(lines.Where(c => c.CostType == "CAPEX").Sum(c => c.Amount)), opex = Round(lines.Where(c => c.CostType == "OPEX").Sum(c => c.Amount)), lines = lines.Count,
                suppliers = lines.Where(c => Text(c.SupplierName) != null).GroupBy(c => c.SupplierName!.Trim(), StringComparer.OrdinalIgnoreCase)
                    .Select(g => new { name = g.Key, amount = Round(g.Sum(c => c.Amount)) }).OrderByDescending(s => s.amount).Take(5).ToList()
            };
            var onProjects = new HashSet<int>();
            var perProject = projects.Select(p =>
            {
                var lines = ProjectSpend.Lines(p, ledger).ToList();
                onProjects.UnionWith(lines.Select(c => c.CostReportId));
                return new { p.ProjectId, budget = p.BudgetCost, spent = Round(lines.Sum(c => c.Amount)), period = Spend(lines.Where(InPeriod).ToList()) };
            }).ToList();
            costs = new { projects = perProject, elsewhere = wholeDepartment ? Spend(ledger.Where(c => InPeriod(c) && !onProjects.Contains(c.CostReportId)).ToList()) : null };
        }

        if (sections.Contains(CopilotRules.Team) && manager)
        {
            var monday = BudgetRules.Monday(today);
            List<int> team_;
            if (onePerson) team_ = [who];
            else
            {
                var groups = await db.DepartmentHolidayCaps.AsNoTracking().Where(c => c.IsActive && c.HolidayGroupName == "Process Development").Select(c => c.DepartmentHolidayCapId).ToListAsync();
                team_ = await db.HolidayGroupUsers.AsNoTracking().Where(g => g.IsActive && groups.Contains(g.DepartmentHolidayCapId)).Select(g => g.UserId).ToListAsync();
                var allocated = await db.ProjectAllocations.AsNoTracking().Where(a => ids.Contains(a.ProjectId)).Select(a => a.UserId).ToListAsync();
                team_ = (onlyThese ? allocated : team_.Concat(allocated)).Distinct().Where(id => people.TryGetValue(id, out var u) && u.IsActive).ToList();
            }
            var booked = await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= start && e.EntryDate < end)
                .Join(db.TimesheetWeeks.AsNoTracking().Where(w => team_.Contains(w.UserId)), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { w.UserId, e.ProjectId, e.Hours }).ToListAsync();
            var plan = await BudgetOps.Capacity(db, config, team_, monday, Weeks, today);
            var available = await PlannerOps.AvailableByWeek(db, config, team_, monday, Weeks);
            team = team_.Select(id =>
            {
                var mine = plan.Where(w => w.PersonId == id).ToDictionary(w => w.WeekStart);
                return new
                {
                    person = Name(id), booked = Round(booked.Where(b => b.UserId == id).Sum(b => b.Hours)), onProjects = Round(booked.Where(b => b.UserId == id && b.ProjectId != null).Sum(b => b.Hours)),
                    weeks = Enumerable.Range(0, Weeks).Select(i => monday.AddDays(7 * i)).Select(w => new
                    {
                        week = Ymd(w), planned = Round(mine.GetValueOrDefault(Ymd(w))?.DemandHours ?? 0), available = Round(available.GetValueOrDefault((id, w))), over = mine.GetValueOrDefault(Ymd(w))?.Over ?? false
                    }),
                    work = mine.Values.SelectMany(w => w.Projects).GroupBy(p => p.Name).Select(g => new { name = g.Key, hours = Round(g.Sum(p => p.Hours)) }).OrderByDescending(p => p.hours)
                };
            }).OrderBy(t => t.person).ToList();
        }

        return (new { timesheets, projects = detail, costs, team }, named.Where(people.ContainsKey).Select(id => people[id].FullName).ToList());
    }
}
