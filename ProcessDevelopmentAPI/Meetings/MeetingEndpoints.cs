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
            .Concat(revisions.Select(r => r.ChangedById))
            .Concat(new[] { m.CreatedById, m.IssuedById ?? 0, m.EmailDraftGeneratedById ?? 0 })
            .Where(i => i > 0).Distinct().ToList();
        var users = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId);
        string? Name(int? id) => id != null && users.TryGetValue(id.Value, out var u) ? u.FullName : null;
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value));
        var today = DateTime.Today;
        var carried = await CarryForwardData.For(db, features, m);

        return new
        {
            // Open actions from the project's earlier meetings: live on a draft, as at issue once issued
            carried = carried.Select(CarriedView),
            carriedFrozen = m.Status == MeetingCodes.Issued,
            meeting = new
            {
                m.Id, m.Title, meetingDate = Local(m.MeetingDate), m.Location, m.Minutes, m.Status, m.Revision,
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
                t.ExternalOwnerName, dueDate = t.DueDate != null ? Ymd(t.DueDate.Value) : null, t.EstHours, t.Status, t.BlockedReason,
                overdue = TaskBuckets.IsOverdue(t.Status, t.DueDate, today), t.IsDraft,
                // An owner without My Tasks never sees it on My Day: someone has to chase it
                noMyTasks = t.AssigneeId != null && !withTasks.Contains(t.AssigneeId.Value)
            }),
            revisions = revisions.Select(r => new { r.Revision, r.ChangedAt, changedByName = Name(r.ChangedById) })
        };
    }

    static object CarriedView(CarriedRow c) => new
    {
        c.TaskId, c.Text, c.OwnerUserId, c.ExternalOwnerName, c.OwnerName,
        dueDate = c.DueDate != null ? Ymd(c.DueDate.Value) : null, c.Status, c.BlockedReason,
        c.SourceMeetingId, c.SourceMeetingTitle, sourceMeetingDate = Local(c.SourceMeetingDate),
        c.LatestComment, c.NoMyTasks, c.Overdue
    };

    // The version being replaced, kept when issued minutes are edited
    static async Task<string> Snapshot(AppDbContext db, Meeting m)
    {
        var attendees = await db.MeetingAttendees.AsNoTracking().Where(a => a.MeetingId == m.Id).OrderBy(a => a.SortOrder)
            .Select(a => new { a.UserId, a.ExternalName, a.ExternalEmail, a.Attendance }).ToListAsync();
        var decisions = await db.MeetingDecisions.AsNoTracking().Where(d => d.MeetingId == m.Id).OrderBy(d => d.SortOrder)
            .Select(d => d.Text).ToListAsync();
        return JsonSerializer.Serialize(new { m.Title, m.MeetingDate, m.Location, m.PhaseId, m.Minutes, attendees, decisions });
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

    // An action's owner: a PD user, or a name for someone outside PD
    static async Task<(int? UserId, string? External, string? Error)> Owner(AppDbContext db, int? userId, string? externalName)
    {
        if (userId != null)
        {
            if (!await db.Users.AnyAsync(u => u.UserId == userId && u.IsActive)) return (null, null, "That owner wasn't found.");
            return (userId, null, null);
        }
        return (null, Clean(externalName, 200), null);
    }

    static string OwnerText(Dictionary<int, string> names, int? userId, string? external) =>
        userId != null ? names.GetValueOrDefault(userId.Value, "Unknown") : external ?? "no owner";

    public static void MapMeetings(this WebApplication app)
    {
        app.MapGet("/api/projects/{projectId:int}/meetings", async (int projectId, AppDbContext db) =>
        {
            var list = await db.Meetings.AsNoTracking().Where(m => m.ProjectId == projectId)
                .OrderByDescending(m => m.MeetingDate).ToListAsync();
            return Results.Ok(await ListRows(db, list));
        }).RequireAuthorization().RequireFeature(FeatureKeys.Meetings);

        // The project's Actions tab: every published meeting action, with counts for the tab header
        app.MapGet("/api/projects/{projectId:int}/actions", async (int projectId, AppDbContext db, FeatureService features) =>
        {
            var rows = await CarryForwardData.ProjectActions(db, features, projectId);
            return Results.Ok(new
            {
                open = rows.Count(r => TaskCodes.IsOpen(r.Status)),
                overdue = rows.Count(r => r.Overdue),
                actions = rows.Select(CarriedView)
            });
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
            var me = FeatureAuth.UserId(user)!.Value;
            var title = Clean(r.Title, 200);
            if (title == null) return Bad("Give the meeting a title.");
            if (r.MeetingDate == null) return Bad("Enter the meeting date.");
            if (r.ProjectId != null)
            {
                var project = await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == r.ProjectId);
                if (project == null) return Bad("That project wasn't found.");
            }
            if (r.PhaseId != null && (r.ProjectId == null || !await db.ProjectPhases.AnyAsync(p => p.ProjectPhaseId == r.PhaseId && p.ProjectId == r.ProjectId)))
                return Bad("That phase isn't on the chosen project.");

            var m = new Meeting
            {
                ProjectId = r.ProjectId, PhaseId = r.PhaseId, Title = title,
                MeetingDate = r.MeetingDate.Value, Location = Clean(r.Location, 200),
                CreatedById = me, Status = MeetingCodes.Draft
            };
            db.Meetings.Add(m);
            await db.SaveChangesAsync();
            // Whoever sets it up is usually there
            db.MeetingAttendees.Add(new MeetingAttendee { MeetingId = m.Id, UserId = me, Attendance = MeetingCodes.Attended });
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Draft meeting created.", m.Id, detail = await Detail(db, features, m, user) });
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

            var attendees = new List<MeetingAttendee>();
            var seen = new HashSet<string>();
            foreach (var a in r.Attendees)
            {
                var attendance = string.Equals(a.Attendance, MeetingCodes.Apologies, StringComparison.OrdinalIgnoreCase) ? MeetingCodes.Apologies : MeetingCodes.Attended;
                if (a.UserId != null)
                {
                    if (!seen.Add($"u{a.UserId}")) continue;
                    if (!await db.Users.AnyAsync(u => u.UserId == a.UserId)) return Bad("One of the attendees wasn't found.");
                    attendees.Add(new MeetingAttendee { UserId = a.UserId, Attendance = attendance });
                    continue;
                }
                var name = Clean(a.ExternalName, 200);
                if (name == null) continue;
                var email = Clean(a.ExternalEmail, 250);
                if (email != null && (!email.Contains('@') || email.Contains(' '))) return Bad($"{name}'s email doesn't look right.");
                if (!seen.Add($"x{name.ToLowerInvariant()}")) continue;
                attendees.Add(new MeetingAttendee { ExternalName = name, ExternalEmail = email, Attendance = attendance });
            }
            var decisions = r.Decisions.Select(d => Clean(d, 1000)).Where(d => d != null).Select(d => d!).ToList();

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
            m.UpdatedAt = DateTime.UtcNow;

            db.MeetingAttendees.RemoveRange(db.MeetingAttendees.Where(a => a.MeetingId == m.Id));
            db.MeetingDecisions.RemoveRange(db.MeetingDecisions.Where(d => d.MeetingId == m.Id));
            for (var i = 0; i < attendees.Count; i++) { attendees[i].MeetingId = m.Id; attendees[i].SortOrder = i; }
            db.MeetingAttendees.AddRange(attendees);
            db.MeetingDecisions.AddRange(decisions.Select((d, i) => new MeetingDecision { MeetingId = m.Id, Text = d, SortOrder = i }));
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
            var me = FeatureAuth.UserId(user)!.Value;
            var m = await db.Meetings.FindAsync(id);
            if (m == null) return NotFound();
            if (!await CanEdit(db, m, user)) return CantEdit();

            var text = Clean(r.Text, 200);
            if (text == null) return Bad("Describe the action.");
            var (ownerId, external, error) = await Owner(db, r.OwnerUserId, r.ExternalOwnerName);
            if (error != null) return Bad(error);
            if (r.EstHours != null && (r.EstHours <= 0 || r.EstHours >= 1000)) return Bad("Estimated hours must be more than 0 and under 1000.");

            var task = new TaskItem
            {
                Title = text, ProjectId = m.ProjectId, PhaseId = m.PhaseId,
                AssigneeId = ownerId, ExternalOwnerName = external,
                CreatedById = me, Source = TaskCodes.Meeting, MeetingId = m.Id,
                DueDate = r.DueDate?.Date, EstHours = r.EstHours,
                IsDraft = m.Status == MeetingCodes.Draft
            };
            db.Tasks.Add(task);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Action added.", task.Id, detail = await Detail(db, features, m, user) });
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
            string? status = null;
            if (r.Status != null)
            {
                status = TaskCodes.Statuses.FirstOrDefault(s => s.Equals(r.Status, StringComparison.OrdinalIgnoreCase));
                if (status == null || status == TaskCodes.Blocked) return Bad("Status must be ToDo, InProgress, Done or Cancelled.");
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
                task.BlockedReason = null;
                task.Status = status;
            }

            task.Title = text;
            task.AssigneeId = ownerId;
            task.ExternalOwnerName = external;
            task.DueDate = r.DueDate?.Date;
            task.EstHours = r.EstHours;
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

            var at = $" (at {m.Title})";
            void Note(string text, bool system) =>
                db.TaskComments.Add(new TaskComment { TaskId = task.Id, UserId = me, Text = text, IsSystem = system, CreatedAt = DateTime.UtcNow });
            string message;
            switch ((r.Do ?? "").ToLowerInvariant())
            {
                case "close":
                    Note($"Status: {TaskCodes.StatusText(task.Status)} → Done{at}", true);
                    task.Status = TaskCodes.Done;
                    task.CompletedAt = DateTime.UtcNow;
                    task.BlockedReason = null;
                    message = "Action closed.";
                    break;
                case "redate":
                    if (r.DueDate == null) return Bad("Pick the new due date.");
                    Note($"Due: {task.DueDate?.ToString("dd/MM/yyyy", Uk) ?? "none"} → {r.DueDate.Value:dd/MM/yyyy}{at}", true);
                    task.DueDate = r.DueDate.Value.Date;
                    message = "Due date changed.";
                    break;
                case "reassign":
                    var (ownerId, external, error) = await Owner(db, r.OwnerUserId, r.ExternalOwnerName);
                    if (error != null) return Bad(error);
                    if (ownerId == null && external == null) return Bad("Pick the new owner.");
                    var ids = new[] { ownerId ?? 0, task.AssigneeId ?? 0 }.Where(i => i > 0).ToList();
                    var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
                    Note($"Owner: {OwnerText(names, task.AssigneeId, task.ExternalOwnerName)} → {OwnerText(names, ownerId, external)}{at}", true);
                    task.AssigneeId = ownerId;
                    task.ExternalOwnerName = external;
                    message = "Action reassigned.";
                    break;
                case "comment":
                    var text = Clean(r.Text, 2000);
                    if (text == null) return Bad("Write the comment first.");
                    Note(text, false);
                    message = "Comment added.";
                    break;
                default:
                    return Bad("Choose close, redate, reassign or comment.");
            }
            task.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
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
                actions.Select(t => new IssueAction(t.Title, t.AssigneeId != null || t.ExternalOwnerName != null, t.DueDate != null)));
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
