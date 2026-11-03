using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — reported issues: a problem found on a machine that can wait for its next
// service ("gearbox noisy – change the bearing"), with the days, trade and people it needs. Anyone
// signed in can report one; managers, or whoever reported it, can change or remove it.
// Each open issue goes with the machine's next open job (PlanId). Its days and labour are added to
// that job (MntJobDays.Days), so the job may take more days, and it follows the job when it moves.
// Completing the job marks the issues ticked as fixed; the rest go on to the machine's next job.
// ============================================================

public static partial class MntEndpoints
{
    static readonly string[] IssueTrades = { "Mech", "Elec" };

    static bool CanEditIssue(MntReportedIssue i, ClaimsPrincipal user) =>
        MntAuth.IsManager(user) || (i.ReportedBy != null && i.ReportedBy == MntAuth.Name(user));

    static object IssueView(MntReportedIssue i, MntWorld w, ClaimsPrincipal user)
    {
        var plan = i.PlanId != null ? w.Plans.FirstOrDefault(p => p.PlanId == i.PlanId) : null;
        return new
        {
            i.IssueId, i.MachineId, machine = w.MachineCode(i.MachineId), i.Note, i.Days, i.Trade, i.People, i.Status,
            i.PlanId, planOpen = plan?.IsOpen == true,
            plannedDate = plan != null ? MntDates.Ymd(plan.PlannedDate) : null,
            task = plan != null && w.Tasks.TryGetValue(plan.TaskId, out var t) ? t.Name : null,
            i.ReportedBy, i.ReportedAt, i.ClosedBy, i.ClosedAt, i.ClosedNotes,
            canEdit = i.Status == "Open" && CanEditIssue(i, user)
        };
    }

    // Puts a machine's open issues on its next open job and fits that job's days to them; any other open
    // job on the machine goes back to its own days. Run inside MntPlanner.Exclusive. Returns where the
    // issues went, for the message.
    static async Task<string> SyncIssues(AppDbContext db, int machineId)
    {
        var today = DateTime.Today;
        var w = await MntWorld.Load(db, today, false, today.AddDays(-7), today.AddDays(120));
        if (!w.Machines.TryGetValue(machineId, out var m)) return "";
        var issues = await db.MntReportedIssues.Where(i => i.MachineId == machineId && i.Status == "Open").ToListAsync();
        var open = w.Plans.Where(p => p.IsOpen && p.MachineId == machineId).OrderBy(p => p.PlannedDate).ThenBy(p => p.PlanId).ToList();
        var next = open.FirstOrDefault();
        foreach (var i in issues.Where(i => i.PlanId != next?.PlanId)) i.PlanId = next?.PlanId;

        string? problem = null;
        foreach (var p in open)
        {
            var mine = ReferenceEquals(p, next) ? issues : new List<MntReportedIssue>();
            w.Bookings.Remove(p);
            p.Issues = mine;
            var at = MntSlots.At(w, m, w.Tasks[p.TaskId], p.PlannedDate, p.PlanId, mine);
            // Only a change in the number of days re-dates the job; otherwise its days stay as booked
            if (at.Dates.Count != MntJobDays.Dates(p).Count)
            {
                var tracked = await db.MntPlans.FirstAsync(x => x.PlanId == p.PlanId);
                tracked.ExtraDates = at.ExtraDates;
                tracked.ModifiedBy = "Reported issues";
                tracked.ModifiedAt = DateTime.UtcNow;
                if (ReferenceEquals(p, next) && at.LabourProblem != null) tracked.LabourShort = true;
                p.ExtraDates = at.ExtraDates;
            }
            w.Bookings.Add(p);
            if (ReferenceEquals(p, next)) problem = at.RuleProblem ?? at.LabourProblem;
        }
        await db.SaveChangesAsync();

        if (issues.Count == 0) return "";
        if (next == null) return $"It goes with {m.Code}'s next planned job.";
        var days = MntJobDays.Dates(next).Count;
        return $"It goes with {m.Code} {w.Tasks[next.TaskId].Name} on {MntDates.Short(next.PlannedDate)}" +
               (days > 1 ? $" ({days} days)" : "") + (problem != null ? $" – check: {problem}." : ".");
    }

