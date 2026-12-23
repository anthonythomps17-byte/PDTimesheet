using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MY WORK BOARD (/api/my-work/...) — the panels beside the task list on My Work: a daily diary,
// your own risks, a focus for the day, what's coming up and (managers) what you've given people.
// Diary and risks belong to one person: every query here is limited to the signed-in user, and
// no endpoint shows them to anyone else, managers included.
// Tables: add_my_work_board.sql. Feature flags: WorkBoard, and Copilot for /facts.
// What /facts can add when asked (timesheets, project detail, costs, team): CopilotFacts.cs.
// ============================================================

public class DiaryEntry
{
    public int      UserId    { get; set; }
    public DateTime EntryDate { get; set; }
    public string?  Text      { get; set; }   // your own notes
    public string?  Log       { get; set; }   // what happened, one per line (added from Copilot's suggestions)
    public string?  Focus     { get; set; }   // JSON [{Label, Text}], 4 at most
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class WorkRisk
{
    public int       Id        { get; set; }
    public int       OwnerId   { get; set; }
    public string    Title     { get; set; } = "";
    public string    Rating    { get; set; } = WorkBoardRules.Amber;   // Red / Amber / Green
    public int?      ProjectId { get; set; }
    public string?   Note      { get; set; }
    public DateTime  CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime  UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ClosedAt  { get; set; }
}

public class DiarySaveRequest  { public string? Text { get; set; } public string[]? Log { get; set; } }   // null = leave as it is
public class DiaryLogRequest   { public string[]? Lines { get; set; } }
public class DiaryTimeRequest  // one of ProjectId, DepartmentId or WorkType (Admin, Training, Reporting, Other)
{
    public decimal Hours        { get; set; }
    public int?    ProjectId    { get; set; }
    public int?    DepartmentId { get; set; }
    public string? WorkType     { get; set; }
    public string? Notes        { get; set; }
}
public class FocusSaveRequest  { public FocusItem[]? Items { get; set; } }
public class RiskSaveRequest
{
    public string? Title     { get; set; }
    public string? Rating    { get; set; }
    public int?    ProjectId { get; set; }
    public string? Note      { get; set; }
    public bool    Closed    { get; set; }
}

public static class WorkBoardModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<DiaryEntry>(e =>
        {
            e.ToTable("DiaryEntries", "projects");
            e.HasKey(x => new { x.UserId, x.EntryDate });
            e.Property(x => x.EntryDate).HasColumnType("date");
        });
        mb.Entity<WorkRisk>(e =>
        {
            e.ToTable("Risks", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.Rating).HasMaxLength(10).IsRequired();
            e.Property(x => x.Note).HasMaxLength(WorkBoardRules.MaxRiskNote);
            e.HasIndex(x => new { x.OwnerId, x.ClosedAt });
        });
    }
}

public static class WorkBoardEndpoints
{
    static IResult Bad(string message) => Results.BadRequest(new { success = false, message });
    static IResult RiskNotFound() => Results.NotFound(new { success = false, message = "Risk not found." });
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    static string? Ymd(DateTime? d) => d != null ? Ymd(d.Value) : null;

    // Times are stored in UTC; days here are UK days (the API runs on PC5, whose clock is UK time)
    static DateTime Local(DateTime utc) => DateTime.SpecifyKind(utc, DateTimeKind.Utc).ToLocalTime();
    static DateTime Utc(DateTime localDay) => DateTime.SpecifyKind(localDay.Date, DateTimeKind.Local).ToUniversalTime();

    static bool IsOpen(TaskItem t) => TaskCodes.IsOpen(t.Status);

