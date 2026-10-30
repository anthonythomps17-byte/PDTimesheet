using System.Globalization;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MY TASKS — the operations behind both the REST endpoints (TaskEndpoints) and the Claude tools
// (Mcp/TaskTools), so the rules live in one place. Each returns the error to show, or null.
// ============================================================

// The timesheet's allocated hours for a user's week (CalculateAllocatedHours in Program.cs)
public delegate Task<decimal> AllocatedHoursForWeek(AppDbContext db, int userId, DateTime weekStart);

public record LogTimeResult(string? Error, string Message, decimal LoggedHours, decimal DayTotal);

public static class TaskOps
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    public static string? Clean(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > max ? s.Trim()[..max] : s.Trim());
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
        (int Id, string Name)? assignee = null, Action<TaskItem>? extra = null, int? departmentId = null, string? workType = null)
    {
        var t = Clean(title, 200);
        if (t == null) return (null, "Give the task a title.");
        var error = CheckDue(due) ?? CheckEst(est) ?? await CheckProjectAndPhase(db, projectId, phaseId, null)
            ?? await CheckDepartment(db, projectId, departmentId, null) ?? CheckWorkType(projectId, departmentId, workType);
        if (error != null) return (null, error);

        var task = new TaskItem
        {
            Title = t, Notes = Clean(notes, 20000),
            ProjectId = projectId, PhaseId = phaseId, DepartmentId = departmentId, WorkType = WorkTypeOf(workType),
            DueDate = due?.Date, EstHours = est,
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
            DueDate = parsed.DueDate, EstHours = parsed.EstHours,
            AssigneeId = me, CreatedById = me, Source = TaskCodes.Manual
        };
        db.Tasks.Add(task);
        await db.SaveChangesAsync();

        var projectNameNow = match.ProjectId == null ? null
            : await db.Projects.AsNoTracking().Where(p => p.ProjectId == match.ProjectId).Select(p => p.ProjectName).FirstOrDefaultAsync();
        var when = task.DueDate != null ? $"due {DayText(task.DueDate.Value)}" : "no due date";
        var message = match.Kind switch
        {
            _ when workType != null    => $"Added as {workType}, {when}.",
            ProjectMatchKind.Single    => $"Added to {projectNameNow}, {when}.",
            ProjectMatchKind.Ambiguous => $"Added, {when}. #{parsed.ProjectTag} matched {match.Count} projects: pick one on the task.",
            _ when parsed.ProjectTag != null => $"Added, {when}. No open project matched #{parsed.ProjectTag}: pick one on the task.",
            _                          => $"Added, {when}."
        };
        return (task, null, message);
    }

    // ── Change ───────────────────────────────────────────────────────────────

    // Status changes go in the task's history; Blocked needs a reason
    public static async Task<(string? Error, string Message)> SetStatus(AppDbContext db, TaskItem task, int me, string? statusText, string? reasonText, string? commentText)
    {
        var status = TaskCodes.Statuses.FirstOrDefault(s => s.Equals(statusText ?? "", StringComparison.OrdinalIgnoreCase));
        if (status == null) return ("Status must be ToDo, InProgress, Blocked, Done or Cancelled.", "");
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
        return (null, $"Marked {TaskCodes.StatusText(status).ToLowerInvariant()}.");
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

    public static async Task<string?> SetDue(AppDbContext db, TaskItem task, DateTime? due)
    {
        var error = CheckDue(due);
        if (error != null) return error;
        task.DueDate = due?.Date;
        task.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return null;
    }

    // ── Log hours ────────────────────────────────────────────────────────────
    // One entry on the user's own week, with the timesheet page's checks (TimesheetRules).
    public static async Task<LogTimeResult> LogTime(AppDbContext db, AllocatedHoursForWeek allocated, TaskItem task, int me,
        decimal hoursIn, DateTime? dateIn, string? workTypeIn, string? notes)
    {
        if (task.AssigneeId != me) return new("Only the person doing the task can log time against it.", "", 0, 0);

        var today    = DateTime.Today;
        var date     = (dateIn ?? today).Date;
        var hours    = Math.Round(hoursIn, 2);
        var workType = task.ProjectId != null ? "Project"
            : task.DepartmentId != null ? TaskCodes.DepartmentSupport
            : task.WorkType ?? WorkTypeOf(workTypeIn) ?? (workTypeIn ?? "");
        var monday   = date.AddDays(-(((int)date.DayOfWeek + 6) % 7));

        var week = await db.TimesheetWeeks.FirstOrDefaultAsync(w => w.UserId == me && w.WeekStartDate == monday);
        var dayHours = week == null ? 0m
            : await db.TimesheetEntries.Where(e => e.TimesheetWeekId == week.TimesheetWeekId && e.EntryDate == date).SumAsync(e => (decimal?)e.Hours) ?? 0m;

        var error = TimesheetRules.CheckLog(hours, date, today, workType, task.ProjectId, dayHours, week?.Submitted ?? false, task.DepartmentId);
        if (error != null) return new(error, "", 0, 0);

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

        db.TimesheetEntries.Add(new TimesheetEntry
        {
            TimesheetWeekId = week.TimesheetWeekId,
            EntryDate = date,
            WorkType = workType,
            ProjectId = task.ProjectId,
            DepartmentId = workType == TaskCodes.DepartmentSupport ? task.DepartmentId : null,
            Hours = hours,
            Notes = Clean(notes, 1000) ?? Clean(task.Title, 1000),
            TaskId = task.Id,
            CreatedAt = DateTime.UtcNow
        });
        task.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var logged = await db.TimesheetEntries.Where(e => e.TaskId == task.Id).SumAsync(e => (decimal?)e.Hours) ?? 0m;
        var against = task.ProjectId != null
            ? (await db.Projects.AsNoTracking().Where(p => p.ProjectId == task.ProjectId).Select(p => p.ProjectName).FirstOrDefaultAsync())
            : task.DepartmentId != null
                ? "Department support · " + await db.Departments.AsNoTracking().Where(d => d.DepartmentId == task.DepartmentId).Select(d => d.DepartmentName).FirstOrDefaultAsync()
                : workType;
        return new(null,
            $"Logged {hours:0.##}h to {against} on {DayText(date)}. You have {dayHours + hours:0.##}h on the timesheet that day.",
            logged, dayHours + hours);
    }
}
