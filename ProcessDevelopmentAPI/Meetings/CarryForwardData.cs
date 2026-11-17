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
    string? LatestComment, bool NoMyTasks, bool Overdue,
    // Priority, and the hand-off while it's with someone else (WithName: who has it)
    string Priority = HandOffRules.Normal, string? WithName = null, DateTime? HandedOffAt = null,
    DateTime? NextChaseDate = null, int ChaseCount = 0, bool ChaseDue = false);

// A row on the Actions page: the action and its project (null for a general meeting's action)
public record BoardRow(int? ProjectId, CarriedRow Row, DateTime? CompletedAt);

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

    // Rows for tasks, each with the meeting it came from (null: a task added outside a meeting, which gets
    // SourceMeetingId 0 and the local time it was added), its owner's name and its newest comment
    static string Clip(string s, int max) => s.Length > max ? s[..max] : s;

    // "Anthony Thompson (with Acme Cranes)": the owner stays accountable while someone else does it
    public static string WithOwner(string owner, string status, string? withName) =>
        status == TaskCodes.WithOthers && !string.IsNullOrWhiteSpace(withName) ? $"{owner} (with {withName})" : owner;

    static async Task<List<CarriedRow>> Build(AppDbContext db, FeatureService features, List<(TaskItem T, Meeting? M)> rows)
    {
        var ownerIds = rows.Where(r => r.T.AssigneeId != null).Select(r => r.T.AssigneeId!.Value).Distinct().ToList();
        var nameIds = ownerIds.Concat(rows.Where(r => r.T.WithUserId != null).Select(r => r.T.WithUserId!.Value)).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => nameIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, ownerIds);
        var comments = await LatestComments(db, rows.Select(r => r.T.Id).ToList());
        var today = DateTime.Today;

        return rows.Select(r => new CarriedRow(
            r.T.Id, r.T.Title, r.T.AssigneeId, r.T.ExternalOwnerName,
            r.T.AssigneeId != null ? names.GetValueOrDefault(r.T.AssigneeId.Value, "Unknown") : r.T.ExternalOwnerName ?? "No owner",
            r.T.DueDate, r.T.Status, r.T.BlockedReason,
            r.M?.Id ?? 0, r.M?.Title ?? "", r.M?.MeetingDate ?? DateTime.SpecifyKind(r.T.CreatedAt, DateTimeKind.Utc).ToLocalTime(),
            comments.GetValueOrDefault(r.T.Id) ?? r.T.BlockedReason,
            r.T.AssigneeId != null && !withTasks.Contains(r.T.AssigneeId.Value),
            TaskBuckets.IsOverdue(r.T.Status, r.T.DueDate, today),
            r.T.Priority,
            r.T.WithUserId != null ? names.GetValueOrDefault(r.T.WithUserId.Value) : r.T.WithName,
            r.T.HandedOffAt, r.T.NextChaseDate, r.T.ChaseCount,
            HandOffRules.ChaseDue(r.T.Status, r.T.NextChaseDate, r.T.DueDate, today)))
            .ToList();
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
        return (await Build(db, features, rows.Select(r => (r.t, (Meeting?)r.m)).ToList()))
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
        return (await Build(db, features, tasks.Select(t => (t, (Meeting?)null)).ToList()))
            .OrderBy(r => r.SourceMeetingDate).ThenBy(r => r.TaskId)
            .ToList();
    }

    // The Actions page: every published meeting action (from project and general meetings) and every
    // project task outside a meeting, across all projects, each with its project (null: a general
    // meeting's action). Done ones only with includeDone; just one task with taskId.
    public static async Task<List<BoardRow>> Board(AppDbContext db, FeatureService features, bool includeDone, int? taskId = null)
    {
        var fromMeetings = await db.Tasks.AsNoTracking()
            .Where(t => t.MeetingId != null && !t.IsDraft && t.Status != TaskCodes.Cancelled && (includeDone || t.Status != TaskCodes.Done))
            .Where(t => taskId == null || t.Id == taskId)
            .Join(db.Meetings.AsNoTracking(), t => t.MeetingId, m => m.Id, (t, m) => new { t, m })
            .ToListAsync();
        var others = await db.Tasks.AsNoTracking()
            .Where(t => t.MeetingId == null && t.ProjectId != null && !t.IsDraft && t.Status != TaskCodes.Cancelled && (includeDone || t.Status != TaskCodes.Done))
            .Where(t => taskId == null || t.Id == taskId)
            .ToListAsync();
        var all = fromMeetings.Select(r => (r.t, (Meeting?)r.m)).Concat(others.Select(t => (t, (Meeting?)null))).ToList();
        var rows = await Build(db, features, all);
        return all.Zip(rows, (x, row) => new BoardRow(x.Item2 != null ? x.Item2.ProjectId : x.t.ProjectId, row, x.t.CompletedAt)).ToList();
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
            MeetingId = m.Id, TaskId = r.TaskId, Text = r.Text, OwnerName = Clip(WithOwner(r.OwnerName, r.Status, r.WithName), 200),
            DueDate = r.DueDate, Status = r.Status,
            SourceMeetingId = r.SourceMeetingId, SourceMeetingTitle = r.SourceMeetingTitle, SourceMeetingDate = r.SourceMeetingDate,
            LatestComment = r.LatestComment is { Length: > 2000 } lc ? lc[..2000] : r.LatestComment,
            SortOrder = i
        }));
        await db.SaveChangesAsync();
    }
}
