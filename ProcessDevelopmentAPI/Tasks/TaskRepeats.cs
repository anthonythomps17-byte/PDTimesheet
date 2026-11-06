using Microsoft.EntityFrameworkCore;

// ============================================================
// MY TASKS — repeating tasks. A task is made to repeat from its due date; its details and the
// schedule are kept in projects.TaskRepeats, and TaskRepeatService makes a copy for every
// scheduled date as it arrives, whether or not the last copy is finished. Ticking off the newest
// copy makes the next one at once (MakeNextOnDone). Changing the newest copy changes the copies
// still to come.
// ============================================================

public static class TaskRepeatOps
{
    // Start, change or (unit empty) stop the task's schedule. The caller has checked the user may edit
    // the task. A task with no due date gets the first scheduled date from today. Saves.
    public static async Task<string?> Set(AppDbContext db, TaskItem task, int me, TaskRepeatRequest? r)
    {
        var repeat = task.RepeatId != null ? await db.TaskRepeats.FindAsync(task.RepeatId.Value) : null;

        if (string.IsNullOrWhiteSpace(r?.Unit))
        {
            if (repeat == null || !repeat.IsActive) return null;
            repeat.IsActive = false;
            repeat.NextDate = null;
            repeat.UpdatedAt = DateTime.UtcNow;
            Note(db, task, me, $"Stopped repeating ({RepeatRules.Describe(repeat.Rule())})");
            await db.SaveChangesAsync();
            return null;
        }

        if (task.MeetingId != null) return "Meeting actions can't repeat. Add a repeating task on My Day instead.";
        if (task.AssigneeId == null) return "Give the task an owner before making it repeat.";
        if (!TaskCodes.IsOpen(task.Status)) return "Reopen the task before making it repeat.";

        var today = DateTime.Today;
        var unit = RepeatRules.Units.FirstOrDefault(u => u.Equals(r!.Unit!.Trim(), StringComparison.OrdinalIgnoreCase));
        var start = (task.DueDate ?? today).Date;
        var days = (r!.Days ?? Array.Empty<int>()).Distinct().OrderBy(d => d).ToArray();
        if (unit == RepeatRules.Week && days.Length == 0) days = new[] { RepeatRules.IsoDay(start) };
        var monthDay = unit == RepeatRules.Month ? r.MonthDay ?? start.Day : (int?)null;
        var error = RepeatRules.Check(unit, r.Every, days, monthDay, start, r.EndDate);
        if (error != null) return error;

        var rule = new RepeatRule(unit!, r.Every, unit == RepeatRules.Week ? days : Array.Empty<int>(), monthDay, start, r.EndDate?.Date);
        // A task with no date takes the first scheduled day; then copies start after it (or today, if it's overdue)
        if (task.DueDate == null)
        {
            task.DueDate = RepeatRules.OnOrAfter(rule, today);
            if (task.DueDate == null) return "That schedule has no dates left. Check the end date.";
            rule = rule with { Start = task.DueDate.Value };
        }
        var isNew = repeat == null || !repeat.IsActive;
        // Never a second copy for a date that already has one: start after the newest copy made so far
        var newestDue = isNew ? null : await db.Tasks.Where(t => t.RepeatId == repeat!.Id).MaxAsync(t => t.DueDate);
        var from = new[] { task.DueDate.Value.AddDays(1), today, (newestDue ?? DateTime.MinValue).AddDays(1) }.Max();
        var next = RepeatRules.OnOrAfter(rule, from);

        if (isNew)
        {
            repeat = new TaskRepeat { CreatedById = me, CreatedAt = DateTime.UtcNow };
            db.TaskRepeats.Add(repeat);
        }
        // Only a new repeat or the newest copy sets what future copies look like
        if (isNew || await db.Tasks.Where(t => t.RepeatId == repeat!.Id).MaxAsync(t => (int?)t.Id) == task.Id) CopyDetails(task, repeat!);
        repeat!.Unit = rule.Unit;
        repeat.Every = rule.Every;
        repeat.Days = rule.Days.Length > 0 ? string.Join(",", rule.Days) : null;
        repeat.MonthDay = rule.MonthDay;
        repeat.StartDate = rule.Start;
        repeat.EndDate = rule.End;
        repeat.NextDate = next;
        repeat.IsActive = true;
        repeat.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        task.RepeatId = repeat.Id;
        task.UpdatedAt = DateTime.UtcNow;
        Note(db, task, me, $"{(isNew ? "Repeats" : "Repeat changed")}: {RepeatRules.Describe(rule)}");
        await db.SaveChangesAsync();
        return null;
    }

