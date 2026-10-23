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
    decimal Shortfall, decimal FreeMech, decimal FreeElec, decimal Tentative);

public sealed record MntBoardCard(int PlanId, int MachineId, string Machine, string MachineName, string Type, string Department, string? Group,
    int TaskId, string Task, decimal MechHours, decimal ElecHours, string PlannedDate, string PlannedWeek, string? DueDate, string Status,
    bool AtRisk, bool LabourShort, string? BlockedReason, string? RescheduleReason, string? DelayReason, string? CompletedDate,
    Dictionary<string, string> BlockedDays);

public sealed record MntBoard(string Week, string Monday, string Sunday, string Today, string FilterText,
    List<MntBoardDay> Days, List<MntBoardCard> Cards, List<MntBoardCard> Backlog, int PendingChanges);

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

        MntBoardCard Card(MntPlan p)
        {
            var m = w.Machines[p.MachineId];
            var t = w.Tasks[p.TaskId];
            // Days this job can't move to, and why (greyed while dragging)
            var blocked = new Dictionary<string, string>();
            if (p.IsOpen)
                foreach (var d in days)
                {
                    if (d < today) { blocked[MntDates.Ymd(d)] = "in the past"; continue; }
                    var check = w.RuleResolver.Check(m, d, p.PlanId);
                    if (!check.Ok) blocked[MntDates.Ymd(d)] = string.Join("; ", check.Reasons);
                }
            return new MntBoardCard(p.PlanId, m.MachineId, m.Code, m.Name, w.TypeName(m.MachineTypeId), w.DeptName(m.DepartmentId),
                m.MachineGroupId != null ? w.GroupName(m.MachineGroupId.Value) : null, t.TaskId, t.Name, t.MechHours, t.ElecHours,
                MntDates.Ymd(p.PlannedDate), p.PlannedWeek, p.DueDate.HasValue ? MntDates.Ymd(p.DueDate.Value) : null, p.Status,
                p.AtRisk, p.LabourShort, p.BlockedReason, p.RescheduleReason, p.DelayReasonCode != null ? MntCodes.DelayText(p.DelayReasonCode) : null,
                w.CompletedOn.TryGetValue(p.PlanId, out var c) ? MntDates.Ymd(c) : null, blocked);
        }

        var cards = w.Plans
            .Where(p => p.PlannedDate >= monday && p.PlannedDate <= sunday && (p.IsOpen || p.Status == "Done") && Shown(p))
            .OrderBy(p => p.PlannedDate).ThenBy(p => w.MachineCode(p.MachineId))
            .Select(Card).ToList();

        // Open jobs still sitting on a day before this week (missed / overdue)
        var backlog = monday <= today
            ? w.Plans.Where(p => p.IsOpen && p.PlannedDate < monday && Shown(p)).OrderBy(p => p.PlannedDate).Select(Card).ToList()
            : new List<MntBoardCard>();

        var dayRows = days.Select(d =>
        {
            var cap = w.Labour.Day(d, site);
            var (bm, be) = w.Bookings.Load(d, site);
            return new MntBoardDay(MntDates.Ymd(d), cap.Mech.Capacity, cap.Elec.Capacity, cap.Multi.Capacity, bm, be,
                cap.Shortfall(bm, be), cap.Free("Mech", bm, be), cap.Free("Elec", bm, be),
                cap.Mech.Tentative + cap.Elec.Tentative + cap.Multi.Tentative);
        }).ToList();

        var pending = await db.MntPlanChanges.CountAsync(c => c.Status == "Pending");
        return new MntBoard(MntDates.IsoWeek(monday), MntDates.Ymd(monday), MntDates.Ymd(sunday), MntDates.Ymd(today),
            f.Describe(w), dayRows, cards, backlog, pending);
    }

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
