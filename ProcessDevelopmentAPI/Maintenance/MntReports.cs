using System.Globalization;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — plan board / weekly plan and schedule adherence data, shared by the
// JSON endpoints and the PDF reports.
//
// Adherence is measured against the week a job was FIRST planned in (PlannedWeek):
//   On time: completed by the end of that week (early counts as on time)
//   Late:    completed after it
//   Missed:  not completed and the week has ended
//   Open:    not completed, week not over yet (left out of the %)
// Adherence % = on time ÷ (on time + late + missed) — i.e. planned less cancelled, over weeks
// that have finished. Rescheduled rows are history; the job's latest row is what counts.
// ============================================================

public sealed record MntBoardDay(string Date, decimal CapMech, decimal CapElec, decimal CapMulti, decimal LoadMech, decimal LoadElec,
    decimal Shortfall, decimal FreeMech, decimal FreeElec, decimal Tentative, int Apprentices, bool Issued, List<MntShiftCover> Cover);

// Extra time on a day: overtime, contractor or cover hours added on the Labour page (they add to labour)
public sealed record MntExtraCard(string Date, string Type, string Trade, decimal Hours, string? Name);

// An issued (frozen) Saturday–Friday week touching the board
public sealed record MntIssuedView(string WeekStart, string WeekEnd, string? IssuedBy, DateTime IssuedAt);

// One card per day of a job: Day 0..DayCount-1 (DayName e.g. "Oven"), with that day's hours.
// PlannedDate is the card's day; StartDate the job's first day (what a move changes).
public sealed record MntBoardCard(int PlanId, int MachineId, string Machine, string MachineName, string Type, string Department, string? Group,
    int TaskId, string Task, decimal MechHours, decimal ElecHours, string PlannedDate, string PlannedWeek, string? DueDate, string Status,
    bool AtRisk, bool LabourShort, string? BlockedReason, string? RescheduleReason, string? DelayReason, string? CompletedDate,
    Dictionary<string, string> BlockedDays, int Day, int DayCount, string? DayName, string StartDate, List<MntIssueBrief> Issues);

// A reported issue going with a job, as the board, PDFs and Complete screen show it
public sealed record MntIssueBrief(int IssueId, string Note, int Days, string Trade, int People, string? ReportedBy)
{
    public static MntIssueBrief Of(MntReportedIssue i) => new(i.IssueId, i.Note, i.Days, i.Trade, i.People, i.ReportedBy);

    // e.g. "1 day, Elec ×2"
    public string Need => $"{Days} day{(Days == 1 ? "" : "s")}, {Trade}{(People > 1 ? $" ×{People}" : "")}";
}

// A one-off job on one day of the board
public sealed record MntOneOffCard(int JobId, string Title, string Category, int? MachineId, string? Machine, string Date,
    string StartDate, string EndDate, decimal MechHours, decimal ElecHours, string? Notes, string Status, string? Contractor);

public sealed record MntBoard(string Week, string Monday, string Sunday, string Today, string FilterText,
    List<MntBoardDay> Days, List<MntBoardCard> Cards, List<MntBoardCard> Backlog, int PendingChanges, List<MntOneOffCard> OneOffs,
    List<MntIssuedView> Issued, List<MntExtraCard> Extras);

// The Engineering weekly maintenance plan (Saturday to Friday): each day's PM Maintenance entries
// (planned jobs, one line per day of a job, then one-off PM jobs) and Planned Work entries
public sealed record MntWeekGrid(string Saturday, string Friday, int WeekNo, string IssuedBy, DateTime IssuedAt, string FilterText,
    List<string> Days, List<List<string>> Pm, List<List<string>> Planned, bool Issued = true);

public sealed record MntAdhRow(int PlanId, string Machine, string Type, string Task, string PlannedWeek, string PlannedDate,
    string? CompletedDate, string Outcome, string? ReasonCode, string Reason, string? Notes, bool Mech, bool Elec);

public sealed record MntAdhGroup(string Key, int Planned, int OnTime, int Late, int Missed, int Open, decimal? AdherencePct);

public sealed record MntAdhWeek(string Week, string Monday, int Planned, int OnTime, int Late, int Missed, int Open,
    decimal? AdherencePct, decimal Rostered, decimal Absent, decimal? LabourAvailabilityPct);

public sealed record MntAdherence(string From, string To, string FilterText, MntAdhGroup Headline, int Cancelled,
    List<MntAdhWeek> ByWeek, List<MntAdhGroup> ByTrade, List<MntAdhGroup> ByType, List<MntAdhGroup> ByMachine,
    List<MntAdhGroup> ByReason, List<MntAdhRow> LateMissed);

