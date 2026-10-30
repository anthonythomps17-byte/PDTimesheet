using Microsoft.EntityFrameworkCore;

// ============================================================
// CARRY-FORWARD — open actions from a project's earlier meetings, shown on each later meeting.
// A draft meeting shows them live; issuing freezes them in MeetingCarriedActions, so the minutes
// keep showing them as they stood at issue time.
// ============================================================

public record CarriedRow(
    int TaskId, string Text, int? OwnerUserId, string? ExternalOwnerName, string OwnerName,
    DateTime? DueDate, string Status, string? BlockedReason,
    int SourceMeetingId, string SourceMeetingTitle, DateTime SourceMeetingDate,
    string? LatestComment, bool NoMyTasks, bool Overdue);

public static class CarryForwardData
{
    // The newest note people wrote on each task (status/owner changes the app records don't count)
    public static async Task<Dictionary<int, string>> LatestComments(AppDbContext db, List<int> taskIds)
    {
        if (taskIds.Count == 0) return new Dictionary<int, string>();
        var rows = await db.TaskComments.AsNoTracking().Where(c => taskIds.Contains(c.TaskId) && !c.IsSystem)
            .Select(c => new { c.TaskId, c.Text, c.CreatedAt, c.Id }).ToListAsync();
        return rows.GroupBy(c => c.TaskId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id).First().Text);
    }

    // Meeting actions on a project with their meetings and owners, for carry-forward and the Actions tab.
    // With no project and an owner: that person's actions from every meeting (Claude's morning brief).
    public static async Task<List<CarriedRow>> ProjectActions(AppDbContext db, FeatureService features, int? projectId, bool includeDrafts = false, int? ownerId = null)
    {
        var rows = await db.Tasks.AsNoTracking()
            .Where(t => t.MeetingId != null && t.Status != TaskCodes.Cancelled && (includeDrafts || !t.IsDraft))
            .Where(t => ownerId == null || t.AssigneeId == ownerId)
            .Join(db.Meetings.AsNoTracking().Where(m => projectId == null || m.ProjectId == projectId), t => t.MeetingId, m => m.Id, (t, m) => new { t, m })
            .ToListAsync();
        var ownerIds = rows.Where(r => r.t.AssigneeId != null).Select(r => r.t.AssigneeId!.Value).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ownerIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, ownerIds);
        var comments = await LatestComments(db, rows.Select(r => r.t.Id).ToList());
        var today = DateTime.Today;

        return rows.Select(r => new CarriedRow(
            r.t.Id, r.t.Title, r.t.AssigneeId, r.t.ExternalOwnerName,
            r.t.AssigneeId != null ? names.GetValueOrDefault(r.t.AssigneeId.Value, "Unknown") : r.t.ExternalOwnerName ?? "No owner",
            r.t.DueDate, r.t.Status, r.t.BlockedReason,
            r.m.Id, r.m.Title, r.m.MeetingDate,
            comments.GetValueOrDefault(r.t.Id) ?? r.t.BlockedReason,
            r.t.AssigneeId != null && !withTasks.Contains(r.t.AssigneeId.Value),
            TaskBuckets.IsOverdue(r.t.Status, r.t.DueDate, today)))
            .OrderBy(r => r.SourceMeetingDate).ThenBy(r => r.SourceMeetingId).ThenBy(r => r.TaskId)
            .ToList();
    }

    // The project's tasks that didn't come from a meeting (My Day, the phone page, Claude), as rows
    // with SourceMeetingId 0 and the (local) time the task was added. For the project's Actions tab only:
    // they never carry forward into minutes.
    public static async Task<List<CarriedRow>> ProjectTasks(AppDbContext db, FeatureService features, int projectId)
    {
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => t.ProjectId == projectId && t.MeetingId == null && !t.IsDraft && t.Status != TaskCodes.Cancelled)
            .ToListAsync();
        var ownerIds = tasks.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ownerIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, ownerIds);
        var comments = await LatestComments(db, tasks.Select(t => t.Id).ToList());
        var today = DateTime.Today;

        return tasks.Select(t => new CarriedRow(
            t.Id, t.Title, t.AssigneeId, t.ExternalOwnerName,
            t.AssigneeId != null ? names.GetValueOrDefault(t.AssigneeId.Value, "Unknown") : t.ExternalOwnerName ?? "No owner",
            t.DueDate, t.Status, t.BlockedReason,
            0, "", DateTime.SpecifyKind(t.CreatedAt, DateTimeKind.Utc).ToLocalTime(),
            comments.GetValueOrDefault(t.Id) ?? t.BlockedReason,
            t.AssigneeId != null && !withTasks.Contains(t.AssigneeId.Value),
            TaskBuckets.IsOverdue(t.Status, t.DueDate, today)))
            .OrderBy(r => r.SourceMeetingDate).ThenBy(r => r.TaskId)
            .ToList();
    }

    // Everything on a project's Actions tab: meeting actions, then its other tasks
    public static async Task<List<CarriedRow>> ProjectActionsAndTasks(AppDbContext db, FeatureService features, int projectId) =>
        (await ProjectActions(db, features, projectId)).Concat(await ProjectTasks(db, features, projectId)).ToList();

    // Open actions from the project's earlier meetings, as they are now
    public static async Task<List<CarriedRow>> Live(AppDbContext db, FeatureService features, Meeting m)
    {
        if (m.ProjectId == null) return new List<CarriedRow>();
        var all = await ProjectActions(db, features, m.ProjectId.Value);
        var keep = CarryForward.Select(
            all.Select(r => new CarryCandidate(r.TaskId, r.SourceMeetingId, r.SourceMeetingDate, r.Status, false)),
            m.MeetingDate, m.Id).Select(c => c.TaskId).ToHashSet();
        return all.Where(r => keep.Contains(r.TaskId)).ToList();
    }

    // What the meeting showed when it was issued
    public static async Task<List<CarriedRow>> Frozen(AppDbContext db, int meetingId) =>
        (await db.MeetingCarriedActions.AsNoTracking().Where(c => c.MeetingId == meetingId)
            .OrderBy(c => c.SortOrder).ThenBy(c => c.Id).ToListAsync())
        .Select(c => new CarriedRow(c.TaskId, c.Text, null, null, c.OwnerName, c.DueDate, c.Status, null,
            c.SourceMeetingId, c.SourceMeetingTitle, c.SourceMeetingDate, c.LatestComment, false, false))
        .ToList();

    // Live while a draft, frozen once issued
    public static async Task<List<CarriedRow>> For(AppDbContext db, FeatureService features, Meeting m) =>
        m.Status == MeetingCodes.Issued ? await Frozen(db, m.Id) : await Live(db, features, m);

    // Called on issue: freeze the live list
    public static async Task Freeze(AppDbContext db, FeatureService features, Meeting m)
    {
        var live = await Live(db, features, m);
        db.MeetingCarriedActions.RemoveRange(db.MeetingCarriedActions.Where(c => c.MeetingId == m.Id));
        db.MeetingCarriedActions.AddRange(live.Select((r, i) => new MeetingCarriedAction
        {
            MeetingId = m.Id, TaskId = r.TaskId, Text = r.Text, OwnerName = r.OwnerName,
            DueDate = r.DueDate, Status = r.Status,
            SourceMeetingId = r.SourceMeetingId, SourceMeetingTitle = r.SourceMeetingTitle, SourceMeetingDate = r.SourceMeetingDate,
            LatestComment = r.LatestComment is { Length: > 2000 } lc ? lc[..2000] : r.LatestComment,
            SortOrder = i
        }));
        await db.SaveChangesAsync();
    }
}
