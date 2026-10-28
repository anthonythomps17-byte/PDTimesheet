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

    // Open projects as (id, name) for matching a typed name
    public static async Task<List<(int Id, string Name)>> OpenProjects(AppDbContext db) =>
        (await db.Projects.AsNoTracking().ToListAsync()).Where(IsOpenProject).Select(p => (p.ProjectId, p.ProjectName)).ToList();

    // ── Create ───────────────────────────────────────────────────────────────

    public static async Task<(TaskItem? Task, string? Error)> Create(AppDbContext db, int me, string? title, string? notes,
        int? projectId, int? phaseId, DateTime? due, decimal? est, string source)
    {
        var t = Clean(title, 200);
        if (t == null) return (null, "Give the task a title.");
        var error = CheckDue(due) ?? CheckEst(est) ?? await CheckProjectAndPhase(db, projectId, phaseId, null);
        if (error != null) return (null, error);

        var task = new TaskItem
        {
            Title = t, Notes = Clean(notes, 20000),
            ProjectId = projectId, PhaseId = phaseId,
            DueDate = due?.Date, EstHours = est,
            AssigneeId = me, CreatedById = me, Source = source
        };
        db.Tasks.Add(task);
        await db.SaveChangesAsync();
        return (task, null);
    }

    // "Check coater tension #coating @fri ~2h". A #word matching no project, or several, still
    // creates the task, with the word kept so the row asks the user to pick.
    public static async Task<(TaskItem? Task, string? Error, string Message)> QuickAdd(AppDbContext db, int me, string? text)
    {
        var parsed = QuickAddParser.Parse(text, DateTime.Today);
        var title = Clean(parsed.Title, 200);
        if (title == null) return (null, "Type what needs doing, e.g. Check coater tension #coating @fri ~2h", "");

        var match = new ProjectMatch(ProjectMatchKind.None, null, 0);
        if (parsed.ProjectTag != null) match = ProjectMatcher.Match(parsed.ProjectTag, await OpenProjects(db));

        var task = new TaskItem
        {
            Title = title,
            ProjectId = match.ProjectId,
            ProjectHint = match.Kind == ProjectMatchKind.Single ? null : Clean(parsed.ProjectTag, 100),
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
            : TaskCodes.NonProjectWorkTypes.FirstOrDefault(w => w.Equals(workTypeIn ?? "", StringComparison.OrdinalIgnoreCase)) ?? (workTypeIn ?? "");
        var monday   = date.AddDays(-(((int)date.DayOfWeek + 6) % 7));

        var week = await db.TimesheetWeeks.FirstOrDefaultAsync(w => w.UserId == me && w.WeekStartDate == monday);
        var dayHours = week == null ? 0m
            : await db.TimesheetEntries.Where(e => e.TimesheetWeekId == week.TimesheetWeekId && e.EntryDate == date).SumAsync(e => (decimal?)e.Hours) ?? 0m;

        var error = TimesheetRules.CheckLog(hours, date, today, workType, task.ProjectId, dayHours, week?.Submitted ?? false);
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
            : workType;
        return new(null,
            $"Logged {hours:0.##}h to {against} on {DayText(date)}. You have {dayHours + hours:0.##}h on the timesheet that day.",
            logged, dayHours + hours);
    }
}
