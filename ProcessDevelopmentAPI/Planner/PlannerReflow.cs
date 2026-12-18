using System.Collections.Concurrent;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// WEEK PLANNER, part 3 — the plan keeps itself right, so the person says what happened rather
// than rearranging blocks:
//   - a block that passes without being logged is marked Missed and its work moves to the next
//     free time (Reflow, run whenever the week is read); hours only reach the timesheet when the
//     person confirms them in the day's check-off
//   - "Something came up" blocks out the time and moves what was planned there
//   - dropping a block onto another swaps them; dropping it into a busy slot pushes the others later
//   - blocks left over once a task's hours are logged are taken out again
// Work is only ever moved forward into this week and next; blocks placed by hand stay where they
// are unless something lands on them.
// ============================================================

public class PlannerInterruptRequest
{
    public DateTime? Start        { get; set; }
    public DateTime? End          { get; set; }
    public string?   Label        { get; set; }
    public bool      Log          { get; set; }   // also put the time on the timesheet (needs one of the three below)
    public int?      ProjectId    { get; set; }
    public int?      DepartmentId { get; set; }
    public string?   WorkType     { get; set; }
}

public class PlannerRestoreRequest
{
    public List<PlannerBlockRequest> Blocks { get; set; } = new();   // TaskId is the block's id here
}

public class PlannerReviewItem
{
    public int      BlockId        { get; set; }
    public decimal  Hours          { get; set; }   // 0 = didn't do it
    public bool     Finished       { get; set; }
    public decimal? RemainingHours { get; set; }
    public string?  WorkType       { get; set; }
}

public class PlannerReviewRequest
{
    public List<PlannerReviewItem> Items { get; set; } = new();
}

public static partial class PlannerOps
{
    // One change to a person's plan at a time: the Today card and the Week both read the week at once
    static readonly ConcurrentDictionary<int, SemaphoreSlim> Locks = new();
    static async Task<IDisposable> Lock(int userId)
    {
        var gate = Locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync();
        return new Release(gate);
    }
    sealed class Release(SemaphoreSlim gate) : IDisposable { public void Dispose() => gate.Release(); }

    static string Short(string title) => title.Length > 60 ? title[..57] + "…" : title;

    // ── Moving work forward ──────────────────────────────────────────────────

