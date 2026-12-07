using System.Globalization;
using System.Security.Claims;
using System.Text;
using Microsoft.EntityFrameworkCore;

// ============================================================
// WEEK PLANNER, part 2 — the operations shared by the Week page and Claude (answering missed
// blocks, accepting a plan, moving several blocks), meetings as busy time (imported from an
// Outlook .ics export, sent by Claude from a screenshot, or blocked out by hand), and the
// read-only Outlook calendar feed (/cal/{key}.ics) plus the one-off week download.
// ============================================================

public record PlannerBusyInput(DateTime Start, DateTime End, string? Label);

public static partial class PlannerOps
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    public const int FeedWeeksBack = 4, FeedWeeksAhead = 8;
    public static string When(DateTime start, DateTime end) => $"{start.ToString("ddd d MMM HH:mm", Uk)}–{end:HH:mm}";

    // ── Missed blocks ────────────────────────────────────────────────────────
    // did: log the block's hours (or those given); partly: log some, with what's left; didnt: the
    // time goes back to the list to plan; taskdone: mark the task done, logging any hours given
    public static async Task<(string? Error, string Message)> Resolve(AppDbContext db, AllocatedHoursForWeek allocated, int me, int blockId,
        string? outcomeText, decimal? hoursIn, decimal? remaining, string? workType)
    {
        var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == blockId && b.UserId == me);
        if (block == null) return ("That block wasn't found.", "");
        if (block.Status != PlannerCodes.Planned && block.Status != PlannerCodes.Missed) return ("That block is already answered.", "");
        if (block.End > DateTime.Now) return ("That block hasn't finished yet.", "");
        var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == block.TaskId);
        if (task == null || task.IsDraft) return ("Task not found.", "");
        var outcome = (outcomeText ?? "").Trim().ToLowerInvariant().Replace("'", "").Replace(" ", "");
        if (outcome is not ("did" or "partly" or "didnt" or "taskdone")) return ("Answer did, partly, didn't or task done.", "");

        var hours = hoursIn ?? (outcome == "did" ? PlannerRules.Hours(block.Start, block.End) : 0);
        string message;
        if (outcome == "didnt" || (outcome == "taskdone" && hours <= 0))
        {
            if (outcome == "taskdone")
            {
                var (error, done) = await TaskOps.SetStatus(db, task, me, TaskCodes.Done, null, null);
                if (error != null) return (error, "");
                message = done;
            }
            else message = "Its time is back on your list to plan.";
            block.Status = PlannerCodes.Returned;
        }
        else
        {
            if (outcome == "partly" && hours <= 0) return ("Say how many hours you did.", "");
            var result = await TaskOps.LogTime(db, allocated, task, me, hours, block.Start.Date, workType, null,
                outcome == "partly" ? remaining : null, outcome == "taskdone");
            if (result.Error != null) return (result.Error, "");
            block = await db.TaskSchedules.FirstAsync(b => b.Id == blockId);
            block.Status = PlannerCodes.Logged;
            block.LoggedHours = hours;
            message = result.Message;
        }
        block.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return (null, message);
    }

    // ── Accepting a plan ─────────────────────────────────────────────────────
    // All or nothing: if anything changed since the proposal, nothing is saved
    public static async Task<(string? Error, string Message, List<TaskSchedule> Added, List<TaskSchedule> Removed)> Accept(
        AppDbContext db, IConfiguration config, int me, List<PlannerBlockRequest> blocks, List<int> removeIds)
    {
        var now = DateTime.Now;
        var none = new List<TaskSchedule>();
        if (blocks.Count == 0 && removeIds.Count == 0) return ("There's nothing in the plan.", "", none, none);
        const string Changed = "Your week changed since this plan was made. Run Plan my week again.";

        // Only Plan my week's own blocks that haven't started can be moved
        var remove = await db.TaskSchedules.Where(b => removeIds.Contains(b.Id) && b.UserId == me).ToListAsync();
        if (remove.Count != removeIds.Count || remove.Any(b => b.Pinned || b.Status != PlannerCodes.Planned || b.Start < now)) return (Changed, "", none, none);
        var openTasks = (await db.Tasks.AsNoTracking()
            .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
            .Select(t => t.Id).ToListAsync()).ToHashSet();

        var added = new List<TaskSchedule>();
        var dayCache = new Dictionary<DateTime, PlannerDay>();
        foreach (var b in blocks.OrderBy(b => b.Start))
        {
            if (b.TaskId == null || b.Start == null || b.End == null || !openTasks.Contains(b.TaskId.Value)) return (Changed, "", none, none);
            var date = b.Start.Value.Date;
            if (!dayCache.TryGetValue(date, out var day)) dayCache[date] = day = await DayOf(db, config, me, date);
            var removedIds = remove.Select(x => (x.Start, x.End)).ToList();
            var others = (await Others(db, me, date, null)).Where(o => !removedIds.Contains(o))
                .Concat(added.Where(a => a.Start.Date == date).Select(a => (a.Start, a.End)));
            if (PlannerRules.CheckBlock(b.Start.Value, b.End.Value, day, others, now) != null) return (Changed, "", none, none);
            added.Add(new TaskSchedule { TaskId = b.TaskId.Value, UserId = me, Start = b.Start.Value, End = b.End.Value, Pinned = false });
        }
        db.TaskSchedules.RemoveRange(remove);
        db.TaskSchedules.AddRange(added);
        await db.SaveChangesAsync();
        return (null, $"Planned {added.Count} block{(added.Count == 1 ? "" : "s")} ({added.Sum(a => PlannerRules.Hours(a.Start, a.End)):0.##}h)" +
                      (remove.Count > 0 ? $", replacing {remove.Count} from the last plan." : "."), added, remove);
    }

    // ── Moving several blocks ("move Wednesday afternoon to Thursday") ───────
    // The person's planned blocks starting between from and fromEnd move to another day, keeping
    // their times (or shifted so the first starts at toStart). All or nothing.
    public static async Task<(string? Error, string Message)> MoveRange(AppDbContext db, IConfiguration config, int me,
        DateTime from, DateTime fromEnd, DateTime toDay, TimeSpan? toStart)
    {
        var blocks = await db.TaskSchedules
            .Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.Start >= from && b.Start < fromEnd)
            .OrderBy(b => b.Start).ToListAsync();
        if (blocks.Count == 0) return ($"Nothing is planned on {from.ToString("ddd d MMM", Uk)} from {from:HH:mm}" + (fromEnd.Date > from.Date ? "" : $" to {fromEnd:HH:mm}") + ".", "");
        var shift = (toDay.Date - blocks[0].Start.Date) + (toStart is { } ts ? ts - blocks[0].Start.TimeOfDay : TimeSpan.Zero);
        var day = await DayOf(db, config, me, blocks[0].Start + shift);
        var ids = blocks.Select(b => b.Id).ToHashSet();
        var others = (await db.TaskSchedules.AsNoTracking()
                .Where(b => b.UserId == me && b.Start >= day.Date && b.Start < day.Date.AddDays(1) && b.Status != PlannerCodes.Returned)
                .Select(b => new { b.Id, b.Start, b.End }).ToListAsync())
            .Where(b => !ids.Contains(b.Id)).Select(b => (b.Start, b.End))
            .Concat(await Busy(db, me, day.Date, day.Date.AddDays(1))).ToList();
        var now = DateTime.Now;
        foreach (var b in blocks)
        {
            var error = PlannerRules.CheckBlock(b.Start + shift, b.End + shift, day, others, now);
            if (error != null) return ($"{When(b.Start + shift, b.End + shift)}: {error} Nothing was moved.", "");
        }
        foreach (var b in blocks)
        {
            b.Start += shift;
            b.End += shift;
            b.Sequence++;
            b.Pinned = true;
            b.UpdatedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
        return (null, $"Moved {blocks.Count} block{(blocks.Count == 1 ? "" : "s")} to {day.Date.ToString("dddd d MMM", Uk)}: " +
                      string.Join(", ", blocks.Select(b => $"{b.Start:HH:mm}–{b.End:HH:mm}")) + ".");
    }

    // ── Meetings as busy time ────────────────────────────────────────────────

    // Rounds meetings out to half hours inside working hours on working days, joins overlapping ones,
    // replaces what was there (from the same kind of source) on the days covered, and lists any planned
    // blocks they now clash with (never moved automatically). A meeting allocated ahead keeps its
    // allocation when it's still there (the new meeting it overlaps most); Lost lists those that aren't.
    public static async Task<(int Added, List<DateTime> Days, List<string> Clashes, List<string> Lost)> SetBusy(AppDbContext db, IConfiguration config, int me,
        IEnumerable<IcsBusy> meetings, DateTime coverFrom, DateTime coverTo, string source, bool keepTitles, string[] replaceSources)
    {
        var weeks = new Dictionary<DateTime, List<PlannerDay>>();
        var rows = new List<CalendarBusy>();
        foreach (var m in meetings.OrderBy(m => m.Start))
        {
            var monday = PlannerRules.Monday(m.Start);
            if (!weeks.TryGetValue(monday, out var days)) weeks[monday] = days = await Week(db, config, me, monday);
            var day = days.FirstOrDefault(d => d.Date == m.Start.Date);
            if (day == null || !day.Working || IcsRules.FitToDay(m.Start, m.End, day.DayStart, day.DayEnd) is not { } fit) continue;
            var label = keepTitles ? (TaskOps.Clean(m.Title, 200) ?? "Meeting") : "Meeting";
            // Join with an overlapping (or touching) one already on that day
            var last = rows.LastOrDefault(r => r.Start.Date == fit.Start.Date && r.End >= fit.Start);
            if (last != null)
            {
                if (fit.End > last.End) last.End = fit.End;
                if (keepTitles && !last.Label.Contains(label)) last.Label = TaskOps.Clean($"{last.Label} + {label}", 200)!;
                continue;
            }
            rows.Add(new CalendarBusy { UserId = me, Start = fit.Start, End = fit.End, Label = label, Source = source });
        }
        // Meetings already logged to the timesheet stay; new ones only fill the time around them
        var logged = (await db.CalendarBusy.AsNoTracking()
            .Where(b => b.UserId == me && b.TimesheetEntryId != null && b.Start >= coverFrom.Date && b.Start < coverTo.Date.AddDays(1))
            .Select(b => new { b.Start, b.End }).ToListAsync()).Select(b => (b.Start, b.End)).ToList();
        if (logged.Count > 0)
            rows = rows.SelectMany(r => PlannerRules.Outside((r.Start, r.End), logged)
                .Select(p => new CalendarBusy { UserId = me, Start = p.Start, End = p.End, Label = r.Label, Source = r.Source })).ToList();
        var batch = Guid.NewGuid().ToString("N");
        rows.ForEach(r => r.ImportBatchId = batch);
        var replaced = await db.CalendarBusy.Where(b => b.UserId == me && b.TimesheetEntryId == null && replaceSources.Contains(b.Source)
            && b.Start >= coverFrom.Date && b.Start < coverTo.Date.AddDays(1)).ToListAsync();
        var allocated = replaced.Where(b => b.Allocated).ToList();
        var kept = new HashSet<int>();
        foreach (var r in rows)
        {
            var i = PlannerRules.MatchMeeting((r.Start, r.End), allocated.Select(a => (a.Start, a.End)).ToList());
            if (i < 0) continue;
            (r.TaskId, r.ProjectId, r.DepartmentId, r.WorkType) = (allocated[i].TaskId, allocated[i].ProjectId, allocated[i].DepartmentId, allocated[i].WorkType);
            kept.Add(allocated[i].Id);
        }
        var lost = allocated.Where(a => !kept.Contains(a.Id)).Select(a => $"{a.Label} ({When(a.Start, a.End)})").ToList();
        db.CalendarBusy.RemoveRange(replaced);
        db.CalendarBusy.AddRange(rows);
        await db.SaveChangesAsync();

        var planned = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.Start >= coverFrom.Date && b.Start < coverTo.Date.AddDays(1))
            .Join(db.Tasks.AsNoTracking(), b => b.TaskId, t => t.Id, (b, t) => new { b.Start, b.End, t.Title }).ToListAsync();
        var clashes = planned.Where(p => rows.Any(r => PlannerRules.Overlaps(p.Start, p.End, r.Start, r.End)))
            .Select(p => $"{p.Title} ({When(p.Start, p.End)})").ToList();
        return (rows.Count, rows.Select(r => r.Start.Date).Distinct().OrderBy(d => d).ToList(), clashes, lost);
    }

    // ── What a meeting's time goes to ────────────────────────────────────────
    // One of the person's open tasks, a project, a department (Department support) or Admin /
    // Training / Reporting / Other: checks the choice and returns the task, if it's one
    static async Task<(string? Error, TaskItem? Task)> CheckFor(AppDbContext db, int me, PlannerBusyLogRequest r, bool forLogging)
    {
        if (r.TaskId != null)
        {
            if (r.ProjectId != null || r.DepartmentId != null) return ("Pick a task, a project, a department or a work type, only one.", null);
            var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == r.TaskId);
            if (task == null || task.IsDraft) return ("That task wasn't found.", null);
            if (task.AssigneeId != me) return ("Only your own tasks can have meeting time.", null);
            // A task that has closed since can still take the time that went on it, once it's spent
            if (!forLogging && !TaskCodes.IsOpen(task.Status)) return ("That task is closed.", null);
            return (null, task);
        }
        var picked = (r.ProjectId != null ? 1 : 0) + (r.DepartmentId != null ? 1 : 0) + (string.IsNullOrWhiteSpace(r.WorkType) ? 0 : 1);
        if (picked == 0) return ("Pick a task, a project, a department, or Admin, Training, Reporting or Other.", null);
        if (picked > 1) return ("Pick a task, a project, a department or a work type, only one.", null);
        var error = await TaskOps.CheckProjectAndPhase(db, r.ProjectId, null, null) ?? await TaskOps.CheckDepartment(db, r.ProjectId, r.DepartmentId, null);
        if (error == null && !forLogging && r.WorkType != null && TaskOps.WorkTypeOf(r.WorkType) == null) error = "Pick Admin, Training, Reporting or Other.";
        return (error, null);
    }

    // ── Allocating a meeting before it happens ───────────────────────────────
    // Says now what the meeting's time will go to, so the week can be planned around it: a meeting
    // allocated to a task counts as time planned for that task (FuturePlanned), so Plan my week plans
    // that much less for it and any spare blocks it made come out. Nothing goes on the timesheet until
    // the meeting is logged, on the day, with this already picked. Nothing picked clears it.
    public static async Task<(string? Error, string Message)> AllocateBusy(AppDbContext db, int me, int id, PlannerBusyLogRequest r)
    {
        var row = await db.CalendarBusy.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
        if (row == null) return ("That meeting wasn't found.", "");
        if (row.TimesheetEntryId != null) return ("That meeting's time is already logged.", "");
        var clear = r.TaskId == null && r.ProjectId == null && r.DepartmentId == null && string.IsNullOrWhiteSpace(r.WorkType);
        if (clear)
        {
            (row.TaskId, row.ProjectId, row.DepartmentId, row.WorkType) = (null, null, null, null);
            await db.SaveChangesAsync();
            return (null, $"{When(row.Start, row.End)} isn't allocated to anything now.");
        }
        var (error, task) = await CheckFor(db, me, r, forLogging: false);
        if (error != null) return (error, "");
        // Only one of the four is kept, so logging it later picks exactly what was allocated
        (row.TaskId, row.ProjectId, row.DepartmentId) = (r.TaskId, task == null ? r.ProjectId : null, task == null ? r.DepartmentId : null);
        row.WorkType = task == null && r.ProjectId == null && r.DepartmentId == null ? TaskOps.WorkTypeOf(r.WorkType) : null;
        await db.SaveChangesAsync();

        var hours = PlannerRules.Hours(row.Start, row.End);
        if (task != null)
        {
            var view = (await TaskEndpoints.Views(db, new List<TaskItem> { task }, me, false))[0];
            var left = view.RemainingHours is { } rem
                ? $" {PlannerRules.ToPlan(rem, (await FuturePlanned(db, new List<int> { task.Id }, DateTime.Now)).GetValueOrDefault(task.Id)):0.##}h of it still to plan."
                : "";
            return (null, $"{When(row.Start, row.End)} is {hours:0.##}h on {task.Title}.{left}");
        }
        var against = await AgainstText(db, row.ProjectId, row.DepartmentId, row.WorkType);
        return (null, $"{When(row.Start, row.End)} will go to {against} when you log it.");
    }

    static async Task<string> AgainstText(AppDbContext db, int? projectId, int? departmentId, string? workType) =>
        projectId != null
            ? await db.Projects.AsNoTracking().Where(p => p.ProjectId == projectId).Select(p => p.ProjectName).FirstOrDefaultAsync() ?? "the project"
            : departmentId != null
                ? "Department support · " + await db.Departments.AsNoTracking().Where(d => d.DepartmentId == departmentId).Select(d => d.DepartmentName).FirstOrDefaultAsync()
                : workType ?? "";

    // ── Logging a meeting's time ─────────────────────────────────────────────
    // To one of the person's tasks (its hours left go down), a project, a department (Department
    // support) or Admin / Training / Reporting / Other, on the meeting's day. Nothing picked: what it
    // was allocated to. A logged meeting stays put when the calendar is imported again.
    public static async Task<(string? Error, string Message)> LogBusy(AppDbContext db, AllocatedHoursForWeek allocated, int me, int id, PlannerBusyLogRequest r)
    {
        var row = await db.CalendarBusy.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
        if (row == null) return ("That meeting wasn't found.", "");
        if (row.TimesheetEntryId != null) return ("That meeting's time is already logged.", "");
        if (row.Start.Date > DateTime.Today) return ("That meeting hasn't happened yet. Log it on the day.", "");
        if (r.TaskId == null && r.ProjectId == null && r.DepartmentId == null && string.IsNullOrWhiteSpace(r.WorkType))
            (r.TaskId, r.ProjectId, r.DepartmentId, r.WorkType) = (row.TaskId, row.ProjectId, row.DepartmentId, row.TaskId != null ? r.WorkType : row.WorkType);
        var (error, task) = await CheckFor(db, me, r, forLogging: true);
        if (error != null) return (error, "");

        if (task != null)
        {
            var hoursOnTask = Math.Round(r.Hours ?? PlannerRules.Hours(row.Start, row.End), 2);
            var result = await TaskOps.LogTime(db, allocated, task, me, hoursOnTask, row.Start.Date, r.WorkType, TaskOps.Clean(r.Notes, 1000) ?? TaskOps.Clean(row.Label, 1000));
            if (result.Error != null) return (result.Error, "");
            row.TaskId = task.Id;
            (row.ProjectId, row.DepartmentId, row.WorkType) = (task.ProjectId, task.DepartmentId, null);
            row.LoggedHours = hoursOnTask;
            row.TimesheetEntryId = result.EntryId;
            await db.SaveChangesAsync();
            return (null, result.Message);
        }

        var workType = r.ProjectId != null ? "Project" : r.DepartmentId != null ? TaskCodes.DepartmentSupport
            : TaskOps.WorkTypeOf(r.WorkType) ?? r.WorkType!.Trim();
        var hours = Math.Round(r.Hours ?? PlannerRules.Hours(row.Start, row.End), 2);
        var (logError, entry, dayHours) = await TaskOps.AddEntry(db, allocated, me, row.Start.Date, hours, workType, r.ProjectId, r.DepartmentId,
            TaskOps.Clean(r.Notes, 1000) ?? TaskOps.Clean(row.Label, 1000), null);
        if (logError != null) return (logError, "");
        await db.SaveChangesAsync();
        row.TaskId = null;
        row.WorkType = workType;
        row.ProjectId = r.ProjectId;
        row.DepartmentId = r.DepartmentId;
        row.LoggedHours = hours;
        row.TimesheetEntryId = entry!.TimesheetEntryId;
        await db.SaveChangesAsync();

        var against = await AgainstText(db, r.ProjectId, r.DepartmentId, workType);
        return (null, $"Logged {hours:0.##}h to {against} on {TaskOps.DayText(row.Start)}. You have {dayHours + hours:0.##}h on the timesheet that day.");
    }

    // ── The Outlook feed ─────────────────────────────────────────────────────

    public static string NewFeedKey() => "pdc_" + ApiKeyCodes.NewKey()[4..];

    // The person's blocks from 4 weeks back to 8 weeks ahead as an iCalendar file. Only titles, the
    // project (never its code), due date, estimate and a link: no notes, costs or comments.
    public static async Task<string> FeedIcs(AppDbContext db, IConfiguration config, int userId, DateTime from, DateTime to, string calendarName)
    {
        var rows = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == userId && b.Start >= from && b.Start < to && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed)
            .Join(db.Tasks.AsNoTracking().Where(t => t.Status != TaskCodes.Cancelled), b => b.TaskId, t => t.Id, (b, t) => new { b, t })
            .OrderBy(x => x.b.Start).ToListAsync();
        var projectIds = rows.Where(r => r.t.ProjectId != null).Select(r => r.t.ProjectId!.Value).Distinct().ToList();
        var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
        var deptIds = rows.Where(r => r.t.DepartmentId != null).Select(r => r.t.DepartmentId!.Value).Distinct().ToList();
        var depts = await db.Departments.AsNoTracking().Where(d => deptIds.Contains(d.DepartmentId)).ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName);
        var app = (config["Meetings:AppUrl"] ?? "http://192.168.3.240:8080/").TrimEnd('/');
        var events = rows.Select(r =>
        {
            var forName = r.t.ProjectId != null ? projects.GetValueOrDefault(r.t.ProjectId.Value)
                : r.t.DepartmentId != null ? $"Dept: {depts.GetValueOrDefault(r.t.DepartmentId.Value)}" : r.t.WorkType;
            var description = string.Join("\n", new[]
            {
                forName,
                r.t.DueDate != null ? $"Due {r.t.DueDate.Value.ToString("ddd dd/MM/yyyy", Uk)}" : null,
                r.t.EstHours != null ? $"Estimate {r.t.EstHours:0.##}h" : null,
                r.b.Status == PlannerCodes.Logged ? $"Logged {r.b.LoggedHours:0.##}h" : null,
                $"{app}/#myDay/week"
            }.Where(x => !string.IsNullOrWhiteSpace(x)));
            return new IcsEvent(r.b.Uid, r.b.Sequence, r.b.Start, r.b.End,
                (r.t.Status == TaskCodes.Done ? "✓ " : "") + r.t.Title, description, forName);
        });
        return IcsRules.Calendar(calendarName, events, DateTime.UtcNow);
    }

    static string FeedBase(IConfiguration config, HttpRequest req) => (config["Planner:FeedBaseUrl"] ?? $"{req.Scheme}://{req.Host}").TrimEnd('/');

    public static void MapPlannerSchedule(this WebApplication app)
    {
        var planner = app.MapGroup("/api/planner").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks).RequireFeature(FeatureKeys.Planner);
        static IResult Bad(string message) => Results.BadRequest(new { success = false, message });

        planner.MapPost("/blocks/{id:int}/resolve", async (int id, PlannerResolveRequest r, ClaimsPrincipal user, AppDbContext db,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var (error, message) = await Resolve(db, allocated, FeatureAuth.UserId(user)!.Value, id, r.Outcome, r.Hours, r.RemainingHours, r.WorkType);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message });
        });

        // Plan my week: a proposal only; Accept saves it
        planner.MapPost("/plan", async (PlannerPlanRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
            Results.Ok(await Propose(db, config, FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user),
                r.Start ?? DateTime.Today, string.Equals(r.Mode, "replan", StringComparison.OrdinalIgnoreCase))));

        planner.MapPost("/plan/accept", async (PlannerAcceptRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var (error, message, added, removed) = await Accept(db, config, FeatureAuth.UserId(user)!.Value, r.Blocks, r.RemoveIds);
            if (error != null) return Bad(error);
            return Results.Ok(new
            {
                success = true, message, ids = added.Select(a => a.Id),
                removed = removed.Select(x => new { x.TaskId, start = Local(x.Start), end = Local(x.End), pinned = false })
            });
        });

        // ── Busy time ────────────────────────────────────────────────────────
        // An Outlook calendar export (File › Save Calendar, a date range, .ics). Meetings in it
        // replace the ones imported before for the days it covers.
        planner.MapPost("/busy/import", async (HttpRequest request, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            if (!request.HasFormContentType) return Bad("Choose an Outlook calendar file (.ics).");
            var form = await request.ReadFormAsync();
            var file = form.Files.FirstOrDefault();
            if (file == null || file.Length == 0) return Bad("Choose an Outlook calendar file (.ics).");
            if (!file.FileName.EndsWith(".ics", StringComparison.OrdinalIgnoreCase)) return Bad($"{file.FileName} isn't a calendar file. In Outlook use File › Save Calendar and save it as .ics.");
            if (file.Length > 10 * 1024 * 1024) return Bad("That calendar file is over 10 MB. Save a shorter date range.");
            string text;
            using (var reader = new StreamReader(file.OpenReadStream(), Encoding.UTF8)) text = await reader.ReadToEndAsync();
            if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase)) return Bad($"{file.FileName} isn't a calendar file Outlook saved.");

            var today = DateTime.Today;
            var (from, to) = (today.AddDays(-7), today.AddDays(7 * FeedWeeksAhead));
            var meetings = IcsRules.ReadBusy(text, from, to);
            if (meetings.Count == 0) return Bad("No timed meetings in that file between last week and eight weeks ahead.");
            var keep = string.Equals(form["keepTitles"], "true", StringComparison.OrdinalIgnoreCase);
            var me = FeatureAuth.UserId(user)!.Value;
            var (added, days, clashes, lost) = await SetBusy(db, config, me, meetings,
                meetings.Min(m => m.Start).Date, meetings.Max(m => m.Start).Date, "Ics", keep, new[] { "Ics" });
            return Results.Ok(new
            {
                success = true,
                message = $"Imported {added} meeting block{(added == 1 ? "" : "s")} over {days.Count} day{(days.Count == 1 ? "" : "s")}" +
                          (clashes.Count > 0 ? $". {clashes.Count} planned block{(clashes.Count == 1 ? " now clashes" : "s now clash")} with a meeting: move {(clashes.Count == 1 ? "it" : "them")} yourself." : ".") +
                          (lost.Count > 0 ? $" {lost.Count} allocated meeting{(lost.Count == 1 ? " is" : "s are")} no longer in the calendar, so {(lost.Count == 1 ? "its" : "their")} time is back to plan: {string.Join("; ", lost)}." : ""),
                clashes, lost
            });
        }).DisableAntiforgery();

        // Block out time by hand ("Block time")
        planner.MapPost("/busy", async (PlannerBusyRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            if (r.Start == null || r.End == null) return Bad("Pick a start and an end.");
            var day = await DayOf(db, config, me, r.Start.Value);
            if (!day.Working) return Bad("That isn't one of your working days.");
            if (!PlannerRules.OnSlot(r.Start.Value) || !PlannerRules.OnSlot(r.End.Value) || r.End <= r.Start || r.End.Value.Date != r.Start.Value.Date)
                return Bad("Block whole half hours on one day.");
            if (r.Start < day.Opens || r.End > day.Closes) return Bad("Block time inside your working hours.");
            var row = new CalendarBusy { UserId = me, Start = r.Start.Value, End = r.End.Value, Label = TaskOps.Clean(r.Label, 200) ?? "Busy", Source = "Manual" };
            db.CalendarBusy.Add(row);
            await db.SaveChangesAsync();
            // Undo of a removed meeting puts back what it was allocated to (when that's still allowed)
            if (r.TaskId != null || r.ProjectId != null || r.DepartmentId != null || !string.IsNullOrWhiteSpace(r.WorkType))
                await AllocateBusy(db, me, row.Id, new PlannerBusyLogRequest { TaskId = r.TaskId, ProjectId = r.ProjectId, DepartmentId = r.DepartmentId, WorkType = r.WorkType });
            return Results.Ok(new { success = true, message = $"Blocked out {When(r.Start.Value, r.End.Value)}.", id = row.Id });
        });

        // Say what a meeting's time will go to before it happens (nothing picked clears it)
        planner.MapPost("/busy/{id:int}/allocate", async (int id, PlannerBusyLogRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var (error, message) = await AllocateBusy(db, FeatureAuth.UserId(user)!.Value, id, r);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message });
        });

        planner.MapPost("/busy/{id:int}/log", async (int id, PlannerBusyLogRequest r, ClaimsPrincipal user, AppDbContext db,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var (error, message) = await LogBusy(db, allocated, FeatureAuth.UserId(user)!.Value, id, r);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message });
        });

        planner.MapDelete("/busy/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var row = await db.CalendarBusy.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
            if (row == null) return Results.NotFound(new { success = false, message = "That busy time wasn't found." });
            db.CalendarBusy.Remove(row);
            await db.SaveChangesAsync();
            var message = row.LoggedHours != null ? $"Removed. The {row.LoggedHours:0.##}h logged stays on your timesheet."
                : row.TaskId != null ? "Removed. Its time on the task is back to plan." : "Removed.";
            var keep = row.TimesheetEntryId == null;   // a logged one comes back as plain busy time
            return Results.Ok(new { success = true, message, removed = new
            {
                start = Local(row.Start), end = Local(row.End), label = row.Label,
                taskId = keep ? row.TaskId : null, projectId = keep ? row.ProjectId : null,
                departmentId = keep ? row.DepartmentId : null, workType = keep ? row.WorkType : null
            } });
        });

        // ── Outlook ──────────────────────────────────────────────────────────
        planner.MapGet("/feed", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var key = await db.CalendarFeedKeys.AsNoTracking().FirstOrDefaultAsync(k => k.UserId == FeatureAuth.UserId(user)!.Value && !k.Revoked);
            return Results.Ok(new { hasFeed = key != null, createdAt = key?.CreatedAt, lastFetchedAt = key?.LastFetchedAt, weeksBack = FeedWeeksBack, weeksAhead = FeedWeeksAhead });
        });

        // A new feed address (the old one stops working). Shown once: only its hash is kept.
        planner.MapPost("/feed", async (ClaimsPrincipal user, AppDbContext db, IConfiguration config, HttpRequest req) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var key = NewFeedKey();
            var row = await db.CalendarFeedKeys.FirstOrDefaultAsync(k => k.UserId == me);
            if (row == null) db.CalendarFeedKeys.Add(row = new CalendarFeedKey { UserId = me });
            row.KeyHash = ApiKeyCodes.Hash(key);
            row.CreatedAt = DateTime.UtcNow;
            row.LastFetchedAt = null;
            row.Revoked = false;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, url = $"{FeedBase(config, req)}/cal/{key}.ics", message = "New calendar address made. Any old one has stopped working." });
        });

        planner.MapDelete("/feed", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var row = await db.CalendarFeedKeys.FirstOrDefaultAsync(k => k.UserId == FeatureAuth.UserId(user)!.Value);
            if (row != null) { row.Revoked = true; await db.SaveChangesAsync(); }
            return Results.Ok(new { success = true, message = "The calendar address is switched off. Outlook will stop updating it." });
        });

        // "Send week to Outlook": the same events for one week (stable UIDs, so importing again updates)
        planner.MapGet("/week.ics", async (string? start, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var monday = PlannerRules.Monday(DateTime.TryParseExact(start, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var s) ? s : DateTime.Today);
            var me = FeatureAuth.UserId(user)!.Value;
            var name = await db.Users.AsNoTracking().Where(u => u.UserId == me).Select(u => u.FullName).FirstOrDefaultAsync() ?? "";
            var ics = await FeedIcs(db, config, me, monday, monday.AddDays(7), $"PD Planner – {name}");
            return Results.File(Encoding.UTF8.GetBytes(ics), "text/calendar; charset=utf-8", $"PD Planner {monday:yyyy-MM-dd}.ics");
        });

        // ── Team Overview: planned hours per person per week ─────────────────
        // For the swimlane's planned layer: task blocks and meetings against the hours each person
        // has that week (working pattern less holidays), by project and phase. Hours only.
        app.MapGet("/api/overview/planned", async (DateTime? from, DateTime? to, AppDbContext db, IConfiguration config) =>
        {
            var start = PlannerRules.Monday(from ?? DateTime.Today.AddDays(-7));
            var end = (to ?? DateTime.Today.AddDays(7 * 12)).Date;
            if (end > start.AddDays(7 * 27)) end = start.AddDays(7 * 27);
            var blocks = await db.TaskSchedules.AsNoTracking()
                .Where(b => b.Start >= start && b.Start < end.AddDays(1) && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed)
                .Join(db.Tasks.AsNoTracking(), b => b.TaskId, t => t.Id, (b, t) => new { b.UserId, b.Start, b.End, t.ProjectId, t.PhaseId })
                .ToListAsync();
            var busy = await db.CalendarBusy.AsNoTracking().Where(b => b.Start >= start && b.Start < end.AddDays(1))
                .Select(b => new { b.UserId, b.Start, b.End }).ToListAsync();
            var weeks = blocks.Select(b => (b.UserId, Week: PlannerRules.Monday(b.Start)))
                .Concat(busy.Select(b => (b.UserId, Week: PlannerRules.Monday(b.Start)))).Distinct().ToList();
            var rows = new List<object>();
            foreach (var (userId, monday) in weeks.OrderBy(w => w.UserId).ThenBy(w => w.Week))
            {
                var inWeek = blocks.Where(b => b.UserId == userId && PlannerRules.Monday(b.Start) == monday).ToList();
                var available = (await Week(db, config, userId, monday)).Sum(d => d.AvailableHours);
                rows.Add(new
                {
                    personId = userId, weekStart = monday.ToString("yyyy-MM-dd", Inv),
                    plannedHours = inWeek.Sum(b => PlannerRules.Hours(b.Start, b.End)),
                    busyHours = PlannerRules.MeetingHoursOutside(
                        busy.Where(b => b.UserId == userId && PlannerRules.Monday(b.Start) == monday).Select(b => (b.Start, b.End)),
                        inWeek.Select(b => (b.Start, b.End))),
                    availableHours = available,
                    projects = inWeek.Where(b => b.ProjectId != null).GroupBy(b => (b.ProjectId, b.PhaseId))
                        .Select(g => new { projectId = g.Key.ProjectId, phaseId = g.Key.PhaseId, hours = g.Sum(b => PlannerRules.Hours(b.Start, b.End)) })
                });
            }
            return Results.Ok(rows);
        }).RequireAuthorization();

        // The subscribed feed: no sign-in, the secret in the address says whose it is
        // GET and HEAD: some calendar clients check the address with HEAD before subscribing
        app.MapMethods("/cal/{key}.ics", new[] { "GET", "HEAD" }, async (string key, AppDbContext db, IConfiguration config, FeatureService features) =>
        {
            var hash = ApiKeyCodes.Hash(key);
            var row = await db.CalendarFeedKeys.FirstOrDefaultAsync(k => k.KeyHash == hash && !k.Revoked);
            if (row == null) return Results.NotFound();
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == row.UserId && u.IsActive);
            if (user == null || !await features.IsEnabledAsync(user.UserId, FeatureKeys.Planner)) return Results.NotFound();
            row.LastFetchedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            var today = DateTime.Today;
            var ics = await FeedIcs(db, config, user.UserId, today.AddDays(-7 * FeedWeeksBack), today.AddDays(7 * FeedWeeksAhead), $"PD Planner – {user.FullName}");
            return Results.Text(ics, "text/calendar; charset=utf-8", Encoding.UTF8);
        }).AllowAnonymous();
    }
}

public class PlannerBusyRequest
{
    public DateTime? Start { get; set; }
    public DateTime? End   { get; set; }
    public string?   Label { get; set; }
    // Undo of a removed meeting: what it was allocated to
    public int?      TaskId       { get; set; }
    public int?      ProjectId    { get; set; }
    public int?      DepartmentId { get; set; }
    public string?   WorkType     { get; set; }
}