    // Changes to the newest copy carry on to the copies still to come. The caller saves.
    public static async Task SyncFromNewest(AppDbContext db, TaskItem task)
    {
        if (task.RepeatId == null) return;
        var repeat = await db.TaskRepeats.FindAsync(task.RepeatId.Value);
        if (repeat == null || !repeat.IsActive) return;
        var newest = await db.Tasks.Where(t => t.RepeatId == repeat.Id).MaxAsync(t => (int?)t.Id);
        if (newest != task.Id || task.AssigneeId == null) return;
        CopyDetails(task, repeat);
        repeat.UpdatedAt = DateTime.UtcNow;
    }

    static void CopyDetails(TaskItem task, TaskRepeat repeat)
    {
        repeat.Title = task.Title;
        repeat.Notes = task.Notes;
        repeat.ProjectId = task.ProjectId;
        repeat.PhaseId = task.PhaseId;
        repeat.DepartmentId = task.DepartmentId;
        repeat.WorkType = task.WorkType;
        repeat.EstHours = task.EstHours;
        repeat.AssigneeId = task.AssigneeId!.Value;
        repeat.AssignedById = task.AssignedById != null && task.AssignedById != task.AssigneeId ? task.AssignedById : null;
    }

    static void Note(AppDbContext db, TaskItem task, int me, string text) =>
        db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = text, IsSystem = true, CreatedAt = DateTime.UtcNow });

    // A new copy for one scheduled date. Copies a manager set up for someone count as accepted:
    // they agreed to the repeat once, not every time.
    static TaskItem Copy(TaskRepeat r, DateTime due) => new()
    {
        Title = r.Title, Notes = r.Notes,
        ProjectId = r.ProjectId, PhaseId = r.PhaseId, DepartmentId = r.DepartmentId, WorkType = r.WorkType,
        EstHours = r.EstHours, RemainingHours = r.EstHours, RemainingUpdatedAt = r.EstHours != null ? DateTime.UtcNow : null, DueDate = due,
        AssigneeId = r.AssigneeId, CreatedById = r.CreatedById,
        AssignedById = r.AssignedById, Accepted = r.AssignedById != null ? true : null,
        Source = TaskCodes.Repeat, RepeatId = r.Id,
        CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
    };

    // Ticking off the newest copy makes the next one straight away, so it's on the list (and can be
    // planned) instead of disappearing until its date. It keeps the same lead time: a copy due on the
    // 28th that could start on the 14th makes one due next month that can start 14 days before.
    // An older copy ticked off late makes nothing (a newer one exists). The caller saves.
    public static async Task<DateTime?> MakeNextOnDone(AppDbContext db, TaskItem done)
    {
        if (done.RepeatId == null) return null;
        var r = await db.TaskRepeats.FindAsync(done.RepeatId.Value);
        if (r == null || !r.IsActive || r.NextDate == null) return null;
        if (await db.Tasks.Where(t => t.RepeatId == r.Id).MaxAsync(t => t.Id) != done.Id) return null;

        var due = r.NextDate.Value;
        var copy = Copy(r, due);
        if (done.StartDate != null && done.DueDate != null && done.StartDate < done.DueDate)
            copy.StartDate = due - (done.DueDate.Value - done.StartDate.Value);
        db.Tasks.Add(copy);
        r.NextDate = RepeatRules.OnOrAfter(r.Rule(), due.AddDays(1));
        if (r.NextDate == null) r.IsActive = false;   // that was the last date
        r.UpdatedAt = DateTime.UtcNow;
        return due;
    }

    // Undoing Done (or reopening) takes back the copy that ticking it off made early, as long as it's
    // untouched: still To do, nothing logged or planned, and its date hasn't come yet. The caller saves.
    public static async Task TakeBackEarlyCopy(AppDbContext db, TaskItem reopened, DateTime today)
    {
        if (reopened.RepeatId == null) return;
        var r = await db.TaskRepeats.FindAsync(reopened.RepeatId.Value);
        if (r == null) return;
        // Stopped since (rather than ended by reaching its last date): the copies made stay
        if (!r.IsActive && (r.EndDate == null || r.NextDate != null)) return;
        var next = await db.Tasks.Where(t => t.RepeatId == r.Id && t.Id > reopened.Id).OrderBy(t => t.Id).ToListAsync();
        if (next.Count != 1) return;
        var copy = next[0];
        if (copy.Status != TaskCodes.ToDo || copy.DueDate == null || copy.DueDate.Value.Date <= today) return;
        if (await db.TimesheetEntries.AnyAsync(e => e.TaskId == copy.Id) || await db.TaskSchedules.AnyAsync(b => b.TaskId == copy.Id)
            || await db.TaskComments.AnyAsync(c => c.TaskId == copy.Id)) return;
        db.Tasks.Remove(copy);
        r.NextDate = copy.DueDate.Value.Date;
        r.IsActive = true;
        r.UpdatedAt = DateTime.UtcNow;
    }

    // Makes every copy that's due (TaskRepeatService calls this every 15 minutes). Returns how many.
    public static async Task<int> MakeDueCopies(AppDbContext db, DateTime today, ILogger logger)
    {
        var due = await db.TaskRepeats.Where(r => r.IsActive && r.NextDate != null && r.NextDate <= today).ToListAsync();
        if (due.Count == 0) return 0;
        var owners = due.Select(r => r.AssigneeId).Distinct().ToList();
        var active = (await db.Users.AsNoTracking().Where(u => owners.Contains(u.UserId) && u.IsActive).Select(u => u.UserId).ToListAsync()).ToHashSet();

        var made = 0;
        foreach (var r in due)
        {
            if (!active.Contains(r.AssigneeId))
            {
                r.IsActive = false;   // the owner has left: stop rather than fill a list nobody reads
                r.NextDate = null;
                logger.LogInformation("Repeat {Id} \"{Title}\" stopped: its owner is no longer active", r.Id, r.Title);
                continue;
            }
            var dates = RepeatRules.Due(r.Rule(), r.NextDate!.Value, today, out var following);
            foreach (var d in dates) db.Tasks.Add(Copy(r, d));
            made += dates.Count;
            r.NextDate = following;
            if (following == null) r.IsActive = false;   // reached its end date
            r.UpdatedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
        return made;
    }
}

// Checks every 15 minutes (first check 30 seconds after the API starts) for repeating tasks whose next
// date has arrived, so a copy appears on My Day just after midnight, or soon after a restart.
public sealed class TaskRepeatService : BackgroundService
{
    readonly IServiceScopeFactory scopes;
    readonly ILogger<TaskRepeatService> logger;

    public TaskRepeatService(IServiceScopeFactory scopes, ILogger<TaskRepeatService> logger)
    {
        this.scopes = scopes;
        this.logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken); } catch (OperationCanceledException) { return; }
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var made = await TaskRepeatOps.MakeDueCopies(db, DateTime.Today, logger);
                if (made > 0) logger.LogInformation("Made {Count} repeating task copies", made);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(ex, "Making repeating tasks failed; will retry");
            }
            try { await Task.Delay(TimeSpan.FromMinutes(15), stoppingToken); } catch (OperationCanceledException) { return; }
        }
    }
}
