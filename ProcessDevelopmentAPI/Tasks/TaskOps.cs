using System.Globalization;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MY TASKS — the operations behind both the REST endpoints (TaskEndpoints) and the Claude tools
// (Mcp/TaskTools), so the rules live in one place. Each returns the error to show, or null.
// ============================================================

// The timesheet's allocated hours for a user's week (CalculateAllocatedHours in Program.cs)
public delegate Task<decimal> AllocatedHoursForWeek(AppDbContext db, int userId, DateTime weekStart);

public record LogTimeResult(string? Error, string Message, decimal LoggedHours, decimal DayTotal, decimal? RemainingHours = null, int? EntryId = null);

public static class TaskOps
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    public static string? Clean(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > max ? s.Trim()[..max] : s.Trim());

    // A new due date, noted in the task's history
    public static void MoveDue(AppDbContext db, TaskItem task, int me, DateTime? due)
    {
        if (due?.Date == task.DueDate?.Date) return;
        static string Text(DateTime? d) => d?.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) ?? "none";
        db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow, Text = $"Due: {Text(task.DueDate)} → {Text(due)}" });
        task.DueDate = due?.Date;
    }

    public static string DayText(DateTime d) => d.ToString("ddd dd/MM", Uk);
    public static bool IsOpenProject(Project p) => p.IsActive && p.Status != "Complete" && p.Status != "Inactive";

    public static bool CanEdit(TaskItem t, int me, bool manager) =>
        manager || t.AssigneeId == me || t.CreatedById == me || t.AssignedById == me;

    // A task the user may change: (task, null) or (null, why not); NotFound tells 404 from 403
    public static async Task<(TaskItem? Task, string? Error, bool NotFound)> Find(AppDbContext db, int id, int me, bool manager)
    {
        var task = await db.Tasks.FindAsync(id);
        if (task == null || task.IsDraft) return (null, "Task not found.", true);
        if (!CanEdit(task, me, manager)) return (null, "You can only change tasks you own, created or were assigned.", false);
        return (task, null, false);
    }

    public static string? CheckDue(DateTime? due) =>
        due != null && (due.Value.Year < 2000 || due.Value.Year > 2100) ? "Enter a due date as dd/mm/yyyy." : null;

    public static string? CheckStart(DateTime? start, DateTime? due) =>
        start != null && (start.Value.Year < 2000 || start.Value.Year > 2100) ? "Enter a start date as dd/mm/yyyy."
        : start != null && due != null && start.Value.Date > due.Value.Date ? "The start date is after the due date."
        : null;

    public static string? CheckEst(decimal? est) =>
        est != null && (est <= 0 || est >= 1000) ? "Estimated hours must be more than 0 and under 1000." : null;

    // The project must exist (and be open, unless the task already has it); the phase must be on it
    public static async Task<string?> CheckProjectAndPhase(AppDbContext db, int? projectId, int? phaseId, int? currentProjectId)
    {
        if (projectId != null)
        {
            var project = await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId);
            if (project == null) return "That project wasn't found.";
            if (!IsOpenProject(project) && projectId != currentProjectId) return $"{project.ProjectName} is closed. Pick an open project.";
        }
        if (phaseId != null)
        {
            if (projectId == null) return "Pick a project before a phase.";
            if (!await db.ProjectPhases.AnyAsync(p => p.ProjectPhaseId == phaseId && p.ProjectId == projectId))
                return "That phase isn't on the chosen project.";
        }
        return null;
    }

    // A task is for a project or a department, not both; the department must be active (unless the task already has it)
    public static async Task<string?> CheckDepartment(AppDbContext db, int? projectId, int? departmentId, int? currentDepartmentId)
    {
        if (departmentId == null) return null;
        if (projectId != null) return "A task is for a project or a department, not both.";
        var dept = await db.Departments.AsNoTracking().FirstOrDefaultAsync(d => d.DepartmentId == departmentId);
        if (dept == null) return "That department wasn't found.";
        if (!dept.IsActive && departmentId != currentDepartmentId) return $"{dept.DepartmentName} is no longer active.";
        return null;
    }

    // "training" → "Training"; null when it isn't one of TaskCodes.NonProjectWorkTypes
    public static string? WorkTypeOf(string? text) =>
        TaskCodes.NonProjectWorkTypes.FirstOrDefault(w => w.Equals((text ?? "").Trim(), StringComparison.OrdinalIgnoreCase));

    // A task is for a project, a department or a work type (Admin / Training / Reporting / Other), only one
    public static string? CheckWorkType(int? projectId, int? departmentId, string? workType)
    {
        if (string.IsNullOrWhiteSpace(workType)) return null;
        if (WorkTypeOf(workType) == null) return $"Work type must be {string.Join(", ", TaskCodes.NonProjectWorkTypes)}.";
        if (projectId != null || departmentId != null) return "A task is for a project, a department or a work type, only one.";
        return null;
    }

    // Open projects as (id, name) for matching a typed name
    public static async Task<List<(int Id, string Name)>> OpenProjects(AppDbContext db) =>
        (await db.Projects.AsNoTracking().ToListAsync()).Where(IsOpenProject).Select(p => (p.ProjectId, p.ProjectName)).ToList();

    // ── Create ───────────────────────────────────────────────────────────────

    // assignee: someone else, already checked with CheckAssignee; extra: fills in anything else (email details);
    // departmentId: instead of a project, so its hours go to Department support;
    // workType: Admin / Training / Reporting / Other instead of either
    public static async Task<(TaskItem? Task, string? Error)> Create(AppDbContext db, int me, string? title, string? notes,
        int? projectId, int? phaseId, DateTime? due, decimal? est, string source,
        (int Id, string Name)? assignee = null, Action<TaskItem>? extra = null, int? departmentId = null, string? workType = null,
        DateTime? start = null)
    {
        var t = Clean(title, 200);
        if (t == null) return (null, "Give the task a title.");
        var error = CheckDue(due) ?? CheckStart(start, due) ?? CheckEst(est) ?? await CheckProjectAndPhase(db, projectId, phaseId, null)
            ?? await CheckDepartment(db, projectId, departmentId, null) ?? CheckWorkType(projectId, departmentId, workType);
        if (error != null) return (null, error);

        var task = new TaskItem
        {
            Title = t, Notes = Clean(notes, 20000),
            ProjectId = projectId, PhaseId = phaseId, DepartmentId = departmentId, WorkType = WorkTypeOf(workType),
            StartDate = start?.Date, DueDate = due?.Date, EstHours = est, RemainingHours = est, RemainingUpdatedAt = est != null ? DateTime.UtcNow : null,
            AssigneeId = me, CreatedById = me, Source = source
        };
        extra?.Invoke(task);
        db.Tasks.Add(task);
        await db.SaveChangesAsync();
        if (assignee != null && assignee.Value.Id != me)
        {
            Assign(db, task, me, assignee.Value.Id, assignee.Value.Name);
            await db.SaveChangesAsync();
        }
        return (task, null);
    }

    // ── Assignment (Phase 5) ─────────────────────────────────────────────────

    // Who a task can go to: managers anyone with My Tasks, everyone else only themselves
    public static async Task<(int Id, string Name, string? Error)> CheckAssignee(AppDbContext db, FeatureService features, int me, bool manager, int assigneeId)
    {
        var error = AssignmentRules.CheckAssigner(me, manager, assigneeId);
        if (error != null) return (0, "", error);
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == assigneeId && u.IsActive);
        if (user == null) return (0, "", "That person wasn't found.");
        if (assigneeId != me && !await features.IsEnabledAsync(assigneeId, FeatureKeys.MyTasks))
            return (0, "", $"{user.FullName} doesn't have My Tasks enabled.");
        return (user.UserId, user.FullName, null);
    }

    // Gives the task to someone, who then accepts or pushes it back; giving it to yourself clears that.
    // Recorded in the task's history. The caller saves.
    public static void Assign(AppDbContext db, TaskItem task, int me, int assigneeId, string assigneeName)
    {
        task.AssigneeId = assigneeId;
        task.Accepted = null;
        if (assigneeId == me)
        {
            task.AssignedById = null;
            if (task.Source == TaskCodes.Assigned) task.Source = TaskCodes.Manual;
        }
        else
        {
            task.AssignedById = me;
            if (task.Source is TaskCodes.Manual or TaskCodes.Mcp) task.Source = TaskCodes.Assigned;
        }
        task.UpdatedAt = DateTime.UtcNow;
        db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow, Text = $"Assigned to {assigneeName}" });
    }

    // The assignee accepts, or pushes back with a reason; either way the task stays theirs
    public static async Task<string?> Answer(AppDbContext db, TaskItem task, int me, bool accept, string? commentText)
    {
        if (task.AssigneeId != me) return "Only the person the task was given to can answer it.";
        if (task.AssignedById == null || task.AssignedById == me) return "No one gave you this task, so there's nothing to answer.";
        if (!TaskCodes.IsOpen(task.Status)) return "This task is already closed.";
        var comment = Clean(commentText, 2000);
        if (!accept && comment == null) return "Say why you're pushing it back.";

        task.Accepted = accept;
        task.UpdatedAt = DateTime.UtcNow;
        db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow, Text = accept ? "Accepted" : "Pushed back" });
        if (comment != null) db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = comment, CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        return null;
    }

    // "Check coater tension #coating @fri ~2h". A #word matching no project, or several, still
    // creates the task, with the word kept so the row asks the user to pick.
    public static async Task<(TaskItem? Task, string? Error, string Message)> QuickAdd(AppDbContext db, int me, string? text)
    {
        var parsed = QuickAddParser.Parse(text, DateTime.Today);
        var title = Clean(parsed.Title, 200);
        if (title == null) return (null, "Type what needs doing, e.g. Check coater tension #coating @fri ~2h", "");
        if (CheckStart(parsed.StartDate, parsed.DueDate) is { } dateError) return (null, dateError, "");

        // #admin, #training, #reporting and #other are work types, not project names
        var workType = WorkTypeOf(parsed.ProjectTag);
        var match = new ProjectMatch(ProjectMatchKind.None, null, 0);
        if (parsed.ProjectTag != null && workType == null) match = ProjectMatcher.Match(parsed.ProjectTag, await OpenProjects(db));

        var task = new TaskItem
        {
            Title = title,
            ProjectId = match.ProjectId,
            WorkType = workType,
            ProjectHint = match.Kind == ProjectMatchKind.Single || workType != null ? null : Clean(parsed.ProjectTag, 100),
            StartDate = parsed.StartDate, DueDate = parsed.DueDate, EstHours = parsed.EstHours,
            RemainingHours = parsed.EstHours, RemainingUpdatedAt = parsed.EstHours != null ? DateTime.UtcNow : null,
            AssigneeId = me, CreatedById = me, Source = TaskCodes.Manual
        };
        db.Tasks.Add(task);
        await db.SaveChangesAsync();

        var projectNameNow = match.ProjectId == null ? null
            : await db.Projects.AsNoTracking().Where(p => p.ProjectId == match.ProjectId).Select(p => p.ProjectName).FirstOrDefaultAsync();
        var when = task.DueDate != null ? $"due {DayText(task.DueDate.Value)}" : "no due date";
        if (task.StartDate != null) when = $"starts {DayText(task.StartDate.Value)}, {when}";
        var message = match.Kind switch
        {
            _ when workType != null    => $"Added as {workType}, {when}.",
            ProjectMatchKind.Single    => $"Added to {projectNameNow}, {when}.",
            ProjectMatchKind.Ambiguous => $"Added, {when}. #{parsed.ProjectTag} matched {match.Count} projects: pick one on the task.",
            _ when parsed.ProjectTag != null => $"Added, {when}. No open project matched #{parsed.ProjectTag}: pick one on the task.",
            _                          => $"Added, {when}."
        };
        if (task.EstHours != null && EstimateRules.UsuallyTakes(await Accuracy(db, me, task.ProjectId), projectNameNow) is { } usually)
            message += " " + usually;
        return (task, null, message);
    }

    // ── Change ───────────────────────────────────────────────────────────────

    // Status changes go in the task's history; Blocked needs a reason
    public static async Task<(string? Error, string Message)> SetStatus(AppDbContext db, TaskItem task, int me, string? statusText, string? reasonText, string? commentText)
    {
        var status = TaskCodes.Statuses.FirstOrDefault(s => s.Equals(statusText ?? "", StringComparison.OrdinalIgnoreCase));
        if (status == null) return ("Status must be ToDo, InProgress, Blocked, Done or Cancelled.", "");
        if (status == TaskCodes.WithOthers && task.Status != TaskCodes.WithOthers) return ("Use Hand off to say who has it.", "");
        var reason = Clean(reasonText, 500);
        if (status == TaskCodes.Blocked && reason == null) return ("Say what it's blocked by.", "");

        var was = task.Status;
        var comment = Clean(commentText, 2000);
        if (was == status && !(status == TaskCodes.Blocked && reason != task.BlockedReason))
        {
            if (comment != null) await AddComment(db, task, me, comment);
            return (null, "No change.");
        }

        task.Status        = status;
        task.BlockedReason = status == TaskCodes.Blocked ? reason : null;
        task.CompletedAt   = status == TaskCodes.Done ? (was == TaskCodes.Done ? task.CompletedAt : DateTime.UtcNow) : null;
        task.UpdatedAt     = DateTime.UtcNow;
        LeaveHandOff(task, was, status);
        var freed = status == TaskCodes.Done ? PlannerOps.FreeFuture(db, task.Id).Count : 0;
        if (status == TaskCodes.Done) NothingLeft(task);
        // A repeating task: done makes the next copy now; undoing that takes the untouched copy back
        var nextDue = status == TaskCodes.Done ? await TaskRepeatOps.MakeNextOnDone(db, task) : null;
        if (was == TaskCodes.Done && status != TaskCodes.Done) await TaskRepeatOps.TakeBackEarlyCopy(db, task, DateTime.Today);

        db.TaskComments.Add(new TaskComment
        {
            TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow,
            Text = status == TaskCodes.Blocked
                ? $"Status: {TaskCodes.StatusText(was)} → Blocked ({reason})"
                : $"Status: {TaskCodes.StatusText(was)} → {TaskCodes.StatusText(status)}"
        });
        if (comment != null)
            db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = comment, CreatedAt = DateTime.UtcNow });

        await db.SaveChangesAsync();
        return (null, $"Marked {TaskCodes.StatusText(status).ToLowerInvariant()}." +
            (freed > 0 ? $" {freed} planned block{(freed == 1 ? " was" : "s were")} freed." : "") +
            (nextDue != null ? $" The next one is on your list, due {DayText(nextDue.Value)}." : ""));
    }

    // ── Handing off and chasing ──────────────────────────────────────────────

    // Leaving With others: done keeps who had it (the history reads well) but stops the chasing;
    // anything else clears the hand-off. The caller has set the new status.
    public static void LeaveHandOff(TaskItem task, string was, string status)
    {
        if (status == TaskCodes.WithOthers) return;
        if (status == TaskCodes.Done && was == TaskCodes.WithOthers) { task.NextChaseDate = null; return; }
        task.WithUserId = null;
        task.WithName = null;
        task.HandedOffAt = null;
        task.NextChaseDate = null;
        task.ChaseEveryDays = null;
        task.ChaseCount = 0;
        task.LastChasedAt = null;
    }

    // Who has it: the PD person's name, or the outside name
    public static async Task<string> WithWho(AppDbContext db, TaskItem task) =>
        task.WithUserId != null
            ? await db.Users.AsNoTracking().Where(u => u.UserId == task.WithUserId).Select(u => u.FullName).FirstOrDefaultAsync() ?? "someone"
            : task.WithName ?? "someone";

    // Hand the task off (it stays yours), or change who has it and when to chase. Its future
    // planner blocks are freed: someone else is doing the work. Saves.
    public static async Task<(string? Error, string Message)> HandOff(AppDbContext db, TaskItem task, int me, TaskHandOffRequest r)
    {
        if (!TaskCodes.IsOpen(task.Status)) return ("It's closed: reopen it first.", "");
        var today = DateTime.Today;
        var name = Clean(r.WithName, 200);
        string? userName = null;
        if (r.WithUserId != null)
        {
            userName = await db.Users.AsNoTracking().Where(u => u.UserId == r.WithUserId && u.IsActive).Select(u => u.FullName).FirstOrDefaultAsync();
            if (userName == null) return ("That person wasn't found.", "");
            name = null;
        }
        var error = HandOffRules.CheckHandOff(r.WithUserId, name, r.ContactedOn, r.ChaseEveryDays, r.NextChase, today);
        if (error != null) return (error, "");

        var contacted = (r.ContactedOn ?? today).Date;
        var next = r.NextChase?.Date ?? HandOffRules.NextChase(contacted, HandOffRules.ChaseDays(r.ChaseEveryDays, task.Priority));
        if (next < today) next = HandOffRules.Weekday(today);   // contacted a while ago: chase now
        var was = task.Status;
        var who = userName ?? name!;

        task.Status = TaskCodes.WithOthers;
        task.BlockedReason = null;
        task.WithUserId = r.WithUserId;
        task.WithName = name;
        task.HandedOffAt = contacted;
        task.ChaseEveryDays = r.ChaseEveryDays;
        task.NextChaseDate = next;
        if (was != TaskCodes.WithOthers) { task.ChaseCount = 0; task.LastChasedAt = null; }
        task.UpdatedAt = DateTime.UtcNow;
        var freed = PlannerOps.FreeFuture(db, task.Id).Count;

        db.TaskComments.Add(new TaskComment
        {
            TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow,
            Text = was == TaskCodes.WithOthers
                ? $"Hand-off changed: with {who}, next chase {DayText(next)}"
                : $"Status: {TaskCodes.StatusText(was)} → With others ({who}, contacted {contacted.ToString("dd/MM/yyyy", Uk)}); next chase {DayText(next)}"
        });
        var note = Clean(r.Note, 2000);
        if (note != null) db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = note, CreatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        return (null, $"With {who}. Next chase {DayText(next)}." + (freed > 0 ? $" {freed} planned block{(freed == 1 ? " was" : "s were")} freed." : ""));
    }

    // Record a chase. Still with them: counted, noted, and the next chase moves on. Back with me: In progress.
    // Done: closed. A note goes in the history as a comment either way. Saves.
    public static async Task<(string? Error, string Message)> Chase(AppDbContext db, TaskItem task, int me, string? outcome, string? noteText, DateTime? nextChase)
    {
        if (task.Status != TaskCodes.WithOthers) return ("It isn't with anyone else.", "");
        var today = DateTime.Today;
        var who = await WithWho(db, task);
        var note = Clean(noteText, 1800);
        var said = $"Chased {who}" + (note != null ? $": {note}" : "");
        switch ((outcome ?? "").Trim().ToLowerInvariant())
        {
            case HandOffRules.Still:
                if (nextChase != null && nextChase.Value.Date < today) return ("The next chase can't be in the past.", "");
                var next = nextChase?.Date ?? HandOffRules.NextChase(today, HandOffRules.ChaseDays(task.ChaseEveryDays, task.Priority));
                task.ChaseCount++;
                task.LastChasedAt = DateTime.UtcNow;
                task.NextChaseDate = next;
                task.UpdatedAt = DateTime.UtcNow;
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = said, CreatedAt = DateTime.UtcNow });
                await db.SaveChangesAsync();
                return (null, $"Chase noted. Next chase {DayText(next)}.");
            case HandOffRules.Back:
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = said + " — it's back with me", CreatedAt = DateTime.UtcNow });
                var (backError, _) = await SetStatus(db, task, me, TaskCodes.InProgress, null, null);
                return backError != null ? (backError, "") : (null, "Back with you: it's in progress.");
            case HandOffRules.Done:
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = said + " — done", CreatedAt = DateTime.UtcNow });
                return await SetStatus(db, task, me, TaskCodes.Done, null, null);
            default:
                return ("Say how the chase went: still with them, back with you, or done.", "");
        }
    }

    public static string? SetPriority(TaskItem task, string? text)
    {
        var p = HandOffRules.PriorityOf(text);
        if (p == null) return "Priority is High, Normal or Low.";
        task.Priority = p;
        task.UpdatedAt = DateTime.UtcNow;
        return null;
    }

    public static async Task<string?> AddComment(AppDbContext db, TaskItem task, int me, string? text)
    {
        var t = Clean(text, 2000);
        if (t == null) return "Write a comment first.";
        db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = t, CreatedAt = DateTime.UtcNow });
        task.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return null;
    }

    public static async Task<string?> SetDue(AppDbContext db, TaskItem task, int me, DateTime? due)
    {
        var error = CheckDue(due) ?? CheckStart(task.StartDate, due);
        if (error != null) return error;
        MoveDue(db, task, me, due);
        task.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return null;
    }

    // ── Estimate and hours left ──────────────────────────────────────────────

    public static async Task<decimal> LoggedHours(AppDbContext db, int taskId) =>
        await db.TimesheetEntries.Where(e => e.TaskId == taskId).SumAsync(e => (decimal?)e.Hours) ?? 0m;

    // Before any time is logged the estimate can change freely, and what's left follows it unless the
    // person has already said otherwise. After that only a manager can change it, with a reason. The caller saves.
    public static string? SetEstimate(AppDbContext db, TaskItem task, int me, bool manager, decimal? est, string? reason)
    {
        if (est == task.EstHours) return null;
        var error = CheckEst(est) ?? EstimateRules.CheckEstChange(task.EstLockedAt != null, manager, reason);
        if (error != null) return error;
        if (task.EstLockedAt == null && (task.RemainingHours == null || task.RemainingHours == task.EstHours))
        {
            task.RemainingHours = est;
            task.RemainingUpdatedAt = DateTime.UtcNow;
        }
        if (task.EstLockedAt != null)
            db.TaskComments.Add(new TaskComment
            {
                TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow,
                Text = $"Estimate changed from {(task.EstHours != null ? $"{task.EstHours:0.##}h" : "none")} to {(est != null ? $"{est:0.##}h" : "none")}: {Clean(reason, 400)}"
            });
        task.EstHours = est;
        task.UpdatedAt = DateTime.UtcNow;
        return null;
    }

    // Done: nothing left (for tasks with an estimate or a remaining figure). The caller saves.
    public static void NothingLeft(TaskItem task)
    {
        if (task.RemainingHours == 0 || (task.RemainingHours == null && task.EstHours == null)) return;
        task.RemainingHours = 0;
        task.RemainingUpdatedAt = DateTime.UtcNow;
    }

    // "How much is left?" The caller saves.
    public static string? SetRemaining(TaskItem task, decimal? remaining)
    {
        var error = EstimateRules.CheckRemaining(remaining);
        if (error != null) return error;
        task.RemainingHours = remaining == null ? null : Math.Round(remaining.Value, 2);
        task.RemainingUpdatedAt = DateTime.UtcNow;
        task.UpdatedAt = DateTime.UtcNow;
        return null;
    }

    // Estimate, logged, left, forecast and variance for a batch of tasks
    public static async Task<Dictionary<int, EstimateFigures>> Figures(AppDbContext db, List<int> taskIds)
    {
        if (taskIds.Count == 0) return new Dictionary<int, EstimateFigures>();
        var tasks = await db.Tasks.AsNoTracking().Where(t => taskIds.Contains(t.Id))
            .Select(t => new { t.Id, t.EstHours, t.RemainingHours, t.Status }).ToListAsync();
        var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && taskIds.Contains(e.TaskId.Value))
            .GroupBy(e => e.TaskId!.Value).Select(g => new { g.Key, Hours = g.Sum(e => e.Hours) })
            .ToDictionaryAsync(g => g.Key, g => g.Hours);
        return tasks.ToDictionary(t => t.Id, t => EstimateRules.Figures(t.EstHours, logged.GetValueOrDefault(t.Id), t.RemainingHours, t.Status));
    }

    // Actual ÷ estimate on the person's tasks finished in the last 90 days, optionally for one project
    public static async Task<(decimal? Ratio, int Tasks)> Accuracy(AppDbContext db, int userId, int? projectId = null)
    {
        var since = DateTime.UtcNow.AddDays(-EstimateRules.AccuracyDays);
        var done = await db.Tasks.AsNoTracking()
            .Where(t => t.AssigneeId == userId && t.Status == TaskCodes.Done && t.CompletedAt >= since && t.EstHours > 0)
            .Where(t => projectId == null || t.ProjectId == projectId)
            .Select(t => new { t.Id, t.EstHours, t.CompletedAt })
            .ToListAsync();
        if (done.Count == 0) return (null, 0);
        var ids = done.Select(t => t.Id).ToList();
        var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && ids.Contains(e.TaskId.Value))
            .GroupBy(e => e.TaskId!.Value).Select(g => new { g.Key, Hours = g.Sum(e => e.Hours) })
            .ToDictionaryAsync(g => g.Key, g => g.Hours);
        return EstimateRules.Accuracy(done.Select(t => new EstimateSample(TaskCodes.Done, t.EstHours, logged.GetValueOrDefault(t.Id), t.CompletedAt)), DateTime.UtcNow);
    }

    // ── Log hours ────────────────────────────────────────────────────────────
    // One entry on the user's own week, with the timesheet page's checks (TimesheetRules).
    // Then "how much is left?": the answer given, or what was left less these hours; Finished
    // sets nothing left and marks the task done. The first hours logged fix the estimate.
    // A timesheet entry for the person (making the week if they haven't one yet), once
    // TimesheetRules.CheckLog passes. Added, not saved. DayHours: what the day had before it.
    public static async Task<(string? Error, TimesheetEntry? Entry, decimal DayHours)> AddEntry(AppDbContext db, AllocatedHoursForWeek allocated, int me,
        DateTime date, decimal hours, string workType, int? projectId, int? departmentId, string? notes, int? taskId)
    {
        var monday = date.AddDays(-(((int)date.DayOfWeek + 6) % 7));
        var week = await db.TimesheetWeeks.FirstOrDefaultAsync(w => w.UserId == me && w.WeekStartDate == monday);
        var dayHours = week == null ? 0m
            : await db.TimesheetEntries.Where(e => e.TimesheetWeekId == week.TimesheetWeekId && e.EntryDate == date).SumAsync(e => (decimal?)e.Hours) ?? 0m;

        var error = TimesheetRules.CheckLog(hours, date, DateTime.Today, workType, projectId, dayHours, week?.Submitted ?? false, departmentId);
        if (error != null) return (error, null, 0);

        if (week == null)
        {
            week = new TimesheetWeek
            {
                UserId = me, WeekStartDate = monday,
                AllocatedHours = await allocated(db, me, monday),
                Submitted = false, Approved = false, CreatedAt = DateTime.UtcNow
            };
            db.TimesheetWeeks.Add(week);
            await db.SaveChangesAsync();
        }

        var entry = new TimesheetEntry
        {
            TimesheetWeekId = week.TimesheetWeekId,
            EntryDate = date,
            WorkType = workType,
            ProjectId = workType == "Project" ? projectId : null,
            DepartmentId = workType == TaskCodes.DepartmentSupport ? departmentId : null,
            Hours = hours,
            Notes = notes,
            TaskId = taskId,
            CreatedAt = DateTime.UtcNow
        };
        db.TimesheetEntries.Add(entry);
        return (null, entry, dayHours);
    }

    public static async Task<LogTimeResult> LogTime(AppDbContext db, AllocatedHoursForWeek allocated, TaskItem task, int me,
        decimal hoursIn, DateTime? dateIn, string? workTypeIn, string? notes, decimal? remainingIn = null, bool finished = false)
    {
        if (task.AssigneeId != me) return new("Only the person doing the task can log time against it.", "", 0, 0);
        var remainingError = EstimateRules.CheckRemaining(remainingIn);
        if (remainingError != null) return new(remainingError, "", 0, 0);
        var loggedBefore = await LoggedHours(db, task.Id);

        var date     = (dateIn ?? DateTime.Today).Date;
        var hours    = Math.Round(hoursIn, 2);
        var workType = task.ProjectId != null ? "Project"
            : task.DepartmentId != null ? TaskCodes.DepartmentSupport
            : task.WorkType ?? WorkTypeOf(workTypeIn) ?? (workTypeIn ?? "");

        var (error, entry, dayHours) = await AddEntry(db, allocated, me, date, hours, workType, task.ProjectId, task.DepartmentId,
            Clean(notes, 1000) ?? Clean(task.Title, 1000), task.Id);
        if (error != null) return new(error, "", 0, 0);
        task.UpdatedAt = DateTime.UtcNow;
        task.EstLockedAt ??= DateTime.UtcNow;
        var left = finished ? 0 : remainingIn ?? EstimateRules.LeftAfter(task.RemainingHours, task.EstHours, loggedBefore, hours);
        if (left != null) SetRemaining(task, left);
        await db.SaveChangesAsync();
        if (finished && TaskCodes.IsOpen(task.Status)) await SetStatus(db, task, me, TaskCodes.Done, null, null);

        var logged = loggedBefore + hours;
        var against = task.ProjectId != null
            ? (await db.Projects.AsNoTracking().Where(p => p.ProjectId == task.ProjectId).Select(p => p.ProjectName).FirstOrDefaultAsync())
            : task.DepartmentId != null
                ? "Department support · " + await db.Departments.AsNoTracking().Where(d => d.DepartmentId == task.DepartmentId).Select(d => d.DepartmentName).FirstOrDefaultAsync()
                : workType;
        var figures = EstimateRules.Figures(task.EstHours, logged, task.RemainingHours, task.Status);
        var after = task.Status == TaskCodes.Done ? (finished ? " Marked done." : "")
            : task.RemainingHours != null ? $" {task.RemainingHours:0.##}h left." : "";
        var over = EstimateRules.Describe(figures);
        return new(null,
            $"Logged {hours:0.##}h to {against} on {DayText(date)}. You have {dayHours + hours:0.##}h on the timesheet that day.{after}" +
            (over != "" ? $" {char.ToUpperInvariant(over[0])}{over[1..]}." : ""),
            logged, dayHours + hours, task.RemainingHours, entry?.TimesheetEntryId);
    }
}