    // Places hours (task → hours) in the next free time, this week and next, project hours first, spread over the days, then earliest due.
    // Blocks Plan my week made that haven't started shuffle to make room; blocks placed by hand stay.
    // Says where each task went. Pending changes must be saved first; saves.
    static async Task<List<string>> PlaceForward(AppDbContext db, IConfiguration config, int me, DateTime now, Dictionary<int, decimal> extra)
    {
        var notes = new List<string>();
        if (extra.Count == 0) return notes;
        var monday = PlannerRules.Monday(now);
        var horizon = monday.AddDays(14);
        var days = (await Week(db, config, me, monday)).Concat(await Week(db, config, me, monday.AddDays(7))).ToList();
        var existing = await db.TaskSchedules
            .Where(b => b.UserId == me && b.Start >= monday && b.Start < horizon && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed).ToListAsync();
        var remove = existing.Where(b => !b.Pinned && b.Status == PlannerCodes.Planned && b.Start >= PlannerRules.CeilSlot(now)).ToList();
        var taken = existing.Except(remove).Where(b => b.Status == PlannerCodes.Logged || b.End > now).Select(b => (b.Start, b.End))
            .Concat(await Busy(db, me, monday, horizon)).ToList();

        var ids = extra.Keys.Concat(remove.Select(b => b.TaskId)).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => ids.Contains(t.Id) && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled && t.Status != TaskCodes.WithOthers).ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, false)).ToDictionary(v => v.Id);
        var planned = await FuturePlanned(db, ids, now);
        foreach (var b in remove) planned[b.TaskId] = planned.GetValueOrDefault(b.TaskId) - PlannerRules.Hours(b.Start, b.End);

        var wanted = new List<PlanTask>();
        foreach (var t in tasks)
        {
            var hours = extra.GetValueOrDefault(t.Id) + remove.Where(b => b.TaskId == t.Id).Sum(b => PlannerRules.Hours(b.Start, b.End));
            // Never more than the task has left
            if (views[t.Id].RemainingHours != null) hours = Math.Min(hours, PlannerRules.ToPlan(views[t.Id].RemainingHours, Math.Max(0, planned.GetValueOrDefault(t.Id))));
            if (hours > 0) wanted.Add(new PlanTask(t.Id, t.Title, t.DueDate, hours, t.StartDate, t.Source == BudgetRules.Source));
        }
        var plan = PlannerRules.PlanWeek(wanted, days, taken, now);

        // A block that comes out where it already was is left alone (so Outlook sees no change)
        var shuffled = 0;
        foreach (var p in plan.Blocks)
        {
            var same = remove.FirstOrDefault(b => b.TaskId == p.TaskId && b.Start == p.Start && b.End == p.End);
            if (same != null) { remove.Remove(same); continue; }
            db.TaskSchedules.Add(new TaskSchedule { TaskId = p.TaskId, UserId = me, Start = p.Start, End = p.End, Pinned = false });
            if (!extra.ContainsKey(p.TaskId)) shuffled++;
        }
        db.TaskSchedules.RemoveRange(remove);
        await db.SaveChangesAsync();

        foreach (var t in tasks.Where(t => extra.ContainsKey(t.Id)))
        {
            var placed = plan.Blocks.Where(b => b.TaskId == t.Id).OrderBy(b => b.Start).ToList();
            var left = plan.Unplaced.FirstOrDefault(u => u.TaskId == t.Id)?.Hours ?? 0;
            if (placed.Count > 0)
                notes.Add($"{Short(t.Title)} → {string.Join(", ", placed.Select(b => When(b.Start, b.End)))}" +
                          (left > 0 ? $" ({left:0.##}h more didn't fit: it's in To plan)" : ""));
            else if (left > 0)
                notes.Add($"{Short(t.Title)}: no room for {left:0.##}h in the next two weeks, so it's in To plan");
        }
        if (shuffled > 0) notes.Add($"{shuffled} other block{(shuffled == 1 ? "" : "s")} shuffled to make room");
        return notes;
    }

    // Blocks that passed without being logged are marked Missed and their work moves forward; then
    // blocks no longer needed (the task's hours are logged, or its estimate was cut) come out.
    // seed: hours to move for other reasons (an interruption, a block pushed off its day).
    // Returns what changed, for the person to see. Saves.
    public static async Task<List<string>> Reflow(AppDbContext db, IConfiguration config, int me, DateTime now, Dictionary<int, decimal>? seed = null)
    {
        var extra = seed ?? new Dictionary<int, decimal>();
        // Contractors on site first (HS App): planned work under new contractor time moves on with the rest
        foreach (var (taskId, hours) in await SyncContractors(db, config, me, now))
            extra[taskId] = extra.GetValueOrDefault(taskId) + hours;
        var passed = await db.TaskSchedules
            .Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.End <= now && b.Start >= now.Date.AddDays(-CatchUpDays)).ToListAsync();
        if (passed.Count > 0)
        {
            var ids = passed.Select(b => b.TaskId).Distinct().ToList();
            var open = await db.Tasks.AsNoTracking()
                .Where(t => ids.Contains(t.Id) && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .ToDictionaryAsync(t => t.Id, t => t.Status);
            foreach (var b in passed.Where(b => open.ContainsKey(b.TaskId)))
            {
                b.Status = PlannerCodes.Missed;
                b.UpdatedAt = DateTime.UtcNow;
                // A blocked task can't be worked on: its hours wait in To plan. One with others isn't yours to do.
                if (open[b.TaskId] != TaskCodes.Blocked && open[b.TaskId] != TaskCodes.WithOthers) extra[b.TaskId] = extra.GetValueOrDefault(b.TaskId) + PlannerRules.Hours(b.Start, b.End);
            }
            await db.SaveChangesAsync();
        }
        var notes = await PlaceForward(db, config, me, now, extra);
        notes.AddRange(await TrimSurplus(db, me, now));
        return notes;
    }

    // A task with more time planned ahead than it has left (blocks, and meetings allocated to it):
    // Plan my week's blocks come out, latest first
    static async Task<List<string>> TrimSurplus(AppDbContext db, int me, DateTime now)
    {
        var notes = new List<string>();
        var future = await db.TaskSchedules.Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.End > now).ToListAsync();
        if (!future.Any(b => !b.Pinned && b.Start >= now)) return notes;
        var ids = future.Select(b => b.TaskId).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking().Where(t => ids.Contains(t.Id) && !t.IsDraft).ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, false)).ToDictionary(v => v.Id);
        var meetings = await MeetingHours(db, ids, now);
        foreach (var t in tasks)
        {
            if (views[t.Id].RemainingHours is not { } remaining) continue;
            var mine = future.Where(b => b.TaskId == t.Id).ToList();
            var inMeetings = meetings.GetValueOrDefault(t.Id);
            var surplus = mine.Sum(b => PlannerRules.Hours(b.Start > now ? b.Start : now, b.End)) + inMeetings - remaining;
            if (surplus < 0.5m) continue;
            var cut = 0m;
            foreach (var b in mine.Where(b => !b.Pinned && b.Start >= now).OrderByDescending(b => b.Start))
            {
                if (surplus < 0.5m) break;
                var len = PlannerRules.Hours(b.Start, b.End);
                var take = Math.Min(len, Math.Floor(surplus * 2) / 2);
                if (len - take < 0.5m) { take = len; db.TaskSchedules.Remove(b); }
                else { b.End = b.End.AddMinutes(-(double)(take * 60)); b.Sequence++; b.UpdatedAt = DateTime.UtcNow; }
                surplus -= take;
                cut += take;
            }
            if (cut > 0) notes.Add($"{Short(t.Title)}: {cut:0.##}h taken out of the plan, as " +
                                   (inMeetings > 0 ? $"{inMeetings:0.##}h of meetings count towards it" : "that work is already done"));
        }
        if (notes.Count > 0) await db.SaveChangesAsync();
        return notes;
    }

    // ── Making room for a block ──────────────────────────────────────────────

    public record RoomResult(string? Error, List<(int Id, DateTime Start, DateTime End)> Before, Dictionary<int, decimal> Overflow, int Pushed);

    // Clears [start, end) on its day for the block `self` (null for a new one): the person's other
    // blocks that haven't started slide later (PlannerRules.Push); ones with no room left that day are
    // removed and their hours returned as Overflow, for PlaceForward. Meetings, lunch, logged blocks
    // and a block under way don't move, so landing on those is an error. The caller saves.
    static async Task<RoomResult> MakeRoom(AppDbContext db, IConfiguration config, int me, TaskSchedule? self, DateTime start, DateTime end, DateTime now, bool startChanged)
    {
        var none = new List<(int, DateTime, DateTime)>();
        var day = await DayOf(db, config, me, start);
        var selfId = self?.Id ?? 0;
        var blocks = await db.TaskSchedules
            .Where(b => b.UserId == me && b.Start >= day.Date && b.Start < day.Date.AddDays(1) && b.Id != selfId
                        && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed).ToListAsync();
        var movable = blocks.Where(b => b.Status == PlannerCodes.Planned && b.Start >= now).ToList();
        var fixedTimes = blocks.Except(movable).Where(b => b.Status == PlannerCodes.Logged || b.End > now).Select(b => (b.Start, b.End))
            .Concat(await Busy(db, me, day.Date, day.Date.AddDays(1))).ToList();
        var error = PlannerRules.CheckBlock(start, end, day, fixedTimes, now, startChanged);
        if (error != null) return new(error, none, new(), 0);

        var push = PlannerRules.Push(day, fixedTimes.Append((start, end)), movable.Select(b => (b.Id, b.Start, b.End)));
        var before = new List<(int, DateTime, DateTime)>();
        var overflow = new Dictionary<int, decimal>();
        foreach (var b in movable)
        {
            if (push.Moves.TryGetValue(b.Id, out var to))
            {
                before.Add((b.Id, b.Start, b.End));
                (b.Start, b.End) = to;
                b.Sequence++;
                b.UpdatedAt = DateTime.UtcNow;
            }
            else if (push.Overflow.Contains(b.Id))
            {
                overflow[b.TaskId] = overflow.GetValueOrDefault(b.TaskId) + PlannerRules.Hours(b.Start, b.End);
                db.TaskSchedules.Remove(b);
            }
        }
        return new(null, before, overflow, push.Moves.Count + push.Overflow.Count);
    }

    static string PushedText(RoomResult room, List<string> notes) =>
        room.Pushed == 0 ? "" :
        $" {room.Pushed} block{(room.Pushed == 1 ? "" : "s")} moved later to make room." + (notes.Count > 0 ? " " + string.Join("; ", notes) + "." : "");

    // Move or resize a block. Dropped onto another block that hasn't started, the two swap places;
    // otherwise whatever is in the way slides later. Undo: where everything was (null when a block
    // went to another day, which can't be put back in one go).
    public static async Task<(string? Error, string Message, object? Undo)> MoveBlock(AppDbContext db, IConfiguration config, int me, int id, DateTime? newStart, DateTime? newEnd)
    {
        using var _ = await Lock(me);
        var now = DateTime.Now;
        var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
        if (block == null) return ("That block wasn't found.", "", null);
        if (block.Status == PlannerCodes.Missed) return ("That block has passed, and its work has already moved forward.", "", null);
        if (block.Status != PlannerCodes.Planned) return ("Time is logged against that block, so it stays where it is.", "", null);
        var start = newStart ?? block.Start;
        var end = newEnd ?? start + (block.End - block.Start);
        var resized = start == block.Start;
        var was = (block.Id, block.Start, block.End);
        object Undo(IEnumerable<(int Id, DateTime Start, DateTime End)> all) =>
            all.Select(x => new { taskId = x.Id, start = Local(x.Start), end = Local(x.End) }).ToList();

        // Swap: dropped onto another block that hasn't started (covering at least half of the shorter
        // of the two). Each takes the other's place, lined up at its start or, failing that, its end.
        // When the two won't fit in each other's places, it falls through to pushing.
        if (!resized && block.Start >= PlannerRules.FloorSlot(now))
        {
            var (lenA, dropEnd) = (block.End - block.Start, start + (block.End - block.Start));
            var target = (await db.TaskSchedules.Where(b => b.UserId == me && b.Id != id && b.Status == PlannerCodes.Planned
                    && b.Start >= now && b.Start < dropEnd && b.End > start).ToListAsync())
                .Select(b => (B: b, Overlap: (b.End < dropEnd ? b.End : dropEnd) - (b.Start > start ? b.Start : start)))
                .Where(x => x.Overlap.Ticks * 2 >= Math.Min(lenA.Ticks, (x.B.End - x.B.Start).Ticks))
                .OrderByDescending(x => x.Overlap).Select(x => x.B).FirstOrDefault();
            if (target != null)
            {
                var lenT = target.End - target.Start;
                var aOthers = (await Others(db, me, target.Start, block.Id)).Where(o => o != (target.Start, target.End)).ToList();
                var tOthers = (await Others(db, me, block.Start, target.Id)).Where(o => o != (block.Start, block.End)).ToList();
                var (aDay, tDay) = (await DayOf(db, config, me, target.Start), await DayOf(db, config, me, block.Start));
                foreach (var aStart in new[] { target.Start, target.End - lenA }.Distinct())
                    foreach (var tStart in new[] { block.Start, block.End - lenT }.Distinct())
                    {
                        if (PlannerRules.CheckBlock(aStart, aStart + lenA, aDay, aOthers, now) != null ||
                            PlannerRules.CheckBlock(tStart, tStart + lenT, tDay, tOthers.Append((aStart, aStart + lenA)), now) != null) continue;
                        var targetWas = (target.Id, target.Start, target.End);
                        (block.Start, block.End, target.Start, target.End) = (aStart, aStart + lenA, tStart, tStart + lenT);
                        foreach (var b in new[] { block, target }) { b.Sequence++; b.Pinned = true; b.UpdatedAt = DateTime.UtcNow; }
                        await db.SaveChangesAsync();
                        var title = await db.Tasks.AsNoTracking().Where(t => t.Id == target.TaskId).Select(t => t.Title).FirstOrDefaultAsync() ?? "the other block";
                        return (null, $"Swapped with {Short(title)}: now {When(block.Start, block.End)}.", Undo(new[] { was, targetWas }));
                    }
            }
        }
        // Dragged past the end of the day: it stops at the end
        if (!resized && (await DayOf(db, config, me, start)) is { Working: true } dropDay && end > dropDay.Closes && dropDay.Closes - (end - start) >= dropDay.Opens)
            (start, end) = (dropDay.Closes - (end - start), dropDay.Closes);

        var room = await MakeRoom(db, config, me, block, start, end, now, startChanged: !resized);
        if (room.Error != null) return (room.Error, "", null);
        block.Start = start;
        block.End = end;
        block.Sequence++;
        block.Pinned = true;
        block.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var notes = await PlaceForward(db, config, me, now, room.Overflow);
        return (null, (resized ? $"Now {When(start, end)}." : $"Moved to {When(start, end)}.") + PushedText(room, notes),
            room.Overflow.Count == 0 ? Undo(room.Before.Prepend(was)) : null);
    }

    // Undo for a move, swap or push: puts blocks back where they were, all or nothing
    public static async Task<(string? Error, string Message)> Restore(AppDbContext db, IConfiguration config, int me, List<PlannerBlockRequest> items)
    {
        using var _ = await Lock(me);
        var now = DateTime.Now;
        var ids = items.Where(i => i.TaskId != null).Select(i => i.TaskId!.Value).ToList();
        var blocks = await db.TaskSchedules.Where(b => ids.Contains(b.Id) && b.UserId == me && b.Status == PlannerCodes.Planned).ToListAsync();
        if (items.Count == 0 || blocks.Count != items.Count || items.Any(i => i.Start == null || i.End == null)) return ("Those blocks have changed since, so they can't be put back.", "");
        foreach (var i in items)
        {
            var b = blocks.First(x => x.Id == i.TaskId);
            var others = (await db.TaskSchedules.AsNoTracking()
                    .Where(x => x.UserId == me && x.Start >= i.Start!.Value.Date && x.Start < i.Start.Value.Date.AddDays(1)
                                && x.Status != PlannerCodes.Returned && x.Status != PlannerCodes.Missed)
                    .Select(x => new { x.Id, x.Start, x.End }).ToListAsync())
                .Where(x => !ids.Contains(x.Id)).Select(x => (x.Start, x.End))
                .Concat(await Busy(db, me, i.Start!.Value.Date, i.Start.Value.Date.AddDays(1)))
                .Concat(items.Where(o => o != i && o.Start!.Value.Date == i.Start.Value.Date).Select(o => (o.Start!.Value, o.End!.Value)));
            var error = PlannerRules.CheckBlock(i.Start.Value, i.End!.Value, await DayOf(db, config, me, i.Start.Value), others, now, startChanged: i.Start != b.Start);
            if (error != null) return ($"Can't undo: {error}", "");
        }
        foreach (var i in items)
        {
            var b = blocks.First(x => x.Id == i.TaskId);
            (b.Start, b.End) = (i.Start!.Value, i.End!.Value);
            b.Sequence++;
            b.UpdatedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
        return (null, "Put back.");
    }

    // ── Something came up ────────────────────────────────────────────────────
    // Blocks out the time, moves what was planned there to the next free time, and (when asked)
    // puts the time on the timesheet for a project, a department or Admin/Training/…
    public static async Task<(string? Error, string Message)> Interrupt(AppDbContext db, IConfiguration config, AllocatedHoursForWeek allocated, int me, PlannerInterruptRequest r)
    {
        if (r.Start == null || r.End == null) return ("Say when it started and how long it took.", "");
        var (start, end) = (r.Start.Value, r.End.Value);
        var now = DateTime.Now;
        var day = await DayOf(db, config, me, start);
        if (!day.Working) return ("That isn't one of your working days.", "");
        if (start.Date < now.Date) return ("That day has gone. Add the time on your timesheet instead.", "");
        if (start < day.Opens) start = day.Opens;
        if (end > day.Closes) end = day.Closes;
        if (!PlannerRules.OnSlot(start) || !PlannerRules.OnSlot(end) || end <= start) return ("Use whole half hours inside your working day.", "");
        if (r.Log)
        {
            var picked = (r.ProjectId != null ? 1 : 0) + (r.DepartmentId != null ? 1 : 0) + (string.IsNullOrWhiteSpace(r.WorkType) ? 0 : 1);
            if (picked != 1) return ("Pick what it was for, so the time can go on your timesheet.", "");
            if (start.Date > now.Date) return ("Time can only go on the timesheet on the day. Untick Log, or pick today.", "");
        }

        using var _ = await Lock(me);
        var row = new CalendarBusy { UserId = me, Start = start, End = end, Label = TaskOps.Clean(r.Label, 200) ?? "Something came up", Source = "Manual" };
        db.CalendarBusy.Add(row);

        // What was planned there moves. A block keeps the part before the interruption when it's
        // already under way, or when that part is a useful length; otherwise the whole block moves.
        var hit = await db.TaskSchedules
            .Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.Start < end && b.End > start && b.End > now).ToListAsync();
        var moved = new Dictionary<int, decimal>();
        foreach (var b in hit)
        {
            var keep = b.Start < start && (b.Start <= now || PlannerRules.Hours(b.Start, start) >= PlannerRules.MinPlanHours);
            var from = keep ? start : b.Start > now ? b.Start : PlannerRules.FloorSlot(now);   // hours still to come
            moved[b.TaskId] = moved.GetValueOrDefault(b.TaskId) + PlannerRules.Hours(from, b.End);
            if (keep) { b.End = start; b.Sequence++; b.UpdatedAt = DateTime.UtcNow; }
            else db.TaskSchedules.Remove(b);
        }
        await db.SaveChangesAsync();
        var notes = await Reflow(db, config, me, now, moved);

        var message = $"Blocked out {When(start, end)}.";
        if (hit.Count > 0) message += $" {hit.Count} planned block{(hit.Count == 1 ? " was" : "s were")} in the way and {(hit.Count == 1 ? "has" : "have")} moved.";
        if (notes.Count > 0) message += " " + string.Join("; ", notes) + ".";
        if (r.Log)
        {
            var (error, logged) = await LogBusy(db, allocated, me, row.Id, new PlannerBusyLogRequest
                { ProjectId = r.ProjectId, DepartmentId = r.DepartmentId, WorkType = r.WorkType, Notes = r.Label });
            message += error != null ? $" The time wasn't logged: {error}" : " " + logged;
        }
        return (null, message);
    }

    // ── Checking off the day ─────────────────────────────────────────────────
    // One answer per passed block: hours done (0 = didn't), and whether the task is finished
    public static async Task<(int Done, List<string> Problems)> Review(AppDbContext db, IConfiguration config, AllocatedHoursForWeek allocated, int me, List<PlannerReviewItem> items)
    {
        var problems = new List<string>();
        var done = 0;
        foreach (var i in items)
        {
            var block = await db.TaskSchedules.AsNoTracking().FirstOrDefaultAsync(b => b.Id == i.BlockId && b.UserId == me);
            if (block == null) continue;
            var length = PlannerRules.Hours(block.Start, block.End);
            var outcome = i.Hours <= 0 ? (i.Finished ? "taskdone" : "didnt") : i.Finished ? "taskdone" : i.Hours == length && i.RemainingHours == null ? "did" : "partly";
            var (error, _) = await Resolve(db, allocated, me, i.BlockId, outcome, i.Hours <= 0 ? null : i.Hours, i.RemainingHours, i.WorkType);
            if (error != null)
            {
                var title = await db.Tasks.AsNoTracking().Where(t => t.Id == block.TaskId).Select(t => t.Title).FirstOrDefaultAsync();
                problems.Add($"{Short(title ?? "A block")}: {error}");
            }
            else done++;
        }
        return (done, problems);
    }

    // A task's blocks, oldest first, for "where am I up to": what was logged, missed, and still to come
    public static object BlockSummary(TaskSchedule b, DateTime now) => new
    {
        b.Id, start = Local(b.Start), end = Local(b.End), hours = PlannerRules.Hours(b.Start, b.End), b.LoggedHours,
        state = b.Status == PlannerCodes.Logged ? "logged" : b.Status == PlannerCodes.Missed || b.End <= now ? "missed" : b.Start <= now ? "now" : "planned"
    };

    public static void MapPlannerReflow(this WebApplication app)
    {
        var planner = app.MapGroup("/api/planner").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks).RequireFeature(FeatureKeys.Planner);
        static IResult Bad(string message) => Results.BadRequest(new { success = false, message });

        planner.MapPost("/interrupt", async (PlannerInterruptRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var (error, message) = await Interrupt(db, config, allocated, FeatureAuth.UserId(user)!.Value, r);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message });
        });

        planner.MapPost("/blocks/restore", async (PlannerRestoreRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var (error, message) = await Restore(db, config, FeatureAuth.UserId(user)!.Value, r.Blocks);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message });
        });

        planner.MapPost("/review", async (PlannerReviewRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var (done, problems) = await Review(db, config, allocated, FeatureAuth.UserId(user)!.Value, r.Items);
            return Results.Ok(new
            {
                success = problems.Count == 0, done, problems,
                message = $"{done} block{(done == 1 ? "" : "s")} checked off." + (problems.Count > 0 ? $" {problems.Count} couldn't be saved." : "")
            });
        });
    }
}
