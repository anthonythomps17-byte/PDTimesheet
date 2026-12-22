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
    public int?      DepartmentId  { get; set; }
    public string?   DepartmentName { get; set; }
    public string?   WorkType      { get; set; }   // Admin / Training / Reporting / Other
    public string?   ProjectHint   { get; set; }
    public string    Status        { get; set; } = "";
    public string?   BlockedReason { get; set; }
    public string?   StartDate     { get; set; }   // yyyy-MM-dd
    public string?   DueDate       { get; set; }   // yyyy-MM-dd
    public bool      Overdue       { get; set; }
    public decimal?  EstHours      { get; set; }
    public decimal   LoggedHours   { get; set; }
    public decimal?  RemainingHours { get; set; }  // the latest "how much is left?" (0 once done)
    public decimal?  ForecastHours { get; set; }   // logged + remaining
    public decimal?  VarianceHours { get; set; }   // forecast (actual once done) − estimate
    public int?      VariancePct   { get; set; }
    public string?   EstimateState { get; set; }   // OnTrack / Overrunning / FinishedUnder / FinishedOver / FinishedOn
    public string?   EstimateText  { get; set; }   // "overrunning +2h (+50%)", "6h vs 4h est, +50%"
    public bool      EstLocked     { get; set; }   // time is logged, so only a manager can change the estimate
    public string    Source        { get; set; } = "";
    public string?   SourceLabel   { get; set; }   // "from meeting: X", "from Anthony"
    public int?      AssigneeId    { get; set; }
    public string?   ExternalOwnerName { get; set; }   // meeting action owned outside PD
    public string?   AssigneeName  { get; set; }
    public string?   CreatedByName { get; set; }
    public int?      MeetingId     { get; set; }
    public string?   MeetingTitle  { get; set; }
    public bool?     Accepted      { get; set; }
    public int?      AssignedById  { get; set; }
    public string?   AssignedByName { get; set; }
    public bool      AwaitingAnswer { get; set; }  // given by someone else, not yet accepted or pushed back
    public string?   EmailFrom     { get; set; }
    public DateTime? EmailDate     { get; set; }
    public int       CommentCount  { get; set; }
    public DateTime? CompletedAt   { get; set; }
    public DateTime  CreatedAt     { get; set; }
    public DateTime  UpdatedAt     { get; set; }
    public bool      CanEdit       { get; set; }
    public TaskRepeatView? Repeat  { get; set; }   // set while the task's schedule is running
    public string    Priority      { get; set; } = HandOffRules.Normal;
    // Handed off (Status WithOthers, and kept on a task done while with others)
    public int?      WithUserId    { get; set; }
    public string?   WithName      { get; set; }   // who has it: the PD person's name or the outside name
    public string?   HandedOffAt   { get; set; }   // yyyy-MM-dd
    public string?   NextChaseDate { get; set; }   // yyyy-MM-dd
    public int?      ChaseEveryDays { get; set; }  // set by hand; null = from the priority
    public int?      ChaseDays     { get; set; }   // the interval in use, while with others
    public int       ChaseCount    { get; set; }
    public DateTime? LastChasedAt  { get; set; }
    public bool      ChaseDue      { get; set; }
    public string?   ChaseText     { get; set; }   // "next chase Mon 24/11"
}