public static class MntReports
{
    public static async Task<MntBoard> Board(AppDbContext db, DateTime monday, MntFilter f)
    {
        var today = DateTime.Today;
        var sunday = monday.AddDays(6);
        var w = await MntWorld.Load(db, today, false, monday, sunday, planHistoryFrom: monday.AddDays(-60));
        var site = string.IsNullOrWhiteSpace(f.Site) ? null : f.Site;
        var days = MntDates.Range(monday, sunday).ToList();

        bool Shown(MntPlan p) => w.Machines.TryGetValue(p.MachineId, out var m) && f.Machine(m)
                                 && w.Tasks.TryGetValue(p.TaskId, out var t) && f.Task(t);

        // A card for day i of a job (on its date). The first day's card carries the days the job can't
        // be moved to start on, and why (greyed while dragging); later days move with it.
        MntBoardCard Card(MntPlan p, int i)
        {
            var m = w.Machines[p.MachineId];
            var t = w.Tasks[p.TaskId];
            var dates = MntJobDays.Dates(p);
            var day = MntJobDays.Day(t, i, p.Issues);
            var blocked = new Dictionary<string, string>();
            if (p.IsOpen && i == 0)
                foreach (var d in days)
                {
                    if (d < today) { blocked[MntDates.Ymd(d)] = "in the past"; continue; }
                    var at = MntSlots.At(w, m, t, d, p.PlanId, p.Issues);
                    if (at.RuleProblem != null) blocked[MntDates.Ymd(d)] = at.RuleProblem;
                }
            return new MntBoardCard(p.PlanId, m.MachineId, m.Code, m.Name, w.TypeName(m.MachineTypeId), w.DeptName(m.DepartmentId),
                m.MachineGroupId != null ? w.GroupName(m.MachineGroupId.Value) : null, t.TaskId, t.Name, day.MechHours, day.ElecHours,
                MntDates.Ymd(dates[Math.Min(i, dates.Count - 1)]), p.PlannedWeek, p.DueDate.HasValue ? MntDates.Ymd(p.DueDate.Value) : null, p.Status,
                p.AtRisk, p.LabourShort, p.BlockedReason, p.RescheduleReason, p.DelayReasonCode != null ? MntCodes.DelayText(p.DelayReasonCode) : null,
                w.CompletedOn.TryGetValue(p.PlanId, out var c) ? MntDates.Ymd(c) : null, blocked,
                i, dates.Count, dates.Count > 1 ? MntJobDays.DayLabel(t, i, p.Issues) : null, MntDates.Ymd(p.PlannedDate),
                p.Issues.Select(MntIssueBrief.Of).ToList());
        }

        // Every day of every job that falls in this week
        IEnumerable<MntBoardCard> DayCards(MntPlan p, DateTime from, DateTime to) =>
            MntJobDays.Dates(p).Select((d, i) => (d, i)).Where(x => x.d >= from && x.d <= to).Select(x => Card(p, x.i));

        var cards = w.Plans
            .Where(p => (p.IsOpen || p.Status == "Done") && Shown(p))
            .SelectMany(p => DayCards(p, monday, sunday))
            .OrderBy(c => c.PlannedDate).ThenBy(c => c.Machine)
            .ToList();

        // Open jobs still sitting on a day before this week (missed / overdue): their first day
        var backlog = monday <= today
            ? w.Plans.Where(p => p.IsOpen && p.PlannedDate < monday && Shown(p)).OrderBy(p => p.PlannedDate).Select(p => Card(p, 0)).ToList()
            : new List<MntBoardCard>();

        var oneOffs = OneOffCards(w, monday, sunday);

        var dayRows = days.Select(d =>
        {
            var cap = w.Labour.Day(d, site);
            var (bm, be) = w.Bookings.Load(d, site);
            return new MntBoardDay(MntDates.Ymd(d), cap.Mech.Capacity, cap.Elec.Capacity, cap.Multi.Capacity, bm, be,
                cap.Shortfall(bm, be), cap.Free("Mech", bm, be), cap.Free("Elec", bm, be),
                cap.Mech.Tentative + cap.Elec.Tentative + cap.Multi.Tentative, cap.Apprentices, w.IsFrozen(d), cap.Cover());
        }).ToList();

        // The Board's Monday–Sunday touches two Saturday–Friday weeks
        var issued = new[] { Saturday(monday), Saturday(sunday) }.Distinct()
            .Where(s => w.Issued.ContainsKey(s))
            .Select(s => new MntIssuedView(MntDates.Ymd(s), MntDates.Ymd(s.AddDays(6)), w.Issued[s].IssuedBy, w.Issued[s].IssuedAt))
            .ToList();

        // Overtime / contractor / cover time on each day (for the site in the filter)
        var names = w.Labour.People.ToDictionary(p => p.PersonId, p => p.Name);
        var personSite = w.Labour.People.ToDictionary(p => p.PersonId, p => p.Site);
        var extras = w.Labour.Additions
            .Where(a => a.Date >= monday && a.Date <= sunday && a.Hours > 0
                        && MntLabour.SameSite(a.Site ?? (a.PersonId != null ? personSite.GetValueOrDefault(a.PersonId.Value) : null), site))
            .OrderBy(a => a.Date).ThenBy(a => a.AdditionType)
            .Select(a => new MntExtraCard(MntDates.Ymd(a.Date), a.AdditionType, a.Trade, a.Hours,
                a.Name ?? (a.PersonId != null ? names.GetValueOrDefault(a.PersonId.Value) : null)))
            .ToList();

        var pending = await db.MntPlanChanges.CountAsync(c => c.Status == "Pending");
        return new MntBoard(MntDates.IsoWeek(monday), MntDates.Ymd(monday), MntDates.Ymd(sunday), MntDates.Ymd(today),
            f.Describe(w), dayRows, cards, backlog, pending, oneOffs, issued, extras);
    }

