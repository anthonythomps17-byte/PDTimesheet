using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MY TASKS (/api/tasks/...) — a personal daily task list linked to projects and phases.
// Completing work feeds the timesheet (log-time adds a TimesheetEntries row with TaskId).
// Gated by the MyTasks feature flag. No hard delete: a task is Cancelled instead.
// ============================================================

public class TaskView
{
    public int       Id            { get; set; }
    public string    Title         { get; set; } = "";
    public string?   Notes         { get; set; }
    public int?      ProjectId     { get; set; }
    public string?   ProjectName   { get; set; }
    public int?      PhaseId       { get; set; }
    public string?   PhaseName     { get; set; }
    public string?   ProjectHint   { get; set; }
    public string    Status        { get; set; } = "";
    public string?   BlockedReason { get; set; }
    public string?   DueDate       { get; set; }   // yyyy-MM-dd
    public bool      Overdue       { get; set; }
    public decimal?  EstHours      { get; set; }
    public decimal   LoggedHours   { get; set; }
    public string    Source        { get; set; } = "";
    public string?   SourceLabel   { get; set; }   // "from meeting: X", "from Anthony"
    public int?      AssigneeId    { get; set; }
    public string?   ExternalOwnerName { get; set; }   // meeting action owned outside PD
    public string?   AssigneeName  { get; set; }
    public string?   CreatedByName { get; set; }
    public int?      MeetingId     { get; set; }
    public string?   MeetingTitle  { get; set; }
    public bool?     Accepted      { get; set; }
    public int       CommentCount  { get; set; }
    public DateTime? CompletedAt   { get; set; }
    public DateTime  CreatedAt     { get; set; }
    public DateTime  UpdatedAt     { get; set; }
    public bool      CanEdit       { get; set; }
}