public record TaskRepeatView(int Id, string Unit, int Every, int[] Days, int? MonthDay, string? EndDate, string? NextDate, string Text);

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
        var userIds    = tasks.SelectMany(t => new[] { t.AssigneeId ?? 0, t.CreatedById, t.AssignedById ?? 0, t.WithUserId ?? 0 }).Where(i => i > 0).Distinct().ToList();

        var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId))
            .ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
        var phases = await db.ProjectPhases.AsNoTracking().Where(p => phaseIds.Contains(p.ProjectPhaseId))
            .ToDictionaryAsync(p => p.ProjectPhaseId, p => p.PhaseName);
        var deptIds = tasks.Where(t => t.DepartmentId != null).Select(t => t.DepartmentId!.Value).Distinct().ToList();
        var depts = deptIds.Count == 0 ? new Dictionary<int, string>()
            : await db.Departments.AsNoTracking().Where(d => deptIds.Contains(d.DepartmentId)).ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName);
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId))
            .ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.TaskId != null && ids.Contains(e.TaskId.Value))
            .GroupBy(e => e.TaskId!.Value).Select(g => new { g.Key, Hours = g.Sum(e => e.Hours) })
            .ToDictionaryAsync(g => g.Key, g => g.Hours);
        var comments = await db.TaskComments.AsNoTracking().Where(c => ids.Contains(c.TaskId) && !c.IsSystem)
            .GroupBy(c => c.TaskId).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count);
        var repeatIds = tasks.Where(t => t.RepeatId != null).Select(t => t.RepeatId!.Value).Distinct().ToList();
        var repeats = repeatIds.Count == 0 ? new Dictionary<int, TaskRepeat>()
            : await db.TaskRepeats.AsNoTracking().Where(r => repeatIds.Contains(r.Id) && r.IsActive).ToDictionaryAsync(r => r.Id);
        var meetingIds = tasks.Where(t => t.MeetingId != null).Select(t => t.MeetingId!.Value).Distinct().ToList();
        var meetings = meetingIds.Count == 0 ? new Dictionary<int, string>()
            : await db.Meetings.AsNoTracking().Where(m => meetingIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.Title);

        var today = Today;
        var views = tasks.Select(t => new TaskView
        {
            Id            = t.Id,
            Title         = t.Title,
            Notes         = t.Notes,
            ProjectId     = t.ProjectId,
            ProjectName   = t.ProjectId != null ? projects.GetValueOrDefault(t.ProjectId.Value) : null,
            PhaseId       = t.PhaseId,
            PhaseName     = t.PhaseId != null ? phases.GetValueOrDefault(t.PhaseId.Value) : null,
            DepartmentId  = t.DepartmentId,
            DepartmentName = t.DepartmentId != null ? depts.GetValueOrDefault(t.DepartmentId.Value) : null,
            WorkType      = t.WorkType,
            ProjectHint   = t.ProjectId == null && t.DepartmentId == null && t.WorkType == null ? t.ProjectHint : null,
            Status        = t.Status,
            BlockedReason = t.BlockedReason,
            StartDate     = t.StartDate != null ? Ymd(t.StartDate.Value) : null,
            DueDate       = t.DueDate != null ? Ymd(t.DueDate.Value) : null,
            Overdue       = TaskBuckets.IsOverdue(t.Status, t.DueDate, today),
            EstHours      = t.EstHours,
            LoggedHours   = logged.GetValueOrDefault(t.Id),
            Source        = t.Source,
            SourceLabel   = t.Source switch
            {
                TaskCodes.Assigned when t.AssignedById != null => $"from {users.GetValueOrDefault(t.AssignedById.Value)}",
                TaskCodes.Email when t.AssignedById != null && t.AssignedById != t.AssigneeId =>
                    $"from {users.GetValueOrDefault(t.AssignedById.Value)}" + (string.IsNullOrWhiteSpace(t.EmailFrom) ? " (email)" : $" (email from {t.EmailFrom})"),
                TaskCodes.Email    => string.IsNullOrWhiteSpace(t.EmailFrom) ? "from email" : $"from email: {t.EmailFrom}",
                TaskCodes.Mcp      => "via Claude",
                TaskCodes.Research => "from research (via Claude)",
                TaskCodes.Repeat   => t.AssignedById != null && t.AssignedById != t.AssigneeId ? $"repeats, from {users.GetValueOrDefault(t.AssignedById.Value)}" : "repeats",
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
            AssignedById  = t.AssignedById,
            AssignedByName = t.AssignedById != null ? users.GetValueOrDefault(t.AssignedById.Value) : null,
            AwaitingAnswer = AssignmentRules.AwaitingAnswer(t.AssigneeId, t.AssignedById, t.Accepted, t.Status),
            EmailFrom     = t.EmailFrom,
            EmailDate     = t.EmailDate,
            CommentCount  = comments.GetValueOrDefault(t.Id),
            CompletedAt   = t.CompletedAt,
            CreatedAt     = t.CreatedAt,
            UpdatedAt     = t.UpdatedAt,
            CanEdit       = CanEdit(t, me, manager),
            Repeat        = t.RepeatId != null && repeats.TryGetValue(t.RepeatId.Value, out var rp) ? RepeatView(rp) : null,
            EstLocked     = t.EstLockedAt != null,
            Priority      = t.Priority,
            WithUserId    = t.WithUserId,
            WithName      = t.WithUserId != null ? users.GetValueOrDefault(t.WithUserId.Value) : t.WithName,
            HandedOffAt   = t.HandedOffAt != null ? Ymd(t.HandedOffAt.Value) : null,
            NextChaseDate = t.NextChaseDate != null ? Ymd(t.NextChaseDate.Value) : null,
            ChaseEveryDays = t.ChaseEveryDays,
            ChaseDays     = t.Status == TaskCodes.WithOthers ? HandOffRules.ChaseDays(t.ChaseEveryDays, t.Priority) : null,
            ChaseCount    = t.ChaseCount,
            LastChasedAt  = t.LastChasedAt,
            ChaseDue      = HandOffRules.ChaseDue(t.Status, t.NextChaseDate, t.DueDate, today),
            ChaseText     = t.Status == TaskCodes.WithOthers ? HandOffRules.ChaseText(t.NextChaseDate, today) : null
        }).ToList();
        foreach (var (v, t) in views.Zip(tasks))
        {
            var f = EstimateRules.Figures(t.EstHours, v.LoggedHours, t.RemainingHours, t.Status);
            v.RemainingHours = f.Remaining;
            v.ForecastHours  = f.Forecast;
            v.VarianceHours  = f.Variance;
            v.VariancePct    = f.VariancePct;
            v.EstimateState  = f.State;
            v.EstimateText   = EstimateRules.Describe(f) is { Length: > 0 } s ? s : null;
        }
        return views;
    }

    static TaskRepeatView RepeatView(TaskRepeat r) => new(r.Id, r.Unit, r.Every, RepeatRules.ParseDays(r.Days), r.MonthDay,
        r.EndDate != null ? Ymd(r.EndDate.Value) : null, r.NextDate != null ? Ymd(r.NextDate.Value) : null, RepeatRules.Describe(r.Rule()));

    static bool HasRepeatRights(TaskRepeat r, int me, bool manager) =>
        manager || r.AssigneeId == me || r.CreatedById == me || r.AssignedById == me;

    public static void MapTasks(this WebApplication app)
    {
        var tasks = app.MapGroup("/api/tasks").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks);

        // ── My Day ───────────────────────────────────────────────────────────
        tasks.MapGet("/my", async (ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var manager = FeatureAuth.IsManagerOrAdmin(user);
            var today = Today;
            // This week's project budget hours, counted down by what's booked (never fails the page)
            if (BudgetOps.TasksOn(config)) await BudgetOps.SyncUser(db, me, today);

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
            DateTime? Day(string? ymd) => ymd != null ? DateTime.ParseExact(ymd, "yyyy-MM-dd", CultureInfo.InvariantCulture) : null;
            foreach (var v in openViews
                .OrderBy(v => v.DueDate ?? "9999-99-99")
                .ThenBy(v => HandOffRules.Rank(v.Priority))
                .ThenBy(v => v.Status == TaskCodes.InProgress ? 0 : 1)
                .ThenBy(v => v.CreatedAt))
                sections[TaskBuckets.For(v.Status, Day(v.DueDate), today, Day(v.NextChaseDate))].Add(v);

            var (ratio, rated) = await TaskOps.Accuracy(db, me);
            return Results.Ok(new
            {
                today = Ymd(today),
                sections,
                done = views.Where(v => v.Status == TaskCodes.Done).OrderByDescending(v => v.CompletedAt),
                toRespond = openViews.Count(v => v.AwaitingAnswer),
                accuracy = new { ratio, tasks = rated, days = EstimateRules.AccuracyDays }   // actual ÷ estimate on finished tasks
            });
        });

        // The nav badge: tasks given to me that I haven't accepted or pushed back
        tasks.MapGet("/badge", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var toRespond = await db.Tasks.AsNoTracking().CountAsync(t =>
                t.AssigneeId == me && !t.IsDraft && t.AssignedById != null && t.AssignedById != me && t.Accepted == null &&
                t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled);
            return Results.Ok(new { toRespond });
        });

        // Open projects (names only, never codes) and their phases, for the pickers; for managers,
        // the people a task can be given to
        tasks.MapGet("/lookups", async (ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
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
            var departments = await db.Departments.AsNoTracking().Where(d => d.IsActive).OrderBy(d => d.DepartmentName)
                .Select(d => new { d.DepartmentId, name = d.DepartmentName }).ToListAsync();
            object? people = null;
            if (FeatureAuth.IsManagerOrAdmin(user))
            {
                var all = await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.FullName)
                    .Select(u => new { u.UserId, u.FullName }).ToListAsync();
                var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, all.Select(u => u.UserId));
                people = all.Select(u => new { u.UserId, name = u.FullName, myTasks = withTasks.Contains(u.UserId) }).ToList();
            }
            return Results.Ok(new { projects, phases, departments, nonProjectWorkTypes = TaskCodes.NonProjectWorkTypes, people });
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
        tasks.MapGet("/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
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
            var files = EmailCapture.Files(config, task).Select(f => new { name = f.Name, size = f.Size, original = f.Original });
            // Its planner blocks, oldest first: logged, missed, under way and still to come
            var now = DateTime.Now;
            var plan = (await db.TaskSchedules.AsNoTracking().Where(b => b.TaskId == id && b.Status != PlannerCodes.Returned).OrderBy(b => b.Start).ToListAsync())
                .Select(b => PlannerOps.BlockSummary(b, now));
            return Results.Ok(new { task = view, comments, time, files, plan });
        });

        // An email's saved file or one of its attachments
        tasks.MapGet("/{id:int}/files/{name}", async (int id, string name, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var task = await db.Tasks.AsNoTracking().FirstOrDefaultAsync(t => t.Id == id);
            if (task == null || task.IsDraft) return NotFound();
            if (!CanEdit(task, FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user))) return CantEdit();
            var path = EmailCapture.FilePath(config, id, name);
            if (path == null) return Results.NotFound(new { success = false, message = "That file isn't on this task." });
            var type = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".msg" => "application/vnd.ms-outlook",
                ".eml" => "message/rfc822",
                ".pdf" => "application/pdf",
                _ => "application/octet-stream"
            };
            return Results.File(path, type, Path.GetFileName(path));
        });

        // ── Assigned by me (Phase 5) ─────────────────────────────────────────
        // Open tasks I gave to other people: pushed back first, then not answered, then accepted
        tasks.MapGet("/assigned-by-me", async (int? personId, string? status, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var q = db.Tasks.AsNoTracking().Where(t => t.AssignedById == me && t.AssigneeId != me && !t.IsDraft &&
                                                       t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled);
            if (personId != null) q = q.Where(t => t.AssigneeId == personId);
            if (!string.IsNullOrWhiteSpace(status)) q = q.Where(t => t.Status == status);
            var list = await q.ToListAsync();
            var views = await Views(db, list, me, FeatureAuth.IsManagerOrAdmin(user));
            var latest = await CarryForwardData.LatestComments(db, list.Select(t => t.Id).ToList());
            var people = await db.Tasks.AsNoTracking()
                .Where(t => t.AssignedById == me && t.AssigneeId != me && t.AssigneeId != null && !t.IsDraft &&
                            t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .Select(t => t.AssigneeId!.Value).Distinct()
                .Join(db.Users, id => id, u => u.UserId, (id, u) => new { userId = id, name = u.FullName })
                .OrderBy(p => p.name).ToListAsync();
            return Results.Ok(new
            {
                people,
                tasks = views
                    .OrderBy(v => AssignmentRules.Order(v.Accepted))
                    .ThenBy(v => v.DueDate ?? "9999-99-99").ThenBy(v => v.Id)
                    .Select(v => new { task = v, latestComment = latest.GetValueOrDefault(v.Id) })
            });
        });

        tasks.MapPost("/{id:int}/accept", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var task = await db.Tasks.FindAsync(id);
            if (task == null || task.IsDraft) return NotFound();
            var error = await TaskOps.Answer(db, task, me, true, null);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message = "Accepted.", task = await View(db, task, user) });
        });

        tasks.MapPost("/{id:int}/push-back", async (int id, TaskAnswerRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var task = await db.Tasks.FindAsync(id);
            if (task == null || task.IsDraft) return NotFound();
            var error = await TaskOps.Answer(db, task, me, false, r.Comment);
            if (error != null) return Bad(error);
            var by = await db.Users.AsNoTracking().Where(u => u.UserId == task.AssignedById).Select(u => u.FullName).FirstOrDefaultAsync();
            return Results.Ok(new { success = true, message = $"Pushed back. {by ?? "Whoever gave it to you"} can see your comment.", task = await View(db, task, user) });
        });

        // ── Email capture (Phase 5) ──────────────────────────────────────────
        // A dropped .msg / .eml fills in a card; nothing is created until the card is saved.
        tasks.MapPost("/from-email", async (HttpRequest request, ClaimsPrincipal user, IConfiguration config, ILoggerFactory logs) =>
        {
            if (!request.HasFormContentType) return Bad("Drop an Outlook email (.msg or .eml).");
            var form = await request.ReadFormAsync();
            var file = form.Files.FirstOrDefault();
            if (file == null || file.Length == 0) return Bad("Drop an Outlook email (.msg or .eml).");
            if (!EmailText.IsEmailFile(file.FileName)) return Bad($"{file.FileName} isn't an email. Drop a .msg or .eml file.");
            if (file.Length > EmailText.MaxBytes) return Bad("That email is over 25 MB. Save the big attachments somewhere shared and drop the email without them.");

            using var ms = new MemoryStream();
            await file.CopyToAsync(ms);
            var bytes = ms.ToArray();
            ParsedEmail email;
            try { email = EmailCapture.Parse(bytes, file.FileName); }
            catch (Exception ex)
            {
                logs.CreateLogger("EmailCapture").LogWarning(ex, "Couldn't read dropped email {File}", file.FileName);
                return Bad($"Couldn't read {file.FileName} as an email. Save it from Outlook again and drop the saved file.");
            }
            var (token, pending) = EmailCapture.Hold(config, FeatureAuth.UserId(user)!.Value, bytes, file.FileName, email);
            return Results.Ok(new
            {
                success = true, token, title = pending.Title, from = pending.From, date = pending.Date,
                notes = pending.Notes, attachments = pending.Attachments, file = pending.OriginalFile,
                dueDate = Ymd(Today)
            });
        }).RequireFeature(FeatureKeys.EmailCapture);

        tasks.MapPost("/from-email/{token}", async (string token, TaskCreateRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var pending = EmailCapture.Read(config, token, me);
            if (pending == null) return Bad("That email has expired. Drop it again.");

            (int Id, string Name)? assignee = null;
            if (r.AssigneeId != null && r.AssigneeId != me)
            {
                var (aid, name, aerror) = await TaskOps.CheckAssignee(db, features, me, FeatureAuth.IsManagerOrAdmin(user), r.AssigneeId.Value);
                if (aerror != null) return Bad(aerror);
                assignee = (aid, name);
            }
            var (task, error) = await TaskOps.Create(db, me, r.Title, r.Notes, r.ProjectId, r.PhaseId, r.DueDate, r.EstHours, TaskCodes.Email, assignee,
                t => { t.EmailFrom = TaskOps.Clean(pending.From, 300); t.EmailDate = pending.Date; }, r.DepartmentId, r.WorkType, r.StartDate);
            if (error != null) return Bad(error);

            task!.SourceFile = EmailCapture.Attach(config, token, task.Id, pending);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = assignee != null ? $"Task added for {assignee.Value.Name}." : "Task added.", task = await View(db, task, user) });
        }).RequireFeature(FeatureKeys.EmailCapture);

        tasks.MapDelete("/from-email/{token}", (string token, ClaimsPrincipal user, IConfiguration config) =>
        {
            if (EmailCapture.Read(config, token, FeatureAuth.UserId(user)!.Value) != null) EmailCapture.Discard(config, token);
            return Results.Ok(new { success = true });
        }).RequireFeature(FeatureKeys.EmailCapture);

        // ── Create ───────────────────────────────────────────────────────────
        tasks.MapPost("", async (TaskCreateRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            (int Id, string Name)? assignee = null;
            if (r.AssigneeId != null && r.AssigneeId != me)
            {
                var (aid, name, aerror) = await TaskOps.CheckAssignee(db, features, me, FeatureAuth.IsManagerOrAdmin(user), r.AssigneeId.Value);
                if (aerror != null) return Bad(aerror);
                assignee = (aid, name);
            }
            var priority = string.IsNullOrWhiteSpace(r.Priority) ? HandOffRules.Normal : HandOffRules.PriorityOf(r.Priority);
            if (priority == null) return Bad("Priority is High, Normal or Low.");
            var (task, error) = await TaskOps.Create(db, me, r.Title, r.Notes,
                r.ProjectId, r.PhaseId, r.DueDate, r.EstHours, TaskCodes.Manual, assignee, t => t.Priority = priority,
                departmentId: r.DepartmentId, workType: r.WorkType, start: r.StartDate);
            if (error != null) return Bad(error);
            if (!string.IsNullOrWhiteSpace(r.Repeat?.Unit))
            {
                var repeatError = await TaskRepeatOps.Set(db, task!, me, r.Repeat);
                if (repeatError != null)
                    return Results.Ok(new { success = true, message = $"Task added, but it doesn't repeat: {repeatError}", task = await View(db, task!, user) });
            }
            return Results.Ok(new { success = true, message = assignee != null ? $"Task given to {assignee.Value.Name}." : "Task added.", task = await View(db, task!, user) });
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
        tasks.MapPatch("/{id:int}", async (int id, Dictionary<string, JsonElement> body, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var manager = FeatureAuth.IsManagerOrAdmin(user);
            var task = await db.Tasks.FindAsync(id);
            if (task == null || task.IsDraft) return NotFound();
            if (!CanEdit(task, me, manager)) return CantEdit();
            var pushedBack = task.Accepted == false && task.AssignedById == me;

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
                if (Has("priority") && TaskOps.SetPriority(task, IsNull("priority") ? null : f["priority"].GetString()) is { } priorityError)
                    return Bad(priorityError);

                var projectId = Has("projectId") ? Int("projectId") : task.ProjectId;
                var phaseId   = Has("phaseId") ? Int("phaseId") : task.PhaseId;
                if (projectId != task.ProjectId && !Has("phaseId")) phaseId = null;   // a new project drops the old phase
                // Picking a project drops the department and the other way round, unless both are sent
                var departmentId = Has("departmentId") ? Int("departmentId") : Has("projectId") && projectId != null ? null : task.DepartmentId;
                if (departmentId != null && !Has("projectId")) { projectId = null; phaseId = null; }
                // Likewise a work type drops both, and either of them drops the work type
                var workType = Has("workType") ? (IsNull("workType") ? null : f["workType"].GetString())
                    : projectId != null || departmentId != null ? null : task.WorkType;
                if (workType != null && !Has("projectId") && !Has("departmentId")) { projectId = null; phaseId = null; departmentId = null; }
                var error = await TaskOps.CheckProjectAndPhase(db, projectId, phaseId, task.ProjectId)
                    ?? await TaskOps.CheckDepartment(db, projectId, departmentId, task.DepartmentId)
                    ?? TaskOps.CheckWorkType(projectId, departmentId, workType);
                if (error != null) return Bad(error);
                if (projectId != null || departmentId != null || workType != null) task.ProjectHint = null;
                task.ProjectId = projectId;
                task.PhaseId = phaseId;
                task.DepartmentId = departmentId;
                task.WorkType = TaskOps.WorkTypeOf(workType);

                if (Has("dueDate"))
                {
                    DateTime? due = IsNull("dueDate") ? null
                        : DateTime.ParseExact(f["dueDate"].GetString()!.Split('T')[0], "yyyy-MM-dd", CultureInfo.InvariantCulture);
                    if ((error = TaskOps.CheckDue(due)) != null) return Bad(error);
                    TaskOps.MoveDue(db, task, me, due);
                }
                if (Has("startDate"))
                    task.StartDate = IsNull("startDate") ? null
                        : DateTime.ParseExact(f["startDate"].GetString()!.Split('T')[0], "yyyy-MM-dd", CultureInfo.InvariantCulture);
                if ((Has("startDate") || Has("dueDate")) && (error = TaskOps.CheckStart(task.StartDate, task.DueDate)) != null)
                    return Bad(error);
                // The estimate is fixed once time is logged (managers can change it with estReason);
                // what's left can always change
                if (Has("estHours") && (error = TaskOps.SetEstimate(db, task, me, manager, Dec("estHours"),
                        Has("estReason") && !IsNull("estReason") ? f["estReason"].GetString() : null)) != null)
                    return Bad(error);
                if (Has("remainingHours") && (error = TaskOps.SetRemaining(task, Dec("remainingHours"))) != null)
                    return Bad(error);

                // Giving it to someone else (managers), or taking it back
                if (Has("assigneeId") && !IsNull("assigneeId") && Int("assigneeId") != task.AssigneeId)
                {
                    if (task.MeetingId != null) return Bad("Change who owns a meeting action on its meeting.");
                    var (aid, name, aerror) = await TaskOps.CheckAssignee(db, features, me, manager, Int("assigneeId")!.Value);
                    if (aerror != null) return Bad(aerror);
                    TaskOps.Assign(db, task, me, aid, name);
                    pushedBack = false;
                }
            }
            catch (Exception ex) when (ex is FormatException or InvalidOperationException or OverflowException)
            {
                return Bad("One of the values couldn't be read. Check the dates and numbers.");
            }

            // Whoever gave it out changing a pushed-back task sends it back to be answered again
            var message = "Task updated.";
            if (pushedBack && db.ChangeTracker.Entries<TaskItem>().Any(e => e.Entity.Id == task.Id && e.State == EntityState.Modified))
            {
                task.Accepted = null;
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow, Text = "Changed and sent back to be accepted" });
                message = "Task updated and sent back to be accepted.";
            }

            task.UpdatedAt = DateTime.UtcNow;
            await TaskRepeatOps.SyncFromNewest(db, task);   // the newest copy sets what future copies look like
            await db.SaveChangesAsync();
            var view = (await Views(db, new List<TaskItem> { task }, me, manager))[0];
            return Results.Ok(new { success = true, message, task = view });
        });

        // ── Repeating ────────────────────────────────────────────────────────
        // Start, change or (unit empty) stop the task's schedule
        tasks.MapPut("/{id:int}/repeat", async (int id, TaskRepeatRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            var error = await TaskRepeatOps.Set(db, task, me, r);
            if (error != null) return Bad(error);
            var view = await View(db, task, user);
            var message = view.Repeat == null ? "It no longer repeats."
                : view.Repeat.NextDate == null ? $"{view.Repeat.Text}. No more copies after this one."
                : $"{view.Repeat.Text}. Next copy {DateTime.ParseExact(view.Repeat.NextDate, "yyyy-MM-dd", CultureInfo.InvariantCulture).ToString("ddd dd/MM", Uk)}.";
            return Results.Ok(new { success = true, message, task = view });
        });

        // Repeats I own or set up for someone, soonest next copy first
        tasks.MapGet("/repeats", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var list = await db.TaskRepeats.AsNoTracking()
                .Where(r => r.IsActive && (r.AssigneeId == me || r.CreatedById == me || r.AssignedById == me))
                .OrderBy(r => r.NextDate).ThenBy(r => r.Title).ToListAsync();
            var userIds = list.Select(r => r.AssigneeId).Distinct().ToList();
            var names = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
            var projectIds = list.Where(r => r.ProjectId != null).Select(r => r.ProjectId!.Value).Distinct().ToList();
            var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
            var deptIds = list.Where(r => r.DepartmentId != null).Select(r => r.DepartmentId!.Value).Distinct().ToList();
            var depts = await db.Departments.AsNoTracking().Where(d => deptIds.Contains(d.DepartmentId)).ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName);
            var ids = list.Select(r => r.Id).ToList();
            var copies = await db.Tasks.AsNoTracking().Where(t => t.RepeatId != null && ids.Contains(t.RepeatId.Value))
                .GroupBy(t => t.RepeatId!.Value)
                .Select(g => new { g.Key, Open = g.Count(t => t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled), Newest = g.Max(t => t.Id) })
                .ToDictionaryAsync(g => g.Key);
            return Results.Ok(list.Select(r => new
            {
                r.Id, r.Title,
                forName = r.ProjectId != null ? projects.GetValueOrDefault(r.ProjectId.Value) : r.DepartmentId != null ? "Dept: " + depts.GetValueOrDefault(r.DepartmentId.Value) : r.WorkType,
                r.AssigneeId, assigneeName = names.GetValueOrDefault(r.AssigneeId),
                text = RepeatRules.Describe(r.Rule()),
                nextDate = r.NextDate != null ? Ymd(r.NextDate.Value) : null,
                openCopies = copies.TryGetValue(r.Id, out var c) ? c.Open : 0,
                newestTaskId = copies.TryGetValue(r.Id, out var c2) ? c2.Newest : (int?)null
            }));
        });

        tasks.MapPost("/repeats/{repeatId:int}/stop", async (int repeatId, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var r = await db.TaskRepeats.FindAsync(repeatId);
            if (r == null || !r.IsActive) return Bad("That repeat isn't running.");
            if (!HasRepeatRights(r, me, FeatureAuth.IsManagerOrAdmin(user)))
                return Results.Json(new { success = false, message = "Only its owner, whoever set it up and managers can stop it." }, statusCode: 403);
            r.IsActive = false;
            r.NextDate = null;
            r.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"\"{r.Title}\" won't repeat any more. Copies already made stay on your list." });
        });

        tasks.MapPost("/{id:int}/status", async (int id, TaskStatusRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            // Blocks that marking it done would free, so the planner can offer Undo
            var now = DateTime.Now;
            var future = await db.TaskSchedules.AsNoTracking().Where(b => b.TaskId == id && b.Status == PlannerCodes.Planned && b.Start >= now)
                .Select(b => new { b.Start, b.End }).ToListAsync();
            var wasDone = task.Status == TaskCodes.Done;
            var (error, message) = await TaskOps.SetStatus(db, task, me, r.Status, r.Reason, r.Comment);
            if (error != null) return Bad(error);
            var freed = !wasDone && task.Status == TaskCodes.Done ? future.Select(b => new { start = PlannerOps.Local(b.Start), end = PlannerOps.Local(b.End) }).ToList() : null;
            return Results.Ok(new { success = true, message, task = await View(db, task, user), freedBlocks = freed });
        });

        // Hand it off (it stays yours; someone else does the work), or change who has it and when to chase
        tasks.MapPost("/{id:int}/hand-off", async (int id, TaskHandOffRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            var (error, message) = await TaskOps.HandOff(db, task, me, r);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message, task = await View(db, task, user) });
        });

        // A chase: still with them, back with me, or done
        tasks.MapPost("/{id:int}/chase", async (int id, TaskChaseRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (task, why, notFound) = await TaskOps.Find(db, id, me, FeatureAuth.IsManagerOrAdmin(user));
            if (task == null) return Failed(why!, notFound);
            var (error, message) = await TaskOps.Chase(db, task, me, r.Outcome, r.Note, r.NextChase);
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

            var result = await TaskOps.LogTime(db, allocated, task, me, r.Hours, r.Date, r.WorkType, r.Notes, r.RemainingHours, r.Finished);
            if (result.Error != null) return Bad(result.Error);
            return Results.Ok(new { success = true, message = result.Message, loggedHours = result.LoggedHours, dayTotal = result.DayTotal,
                remainingHours = result.RemainingHours, task = await View(db, task, user) });
        });
    }
}