    static async Task<IResult> SaveIssue(int? id, MntIssueSaveRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        var note = Clean(r.Note, 1000);
        if (note == null) return Bad("Say what the issue is.");
        var trade = IssueTrades.FirstOrDefault(t => t.Equals(r.Trade ?? "", StringComparison.OrdinalIgnoreCase));
        if (trade == null) return Bad("Choose Mech or Elec.");
        if (r.Days is < 1 or > 10) return Bad("Days needed must be 1 to 10.");
        if (r.People is < 1 or > 10) return Bad("People needed must be 1 to 10.");

        MntReportedIssue? row;
        if (id == null)
        {
            if (!await db.MntMachines.AnyAsync(m => m.MachineId == r.MachineId && m.Active)) return Bad("Choose the machine.");
            row = new MntReportedIssue { MachineId = r.MachineId, ReportedBy = MntAuth.Name(user) };
            db.MntReportedIssues.Add(row);
        }
        else
        {
            row = await db.MntReportedIssues.FindAsync(id.Value);
            if (row == null) return NotFound("Issue");
            if (row.Status != "Open") return Bad($"This issue is {row.Status.ToLower()} – it can't be changed.");
            if (!CanEditIssue(row, user)) return Results.Json(new { success = false, message = "Only a maintenance manager or whoever reported it can change this issue." }, statusCode: 403);
            row.ModifiedBy = MntAuth.Name(user);
            row.ModifiedAt = DateTime.UtcNow;
        }
        row.Note = note;
        row.Trade = trade;
        row.Days = r.Days;
        row.People = r.People;

        var machineId = row.MachineId;
        var where = await MntPlanner.Exclusive(async () =>
        {
            await db.SaveChangesAsync();
            return await SyncIssues(db, machineId);
        });
        return Results.Ok(new { success = true, message = $"{(id == null ? "Issue reported" : "Issue saved")}. {where}".Trim(), issueId = row.IssueId });
    }

    static void MapIssues(RouteGroupBuilder mnt)
    {
        // Open issues (all machines, or one); all=true adds those closed in the last 90 days
        mnt.MapGet("/issues", async (int? machineId, bool? all, ClaimsPrincipal user, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var since = DateTime.UtcNow.AddDays(-90);
            var rows = await db.MntReportedIssues.AsNoTracking()
                .Where(i => (machineId == null || i.MachineId == machineId)
                            && (i.Status == "Open" || (all == true && i.ClosedAt >= since)))
                .OrderBy(i => i.Status != "Open").ThenByDescending(i => i.ReportedAt)
                .ToListAsync();
            var w = await MntWorld.Load(db, today, false, today, today);
            return Results.Ok(rows.Select(i => IssueView(i, w, user)));
        });

        mnt.MapPost("/issues", (MntIssueSaveRequest r, ClaimsPrincipal user, AppDbContext db) => SaveIssue(null, r, user, db));
        mnt.MapPut("/issues/{id:int}", (int id, MntIssueSaveRequest r, ClaimsPrincipal user, AppDbContext db) => SaveIssue(id, r, user, db));

        // Fixed (e.g. sorted on a breakdown) or no longer needed: it stops adding to the plan
        mnt.MapPost("/issues/{id:int}/close", async (int id, MntIssueCloseRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var row = await db.MntReportedIssues.FindAsync(id);
            if (row == null) return NotFound("Issue");
            if (row.Status != "Open") return Bad($"This issue is already {row.Status.ToLower()}.");
            if (!CanEditIssue(row, user)) return Results.Json(new { success = false, message = "Only a maintenance manager or whoever reported it can close this issue." }, statusCode: 403);
            var status = r.Status is "Fixed" or "Cancelled" ? r.Status : null;
            if (status == null) return Bad("Choose fixed or not needed.");
            row.Status = status;
            row.ClosedBy = MntAuth.Name(user);
            row.ClosedAt = DateTime.UtcNow;
            row.ClosedNotes = Clean(r.Notes, 500);
            if (status == "Cancelled") row.PlanId = null;   // a fixed one keeps the job it was fixed with, if any
            await MntPlanner.Exclusive(async () =>
            {
                await db.SaveChangesAsync();
                return await SyncIssues(db, row.MachineId);
            });
            return Results.Ok(new { success = true, message = status == "Fixed" ? "Issue marked fixed." : "Issue removed – it's off the plan." });
        });
    }
}

public class MntIssueSaveRequest
{
    public int     MachineId { get; set; }
    public string? Note      { get; set; }
    public int     Days      { get; set; } = 1;
    public string? Trade     { get; set; }
    public int     People    { get; set; } = 1;
}

public class MntIssueCloseRequest { public string? Status { get; set; } public string? Notes { get; set; } }
