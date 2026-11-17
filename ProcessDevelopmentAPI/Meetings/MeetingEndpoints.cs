using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MEETINGS (/api/meetings/..., /api/projects/{id}/meetings) — meetings under projects (or
// general ones), with attendees, markdown minutes, decisions and actions. Actions are Tasks rows
// (Source = Meeting) kept as drafts until the meeting is issued; then they appear in their
// owners' My Day. Gated by the Meetings feature flag.
//
// Who can change a meeting: whoever created it, its PD attendees, the project's manager, and
// Admin / Manager. Anyone with Meetings can read them.
// ============================================================

public static class MeetingEndpoints
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    static IResult Bad(string message) => Results.BadRequest(new { success = false, message });
    static IResult NotFound(string what = "Meeting") => Results.NotFound(new { success = false, message = $"{what} not found." });
    static IResult CantEdit() => Results.Json(new { success = false,
        message = "Only the person who set the meeting up, its attendees, the project manager or a manager can change it." }, statusCode: 403);
    static string? Clean(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > max ? s.Trim()[..max] : s.Trim());
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    static string Local(DateTime d) => d.ToString("yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture);
    static bool IsOpenProject(Project p) => p.IsActive && p.Status != "Complete" && p.Status != "Inactive";

    static async Task<bool> CanEdit(AppDbContext db, Meeting m, ClaimsPrincipal user)
    {
        var me = FeatureAuth.UserId(user)!.Value;
        if (FeatureAuth.IsManagerOrAdmin(user) || m.CreatedById == me) return true;
        if (m.ProjectId != null && await db.Projects.AnyAsync(p => p.ProjectId == m.ProjectId && p.ProjectManagerUserId == me)) return true;
        return await db.MeetingAttendees.AnyAsync(a => a.MeetingId == m.Id && a.UserId == me);
    }

    // The actions someone can change from the project's Actions tab: all of them for managers and the
    // project manager; otherwise their own, and those from meetings they set up or were invited to
    static async Task<HashSet<int>> EditableActions(AppDbContext db, ClaimsPrincipal user, int projectId, List<CarriedRow> rows)
    {
        var me = FeatureAuth.UserId(user)!.Value;
        if (FeatureAuth.IsManagerOrAdmin(user) || await db.Projects.AnyAsync(p => p.ProjectId == projectId && p.ProjectManagerUserId == me))
            return rows.Select(r => r.TaskId).ToHashSet();
        var meetingIds = rows.Select(r => r.SourceMeetingId).Distinct().ToList();
        var mine = (await db.Meetings.AsNoTracking().Where(m => meetingIds.Contains(m.Id) && m.CreatedById == me).Select(m => m.Id).ToListAsync())
            .Concat(await db.MeetingAttendees.AsNoTracking().Where(a => meetingIds.Contains(a.MeetingId) && a.UserId == me).Select(a => a.MeetingId).ToListAsync())
            .ToHashSet();
        return rows.Where(r => r.OwnerUserId == me || mine.Contains(r.SourceMeetingId)).Select(r => r.TaskId).ToHashSet();
    }

    // The same rules across every project, for the Actions page: managers can change any action; others
    // their own, those on projects they manage, and those from meetings they set up or were invited to
    static async Task<HashSet<int>> EditableBoard(AppDbContext db, ClaimsPrincipal user, List<BoardRow> rows)
    {
        if (FeatureAuth.IsManagerOrAdmin(user)) return rows.Select(r => r.Row.TaskId).ToHashSet();
        var me = FeatureAuth.UserId(user)!.Value;
        var managed = (await db.Projects.AsNoTracking().Where(p => p.ProjectManagerUserId == me).Select(p => p.ProjectId).ToListAsync()).ToHashSet();
        var mine = (await db.Meetings.AsNoTracking().Where(m => m.CreatedById == me).Select(m => m.Id).ToListAsync())
            .Concat(await db.MeetingAttendees.AsNoTracking().Where(a => a.UserId == me).Select(a => a.MeetingId).ToListAsync())
            .ToHashSet();
        return rows.Where(r => r.Row.OwnerUserId == me || (r.ProjectId != null && managed.Contains(r.ProjectId.Value)) || mine.Contains(r.Row.SourceMeetingId))
            .Select(r => r.Row.TaskId).ToHashSet();
    }

    // List rows: date, attendee count, open / total actions
    static async Task<List<object>> ListRows(AppDbContext db, List<Meeting> meetings)
    {
        var ids = meetings.Select(m => m.Id).ToList();
        var projectIds = meetings.Where(m => m.ProjectId != null).Select(m => m.ProjectId!.Value).Distinct().ToList();
        var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
        var attendees = await db.MeetingAttendees.AsNoTracking().Where(a => ids.Contains(a.MeetingId) && a.Attendance == MeetingCodes.Attended)
            .GroupBy(a => a.MeetingId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count);
        var actions = await db.Tasks.AsNoTracking().Where(t => t.MeetingId != null && ids.Contains(t.MeetingId.Value) && t.Status != TaskCodes.Cancelled)
            .GroupBy(t => t.MeetingId!.Value)
            .Select(g => new { g.Key, Total = g.Count(), Open = g.Count(t => t.Status != TaskCodes.Done) })
            .ToDictionaryAsync(g => g.Key);
        return meetings.Select(m => (object)new
        {
            m.Id, m.Title, meetingDate = Local(m.MeetingDate), m.Location, m.Status, m.Revision,
            m.ProjectId, projectName = m.ProjectId != null ? projects.GetValueOrDefault(m.ProjectId.Value) : null,
            attendeeCount = attendees.GetValueOrDefault(m.Id),
            openActions = actions.TryGetValue(m.Id, out var a) ? a.Open : 0,
            totalActions = a?.Total ?? 0,
            m.EmailDraftGeneratedAt
        }).ToList();
    }

    // Everything the meeting page needs
    static async Task<object> Detail(AppDbContext db, FeatureService features, Meeting m, ClaimsPrincipal user)
    {
        var project = m.ProjectId == null ? null : await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == m.ProjectId);
        var phaseName = m.PhaseId == null ? null
            : await db.ProjectPhases.AsNoTracking().Where(p => p.ProjectPhaseId == m.PhaseId).Select(p => p.PhaseName).FirstOrDefaultAsync();
        var attendees = await db.MeetingAttendees.AsNoTracking().Where(a => a.MeetingId == m.Id)
            .OrderBy(a => a.SortOrder).ThenBy(a => a.Id).ToListAsync();
        var decisions = await db.MeetingDecisions.AsNoTracking().Where(d => d.MeetingId == m.Id)
            .OrderBy(d => d.SortOrder).ThenBy(d => d.Id).Select(d => d.Text).ToListAsync();
        var actions = await db.Tasks.AsNoTracking().Where(t => t.MeetingId == m.Id && t.Status != TaskCodes.Cancelled)
            .OrderBy(t => t.Id).ToListAsync();
        var revisions = await db.MeetingRevisions.AsNoTracking().Where(r => r.MeetingId == m.Id)
            .OrderByDescending(r => r.Revision).Select(r => new { r.Revision, r.ChangedAt, r.ChangedById }).ToListAsync();

        var userIds = attendees.Where(a => a.UserId != null).Select(a => a.UserId!.Value)
            .Concat(actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value))
            .Concat(actions.Where(t => t.WithUserId != null).Select(t => t.WithUserId!.Value))
            .Concat(revisions.Select(r => r.ChangedById))
            .Concat(new[] { m.CreatedById, m.IssuedById ?? 0, m.EmailDraftGeneratedById ?? 0 })
            .Where(i => i > 0).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId);
        string? Name(int? id) => id != null && users.TryGetValue(id.Value, out var u) ? u.FullName : null;
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value));
        var today = DateTime.Today;
        var carried = await CarryForwardData.For(db, features, m);
        // Project notes linked to this meeting show under its Background section
        var notes = await ProjectNoteOps.Views(db, db.ProjectNotes.Where(n => n.MeetingId == m.Id), FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user));

        return new
        {
            // Open actions from the project's earlier meetings: live on a draft, as at issue once issued
            carried = carried.Select(c => CarriedView(c)),
            notes,
            carriedFrozen = m.Status == MeetingCodes.Issued,
            meeting = new
            {
                m.Id, m.Title, meetingDate = Local(m.MeetingDate), m.Location, m.Minutes, m.Background, m.Status, m.Revision,
                m.ProjectId, projectName = project?.ProjectName, projectFolderUrl = project?.ProjectFolderUrl,
                m.PhaseId, phaseName,
                createdByName = Name(m.CreatedById), m.CreatedAt, m.UpdatedAt,
                m.IssuedAt, issuedByName = Name(m.IssuedById),
                m.EmailDraftGeneratedAt, emailDraftGeneratedByName = Name(m.EmailDraftGeneratedById),
                m.PdfFile,
                canEdit = await CanEdit(db, m, user)
            },
            attendees = attendees.Select(a => new
            {
                a.Id, a.UserId, name = a.UserId != null ? Name(a.UserId) : a.ExternalName,
                a.ExternalName, a.ExternalEmail,
                email = a.UserId != null && users.TryGetValue(a.UserId.Value, out var u) ? u.Email : a.ExternalEmail,
                a.Attendance
            }),
            decisions,
            actions = actions.Select(t => new
            {
                t.Id, text = t.Title, ownerUserId = t.AssigneeId, ownerName = t.AssigneeId != null ? Name(t.AssigneeId) : t.ExternalOwnerName,
                withName = t.Status == TaskCodes.WithOthers ? (t.WithUserId != null ? Name(t.WithUserId) : t.WithName) : null,
                t.ExternalOwnerName, dueDate = t.DueDate != null ? Ymd(t.DueDate.Value) : null, t.EstHours, t.Status, t.BlockedReason,
                overdue = TaskBuckets.IsOverdue(t.Status, t.DueDate, today), t.IsDraft,
                // An owner without My Tasks never sees it on My Day: someone has to chase it
                noMyTasks = t.AssigneeId != null && !withTasks.Contains(t.AssigneeId.Value)
            }),
            revisions = revisions.Select(r => new { r.Revision, r.ChangedAt, changedByName = Name(r.ChangedById) })
        };
    }

    // A project task that didn't come from a meeting has no source meeting; its date is when it was added
    static object CarriedView(CarriedRow c, bool canEdit = false, EstimateFigures? h = null, BoardRow? board = null) => new
    {
        projectId = board?.ProjectId, completedAt = board?.CompletedAt,
        c.TaskId, c.Text, c.OwnerUserId, c.ExternalOwnerName, c.OwnerName,
        dueDate = c.DueDate != null ? Ymd(c.DueDate.Value) : null, c.Status, c.BlockedReason,
        sourceMeetingId = c.SourceMeetingId == 0 ? (int?)null : c.SourceMeetingId,
        sourceMeetingTitle = c.SourceMeetingId == 0 ? null : c.SourceMeetingTitle,
        sourceMeetingDate = Local(c.SourceMeetingDate),
        c.LatestComment, c.NoMyTasks, c.Overdue, canEdit,
        c.Priority, c.WithName, c.ChaseCount, c.ChaseDue,
        handedOffAt = c.HandedOffAt != null ? Ymd(c.HandedOffAt.Value) : null,
        nextChaseDate = c.NextChaseDate != null ? Ymd(c.NextChaseDate.Value) : null,
        estHours = h?.Est, loggedHours = h?.Logged ?? 0, remainingHours = h?.Remaining, forecastHours = h?.Forecast,
        varianceHours = h?.Variance, variancePct = h?.VariancePct, estimateState = h?.State
    };

    // The version being replaced, kept when issued minutes are edited
    static async Task<string> Snapshot(AppDbContext db, Meeting m)
    {
        var attendees = await db.MeetingAttendees.AsNoTracking().Where(a => a.MeetingId == m.Id).OrderBy(a => a.SortOrder)
            .Select(a => new { a.UserId, a.ExternalName, a.ExternalEmail, a.Attendance }).ToListAsync();
        var decisions = await db.MeetingDecisions.AsNoTracking().Where(d => d.MeetingId == m.Id).OrderBy(d => d.SortOrder)
            .Select(d => d.Text).ToListAsync();
        return JsonSerializer.Serialize(new { m.Title, m.MeetingDate, m.Location, m.PhaseId, m.Minutes, m.Background, attendees, decisions });
    }

    // Build and save the PDF; a failure to save doesn't stop anything else
    static async Task<(string? Path, string? Error)> WritePdf(AppDbContext db, FeatureService features, IConfiguration config, Meeting m)
    {
        var data = await MinutesOutput.Load(db, features, config, m);
        var folder = m.ProjectId == null ? null
            : await db.Projects.AsNoTracking().Where(p => p.ProjectId == m.ProjectId).Select(p => p.ProjectFolderUrl).FirstOrDefaultAsync();
        var (path, error) = MinutesOutput.SavePdf(config, data.ProjectName, folder,
            MinutesNames.PdfFile(data.ProjectName, m.Title, m.MeetingDate), MinutesOutput.Pdf(data));
        if (path != null)
        {
            m.PdfFile = path;
            await db.SaveChangesAsync();
        }
        return (path, error);
    }

    static Task<(int? UserId, string? External, string? Error)> Owner(AppDbContext db, int? userId, string? externalName) =>
        MeetingOps.Owner(db, userId, externalName);

    static string OwnerText(Dictionary<int, string> names, int? userId, string? external) =>
        userId != null ? names.GetValueOrDefault(userId.Value, "Unknown") : external ?? "no owner";

    // Close, set the status of, re-date, reassign or comment on a published action; each change goes in its
    // history with `at` after it (" (at Weekly review)"), and so shows on the owner's My Day straight away. Saves.
    static async Task<(string? Error, string Message)> ChangeAction(AppDbContext db, TaskItem task, int me, CarriedActionRequest r, string at)
    {
        void Note(string text, bool system) =>
            db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = text, IsSystem = system, CreatedAt = DateTime.UtcNow });
        string message;
        switch ((r.Do ?? "").ToLowerInvariant())
        {
            case "close":
                r.Status = TaskCodes.Done;
                goto case "status";
            case "status":
                var status = TaskCodes.Statuses.FirstOrDefault(s => s.Equals(r.Status ?? "", StringComparison.OrdinalIgnoreCase) && s != TaskCodes.Cancelled);
                if (status == null) return ("Pick To do, In progress, Blocked or Done.", "");
                if (status == TaskCodes.WithOthers && task.Status != TaskCodes.WithOthers) return ("Use Hand off to say who has it.", "");
                var reason = Clean(r.Text, 500);
                if (status == TaskCodes.Blocked && reason == null) return ("Say what it's blocked by.", "");
                if (status == task.Status && status != TaskCodes.Blocked) return (null, "No change.");
                Note($"Status: {TaskCodes.StatusText(task.Status)} → {TaskCodes.StatusText(status)}{(status == TaskCodes.Blocked ? $" ({reason})" : "")}{at}", true);
                task.CompletedAt = status == TaskCodes.Done ? (task.Status == TaskCodes.Done ? task.CompletedAt : DateTime.UtcNow) : null;
                if (status == TaskCodes.Done) { TaskOps.NothingLeft(task); PlannerOps.FreeFuture(db, task.Id); }
                var wasStatus = task.Status;
                task.Status = status;
                task.BlockedReason = status == TaskCodes.Blocked ? reason : null;
                TaskOps.LeaveHandOff(task, wasStatus, status);
                message = status == TaskCodes.Done ? "Action closed." : $"Action is now {TaskCodes.StatusText(status).ToLowerInvariant()}.";
                break;
            case "redate":
                if (r.DueDate?.Date == task.DueDate?.Date) return (null, "No change.");
                Note($"Due: {task.DueDate?.ToString("dd/MM/yyyy", Uk) ?? "none"} → {r.DueDate?.ToString("dd/MM/yyyy", Uk) ?? "none"}{at}", true);
                task.DueDate = r.DueDate?.Date;
                message = r.DueDate == null ? "Due date cleared." : "Due date changed.";
                break;
            case "reassign":
                var (ownerId, external, error) = await Owner(db, r.OwnerUserId, r.ExternalOwnerName);
                if (error != null) return (error, "");
                if (ownerId == null && external == null) return ("Pick the new owner.", "");
                var ids = new[] { ownerId ?? 0, task.AssigneeId ?? 0 }.Where(i => i > 0).ToList();
                var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
                Note($"Owner: {OwnerText(names, task.AssigneeId, task.ExternalOwnerName)} → {OwnerText(names, ownerId, external)}{at}", true);
                task.AssigneeId = ownerId;
                task.ExternalOwnerName = external;
                message = "Action reassigned.";
                break;
            case "comment":
                var text = Clean(r.Text, 2000);
                if (text == null) return ("Write the comment first.", "");
                Note(text, false);
                message = "Comment added.";
                break;
            // The owner stays accountable; someone else does the work and the owner chases it
            case "handoff":
                if (task.AssigneeId == null) return ("Give it a PD owner first: they're the one who chases it.", "");
                var (handError, handMessage) = await TaskOps.HandOff(db, task, me, new TaskHandOffRequest
                {
                    WithUserId = r.WithUserId, WithName = r.WithName, ContactedOn = r.ContactedOn,
                    ChaseEveryDays = r.ChaseEveryDays, NextChase = r.NextChase, Note = r.Text
                });
                return (handError, handMessage);
            case "chase":
                return await TaskOps.Chase(db, task, me, r.Outcome, r.Text, r.NextChase);
            case "priority":
                if (TaskOps.SetPriority(task, r.Priority) is { } priorityError) return (priorityError, "");
                Note($"Priority: {task.Priority}{at}", true);
                message = $"Priority set to {task.Priority.ToLowerInvariant()}.";
                break;
            default:
                return ("Choose close, status, redate, reassign, comment, handoff, chase or priority.", "");
        }
        task.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return (null, message);
    }

    public static void MapMeetings(this WebApplication app)
    {
        app.MapGet("/api/projects/{projectId:int}/meetings", async (int projectId, AppDbContext db) =>
        {
            var list = await db.Meetings.AsNoTracking().Where(m => m.ProjectId == projectId)
                .OrderByDescending(m => m.MeetingDate).ToListAsync();
            return Results.Ok(await ListRows(db, list));
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // The project's Actions tab: every published meeting action and the project's other tasks, with counts for the tab header.
        // canEdit: the caller can change it there (see EditableActions).
        app.MapGet("/api/projects/{projectId:int}/actions", async (int projectId, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var rows = await CarryForwardData.ProjectActionsAndTasks(db, features, projectId);
            var editable = await EditableActions(db, user, projectId, rows);
            var hours = await TaskOps.Figures(db, rows.Select(r => r.TaskId).ToList());
            var all = hours.Values.ToList();
            return Results.Ok(new
            {
                open = rows.Count(r => TaskCodes.IsOpen(r.Status)),
                overdue = rows.Count(r => r.Overdue),
                actions = rows.Select(r => CarriedView(r, editable.Contains(r.TaskId), hours.GetValueOrDefault(r.TaskId))),
                // Hours across the tab: estimates, logged, left on open tasks, and logged + left
                hours = new
                {
                    est = all.Sum(f => f.Est ?? 0), logged = all.Sum(f => f.Logged), left = all.Sum(f => f.Remaining ?? 0),
                    forecast = all.Sum(f => f.Logged + (f.Remaining ?? 0)),
                    overrunning = all.Count(f => f.State == EstimateRules.Overrunning)
                }
            });
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // Change one action from the project's Actions tab: close, status, redate, reassign or comment
        app.MapPost("/api/projects/{projectId:int}/actions/{taskId:int}", async (int projectId, int taskId, CarriedActionRequest r,
            ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var row = (await CarryForwardData.ProjectActionsAndTasks(db, features, projectId)).FirstOrDefault(a => a.TaskId == taskId);
            if (row == null) return NotFound("Action");
            if (!(await EditableActions(db, user, projectId, new List<CarriedRow> { row })).Contains(taskId))
                return Results.Json(new { success = false, message = "Only the action's owner, the project manager, managers and the meeting's attendees can change it." }, statusCode: 403);
            var task = await db.Tasks.FindAsync(taskId);
            if (task == null) return NotFound("Action");
            var (error, message) = await ChangeAction(db, task, FeatureAuth.UserId(user)!.Value, r, "");
            if (error != null) return Bad(error);
            var now = (await CarryForwardData.ProjectActionsAndTasks(db, features, projectId)).First(a => a.TaskId == taskId);
            var figures = await TaskOps.Figures(db, new List<int> { taskId });
            return Results.Ok(new { success = true, message, action = CarriedView(now, true, figures.GetValueOrDefault(taskId)) });
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // ── The Actions page (#actions) ──────────────────────────────────────
        // Every open action and project task across all projects (and general meetings), each with its
        // project and whether the caller can change it there; Done ones too with includeDone.
        app.MapGet("/api/actions", async (bool? includeDone, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var rows = await CarryForwardData.Board(db, features, includeDone == true);
            var editable = await EditableBoard(db, user, rows);
            var hours = await TaskOps.Figures(db, rows.Select(r => r.Row.TaskId).ToList());
            var projectIds = rows.Where(r => r.ProjectId != null).Select(r => r.ProjectId!.Value).Distinct().ToList();
            var projects = await db.Projects.AsNoTracking().Where(p => projectIds.Contains(p.ProjectId)).ToListAsync();
            var pmIds = projects.Where(p => p.ProjectManagerUserId != null).Select(p => p.ProjectManagerUserId!.Value).Distinct().ToList();
            var pms = await db.Users.AsNoTracking().Where(u => pmIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
            return Results.Ok(new
            {
                me = FeatureAuth.UserId(user),
                projects = projects.OrderBy(p => p.ProjectName).Select(p => new
                {
                    p.ProjectId, name = p.ProjectName, isOpen = IsOpenProject(p),
                    managerUserId = p.ProjectManagerUserId,
                    managerName = p.ProjectManagerUserId != null ? pms.GetValueOrDefault(p.ProjectManagerUserId.Value) : null
                }),
                actions = rows.Select(r => CarriedView(r.Row, editable.Contains(r.Row.TaskId), hours.GetValueOrDefault(r.Row.TaskId), r))
            });
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // Change one action from the Actions page: close, status, redate, reassign or comment
        app.MapPost("/api/actions/{taskId:int}", async (int taskId, CarriedActionRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var row = (await CarryForwardData.Board(db, features, includeDone: true, taskId)).FirstOrDefault();
            if (row == null) return NotFound("Action");
            if (!(await EditableBoard(db, user, new List<BoardRow> { row })).Contains(taskId))
                return Results.Json(new { success = false, message = "Only the action's owner, the project manager, managers and the meeting's attendees can change it." }, statusCode: 403);
            var task = await db.Tasks.FindAsync(taskId);
            if (task == null) return NotFound("Action");
            var (error, message) = await ChangeAction(db, task, FeatureAuth.UserId(user)!.Value, r, "");
            if (error != null) return Bad(error);
            var now = (await CarryForwardData.Board(db, features, includeDone: true, taskId)).First();
            var figures = await TaskOps.Figures(db, new List<int> { taskId });
            return Results.Ok(new { success = true, message, action = CarriedView(now.Row, true, figures.GetValueOrDefault(taskId), now) });
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // Add an action to a project from the Actions page. It's a project task on its owner's My Day; managers and the
        // project's manager can give it to anyone with My Tasks (who then accepts or pushes it back), others only to themselves.
        app.MapPost("/api/actions", async (ActionAddRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            if (r.ProjectId == null) return Bad("Pick the project.");
            var project = await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == r.ProjectId);
            if (project == null || !IsOpenProject(project)) return Bad("That project isn't open.");
            (int Id, string Name)? owner = null;
            if (r.OwnerUserId != null && r.OwnerUserId != me)
            {
                var canGive = FeatureAuth.IsManagerOrAdmin(user) || project.ProjectManagerUserId == me;
                if (!canGive) return Bad("Only managers and the project manager can give actions to other people.");
                var (id, name, error) = await TaskOps.CheckAssignee(db, features, me, true, r.OwnerUserId.Value);
                if (error != null) return Bad(error);
                owner = (id, name);
            }
            var priority = string.IsNullOrWhiteSpace(r.Priority) ? HandOffRules.Normal : HandOffRules.PriorityOf(r.Priority);
            if (priority == null) return Bad("Priority is High, Normal or Low.");
            var (task, createError) = await TaskOps.Create(db, me, r.Text, r.Notes, r.ProjectId, null, r.DueDate, null, TaskCodes.Manual, owner, t => t.Priority = priority);
            if (createError != null) return Bad(createError);
            var row = (await CarryForwardData.Board(db, features, includeDone: true, task!.Id)).First();
            return Results.Ok(new
            {
                success = true, message = owner != null ? $"Action given to {owner.Value.Name}." : "Action added.",
                action = CarriedView(row.Row, true, null, row)
            });
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // An action's history: comments and the changes the app recorded, oldest first
        app.MapGet("/api/actions/{taskId:int}/history", async (int taskId, AppDbContext db, FeatureService features) =>
        {
            if ((await CarryForwardData.Board(db, features, includeDone: true, taskId)).Count == 0) return NotFound("Action");
            var comments = await db.TaskComments.AsNoTracking().Where(c => c.TaskId == taskId)
                .OrderBy(c => c.CreatedAt).ThenBy(c => c.Id).ToListAsync();
            var ids = comments.Select(c => c.UserId).Distinct().ToList();
            var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
            return Results.Ok(comments.Select(c => new
            {
                c.Id, c.Text, c.IsSystem, createdAt = DateTime.SpecifyKind(c.CreatedAt, DateTimeKind.Utc),
                userName = names.GetValueOrDefault(c.UserId, "Unknown")
            }));
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        var meetings = app.MapGroup("/api/meetings").RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // Recent meetings for the Meetings page: all, one project's, or general (no project) ones
        meetings.MapGet("", async (int? projectId, bool? general, int? take, AppDbContext db) =>
        {
            var q = db.Meetings.AsNoTracking();
            if (projectId != null) q = q.Where(m => m.ProjectId == projectId);
            else if (general == true) q = q.Where(m => m.ProjectId == null);
            var list = await q.OrderByDescending(m => m.MeetingDate).Take(Math.Clamp(take ?? 100, 1, 500)).ToListAsync();
            return Results.Ok(await ListRows(db, list));
        });

        // People (with whether they have an email and My Tasks), open projects and their phases
        meetings.MapGet("/lookups", async (AppDbContext db, FeatureService features) =>
        {
            var users = await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.FullName)
                .Select(u => new { u.UserId, u.FullName, u.Email }).ToListAsync();
            var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, users.Select(u => u.UserId));
            var projects = (await db.Projects.AsNoTracking().OrderBy(p => p.ProjectName).ToListAsync())
                .Where(IsOpenProject).Select(p => new { p.ProjectId, name = p.ProjectName }).ToList();
            var ids = projects.Select(p => p.ProjectId).ToList();
            var phases = await db.ProjectPhases.AsNoTracking().Where(p => ids.Contains(p.ProjectId))
                .OrderBy(p => p.ProjectId).ThenBy(p => p.SortOrder).ThenBy(p => p.StartDate)
                .Select(p => new { phaseId = p.ProjectPhaseId, p.ProjectId, name = p.PhaseName }).ToListAsync();
            return Results.Ok(new
            {
                users = users.Select(u => new
                {
                    u.UserId, name = u.FullName,
                    hasEmail = !string.IsNullOrWhiteSpace(u.Email) && u.Email.Contains('@'),
                    hasMyTasks = withTasks.Contains(u.UserId)
                }),
                projects, phases
            });
        });

        meetings.MapPost("", async (MeetingCreateRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var (m, error) = await MeetingOps.Create(db, FeatureAuth.UserId(user)!.Value, r.ProjectId, r.PhaseId, r.Title, r.MeetingDate, r.Location);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message = "Draft meeting created.", m!.Id, detail = await Detail(db, features, m, user) });
        });

        meetings.MapGet("/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var m = await db.Meetings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            return m == null ? NotFound() : Results.Ok(await Detail(db, features, m, user));
        });

        // Save the header, attendees, minutes and decisions. On an issued meeting this is a
        // revision: the old version is kept, Revision goes up and the PDF is saved again.
        meetings.MapPut("/{id:int}", async (int id, MeetingSaveRequest r, ClaimsPrincipal user, AppDbContext db,
            FeatureService features, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();

            var title = Clean(r.Title, 200);
            if (title == null) return Bad("Give the meeting a title.");
            if (r.MeetingDate == null) return Bad("Enter the meeting date.");
            if (r.PhaseId != null && (m.ProjectId == null || !await db.ProjectPhases.AnyAsync(p => p.ProjectPhaseId == r.PhaseId && p.ProjectId == m.ProjectId)))
                return Bad("That phase isn't on this meeting's project.");

            var (attendees, attendeeError) = await MeetingOps.CheckAttendees(db, r.Attendees);
            if (attendeeError != null) return Bad(attendeeError);
            var decisions = MeetingOps.CleanDecisions(r.Decisions);

            var revised = m.Status == MeetingCodes.Issued;
            if (revised)
            {
                db.MeetingRevisions.Add(new MeetingRevision
                {
                    MeetingId = m.Id, Revision = m.Revision, MinutesSnapshot = await Snapshot(db, m),
                    ChangedById = me, ChangedAt = DateTime.UtcNow
                });
                m.Revision++;
            }

            m.Title = title;
            m.MeetingDate = r.MeetingDate.Value;
            m.Location = Clean(r.Location, 200);
            m.PhaseId = r.PhaseId;
            m.Minutes = string.IsNullOrWhiteSpace(r.Minutes) ? null : r.Minutes.TrimEnd();
            if (r.Background != null) m.Background = string.IsNullOrWhiteSpace(r.Background) ? null : r.Background.TrimEnd();
            m.UpdatedAt = DateTime.UtcNow;

            MeetingOps.ReplaceContent(db, m, attendees!, decisions);
            await db.SaveChangesAsync();

            string? pdfError = null;
            if (revised) (_, pdfError) = await WritePdf(db, features, config, m);
            return Results.Ok(new
            {
                success = true,
                message = revised ? $"Saved as revision {m.Revision}." + (pdfError != null ? $" The PDF couldn't be saved: {pdfError}" : "") : "Draft saved.",
                detail = await Detail(db, features, m, user)
            });
        });

        // ── Actions (Tasks rows) ─────────────────────────────────────────────
        meetings.MapPost("/{id:int}/actions", async (int id, MeetingActionRequest r, ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();

            var (task, error) = await MeetingOps.AddAction(db, m, FeatureAuth.UserId(user)!.Value, r.Text,
                r.OwnerUserId, r.ExternalOwnerName, r.DueDate, r.EstHours);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message = "Action added.", task!.Id, detail = await Detail(db, features, m, user) });
        });

        meetings.MapPut("/{id:int}/actions/{taskId:int}", async (int id, int taskId, MeetingActionRequest r, ClaimsPrincipal user,
            AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();
            var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == taskId && t.MeetingId == id);
            if (task == null) return NotFound("Action");

            var text = Clean(r.Text, 200);
            if (text == null) return Bad("Describe the action.");
            var (ownerId, external, error) = await Owner(db, r.OwnerUserId, r.ExternalOwnerName);
            if (error != null) return Bad(error);
            if (r.EstHours != null && (r.EstHours <= 0 || r.EstHours >= 1000)) return Bad("Estimated hours must be more than 0 and under 1000.");
            if (r.EstHours != task.EstHours && task.EstLockedAt != null) return Bad("Time is logged against this action, so its estimate is fixed. Change how much is left on the task instead.");
            string? status = null;
            if (r.Status != null)
            {
                status = TaskCodes.Statuses.FirstOrDefault(s => s.Equals(r.Status, StringComparison.OrdinalIgnoreCase));
                if (status == null || status == TaskCodes.Blocked || (status == TaskCodes.WithOthers && task.Status != TaskCodes.WithOthers))
                    return Bad("Status must be ToDo, InProgress, Done or Cancelled.");
            }

            // Owner and status changes go in the task's history
            if (ownerId != task.AssigneeId || external != task.ExternalOwnerName)
            {
                var ids = new[] { ownerId ?? 0, task.AssigneeId ?? 0 }.Where(i => i > 0).ToList();
                var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow,
                    Text = $"Owner: {OwnerText(names, task.AssigneeId, task.ExternalOwnerName)} → {OwnerText(names, ownerId, external)}" });
            }
            if (status != null && status != task.Status)
            {
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, IsSystem = true, CreatedAt = DateTime.UtcNow,
                    Text = $"Status: {TaskCodes.StatusText(task.Status)} → {TaskCodes.StatusText(status)}" });
                task.CompletedAt = status == TaskCodes.Done ? (task.Status == TaskCodes.Done ? task.CompletedAt : DateTime.UtcNow) : null;
                if (status == TaskCodes.Done) { TaskOps.NothingLeft(task); PlannerOps.FreeFuture(db, task.Id); }
                task.BlockedReason = null;
                TaskOps.LeaveHandOff(task, task.Status, status);
                task.Status = status;
            }

            task.Title = text;
            task.AssigneeId = ownerId;
            task.ExternalOwnerName = external;
            task.DueDate = r.DueDate?.Date;
            if (r.EstHours != task.EstHours) TaskOps.SetEstimate(db, task, me, false, r.EstHours, null);
            task.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                success = true,
                message = status == TaskCodes.Cancelled ? "Action removed." : "Action saved.",
                detail = await Detail(db, features, m, user)
            });
        });

        // ── Earlier actions, reviewed at this meeting ────────────────────────
        // Close, re-date, reassign or comment on an open action from an earlier meeting; it changes
        // the task itself (and so the owner's My Day) straight away, noted with this meeting's name.
        meetings.MapPost("/{id:int}/carried/{taskId:int}", async (int id, int taskId, CarriedActionRequest r, ClaimsPrincipal user,
            AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();
            if (m.Status == MeetingCodes.Issued)
                return Bad("This meeting is issued, so its previous actions stay as they were. Update the action at a later meeting or on the owner's My Day.");
            if (!(await CarryForwardData.Live(db, features, m)).Any(c => c.TaskId == taskId))
                return Bad("That action isn't open on an earlier meeting of this project.");
            var task = await db.Tasks.FindAsync(taskId);
            if (task == null) return NotFound("Action");

            var (error, message) = await ChangeAction(db, task, me, r, $" (at {m.Title})");
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message, detail = await Detail(db, features, m, user) });
        });

        // ── Issue ────────────────────────────────────────────────────────────
        // Lock the minutes, publish the actions to their owners' My Day and save the PDF.
        meetings.MapPost("/{id:int}/issue", async (int id, ClaimsPrincipal user, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();
            if (m.Status == MeetingCodes.Issued) return Bad("This meeting has already been issued.");

            var attended = await db.MeetingAttendees.CountAsync(a => a.MeetingId == id && a.Attendance == MeetingCodes.Attended);
            var actions = await db.Tasks.Where(t => t.MeetingId == id && t.Status != TaskCodes.Cancelled).ToListAsync();
            var problems = IssueCheck.Problems(attended,
                actions.Select(t => new IssueAction(t.Title, t.AssigneeId != null || t.ExternalOwnerName != null)));
            if (problems.Count > 0)
                return Results.BadRequest(new { success = false, message = "Not ready to issue: " + string.Join(" ", problems), problems });

            m.Status = MeetingCodes.Issued;
            m.IssuedAt = DateTime.UtcNow;
            m.IssuedById = me;
            m.UpdatedAt = DateTime.UtcNow;
            foreach (var t in actions)
            {
                t.IsDraft = false;
                t.UpdatedAt = DateTime.UtcNow;
            }
            await db.SaveChangesAsync();
            await CarryForwardData.Freeze(db, features, m);   // the minutes keep the previous actions as they are now

            var (path, pdfError) = await WritePdf(db, features, config, m);
            var noMyTasksIds = actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value).Distinct().ToList();
            var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, noMyTasksIds);
            var chase = await db.Users.AsNoTracking().Where(u => noMyTasksIds.Contains(u.UserId) && !withTasks.Contains(u.UserId))
                .Select(u => u.FullName).ToListAsync();

            return Results.Ok(new
            {
                success = true,
                message = $"Issued. {actions.Count} action{(actions.Count == 1 ? "" : "s")} sent to {(actions.Count == 1 ? "its owner" : "their owners")}.",
                pdfFile = path, pdfError, chaseManually = chase,
                detail = await Detail(db, features, m, user)
            });
        });

        // ── Output ───────────────────────────────────────────────────────────
        meetings.MapGet("/{id:int}/pdf", async (int id, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var m = await db.Meetings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (m == null) return NotFound();
            var data = await MinutesOutput.Load(db, features, config, m);
            return Results.File(MinutesOutput.Pdf(data), "application/pdf", MinutesNames.PdfFile(data.ProjectName, m.Title, m.MeetingDate));
        });

        // Same content as the PDF, as email-safe HTML and plain text, for Copy and the mailto fallback
        meetings.MapGet("/{id:int}/minutes-html", async (int id, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var m = await db.Meetings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (m == null) return NotFound();
            var data = await MinutesOutput.Load(db, features, config, m);
            var (to, noEmail) = await MinutesOutput.Recipients(db, id);
            return Results.Ok(new
            {
                subject = data.Subject,
                html = MinutesText.Html(data),
                text = MinutesText.Text(data),
                actionsHtml = MinutesText.ActionsHtml(data),
                actionsText = MinutesText.ActionsText(data),
                link = data.AppLink,
                recipients = to,
                noEmail
            });
        });

        // An Outlook draft (.eml with X-Unsent) to the attendees, minutes in the body, PDF attached
        meetings.MapGet("/{id:int}/eml", async (int id, ClaimsPrincipal user, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            var data = await MinutesOutput.Load(db, features, config, m);
            var (to, _) = await MinutesOutput.Recipients(db, id);
            var pdfName = MinutesNames.PdfFile(data.ProjectName, m.Title, m.MeetingDate);
            var eml = MinutesOutput.Eml(data, to, MinutesOutput.Pdf(data), pdfName);

            // Outlook doesn't report back, so this records that a draft was made, not that it was sent
            m.EmailDraftGeneratedAt = DateTime.UtcNow;
            m.EmailDraftGeneratedById = FeatureAuth.UserId(user);
            await db.SaveChangesAsync();
            return Results.File(eml, "message/rfc822", MinutesNames.SafeFileName(data.Subject) + ".eml");
        });
    }
}