    // Saturday on or before a date (the Engineering week runs Saturday to Friday)
    public static DateTime Saturday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 1) % 7));

    public static async Task<MntWeekGrid> WeekGrid(AppDbContext db, DateTime saturday, MntFilter f, string issuedBy)
    {
        var friday = saturday.AddDays(6);
        var w = await MntWorld.Load(db, DateTime.Today, false, saturday, friday, planHistoryFrom: saturday.AddDays(-60));
        var days = MntDates.Range(saturday, friday).ToList();
        var pm = days.Select(_ => new List<string>()).ToList();
        var planned = days.Select(_ => new List<string>()).ToList();

        // "H23" for the standard service, "H23 Gearbox oil" for another task, "PC5 Oven Maintenance" for a day of a multi-day one;
        // its first day says how many reported issues go with it ("H23 + 2 issues")
        string Text(MntPlan p, int i)
        {
            var m = w.Machines[p.MachineId];
            var t = w.Tasks[p.TaskId];
            var text = MntJobDays.Dates(p).Count > 1 ? $"{m.Code} {MntJobDays.DayLabel(t, i, p.Issues)} {t.Name}"
                     : t.Name.Equals("Maintenance", StringComparison.OrdinalIgnoreCase) ? m.Code : $"{m.Code} {t.Name}";
            return i == 0 && p.IsOpen && p.Issues.Count > 0 ? $"{text} + {p.Issues.Count} issue{(p.Issues.Count == 1 ? "" : "s")}" : text;
        }

        foreach (var p in w.Plans.Where(p => (p.IsOpen || p.Status == "Done")
                                             && w.Machines.TryGetValue(p.MachineId, out var m) && f.Machine(m)
                                             && w.Tasks.TryGetValue(p.TaskId, out var t) && f.Task(t))
                                 .OrderBy(p => w.MachineCode(p.MachineId)))
        {
            var dates = MntJobDays.Dates(p);
            for (var i = 0; i < dates.Count; i++)
                if (dates[i] >= saturday && dates[i] <= friday) pm[(dates[i] - saturday).Days].Add(Text(p, i));
        }

        foreach (var j in w.OneOffs.Where(j => j.MachineId == null || (w.Machines.TryGetValue(j.MachineId.Value, out var m) && f.Machine(m)))
                                   .OrderBy(j => j.Title))
            foreach (var d in MntJobDays.Dates(j).Where(d => d >= saturday && d <= friday))
                (j.Category == "Planned" ? planned : pm)[(d - saturday).Days].Add(
                    j.Contractor != null && !j.Title.Contains(j.Contractor, StringComparison.OrdinalIgnoreCase) ? $"{j.Title} ({j.Contractor})" : j.Title);

        // Issued: who issued it and when; otherwise a draft by whoever downloads it
        var issued = w.Issued.TryGetValue(saturday, out var iw) ? iw : null;
        return new MntWeekGrid(MntDates.Ymd(saturday), MntDates.Ymd(friday), ISOWeek.GetWeekOfYear(saturday.AddDays(2)),
            issued?.IssuedBy ?? issuedBy, issued != null ? DateTime.SpecifyKind(issued.IssuedAt, DateTimeKind.Utc).ToLocalTime() : DateTime.Now,
            f.Describe(w), days.Select(MntDates.Ymd).ToList(), pm, planned, issued != null);
    }

    // One-off jobs (not cancelled) as one card per day between from and to
    static List<MntOneOffCard> OneOffCards(MntWorld w, DateTime from, DateTime to) =>
        w.OneOffs
            .SelectMany(j => MntJobDays.Dates(j).Where(d => d >= from && d <= to).Select(d => new MntOneOffCard(
                j.JobId, j.Title, j.Category, j.MachineId, j.MachineId != null ? w.MachineCode(j.MachineId.Value) : null, MntDates.Ymd(d),
                MntDates.Ymd(j.StartDate), MntDates.Ymd(j.EndDate), j.MechHours, j.ElecHours, j.Notes, j.Status, j.Contractor)))
            .OrderBy(c => c.Date).ThenBy(c => c.Category).ThenBy(c => c.Title)
            .ToList();

    public static async Task<MntAdherence> Adherence(AppDbContext db, DateTime from, DateTime to, MntFilter f)
    {
        var today = DateTime.Today;
        var fromW = MntDates.IsoWeek(from);
        var toW = MntDates.IsoWeek(to);
        var firstMonday = MntDates.WeekMonday(fromW)!.Value;
        var lastSunday = MntDates.WeekSunday(toW);

        var w = await MntWorld.Load(db, today, false, firstMonday, lastSunday, planHistoryFrom: today);
        var plans = await db.MntPlans.AsNoTracking()
            .Where(p => string.Compare(p.PlannedWeek, fromW) >= 0 && string.Compare(p.PlannedWeek, toW) <= 0 && p.Status != "Rescheduled")
            .ToListAsync();
        plans = plans.Where(p => w.Machines.TryGetValue(p.MachineId, out var m) && f.Machine(m)
                                 && w.Tasks.TryGetValue(p.TaskId, out var t) && f.Task(t)).ToList();
        var ids = plans.Select(p => p.PlanId).ToList();
        var completions = await db.MntCompletions.AsNoTracking().Where(c => ids.Contains(c.PlanId)).ToDictionaryAsync(c => c.PlanId);

        var rows = new List<MntAdhRow>();
        var cancelled = 0;
        foreach (var p in plans)
        {
            if (p.Status == "Cancelled") { cancelled++; continue; }
            var m = w.Machines[p.MachineId];
            var t = w.Tasks[p.TaskId];
            var weekEnd = MntDates.WeekSunday(p.PlannedWeek);
            completions.TryGetValue(p.PlanId, out var c);
            var outcome = p.Status == "Done" && c != null
                ? (c.CompletedDate <= weekEnd ? "OnTime" : "Late")
                : (weekEnd < today ? "Missed" : "Open");
            var code = outcome is "Late" or "Missed" ? p.DelayReasonCode ?? (p.LabourShort ? "LabourAbsence" : null) : null;
            rows.Add(new MntAdhRow(p.PlanId, m.Code, w.TypeName(m.MachineTypeId), t.Name, p.PlannedWeek, MntDates.Ymd(p.PlannedDate),
                c != null ? MntDates.Ymd(c.CompletedDate) : null, outcome, code,
                code != null ? MntCodes.DelayText(code) : (outcome is "Late" or "Missed" ? "No reason given" : ""),
                p.DelayNotes, t.MechHours > 0, t.ElecHours > 0));
        }

        static MntAdhGroup Group(string key, IEnumerable<MntAdhRow> rs)
        {
            var list = rs.ToList();
            int on = list.Count(r => r.Outcome == "OnTime"), late = list.Count(r => r.Outcome == "Late"),
                missed = list.Count(r => r.Outcome == "Missed"), open = list.Count(r => r.Outcome == "Open");
            var closed = on + late + missed;
            return new MntAdhGroup(key, list.Count, on, late, missed, open, closed == 0 ? null : Math.Round(on * 100m / closed, 1));
        }

        // Labour availability by week: (rostered − absence) ÷ rostered, for the filtered people
        var site = string.IsNullOrWhiteSpace(f.Site) ? null : f.Site;
        var weeks = new List<MntAdhWeek>();
        for (var mon = firstMonday; mon <= lastSunday; mon = mon.AddDays(7))
        {
            var key = MntDates.IsoWeek(mon);
            decimal rostered = 0, absent = 0;
            foreach (var d in MntDates.Range(mon, mon.AddDays(6)))
            {
                var cap = w.Labour.Day(d, site, f.Person);
                rostered += cap.Mech.Rostered + cap.Elec.Rostered + cap.Multi.Rostered;
                absent   += cap.Mech.Absent + cap.Elec.Absent + cap.Multi.Absent;
            }
            var g = Group(key, rows.Where(r => r.PlannedWeek == key));
            weeks.Add(new MntAdhWeek(key, MntDates.Ymd(mon), g.Planned, g.OnTime, g.Late, g.Missed, g.Open, g.AdherencePct,
                rostered, absent, rostered == 0 ? null : Math.Round((rostered - absent) * 100m / rostered, 1)));
        }

        var lateMissed = rows.Where(r => r.Outcome is "Late" or "Missed")
            .OrderBy(r => r.PlannedWeek).ThenBy(r => r.PlannedDate).ThenBy(r => r.Machine).ToList();

        return new MntAdherence(MntDates.Ymd(firstMonday), MntDates.Ymd(lastSunday), f.Describe(w), Group("All", rows), cancelled, weeks,
            new List<MntAdhGroup> { Group("Mech", rows.Where(r => r.Mech)), Group("Elec", rows.Where(r => r.Elec)) },
            rows.GroupBy(r => r.Type).OrderBy(g => g.Key).Select(g => Group(g.Key, g)).ToList(),
            rows.GroupBy(r => r.Machine).OrderBy(g => g.Key).Select(g => Group(g.Key, g)).ToList(),
            lateMissed.GroupBy(r => r.Reason).OrderByDescending(g => g.Count()).Select(g => Group(g.Key, g)).ToList(),
            lateMissed);
    }
}