    static async Task<Dictionary<int, string>> ProjectNames(AppDbContext db, IEnumerable<int?> ids)
    {
        var list = ids.Where(i => i != null).Select(i => i!.Value).Distinct().ToList();
        return await db.Projects.AsNoTracking().Where(p => list.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
    }

    static async Task<Dictionary<int, string>> UserNames(AppDbContext db, IEnumerable<int?> ids)
    {
        var list = ids.Where(i => i != null).Select(i => i!.Value).Distinct().ToList();
        return await db.Users.AsNoTracking().Where(u => list.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
    }

    static string? For(Dictionary<int, string> projects, int? id) => id != null ? projects.GetValueOrDefault(id.Value) : null;

    static async Task<List<object>> Risks(AppDbContext db, int me)
    {
        var risks = await db.WorkRisks.AsNoTracking().Where(r => r.OwnerId == me && r.ClosedAt == null).ToListAsync();
        var projects = await ProjectNames(db, risks.Select(r => r.ProjectId));
        return risks.OrderBy(r => WorkBoardRules.Rank(r.Rating)).ThenBy(r => r.CreatedAt).ThenBy(r => r.Id)
            .Select(r => (object)new { r.Id, r.Title, r.Rating, r.ProjectId, projectName = For(projects, r.ProjectId), r.Note, updated = Ymd(Local(r.UpdatedAt)) })
            .ToList();
    }

    // The projects I manage or have hours on
    static async Task<List<Project>> MyProjects(AppDbContext db, int userId)
    {
        var allocated = await db.ProjectAllocations.AsNoTracking().Where(a => a.UserId == userId).Select(a => a.ProjectId).ToListAsync();
        return (await db.Projects.AsNoTracking().Where(p => p.ProjectManagerUserId == userId || allocated.Contains(p.ProjectId)).ToListAsync())
            .Where(TaskOps.IsOpenProject).OrderBy(p => p.ProjectName).ToList();
    }

    // Projects marked Complete that were still going in these dates. The app doesn't record the day a project was
    // finished, so this goes by hours booked, tasks finished, an update written or the planned finish falling in them.
    // everyone: any project (managers), otherwise the ones this person leads, is allocated to or worked on in the dates.
    static async Task<List<Project>> Finished(AppDbContext db, int me, bool everyone, DateTime start, DateTime end)
    {
        DateTime fromUtc = Utc(start), toUtc = Utc(end);
        var done = await db.Projects.AsNoTracking().Where(p => p.Status == "Complete").ToListAsync();
        if (done.Count == 0) return [];
        var ids = done.Select(p => p.ProjectId).ToList();
        var worked = await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= start && e.EntryDate < end && e.ProjectId != null && ids.Contains(e.ProjectId.Value))
            .Join(db.TimesheetWeeks, e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { Id = e.ProjectId!.Value, w.UserId }).Distinct().ToListAsync();
        var tasks = await db.Tasks.AsNoTracking().Where(t => !t.IsDraft && t.Status == TaskCodes.Done && t.CompletedAt >= fromUtc && t.CompletedAt < toUtc && t.ProjectId != null && ids.Contains(t.ProjectId.Value))
            .Select(t => new { Id = t.ProjectId!.Value, t.AssigneeId }).Distinct().ToListAsync();
        var written = await db.ProjectUpdates.AsNoTracking().Where(u => ids.Contains(u.ProjectId) && u.UpdatedAt >= fromUtc && u.UpdatedAt < toUtc).Select(u => u.ProjectId).Distinct().ToListAsync();
        var live = worked.Select(w => w.Id).Concat(tasks.Select(t => t.Id)).Concat(written).ToHashSet();
        var mine = everyone ? [] : (await db.ProjectAllocations.AsNoTracking().Where(a => a.UserId == me).Select(a => a.ProjectId).ToListAsync())
            .Concat(worked.Where(w => w.UserId == me).Select(w => w.Id)).Concat(tasks.Where(t => t.AssigneeId == me).Select(t => t.Id)).ToHashSet();
        return done.Where(p => (everyone || p.ProjectManagerUserId == me || mine.Contains(p.ProjectId))
            && (live.Contains(p.ProjectId) || ((p.ForecastEndDate ?? p.TargetEndDate) is { } finish && finish >= start && finish < end))).ToList();
    }

    record Coming(string Date, string? Time, string Title, string Kind, int? Id);

    // My meetings, booked holidays and bank holidays, and the finish dates of my projects
    static async Task<List<Coming>> ComingUp(AppDbContext db, int me, DateTime today, DateTime to, bool meetingsOn, List<Project> projects)
    {
        var list = new List<Coming>();
        var end = to.AddDays(1);
        if (meetingsOn)
            list.AddRange((await db.Meetings.AsNoTracking()
                    .Where(m => m.MeetingDate >= today && m.MeetingDate < end &&
                                (m.CreatedById == me || db.MeetingAttendees.Any(a => a.MeetingId == m.Id && a.UserId == me)))
                    .Select(m => new { m.Id, m.Title, m.MeetingDate }).ToListAsync())
                .Select(m => new Coming(Ymd(m.MeetingDate), m.MeetingDate.TimeOfDay > TimeSpan.Zero ? m.MeetingDate.ToString("HH:mm", CultureInfo.InvariantCulture) : null, m.Title, "Meeting", m.Id)));
        list.AddRange((await db.HolidayRequests.AsNoTracking()
                .Where(h => h.UserId == me && h.Status == "Booked" && h.EndDate >= today && h.StartDate < end).ToListAsync())
            .Select(h => new Coming(Ymd(h.StartDate < today ? today : h.StartDate), null,
                h.EndDate.Date > h.StartDate.Date ? $"Your holiday, until {TaskOps.DayText(h.EndDate)}" : h.IsHalfDay ? "Your holiday (half day)" : "Your holiday", "Holiday", null)));
        list.AddRange((await db.BankHolidays.AsNoTracking().Where(b => b.HolidayDate >= today && b.HolidayDate < end).ToListAsync())
            .Select(b => new Coming(Ymd(b.HolidayDate), null, b.HolidayName, "BankHoliday", null)));
        list.AddRange(projects.Select(p => (p, finish: p.ForecastEndDate ?? p.TargetEndDate)).Where(x => x.finish >= today && x.finish < end)
            .Select(x => new Coming(Ymd(x.finish!.Value), null, $"{x.p.ProjectName}: planned finish", "Project", x.p.ProjectId)));
        return list.OrderBy(c => c.Date).ThenBy(c => c.Time ?? "").ThenBy(c => c.Title).ToList();
    }

    record Logged(string Date, string What, int? ProjectId, int? DepartmentId, string WorkType, decimal Hours, string? Notes);

    // My own timesheet lines, from one day up to (not including) another
    static async Task<List<Logged>> MyTime(AppDbContext db, int me, DateTime from, DateTime end)
    {
        var rows = await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= from && e.EntryDate < end)
            .Join(db.TimesheetWeeks.Where(w => w.UserId == me), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => e)
            .OrderBy(e => e.EntryDate).ThenBy(e => e.TimesheetEntryId).ToListAsync();
        var projects = await ProjectNames(db, rows.Select(r => r.ProjectId));
        var departments = rows.Any(r => r.DepartmentId != null) ? await db.Departments.AsNoTracking().ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName) : [];
        return rows.Select(r => new Logged(Ymd(r.EntryDate),
            For(projects, r.ProjectId) ?? (r.WorkType != TaskCodes.DepartmentSupport ? r.WorkType
                : "Department support" + (r.DepartmentId != null && departments.TryGetValue(r.DepartmentId.Value, out var d) ? $": {d}" : "")),
            r.ProjectId, r.DepartmentId, r.WorkType, r.Hours, r.Notes)).ToList();
    }

    // My working days before today with nothing in the diary, and with no hours on the timesheet
    static async Task<(List<string> NoNotes, List<string> NoHours)> Gaps(AppDbContext db, int me, DateTime from, DateTime to)
    {
        var last = to.Date < DateTime.Today ? to.Date : DateTime.Today.AddDays(-1);
        var days = await PlannerOps.WorkingDays(db, me, from, last);
        if (days.Count == 0) return ([], []);
        DateTime first = days[0], end = last.AddDays(1);
        var written = (await db.DiaryEntries.AsNoTracking().Where(d => d.UserId == me && d.EntryDate >= first && d.EntryDate < end && (d.Text != null || d.Log != null))
            .Select(d => d.EntryDate).ToListAsync()).ToHashSet();
        var worked = (await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= first && e.EntryDate < end)
            .Join(db.TimesheetWeeks.Where(w => w.UserId == me), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => e.EntryDate).Distinct().ToListAsync()).Select(d => d.Date).ToHashSet();
        return (days.Where(d => !written.Contains(d)).Select(d => Ymd(d)).ToList(), days.Where(d => !worked.Contains(d)).Select(d => Ymd(d)).ToList());
    }

    static async Task<DiaryEntry> Entry(AppDbContext db, int me, DateTime date)
    {
        var entry = await db.DiaryEntries.FindAsync(me, date.Date);
        if (entry == null) db.DiaryEntries.Add(entry = new DiaryEntry { UserId = me, EntryDate = date.Date });
        entry.UpdatedAt = DateTime.UtcNow;
        return entry;
    }

    // An entry with nothing left in it goes, so the list of days shows only days with something
    static async Task Save(AppDbContext db, DiaryEntry entry)
    {
        if (entry.Text == null && entry.Log == null && entry.Focus == null)
            db.Entry(entry).State = db.Entry(entry).State == EntityState.Added ? EntityState.Detached : EntityState.Deleted;
        await db.SaveChangesAsync();
    }

    public static void MapWorkBoard(this WebApplication app)
    {
        var board = app.MapGroup("/api/my-work").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks).RequireFeature(FeatureKeys.WorkBoard);

        board.MapGet("/board", async (ClaimsPrincipal user, AppDbContext db, FeatureService features) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var today = DateTime.Today;
            // The focus set for the latest day: once tomorrow's is written, that's the one to show
            var focus = await db.DiaryEntries.AsNoTracking().Where(d => d.UserId == me && d.Focus != null)
                .OrderByDescending(d => d.EntryDate).Select(d => new { d.EntryDate, d.Focus }).FirstOrDefaultAsync();
            var coming = await ComingUp(db, me, today, today.AddDays(42), await features.IsEnabledAsync(me, FeatureKeys.Meetings), await MyProjects(db, me));

            object? team = null;
            if (FeatureAuth.IsManagerOrAdmin(user))
            {
                var given = await db.Tasks.AsNoTracking()
                    .Where(t => t.AssignedById == me && t.AssigneeId != null && t.AssigneeId != me && !t.IsDraft &&
                                t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled).ToListAsync();
                var names = await UserNames(db, given.Select(t => t.AssigneeId));
                team = given.GroupBy(t => t.AssigneeId!.Value).Select(g => new
                {
                    userId = g.Key, name = names.GetValueOrDefault(g.Key) ?? "", open = g.Count(),
                    overdue = g.Count(t => TaskBuckets.IsOverdue(t.Status, t.DueDate, today)),
                    pushedBack = g.Count(t => t.Accepted == false),
                    // What to ask them about: pushed back and overdue first, then what's due soonest
                    ask = g.OrderBy(t => t.Accepted == false ? 0 : 1).ThenBy(t => t.DueDate ?? DateTime.MaxValue).Take(4)
                        .Select(t => new { t.Id, t.Title, dueDate = Ymd(t.DueDate), overdue = TaskBuckets.IsOverdue(t.Status, t.DueDate, today), pushedBack = t.Accepted == false })
                }).OrderByDescending(p => p.overdue).ThenBy(p => p.name).ToList();
            }
            return Results.Ok(new
            {
                today = Ymd(today),
                focus = focus == null ? null : new { date = Ymd(focus.EntryDate), items = WorkBoardRules.ReadFocus(focus.Focus) },
                risks = await Risks(db, me),
                comingUp = coming.Take(12),
                team
            });
        });

        // ── Focus ────────────────────────────────────────────────────────────
        board.MapPut("/focus/{date:datetime}", async (DateTime date, FocusSaveRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (WorkBoardRules.CheckDiaryDate(date, DateTime.Today, focusOnly: true) is { } error) return Bad(error);
            var entry = await Entry(db, FeatureAuth.UserId(user)!.Value, date);
            entry.Focus = WorkBoardRules.FocusJson(r.Items);
            await Save(db, entry);
            return Results.Ok(new { success = true, message = entry.Focus == null ? "Focus cleared." : "Focus saved." });
        });

        // ── Diary ────────────────────────────────────────────────────────────
        // One day: your notes, and what the app already knows about the day
        board.MapGet("/diary/{date:datetime}", async (DateTime date, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var today = DateTime.Today;
            if (WorkBoardRules.CheckDiaryDate(date, today) is { } error) return Bad(error);
            DateTime day = date.Date, next = day.AddDays(1), from = Utc(day), to = Utc(next);
            var entry = await db.DiaryEntries.AsNoTracking().FirstOrDefaultAsync(d => d.UserId == me && d.EntryDate == day);

            var tasks = await db.Tasks.AsNoTracking()
                .Where(t => !t.IsDraft && (t.AssigneeId == me || t.AssignedById == me || t.CreatedById == me) &&
                            ((t.Status == TaskCodes.Done && t.CompletedAt >= from && t.CompletedAt < to) || (t.CreatedAt >= from && t.CreatedAt < to && t.Status != TaskCodes.Cancelled)))
                .ToListAsync();
            var comments = await db.TaskComments.AsNoTracking()
                .Where(c => c.UserId == me && c.CreatedAt >= from && c.CreatedAt < to && !(c.IsSystem && c.Text.Contains(ToDone))).OrderBy(c => c.CreatedAt)
                .Join(db.Tasks, c => c.TaskId, t => t.Id, (c, t) => new { t.Id, t.Title, c.Text }).ToListAsync();
            var time = await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= day && e.EntryDate < next)
                .Join(db.TimesheetWeeks.Where(w => w.UserId == me), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => e).ToListAsync();
            var updates = await db.ProjectUpdates.AsNoTracking().Where(u => u.CreatedByUserId == me && u.UpdatedAt >= from && u.UpdatedAt < to).ToListAsync();
            var meetings = await db.Meetings.AsNoTracking()
                .Where(m => m.MeetingDate >= day && m.MeetingDate < next && (m.CreatedById == me || db.MeetingAttendees.Any(a => a.MeetingId == m.Id && a.UserId == me)))
                .OrderBy(m => m.MeetingDate).Select(m => new { m.Id, m.Title, m.MeetingDate }).ToListAsync();
            var projects = await ProjectNames(db, tasks.Select(t => t.ProjectId).Concat(time.Select(t => t.ProjectId)).Concat(updates.Select(u => (int?)u.ProjectId)));
            var people = await UserNames(db, tasks.Select(t => t.AssigneeId));
            object Row(TaskItem t) => new { t.Id, t.Title, projectName = For(projects, t.ProjectId), person = t.AssigneeId != null && t.AssigneeId != me ? people.GetValueOrDefault(t.AssigneeId.Value) : null };
            var done = tasks.Where(t => t.Status == TaskCodes.Done && t.CompletedAt >= from && t.CompletedAt < to).ToList();

            var lines = await MyTime(db, me, day, next);
            var monday = day.AddDays(-(((int)day.DayOfWeek + 6) % 7));
            var submitted = await db.TimesheetWeeks.AsNoTracking().AnyAsync(w => w.UserId == me && w.WeekStartDate == monday && w.Submitted);
            var month = new DateTime(day.Year, day.Month, 1);
            var (noNotes, noHours) = await Gaps(db, me, month, month.AddMonths(1).AddDays(-1));

            // The days to pick from: the last 60 with something in them
            DateTime since = today.AddDays(-60), sinceUtc = Utc(since);
            var written = await db.DiaryEntries.AsNoTracking().Where(d => d.UserId == me && d.EntryDate >= since && d.EntryDate <= today && (d.Text != null || d.Log != null))
                .Select(d => d.EntryDate).ToListAsync();
            var doneDays = (await db.Tasks.AsNoTracking().Where(t => t.AssigneeId == me && !t.IsDraft && t.Status == TaskCodes.Done && t.CompletedAt >= sinceUtc)
                .Select(t => t.CompletedAt!.Value).ToListAsync()).GroupBy(d => Local(d).Date).ToDictionary(g => g.Key, g => g.Count());

            return Results.Ok(new
            {
                date = Ymd(day), today = Ymd(today), text = entry?.Text, log = WorkBoardRules.SplitLog(entry?.Log),
                meetings = meetings.Select(m => new { m.Id, m.Title, time = m.MeetingDate.ToString("HH:mm", CultureInfo.InvariantCulture) }),
                done = done.Select(Row),
                updates = comments,
                projectUpdates = updates.Select(u => new { projectName = For(projects, u.ProjectId), text = u.UpdateText }),
                added = tasks.Where(t => t.CreatedAt >= from && t.CreatedAt < to && !done.Contains(t)).Select(Row),
                time = time.GroupBy(e => For(projects, e.ProjectId) ?? e.WorkType).Select(g => new { what = g.Key, hours = g.Sum(e => e.Hours) }).OrderByDescending(x => x.hours),
                lines, hours = lines.Sum(l => l.Hours), submitted, noNotes, noHours,
                days = written.Concat(doneDays.Keys).Append(today).Append(day).Distinct().OrderByDescending(d => d)
                    .Select(d => new { date = Ymd(d), notes = written.Contains(d), done = doneDays.GetValueOrDefault(d) })
            });
        });

        board.MapPut("/diary/{date:datetime}", async (DateTime date, DiarySaveRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (WorkBoardRules.CheckDiaryDate(date, DateTime.Today) is { } error) return Bad(error);
            if (r.Text?.Length > WorkBoardRules.MaxText) return Bad($"That's too long to save: keep a day under {WorkBoardRules.MaxText:N0} characters.");
            var entry = await Entry(db, FeatureAuth.UserId(user)!.Value, date);
            if (r.Text != null) entry.Text = TaskOps.Clean(r.Text, WorkBoardRules.MaxText);
            if (r.Log != null) entry.Log = WorkBoardRules.JoinLog(r.Log);
            await Save(db, entry);
            return Results.Ok(new { success = true, message = "Diary saved." });
        });

        // Adds lines to the day's log, leaving what's there
        board.MapPost("/diary/{date:datetime}/log", async (DateTime date, DiaryLogRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (WorkBoardRules.CheckDiaryDate(date, DateTime.Today) is { } error) return Bad(error);
            if (WorkBoardRules.CleanLog(r.Lines).Count == 0) return Bad("There's nothing to add.");
            var entry = await Entry(db, FeatureAuth.UserId(user)!.Value, date);
            entry.Log = WorkBoardRules.JoinLog(WorkBoardRules.SplitLog(entry.Log).Concat(r.Lines!));
            await Save(db, entry);
            return Results.Ok(new { success = true, message = "Added to the diary." });
        });

        // Puts time from the diary on my own timesheet for that day, with the timesheet's usual checks
        board.MapPost("/diary/{date:datetime}/time", async (DateTime date, DiaryTimeRequest r, ClaimsPrincipal user, AppDbContext db, [FromServices] AllocatedHoursForWeek allocated) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var day = date.Date;
            if (WorkBoardRules.CheckDiaryDate(day, DateTime.Today) is { } error) return Bad(error);
            var type = r.ProjectId != null ? "Project" : r.DepartmentId != null ? TaskCodes.DepartmentSupport : TaskOps.WorkTypeOf(r.WorkType);
            if (type == null) return Bad("Choose what the time was for.");
            var project = r.ProjectId != null ? await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == r.ProjectId) : null;
            if (r.ProjectId != null && (project == null || !TaskOps.IsOpenProject(project))) return Bad("There's no open project like that.");
            var department = r.ProjectId == null && r.DepartmentId != null
                ? await db.Departments.AsNoTracking().Where(d => d.DepartmentId == r.DepartmentId && d.IsActive).Select(d => d.DepartmentName).FirstOrDefaultAsync() : null;
            if (type == TaskCodes.DepartmentSupport && department == null) return Bad("That department wasn't found.");
            var hours = Math.Round(r.Hours, 2);
            var notes = TaskOps.Clean(r.Notes, 1000);
            var what = project?.ProjectName ?? (department != null ? $"Department support: {department}" : type);
            // The same line twice is a second click, or a reply applied twice
            if ((await MyTime(db, me, day, day.AddDays(1))).Any(l => l.WorkType == type && l.ProjectId == project?.ProjectId && (department == null || l.DepartmentId == r.DepartmentId)
                    && l.Hours == hours && string.Equals(l.Notes ?? "", notes ?? "", StringComparison.OrdinalIgnoreCase)))
                return Bad($"{hours:0.##}h to {what} is already on the timesheet for that day, with the same note.");
            var (problem, _, before) = await TaskOps.AddEntry(db, allocated, me, day, hours, type, project?.ProjectId, department != null ? r.DepartmentId : null, notes, null);
            if (problem != null) return Bad(problem);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"Added {hours:0.##}h to {what}. You have {before + hours:0.##}h on the timesheet for {TaskOps.DayText(day)}.", dayHours = before + hours });
        });

        // ── Risks ────────────────────────────────────────────────────────────
        async Task<IResult> SaveRisk(AppDbContext db, WorkRisk risk, RiskSaveRequest r, string message)
        {
            var title = TaskOps.Clean(r.Title, 200);
            if (title == null) return Bad("Say what the risk is.");
            var rating = WorkBoardRules.Rating(r.Rating);
            if (rating == null) return Bad("The rating is Red, Amber or Green.");
            if (r.Note?.Trim().Length > WorkBoardRules.MaxRiskNote) return Bad($"Keep the detail under {WorkBoardRules.MaxRiskNote:N0} characters.");
            if (r.ProjectId != null && r.ProjectId != risk.ProjectId && !await db.Projects.AnyAsync(p => p.ProjectId == r.ProjectId)) return Bad("That project wasn't found.");
            risk.Title = title; risk.Rating = rating; risk.ProjectId = r.ProjectId; risk.Note = TaskOps.Clean(r.Note, WorkBoardRules.MaxRiskNote);
            risk.ClosedAt = r.Closed ? risk.ClosedAt ?? DateTime.UtcNow : null;
            risk.UpdatedAt = DateTime.UtcNow;
            if (risk.Id == 0) db.WorkRisks.Add(risk);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message, id = risk.Id });
        }

        board.MapPost("/risks", (RiskSaveRequest r, ClaimsPrincipal user, AppDbContext db) =>
            SaveRisk(db, new WorkRisk { OwnerId = FeatureAuth.UserId(user)!.Value }, r, "Risk added."));

        // Also closes and reopens it (Closed)
        board.MapPut("/risks/{id:int}", async (int id, RiskSaveRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var risk = await db.WorkRisks.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == me);
            return risk == null ? RiskNotFound() : await SaveRisk(db, risk, r, r.Closed ? "Risk closed." : "Risk saved.");
        });

        board.MapDelete("/risks/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var risk = await db.WorkRisks.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == me);
            if (risk == null) return RiskNotFound();
            db.WorkRisks.Remove(risk);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Risk deleted." });
        });

        // ── The facts for Copilot ────────────────────────────────────────────
        // What the page turns into text for the user to read and copy. The app sends nothing to Copilot itself.
        // personId (managers): that person's tasks, for a 1:1. projectId: one project. projectIds: several ("3,7").
        // scope=all (managers): every open project, not only yours. include: CopilotFacts.
        // finishedFrom: also projects marked Complete that were still going between then and "to", for the monthly updates.
        // teamTasks: also what other people finished, and have open, on the projects this person leads (managers: any shown), for the same.
        // Apart from that, anyone who isn't a manager or admin gets only what is theirs: their own tasks and hours, on projects they're on.
        board.MapGet("/facts", async (DateTime from, DateTime to, int? personId, int? projectId, string? projectIds, string? scope, string? include, DateTime? finishedFrom, bool? teamTasks,
            ClaimsPrincipal user, AppDbContext db, FeatureService features, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var manager = FeatureAuth.IsManagerOrAdmin(user);
            if ((WorkBoardRules.CheckRange(from, to) ?? (finishedFrom != null ? WorkBoardRules.CheckRange(finishedFrom.Value, to) : null)) is { } error) return Bad(error);
            if (personId != null && personId != me && !manager) return Results.Json(new { success = false, message = "Only managers can prepare a 1:1 brief." }, statusCode: 403);
            var sections = CopilotRules.Sections(include);
            var everyProject = scope == "all";
            if ((everyProject || CopilotRules.ManagersOnly(sections)) && !manager)
                return Results.Json(new { success = false, message = "Only managers can include costs, the team or every project." }, statusCode: 403);
            var picked = projectId != null ? [projectId.Value] : personId == null ? CopilotRules.Ids(projectIds) : null;
            var today = DateTime.Today;
            DateTime start = from.Date, end = to.Date.AddDays(1), fromUtc = Utc(start), toUtc = Utc(end);
            var who = personId ?? me;

            var q = db.Tasks.AsNoTracking().Where(t => !t.IsDraft && t.Status != TaskCodes.Cancelled &&
                (t.Status != TaskCodes.Done || (t.CompletedAt >= fromUtc && t.CompletedAt < toUtc)));
            var mine = q.Where(t => t.AssigneeId == me || (t.AssigneeId == null && t.ExternalOwnerName == null && t.CreatedById == me));
            q = !manager ? (picked != null ? mine.Where(t => t.ProjectId != null && picked.Contains(t.ProjectId.Value)) : mine)
                : picked != null ? q.Where(t => t.ProjectId != null && picked.Contains(t.ProjectId.Value))
                : personId != null ? q.Where(t => t.AssigneeId == who)
                : q.Where(t => t.AssigneeId == me || t.AssignedById == me || (t.CreatedById == me && t.CreatedAt >= fromUtc && t.CreatedAt < toUtc) ||
                               db.TaskComments.Any(c => c.TaskId == t.Id && c.UserId == me && c.CreatedAt >= fromUtc && c.CreatedAt < toUtc));
            var tasks = await q.OrderBy(t => t.DueDate == null).ThenBy(t => t.DueDate).ThenBy(t => t.Id).Take(300).ToListAsync();
            // Comments only from tasks this person can open
            var ids = tasks.Where(t => TaskOps.CanEdit(t, me, manager)).Select(t => t.Id).ToList();
            var comments = await db.TaskComments.AsNoTracking()
                .Where(c => ids.Contains(c.TaskId) && c.CreatedAt >= fromUtc && c.CreatedAt < toUtc && !(c.IsSystem && c.Text.Contains(ToDone))).OrderBy(c => c.CreatedAt).ToListAsync();

            var taskProjects = tasks.Where(t => t.ProjectId != null).Select(t => t.ProjectId!.Value).Distinct().ToList();
            var projects = picked != null
                ? await db.Projects.AsNoTracking().Where(p => picked.Contains(p.ProjectId)).OrderBy(p => p.ProjectName).ToListAsync()
                : everyProject && personId == null ? (await db.Projects.AsNoTracking().OrderBy(p => p.ProjectName).ToListAsync()).Where(TaskOps.IsOpenProject).ToList()
                : (await MyProjects(db, who)).UnionBy((await db.Projects.AsNoTracking().Where(p => taskProjects.Contains(p.ProjectId)).ToListAsync()).Where(TaskOps.IsOpenProject), p => p.ProjectId)
                    .OrderBy(p => p.ProjectName).ToList();
            if (!manager && picked != null)   // picking a project doesn't open it to someone who isn't on it
            {
                var own = (await MyProjects(db, me)).Select(p => p.ProjectId).Concat(taskProjects).ToHashSet();
                projects = projects.Where(p => own.Contains(p.ProjectId)).ToList();
            }
            if (finishedFrom != null && picked == null && personId == null)
                projects = projects.UnionBy(await Finished(db, me, everyProject, finishedFrom.Value.Date, end), p => p.ProjectId).OrderBy(p => p.ProjectName).ToList();
            var shownIds = projects.Select(p => p.ProjectId).ToList();
            var updates = (await db.ProjectUpdates.AsNoTracking().Where(u => shownIds.Contains(u.ProjectId)).ToListAsync())
                .Where(u => manager || projects.Any(p => p.ProjectId == u.ProjectId && p.ProjectManagerUserId == me))   // written by its lead
                .GroupBy(u => u.ProjectId).ToDictionary(g => g.Key, g => g.OrderByDescending(u => u.MonthYear).ToList());
            var latest = updates.ToDictionary(g => g.Key, g => g.Value[0]);
            var hours = (await db.TimesheetEntries.AsNoTracking().Where(e => e.EntryDate >= start && e.EntryDate < end && e.ProjectId != null)
                    .Join(db.TimesheetWeeks.Where(w => w.UserId == who), e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { e.ProjectId, e.Hours }).ToListAsync())
                .GroupBy(e => e.ProjectId!.Value).ToDictionary(g => g.Key, g => g.Sum(e => e.Hours));

            var risks = await db.WorkRisks.AsNoTracking().Where(r => r.OwnerId == me && r.ClosedAt == null).ToListAsync();
            if (picked != null) risks = risks.Where(r => r.ProjectId != null && picked.Contains(r.ProjectId.Value)).ToList();
            else if (personId != null) risks = risks.Where(r => r.ProjectId != null && shownIds.Contains(r.ProjectId.Value)).ToList();
            var diary = await db.DiaryEntries.AsNoTracking().Where(d => d.UserId == me && d.EntryDate >= start && d.EntryDate < end && (d.Text != null || d.Log != null))
                .OrderBy(d => d.EntryDate).ToListAsync();
            // Title, who, status and dates only: not the comments, hours or why it's blocked
            var led = teamTasks == true && personId == null ? projects.Where(p => manager || p.ProjectManagerUserId == me).Select(p => p.ProjectId).ToList() : [];
            var have = tasks.Select(t => t.Id).ToHashSet();
            var team = led.Count == 0 ? [] : (await db.Tasks.AsNoTracking()
                    .Where(t => !t.IsDraft && t.Status != TaskCodes.Cancelled && (t.Status != TaskCodes.Done || (t.CompletedAt >= fromUtc && t.CompletedAt < toUtc)) && t.ProjectId != null && led.Contains(t.ProjectId.Value))
                    .ToListAsync())
                .Where(t => !have.Contains(t.Id)).ToList();
            var teamDone = team.Where(t => t.Status == TaskCodes.Done).OrderBy(t => t.CompletedAt).ThenBy(t => t.Id).TakeLast(300).ToList();
            var teamOpen = team.Where(IsOpen).OrderBy(t => t.DueDate == null).ThenBy(t => t.DueDate).ThenBy(t => t.Id).Take(300).ToList();
            string TeamProject(TaskItem t) => projects.First(p => p.ProjectId == t.ProjectId).ProjectName;
            var names = await UserNames(db, tasks.Concat(team).SelectMany(t => new[] { t.AssigneeId, t.WithUserId }).Concat(comments.Select(c => (int?)c.UserId))
                .Concat(projects.Select(p => p.ProjectManagerUserId)).Append(me).Append(who));
            var projectNames = await ProjectNames(db, tasks.Select(t => t.ProjectId).Concat(risks.Select(r => r.ProjectId)));
            string? Name(int? id) => id != null ? names.GetValueOrDefault(id.Value) : null;
            var (more, moreNames) = await CopilotFacts.Build(db, config, sections, who, manager, projects, picked != null, everyProject && picked == null && personId == null,
                projectId != null, personId != null, await features.IsEnabledAsync(me, FeatureKeys.Meetings), start, end, today);
            // Mine only, like the diary: a 1:1 brief has neither
            var logged = who == me ? await MyTime(db, me, start, end) : [];
            var (noNotes, noHours) = who == me ? await Gaps(db, me, start, to.Date) : ([], []);
            // Anyone named in the wording too (a past owner, someone in your notes), so the page can turn them into initials
            var wording = string.Join("\n", comments.Select(c => c.Text).Concat(diary.SelectMany(d => new[] { d.Text, d.Log })).Concat(risks.SelectMany(r => new[] { r.Title, r.Note }))
                .Concat(logged.Select(l => l.Notes)).Concat(tasks.Concat(team).SelectMany(t => new[] { t.Title, t.BlockedReason })).Concat(updates.Values.SelectMany(l => l.Take(4)).SelectMany(u => new[] { u.UpdateText, u.PlannedText }))
                .Append(JsonSerializer.Serialize(more, new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping })));
            var named = (await db.Users.AsNoTracking().Select(u => u.FullName).ToListAsync()).Where(n => !string.IsNullOrWhiteSpace(n) && wording.Contains(n, StringComparison.OrdinalIgnoreCase));
            bool InPeriod(DateTime? utc) => utc >= fromUtc && utc < toUtc;

            return Results.Ok(new
            {
                more, logged, noNotes, noHours, today = Ymd(today), from = Ymd(start), to = Ymd(to), me = Name(me), person = Name(who),
                people = names.Values.Concat(named).Concat(moreNames).Distinct().OrderBy(n => n),
                projects = projects.Select(p => new
                {
                    p.ProjectId, name = p.ProjectName, lead = Name(p.ProjectManagerUserId), stage = p.LifecycleStage, p.Status,
                    finish = Ymd(p.ForecastEndDate ?? p.TargetEndDate),
                    finished = p.Status == "Complete", finishPassed = p.Status != "Complete" && IsLate(p, today),
                    hours = hours.GetValueOrDefault(p.ProjectId),
                    canUpdate = p.ProjectManagerUserId == me || manager,   // as CanEditProject
                    update = latest.TryGetValue(p.ProjectId, out var u) ? new { month = u.MonthYear, progress = u.UpdateText, planned = u.PlannedText, submitted = u.IsSubmitted, changed = InPeriod(u.UpdatedAt) } : null,
                    // The last few months', so an update for last month can be told from one for this month
                    updates = updates.GetValueOrDefault(p.ProjectId, []).Take(4).Select(x => new { month = x.MonthYear, progress = x.UpdateText, planned = x.PlannedText, submitted = x.IsSubmitted })
                }),
                tasks = tasks.Select(t => new
                {
                    t.Id, t.Title, person = Name(t.AssigneeId) ?? t.ExternalOwnerName, projectName = For(projectNames, t.ProjectId), t.Priority, t.Status,
                    dueDate = Ymd(t.DueDate), overdue = TaskBuckets.IsOverdue(t.Status, t.DueDate, today),
                    doneOn = t.Status == TaskCodes.Done && t.CompletedAt != null ? Ymd(Local(t.CompletedAt.Value)) : null,
                    added = InPeriod(t.CreatedAt), blockedReason = t.Status == TaskCodes.Blocked ? t.BlockedReason : null,
                    with = t.Status == TaskCodes.WithOthers ? Name(t.WithUserId) ?? t.WithName : null, chase = t.Status == TaskCodes.WithOthers ? Ymd(t.NextChaseDate) : null,
                    updates = comments.Where(c => c.TaskId == t.Id).Select(c => new { date = Ymd(Local(c.CreatedAt)), by = Name(c.UserId), c.Text })
                }),
                teamDone = teamDone.Select(t => new { t.Title, person = Name(t.AssigneeId) ?? t.ExternalOwnerName, projectName = TeamProject(t), doneOn = Ymd(Local(t.CompletedAt!.Value)) }),
                teamOpen = teamOpen.Select(t => new { t.Title, person = Name(t.AssigneeId) ?? t.ExternalOwnerName, projectName = TeamProject(t), t.Priority, t.Status, dueDate = Ymd(t.DueDate), overdue = TaskBuckets.IsOverdue(t.Status, t.DueDate, today) }),
                risks = risks.OrderBy(r => WorkBoardRules.Rank(r.Rating)).Select(r => new { r.Id, r.Title, r.Rating, r.ProjectId, projectName = For(projectNames, r.ProjectId), r.Note }),
                diary = diary.Select(d => new { date = Ymd(d.EntryDate), d.Text, log = WorkBoardRules.SplitLog(d.Log) }),
                comingUp = personId != null || picked != null ? [] : await ComingUp(db, me, today, today.AddDays(14), await features.IsEnabledAsync(me, FeatureKeys.Meetings), projects.Where(TaskOps.IsOpenProject).ToList())
            });
        }).RequireFeature(FeatureKeys.Copilot);
    }

    // How a finished task reads in its history. Those are listed as finished, so not again as a change.
    const string ToDone = "→ Done";

    static bool IsLate(Project p, DateTime today) => (p.ForecastEndDate ?? p.TargetEndDate) is { } finish && finish.Date < today;
}
