using System.ComponentModel;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE TOOLS — the week planner (My Work › Week). Same operations as the Week page
// (PlannerOps), so the same rules apply: working hours, lunch, holidays, meetings, never the past.
// Needs the Planner flag as well as My Tasks. Plans are shown before anything is saved.
// ============================================================

public record McpBusyInput(
    [property: Description("The day: 2026-11-04, 04/11/2026 or a weekday")] string Date,
    [property: Description("Start, 24-hour: 09:30")] string Start,
    [property: Description("End, 24-hour: 10:30")] string End,
    [property: Description("What it is; stored as \"Meeting\" unless keepTitles is set")] string? Label = null);

[McpServerToolType]
public static class PlannerTools
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");
    static ILogger Log(ILoggerFactory f) => f.CreateLogger("Mcp");
    static string Hm(DateTime d) => d.ToString("HH:mm", CultureInfo.InvariantCulture);
    static string H(decimal h) => McpText.Hours(h);

    static async Task<McpReply?> NeedsTasks(FeatureService features, McpCaller c) =>
        await features.IsEnabledAsync(c.UserId, FeatureKeys.MyTasks) ? null : McpReply.Fail("My Tasks isn't enabled for your account.", "feature off");

    // "this", "next", "week", a date in the week, or empty → that week's Monday
    static bool TryWeek(string? text, out DateTime monday)
    {
        var t = (text ?? "").Trim().ToLowerInvariant();
        var today = DateTime.Today;
        monday = PlannerRules.Monday(today);
        if (t is "" or "this" or "this week" or "week" or "today") return true;
        if (t is "next" or "next week") { monday = monday.AddDays(7); return true; }
        if (t is "last" or "last week") { monday = monday.AddDays(-7); return true; }
        if (McpText.TryPastDate(text, today, out var d) && d != null) { monday = PlannerRules.Monday(d.Value); return true; }
        if (McpText.TryDue(text, today, out var due) && due != null) { monday = PlannerRules.Monday(due.Value); return true; }
        return false;
    }

    // "09:30", "9:30", "9", "13" → time of day
    static bool TryTime(string? text, out TimeSpan time)
    {
        time = default;
        var t = (text ?? "").Trim().Replace(".", ":");
        if (int.TryParse(t, NumberStyles.None, CultureInfo.InvariantCulture, out var h) && h is >= 0 and < 24) { time = new TimeSpan(h, 0, 0); return true; }
        return TimeSpan.TryParseExact(t, new[] { @"h\:mm", @"hh\:mm" }, CultureInfo.InvariantCulture, out time);
    }

    static bool TryDay(string? text, out DateTime day)
    {
        day = default;
        var today = DateTime.Today;
        if (McpText.TryDue(text, today, out var d) && d != null) { day = d.Value; return true; }
        if (McpText.TryPastDate(text, today, out var p) && p != null) { day = p.Value; return true; }
        return false;
    }

    [McpServerTool(Name = "pd_get_my_schedule", ReadOnly = true, Title = "My planned week")]
    [Description(McpText.Intro + "The caller's planned week from the PD week planner: per working day the hours available, planned blocks " +
                 "(#block id, time, task #id and title, project), meetings and blocked-out time (#meeting id, and what each is allocated to), time off (holidays, bank holidays), and the free time " +
                 "left from now on. Also lists missed blocks (ended, not logged) to catch up with pd_resolve_missed. Use it for \"what's my week like\" " +
                 "or \"how much time do I have before my holiday\". " + McpText.Scope)]
    public static Task<string> GetMySchedule(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("today, week (this week, the default), next week, or a date in the week wanted")] string? period = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_my_schedule", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            var p = (period ?? "").Trim().ToLowerInvariant();
            var onlyToday = p == "today";
            if (!TryWeek(onlyToday ? "" : period, out var monday)) return McpReply.Fail($"Couldn't read \"{period}\". Use today, week, next week or a date.");
            var now = DateTime.Now;
            var days = await PlannerOps.Week(db, config, c.UserId, monday);
            if (onlyToday) days = days.Where(d => d.Date == DateTime.Today).ToList();
            var blocks = await db.TaskSchedules.AsNoTracking()
                .Where(b => b.UserId == c.UserId && b.Start >= monday && b.Start < monday.AddDays(7) && b.Status != PlannerCodes.Returned)
                .Join(db.Tasks.AsNoTracking(), b => b.TaskId, t => t.Id, (b, t) => new { b, t }).OrderBy(x => x.b.Start).ToListAsync();
            var busy = await db.CalendarBusy.AsNoTracking().Where(b => b.UserId == c.UserId && b.Start >= monday && b.Start < monday.AddDays(7)).ToListAsync();
            var projectIds = blocks.Where(x => x.t.ProjectId != null).Select(x => x.t.ProjectId!.Value)
                .Concat(busy.Where(b => b.ProjectId != null).Select(b => b.ProjectId!.Value)).Distinct().ToList();
            var projects = await db.Projects.AsNoTracking().Where(x => projectIds.Contains(x.ProjectId)).ToDictionaryAsync(x => x.ProjectId, x => x.ProjectName);
            var busyTaskIds = busy.Where(b => b.TaskId != null).Select(b => b.TaskId!.Value).Distinct().ToList();
            var busyTasks = await db.Tasks.AsNoTracking().Where(t => busyTaskIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.Title);
            string BusyFor(CalendarBusy b) =>
                b.TaskId != null ? $" → task #{b.TaskId} {busyTasks.GetValueOrDefault(b.TaskId.Value)}"
                : b.ProjectId != null ? $" → {projects.GetValueOrDefault(b.ProjectId.Value) ?? "a project"}"
                : b.DepartmentId != null ? " → department support" : b.WorkType != null ? $" → {b.WorkType}" : "";

            var lines = new List<string> { $"Week of {monday.ToString("ddd d MMM yyyy", Uk)}{(onlyToday ? " (today only)" : "")}:" };
            if (days.Count == 0) lines.Add(onlyToday ? "Today isn't one of your working days." : "No working days that week.");
            foreach (var d in days)
            {
                var dayBlocks = blocks.Where(x => x.b.Start.Date == d.Date).ToList();
                var dayBusy = busy.Where(b => b.Start.Date == d.Date).ToList();
                var planned = dayBlocks.Sum(x => PlannerRules.Hours(x.b.Start, x.b.End));
                var meetings = dayBusy.Sum(b => PlannerRules.Hours(b.Start, b.End));
                var free = PlannerRules.FreeTime(d, dayBlocks.Select(x => (x.b.Start, x.b.End)).Concat(dayBusy.Select(b => (b.Start, b.End))), now);
                lines.Add($"\n{d.Date.ToString("dddd d MMM", Uk)}: {H(d.AvailableHours)} available, {H(planned)} planned, {H(meetings)} meetings");
                foreach (var o in d.Off.Where(o => o.Kind != "lunch")) lines.Add($"  {Hm(o.Start)}–{Hm(o.End)} OFF: {o.Label}");
                var items = dayBlocks.Select(x => (x.b.Start, Text: $"  {Hm(x.b.Start)}–{Hm(x.b.End)} block #{x.b.Id}: task #{x.t.Id} {x.t.Title}" +
                        (x.t.ProjectId != null ? $" ({projects.GetValueOrDefault(x.t.ProjectId.Value)})" : "") +
                        (x.b.Status == PlannerCodes.Logged ? $" – logged {H(x.b.LoggedHours ?? 0)}"
                            : x.b.End <= now && x.t.Status != TaskCodes.Done ? " – MISSED (not logged)"
                            : x.t.Status == TaskCodes.Done ? " – task done" : "") +
                        (x.b.Pinned ? "" : " [from Plan my week]")))
                    .Concat(dayBusy.Select(b => (b.Start, Text: $"  {Hm(b.Start)}–{Hm(b.End)} meeting #{b.Id}: {b.Label}{BusyFor(b)}" +
                        (b.TimesheetEntryId != null ? $" – logged {H(b.LoggedHours ?? 0)}" : b.TaskId != null || b.ProjectId != null || b.DepartmentId != null || b.WorkType != null ? " (allocated, not logged yet)" : ""))))
                    .OrderBy(x => x.Start).Select(x => x.Text);
                lines.AddRange(items);
                lines.Add(free.Count == 0 ? "  No free time left" : $"  Free from now: {string.Join(", ", free.Select(f => $"{Hm(f.Start)}–{Hm(f.End)}"))}");
            }
            var missed = await PlannerOps.Missed(db, c.UserId, c.Manager, now);
            if (missed.Count > 0)
            {
                lines.Add($"\nMissed blocks to catch up ({missed.Count}) – ask what happened, then pd_resolve_missed:");
                lines.AddRange(missed.Select(m => $"  block #{m.Block.Id}: {m.Block.Start.ToString("ddd d MMM", Uk)} {Hm(m.Block.Start)}–{Hm(m.Block.End)} task #{m.Task.Id} {m.Task.Title}"));
            }
            return new McpReply(string.Join("\n", lines));
        });

    [McpServerTool(Name = "pd_plan_week", Title = "Plan my week")]
    [Description(McpText.Intro + "Plan my week from now: fills free time with the caller's tasks that have hours left, earliest due first, in blocks of up to 4h, " +
                 "around lunch, holidays, meetings and blocks already placed. With confirm false (the default) nothing is saved: it returns the proposed blocks, " +
                 "shortfalls (\"2h short before Fri\") and work that won't fit. Show that to the person; only call again with confirm true once they agree. " +
                 "Blocks the person placed by hand are never moved; mode replan also moves blocks an earlier Plan my week made. If blocks were missed, " +
                 "catch up first (pd_get_my_schedule, pd_resolve_missed). " + McpText.Scope)]
    public static Task<string> PlanWeek(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("this (default), next, or a date in the week")] string? week = null,
        [Description("fill (default): plan around everything already there; replan: also move blocks the last plan made")] string? mode = null,
        [Description("false (default) to see the proposal; true to save it after the person agreed")] bool confirm = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_plan_week", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            if (!TryWeek(week, out var monday)) return McpReply.Fail($"Couldn't read the week \"{week}\". Use this, next or a date.");
            if (monday.AddDays(7) <= DateTime.Today) return McpReply.Fail("That week is over. Plan this week or a later one.");
            var replan = string.Equals((mode ?? "").Trim(), "replan", StringComparison.OrdinalIgnoreCase);
            var p = await PlannerOps.ProposeData(db, config, c.UserId, c.Manager, monday, replan);
            if (p.Blocks.Count == 0 && p.RemoveIds.Count == 0)
                return new McpReply(p.Unplaced.Count > 0 ? "Nothing fits in the time left that week." : "Everything with hours left is already planned." +
                    (p.NoEstimate > 0 ? $" ({p.NoEstimate} task{(p.NoEstimate == 1 ? " has" : "s have")} no estimate, so can't be planned automatically.)" : "") +
                    (p.NoDueDate > 0 ? $" ({p.NoDueDate} task{(p.NoDueDate == 1 ? " has" : "s have")} no due date, so {(p.NoDueDate == 1 ? "isn't" : "aren't")} planned automatically: offer to set one.)" : ""));

            var lines = new List<string>();
            if (confirm)
            {
                var (error, message, _, _) = await PlannerOps.Accept(db, config, c.UserId,
                    p.Blocks.Select(b => new PlannerBlockRequest { TaskId = b.TaskId, Start = b.Start, End = b.End }).ToList(), p.RemoveIds);
                if (error != null) return McpReply.Fail(error);
                lines.Add(message);
            }
            else lines.Add($"PROPOSED (nothing saved yet): {p.Blocks.Count} blocks, {H(p.Blocks.Sum(b => PlannerRules.Hours(b.Start, b.End)))}, from {p.From.ToString("ddd d MMM HH:mm", Uk)}" +
                           (p.RemoveIds.Count > 0 ? $", moving {p.RemoveIds.Count} blocks the last plan made" : "") + ":");
            lines.AddRange(p.Blocks.Select(b => $"  {b.Start.ToString("ddd d MMM", Uk)} {Hm(b.Start)}–{Hm(b.End)} task #{b.TaskId} {b.Title}" +
                (b.ForName != null ? $" ({b.ForName})" : "") + (b.AfterDue ? " – AFTER its due date" : "")));
            if (p.Shortfalls.Count > 0) lines.Add("Shortfalls:\n  " + string.Join("\n  ", p.Shortfalls));
            if (p.Unplaced.Count > 0) lines.Add("Won't fit that week: " + string.Join("; ", p.Unplaced.Select(u => $"#{u.TaskId} {u.Title} {H(u.Hours)}")) +
                ". Offer to plan it next week (week next).");
            if (p.NoEstimate > 0) lines.Add($"{p.NoEstimate} task{(p.NoEstimate == 1 ? " has" : "s have")} no estimate, so {(p.NoEstimate == 1 ? "isn't" : "aren't")} planned.");
            if (p.NoDueDate > 0) lines.Add($"{p.NoDueDate} task{(p.NoDueDate == 1 ? " has" : "s have")} no due date, so {(p.NoDueDate == 1 ? "isn't" : "aren't")} planned. Offer to set one if it's needed by a date.");
            if (!confirm) lines.Add("Ask the person to agree, then call pd_plan_week again with the same week and mode and confirm true.");
            return new McpReply(string.Join("\n", lines));
        });

    [McpServerTool(Name = "pd_move_blocks", Title = "Move planned blocks")]
    [Description(McpText.Intro + "Moves the caller's planned blocks that start in a time range to another day, keeping their times, or starting at toStart " +
                 "(e.g. \"move Wednesday afternoon to Thursday\": fromDay wed, fromStart 13:00, toDay thu). All or nothing: if any would clash with lunch, " +
                 "time off, a meeting or another block, nothing moves and the reply says why. Logged blocks never move. " + McpText.Scope)]
    public static Task<string> MoveBlocks(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("The day the blocks are on: a weekday, today, tomorrow or a date")] string fromDay,
        [Description("The day to move them to")] string toDay,
        [Description("Only blocks starting at or after this time, 24-hour (default: start of the day)")] string? fromStart = null,
        [Description("Only blocks starting before this time (default: end of the day)")] string? fromEnd = null,
        [Description("Start the first moved block at this time (default: keep the times)")] string? toStart = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_move_blocks", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            if (!TryDay(fromDay, out var from)) return McpReply.Fail($"Couldn't read the day \"{fromDay}\".");
            if (!TryDay(toDay, out var to)) return McpReply.Fail($"Couldn't read the day \"{toDay}\".");
            var s = TimeSpan.Zero;
            var e = TimeSpan.FromHours(24);
            if (fromStart != null && !TryTime(fromStart, out s)) return McpReply.Fail($"Couldn't read the time \"{fromStart}\". Use 24-hour times like 13:00.");
            if (fromEnd != null && !TryTime(fromEnd, out e)) return McpReply.Fail($"Couldn't read the time \"{fromEnd}\".");
            TimeSpan? at = null;
            if (toStart != null) { if (!TryTime(toStart, out var t)) return McpReply.Fail($"Couldn't read the time \"{toStart}\"."); at = t; }
            var (error, message) = await PlannerOps.MoveRange(db, config, c.UserId, from.Date + s, from.Date + e, to, at);
            return error != null ? McpReply.Fail(error) : new McpReply(message);
        });

    [McpServerTool(Name = "pd_resolve_missed", Title = "Answer a missed block")]
    [Description(McpText.Intro + "Catches up a missed planned block (one that ended without time logged), as the person says: did (log the block's hours, or " +
                 "hours if given), partly (log hours, and remainingHours is how much is left on the task), didnt (the time goes back to the list to plan), " +
                 "or taskdone (mark the task done, logging hours if given). Get the block ids from pd_get_my_schedule. " + McpText.Scope)]
    public static Task<string> ResolveMissed(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        AllocatedHoursForWeek allocated,
        [Description("The block number from pd_get_my_schedule")] int blockId,
        [Description("did, partly, didnt or taskdone")] string outcome,
        [Description("Hours actually worked (did and taskdone default to the block's length; needed for partly)")] decimal? hours = null,
        [Description("For partly: hours still to do on the task")] decimal? remainingHours = null,
        [Description("Only for a task without a project, department or work type: Admin, Training, Reporting or Other")] string? workType = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_resolve_missed", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            if (string.Equals(outcome?.Trim(), "taskdone", StringComparison.OrdinalIgnoreCase) && hours == null)
            {
                var block = await db.TaskSchedules.AsNoTracking().FirstOrDefaultAsync(b => b.Id == blockId && b.UserId == c.UserId);
                if (block != null) hours = PlannerRules.Hours(block.Start, block.End);
            }
            var (error, message) = await PlannerOps.Resolve(db, allocated, c.UserId, blockId, outcome, hours, remainingHours, workType);
            return error != null ? McpReply.Fail(error) : new McpReply(message);
        });

    [McpServerTool(Name = "pd_add_busy_blocks", Title = "Add meetings as busy time")]
    [Description(McpText.Intro + "Puts meetings into the caller's week planner as busy time, so planning goes around them, e.g. from a screenshot of their " +
                 "Outlook week: read it, list the meetings found (day, start, end) for the person to confirm, ask about anything cut off or unclear, then call this. " +
                 "Times are rounded out to half hours inside working hours. With replaceWeek (the default) earlier imported meetings for that week are replaced " +
                 "(time blocked out by hand stays). Labels are stored as \"Meeting\" unless keepTitles is true. Never moves planned blocks: clashes are listed. " + McpText.Scope)]
    public static Task<string> AddBusyBlocks(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("A date in the week, or this / next")] string weekStart,
        [Description("The meetings")] McpBusyInput[] blocks,
        [Description("Replace meetings imported before for that week (default true)")] bool replaceWeek = true,
        [Description("Keep meeting titles instead of \"Meeting\" (default false: other people's meeting names aren't stored)")] bool keepTitles = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_add_busy_blocks", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            if (!TryWeek(weekStart, out var monday)) return McpReply.Fail($"Couldn't read the week \"{weekStart}\".");
            var meetings = new List<IcsBusy>();
            foreach (var b in blocks ?? Array.Empty<McpBusyInput>())
            {
                if (!TryDay(b.Date, out var day)) return McpReply.Fail($"Couldn't read the day \"{b.Date}\". Nothing was added.");
                if (!TryTime(b.Start, out var s) || !TryTime(b.End, out var e) || e <= s)
                    return McpReply.Fail($"Couldn't read {b.Date} {b.Start}–{b.End} as a start and end. Nothing was added.");
                var date = day.Date < monday || day.Date >= monday.AddDays(7)
                    ? monday.AddDays(((int)day.DayOfWeek + 6) % 7) : day.Date;   // a weekday name means that day of the given week
                meetings.Add(new IcsBusy(date + s, date + e, b.Label ?? "Meeting"));
            }
            if (meetings.Count == 0 && !replaceWeek) return McpReply.Fail("Give at least one meeting.");
            var (added, days, clashes, lost) = await PlannerOps.SetBusy(db, config, c.UserId, meetings, monday, monday.AddDays(6), "Photo",
                keepTitles, replaceWeek ? new[] { "Ics", "Photo" } : Array.Empty<string>());
            var skipped = meetings.Count > 0 && added == 0 ? " None fell inside your working hours on working days." : "";
            return new McpReply($"Added {added} busy block{(added == 1 ? "" : "s")} for the week of {monday.ToString("d MMM", Uk)}" +
                (days.Count > 0 ? $" ({string.Join(", ", days.Select(d => d.ToString("ddd", Uk)))})" : "") + "." + skipped +
                (clashes.Count > 0 ? $"\nThese planned blocks now clash with a meeting (not moved): {string.Join("; ", clashes)}." : "") +
                (lost.Count > 0 ? $"\nThese allocated meetings are gone, so their time is back to plan: {string.Join("; ", lost)}." : ""));
        });

    [McpServerTool(Name = "pd_allocate_meeting", Title = "Allocate a meeting's time")]
    [Description(McpText.Intro + "Says ahead of a meeting what its time will go to, so the week can be planned around it: one of the caller's open tasks " +
                 "(the meeting then counts as time planned for that task, so Plan my week plans that much less for it), or Admin, Training, Reporting or Other. " +
                 "Nothing goes on the timesheet: the meeting is logged on the day, with this already picked. Get the #meeting id from pd_get_my_schedule. " +
                 "Projects and departments are picked on the Week page. Give neither taskId nor workType to clear it. " + McpText.Scope)]
    public static Task<string> AllocateMeeting(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("The meeting number from pd_get_my_schedule")] int meetingId,
        [Description("The task the meeting's time goes to")] int? taskId = null,
        [Description("Admin, Training, Reporting or Other, for a meeting that isn't time on a task")] string? workType = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_allocate_meeting", FeatureKeys.Planner, async c =>
        {
            if (await NeedsTasks(features, c) is { } no) return no;
            if (taskId != null && !string.IsNullOrWhiteSpace(workType)) return McpReply.Fail("Give a task or a work type, not both.");
            var (error, message) = await PlannerOps.AllocateBusy(db, c.UserId, meetingId, new PlannerBusyLogRequest { TaskId = taskId, WorkType = workType });
            return error != null ? McpReply.Fail(error) : new McpReply(message);
        });
}