public static partial class MntEndpoints
{
    static void MapReports(RouteGroupBuilder mnt)
    {
        mnt.MapGet("/reports/plan.pdf", async (string? week, [AsParameters] MntFilter f, AppDbContext db) =>
        {
            var monday = MntDates.WeekMonday(week) ?? MntDates.Monday(DateTime.Today);
            var board = await MntReports.Board(db, monday, f);
            return Results.File(MntPdf.WeeklyPlan(board), "application/pdf", $"Maintenance_Plan_{board.Week}.pdf");
        });

        // The Engineering weekly maintenance plan, Saturday to Friday (start = any day in the week)
        mnt.MapGet("/reports/week.pdf", async (DateTime? start, [AsParameters] MntFilter f, ClaimsPrincipal user, AppDbContext db) =>
        {
            var saturday = MntReports.Saturday(start ?? DateTime.Today);
            var grid = await MntReports.WeekGrid(db, saturday, f, MntAuth.Name(user));
            return Results.File(MntPdf.WeekGrid(grid), "application/pdf", $"Weekly_Maintenance_Plan_Wk{grid.WeekNo}_{saturday:yyyyMMdd}.pdf");
        });

        mnt.MapGet("/reports/adherence", async (DateTime? from, DateTime? to, [AsParameters] MntFilter f, AppDbContext db) =>
        {
            var (dFrom, dTo, error) = AdherenceRange(from, to);
            return error ?? Results.Ok(await MntReports.Adherence(db, dFrom, dTo, f));
        });

        mnt.MapGet("/reports/adherence.pdf", async (DateTime? from, DateTime? to, [AsParameters] MntFilter f, AppDbContext db) =>
        {
            var (dFrom, dTo, error) = AdherenceRange(from, to);
            if (error != null) return error;
            var data = await MntReports.Adherence(db, dFrom, dTo, f);
            return Results.File(MntPdf.Adherence(data), "application/pdf",
                $"Schedule_Adherence_{dFrom:yyyyMMdd}_{dTo:yyyyMMdd}.pdf");
        });
    }

    // Default: the last 12 weeks to the end of this week
    static (DateTime From, DateTime To, IResult? Error) AdherenceRange(DateTime? from, DateTime? to)
    {
        var today = DateTime.Today;
        var dTo = (to ?? MntDates.Monday(today).AddDays(6)).Date;
        var dFrom = (from ?? MntDates.Monday(today).AddDays(-77)).Date;
        if (dTo < dFrom) return (dFrom, dTo, Bad("The to date must be on or after the from date."));
        if ((dTo - dFrom).TotalDays > 731) return (dFrom, dTo, Bad("Choose a range of two years or less."));
        return (dFrom, dTo, null);
    }
}