public static class TaskEndpoints
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    static IResult Bad(string message) => Results.BadRequest(new { success = false, message });
    static IResult NotFound() => Results.NotFound(new { success = false, message = "Task not found." });
    static IResult CantEdit() => Results.Json(new { success = false, message = "You can only change tasks you own, created or were assigned." }, statusCode: 403);
    static IResult Failed(string error, bool notFound) => notFound ? NotFound() : Results.Json(new { success = false, message = error }, statusCode: 403);
    static string? Clean(string? s, int max) => TaskOps.Clean(s, max);
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // Europe/London: the API runs on PC5, whose clock is UK time
    static DateTime Today => DateTime.Today;

    static bool CanEdit(TaskItem t, int me, bool manager) => TaskOps.CanEdit(t, me, manager);
    static bool IsOpenProject(Project p) => TaskOps.IsOpenProject(p);

    static async Task<TaskView> View(AppDbContext db, TaskItem task, ClaimsPrincipal user) =>
        (await Views(db, new List<TaskItem> { task }, FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user)))[0];

    // Names, hours and counts for a batch of tasks: a handful of queries however many tasks there are
    public static async Task<List<TaskView>> Views(AppDbContext db, List<TaskItem> tasks, int me, bool manager)
    {
        if (tasks.Count == 0) return new List<TaskView>();
        var ids        = tasks.Select(t => t.Id).ToList();
        var projectIds = tasks.Where(t => t.ProjectId != null).Select(t => t.ProjectId!.Value).Distinct().ToList();
        var phaseIds   = tasks.Where(t => t.PhaseId != null).Select(t => t.PhaseId!.Value).Distinct().ToList();
        var userIds    = tasks.SelectMany(t => new[] { t.AssigneeId ?? 0, t.CreatedById, t.AssignedById ?? 0 }).Where(i => i > 0).Distinct().ToList();

        var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId))
            .ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
        var phases = await db.ProjectPhases.AsNoTracking().Where(p => phaseIds.Contains(p.ProjectPhaseId))
            .ToDictionaryAsync(p => p.ProjectPhaseId, p => p.PhaseName);
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId))
            .ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && ids.Contains(e.TaskId.Value))
            .GroupBy(e => e.TaskId!.Value).Select(g => new { g.Key, Hours = g.Sum(e => e.Hours) })
            .ToDictionaryAsync(g => g.Key, g => g.Hours);
        var comments = await db.TaskComments.AsNoTracking().Where(c => ids.Contains(c.TaskId) && !c.IsSystem)
            .GroupBy(c => c.TaskId).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count);
        var meetingIds = tasks.Where(t => t.MeetingId != null).Select(t => t.MeetingId!.Value).Distinct().ToList();
        var meetings = meetingIds.Count == 0 ? new Dictionary<int, string>()
            : await db.Meetings.AsNoTracking().Where(m => meetingIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.Title);

        var today = Today;
        return tasks.Select(t => new TaskView
        {
            Id            = t.Id,
            Title         = t.Title,
            Notes         = t.Notes,
            ProjectId     = t.ProjectId,
            ProjectName   = t.ProjectId != null ? projects.GetValueOrDefault(t.ProjectId.Value) : null,
            PhaseId       = t.PhaseId,
            PhaseName     = t.PhaseId != null ? phases.GetValueOrDefault(t.PhaseId.Value) : null,
            ProjectHint   = t.ProjectId == null ? t.ProjectHint : null,
            Status        = t.Status,
            BlockedReason = t.BlockedReason,
            DueDate       = t.DueDate != null ? Ymd(t.DueDate.Value) : null,
            Overdue       = TaskBuckets.IsOverdue(t.Status, t.DueDate, today),
            EstHours      = t.EstHours,
            LoggedHours   = logged.GetValueOrDefault(t.Id),
            Source        = t.Source,
            SourceLabel   = t.Source switch
            {
                TaskCodes.Assigned when t.AssignedById != null => $"from {users.GetValueOrDefault(t.AssignedById.Value)}",
                TaskCodes.Email    => string.IsNullOrWhiteSpace(t.EmailFrom) ? "from email" : $"from email: {t.EmailFrom}",
                TaskCodes.Mcp      => "via Claude",
                TaskCodes.Meeting  => t.MeetingId != null && meetings.TryGetValue(t.MeetingId.Value, out var mt) ? $"from meeting: {mt}" : "from meeting",
                _                  => t.CreatedById != t.AssigneeId ? $"from {users.GetValueOrDefault(t.CreatedById)}" : null
            },
            AssigneeId    = t.AssigneeId,
            AssigneeName  = t.AssigneeId != null ? users.GetValueOrDefault(t.AssigneeId.Value) : t.ExternalOwnerName,
            ExternalOwnerName = t.ExternalOwnerName,
            CreatedByName = users.GetValueOrDefault(t.CreatedById),
            MeetingId     = t.MeetingId,
            MeetingTitle  = t.MeetingId != null ? meetings.GetValueOrDefault(t.MeetingId.Value) : null,
            Accepted      = t.Accepted,
            CommentCount  = comments.GetValueOrDefault(t.Id),
            CompletedAt   = t.CompletedAt,
            CreatedAt     = t.CreatedAt,
            UpdatedAt     = t.UpdatedAt,
            CanEdit       = CanEdit(t, me, manager)
        }).ToList();
    }

    public static void MapTasks(this WebApplication app)
    {
        var tasks = app.MapGroup("/api/tasks").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks);

        // ── My Day ───────────────────────────────────────────────────────────
        tasks.MapGet("/my", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var manager = FeatureAuth.IsManagerOrAdmin(user);
            var today = Today;

            var open = await db.Tasks.AsNoTracking()
                .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .ToListAsync();
            var since = DateTime.UtcNow.AddDays(-7);
            var done = await db.Tasks.AsNoTracking()
                .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status == TaskCodes.Done && t.CompletedAt >= since)
                .OrderByDescending(t => t.CompletedAt).Take(50)
                .ToListAsync();

            var views = await Views(db, open.Concat(done).ToList(), me, manager);
            var openViews = views.Where(v => TaskCodes.IsOpen(v.Status)).ToList();

            var sections = TaskBuckets.All.ToDictionary(b => b, _ => new List<TaskView>());
            foreach (var v in openViews
                .OrderBy(v => v.DueDate ?? "9999-99-99")
                .ThenBy(v => v.Status == TaskCodes.InProgress ? 0 : 1)
                .ThenBy(v => v.CreatedAt))
            {
                var due = v.DueDate != null ? DateTime.ParseExact(v.DueDate, "yyyy-MM-dd", CultureInfo.InvariantCulture) : (DateTime?)null;
                sections[TaskBuckets.For(v.Status, due, today)].Add(v);
            }

            return Results.Ok(new
            {
                today = Ymd(today),
                sections,
                done = views.Where(v => v.Status == TaskCodes.Done).OrderByDescending(v => v.CompletedAt)
            });
        });

        // Open projects (names only, never codes) and their phases, for the pickers
        tasks.MapGet("/lookups", async (AppDbContext db) =>
        {
            var projects = (await db.Projects.AsNoTracking().OrderBy(p => p.ProjectName).ToListAsync())
                .Where(IsOpenProject)
                .Select(p => new { p.ProjectId, name = p.ProjectName })
                .ToList();
            var ids = projects.Select(p => p.ProjectId).ToList();
            var phases = await db.ProjectPhases.AsNoTracking()
                .Where(p => ids.Contains(p.ProjectId))
                .OrderBy(p => p.ProjectId).ThenBy(p => p.SortOrder).ThenBy(p => p.StartDate)
                .Select(p => new { phaseId = p.ProjectPhaseId, p.ProjectId, name = p.PhaseName })
                .ToListAsync();
            return Results.Ok(new { projects, phases, nonProjectWorkTypes = TaskCodes.NonProjectWorkTypes });
        });

        tasks.MapGet("/project/{projectId:int}", async (int projectId, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var list = await db.Tasks.AsNoTracking()
                .Where(t => t.ProjectId == projectId && !t.IsDraft)
                .OrderBy(t => t.Status == TaskCodes.Done || t.Status == TaskCodes.Cancelled ? 1 : 0)
                .ThenBy(t => t.DueDate).ThenBy(t => t.Id)
                .ToListAsync();
            return Results.Ok(await Views(db, list, me, FeatureAuth.IsManagerOrAdmin(user)));
        });

        // One task with its comments and the hours logged against it
        tasks.MapGet("/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var manager = FeatureAuth.IsManagerOrAdmin(user);
            var task = await db.Tasks.AsNoTracking().FirstOrDefaultAsync(t => t.Id == id);
            if (task == null || task.IsDraft) return NotFound();
            if (!CanEdit(task, me, manager)) return CantEdit();

            var view = (await Views(db, new List<TaskItem> { task }, me, manager))[0];
            var comments = await db.TaskComments.AsNoTracking().Where(c => c.TaskId == id).OrderBy(c => c.CreatedAt)
                .Join(db.Users, c => c.UserId, u => u.UserId, (c, u) => new { c.Id, c.Text, c.IsSystem, c.CreatedAt, userName = u.FullName })
                .ToListAsync();
            var time = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId == id).OrderBy(e => e.EntryDate)
                .Join(db.TimesheetWeeks, e => e.TimesheetWeekId, w => w.TimesheetWeekId,
                    (e, w) => new { e.TimesheetEntryId, entryDate = e.EntryDate, e.Hours, e.WorkType, e.Notes, w.UserId })
                .Join(db.Users, e => e.UserId, u => u.UserId,
                    (e, u) => new { e.TimesheetEntryId, e.entryDate, e.Hours, e.WorkType, e.Notes, userName = u.FullName })
                .ToListAsync();
            return Results.Ok(new { task = view, comments, time });
        });

        // ── Create ───────────────────────────────────────────────────────────
        tasks.MapPost("", async (TaskCreateRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var (task, error) = await TaskOps.Create(db, FeatureAuth.UserId(user)!.Value, r.Title, r.Notes,
                r.ProjectId, r.PhaseId, r.DueDate, r.EstHours, TaskCodes.Manual);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message = "Task added.", task = await View(db, task!, user) });
        });

        // "Check coater tension #coating @fri ~2h"
        tasks.MapPost("/quick", async (TaskQuickRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var (task, error, message) = await TaskOps.QuickAdd(db, FeatureAuth.UserId(user)!.Value, r.Text);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message, task = await View(db, task!, user) });
        });

        // ── Update ───────────────────────────────────────────────────────────
        // Only the fields sent are changed; send null to clear project, phase, due date or estimate.
        tasks.MapPatch("/{id:int}", async (int id, Dictionary<string, JsonElement> body, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var task = await db.Tasks.FindAsync(id);
            if (task == null || task.IsDraft) return NotFound();
            if (!CanEdit(task, me, FeatureAuth.IsManagerOrAdmin(user))) return CantEdit();

            var f = new Dictionary<string, JsonElement>(body, StringComparer.OrdinalIgnoreCase);
            bool Has(string k) => f.ContainsKey(k);
            bool IsNull(string k) => f[k].ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
                || (f[k].ValueKind == JsonValueKind.String && string.IsNullOrWhiteSpace(f[k].GetString()));
            int? Int(string k) => IsNull(k) ? null : f[k].ValueKind == JsonValueKind.Number ? f[k].GetInt32() : int.Parse(f[k].GetString()!, CultureInfo.InvariantCulture);
            decimal? Dec(string k) => IsNull(k) ? null : f[k].ValueKind == JsonValueKind.Number ? f[k].GetDecimal() : decimal.Parse(f[k].GetString()!, CultureInfo.InvariantCulture);

            try
            {
                if (Has("title"))
                {
                    var title = IsNull("title") ? null : Clean(f["title"].GetString(), 200);
                    if (title == null) return Bad("Give the task a title.");
                    task.Title = title;
                }
                if (Has("notes")) task.Notes = IsNull("notes") ? null : Clean(f["notes"].GetString(), 20000);

                var projectId = Has("projectId") ? Int("projectId") : task.ProjectId;
                var phaseId   = Has("phaseId") ? Int("phaseId") : task.PhaseId;
                if (projectId != task.ProjectId && !Has("phaseId")) phaseId = null;   // a new project drops the old phase
                var error = await TaskOps.CheckProjectAndPhase(db, projectId, phaseId, task.ProjectId);
                if (error != null) return Bad(error);
                if (projectId != null) task.ProjectHint = null;
                task.ProjectId = projectId;
                task.PhaseId = phaseId;

                if (Has("dueDate"))
                {
                    DateTime? due = IsNull("dueDate") ? null
                        : DateTime.ParseExact(f["dueDate"].GetString()!.Split('T')[0], "yyyy-MM-dd", CultureInfo.InvariantCulture);
                    if ((error = TaskOps.CheckDue(due)) != null) return Bad(error);
                    task.DueDate = due;
                }
                if (Has("estHours"))
                {
                    var est = Dec("estHours");
                    if ((error = TaskOps.CheckEst(est)) != null) return Bad(error);
                    task.EstHours = est;
                }
            }
            catch (Exception ex) when (ex is FormatException or InvalidOperationException or OverflowException)
            {
                return Bad("One of the values couldn't be read. Check the dates and numbers.");
            }

            task.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            var view = (await Views(db, new List<TaskItem> { task }, me, FeatureAuth.IsManagerOrAdmin(user)))[0];
            return Results.Ok(new { success = true, message = "Task updated.", task = view });
        });

        tasks.MapPost("/{id:int}/status", async (int id, TaskStatusRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            var (error, message) = await TaskOps.SetStatus(db, task, me, r.Status, r.Reason, r.Comment);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message, task = await View(db, task, user) });
        });

        tasks.MapPost("/{id:int}/comments", async (int id, TaskCommentRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            var error = await TaskOps.AddComment(db, task, me, r.Text);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message = "Comment added." });
        });

        // ── Log hours to the timesheet ───────────────────────────────────────
        // Adds one entry to the signed-in user's week, with the same checks as the timesheet page.
        tasks.MapPost("/{id:int}/log-time", async (int id, TaskLogTimeRequest r, ClaimsPrincipal user, AppDbContext db, [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var task = await db.Tasks.FindAsync(id);
            if (task == null || task.IsDraft) return NotFound();
            if (task.AssigneeId != me) return Results.Json(new { success = false, message = "Only the person doing the task can log time against it." }, statusCode: 403);

            var result = await TaskOps.LogTime(db, allocated, task, me, r.Hours, r.Date, r.WorkType, r.Notes);
            if (result.Error != null) return Bad(result.Error);
            return Results.Ok(new { success = true, message = result.Message, loggedHours = result.LoggedHours, dayTotal = result.DayTotal });
        });
    }
}
