using System.Globalization;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// WEEK PLANNER (/api/planner/...) — My Work › Week. Tasks are planned into the working week as
// blocks (projects.TaskSchedules, see add_phase6_planner.sql); one task can have several. The
// week's shape comes from the person's working pattern, bank holidays and booked holidays.
// Gated by the Planner flag (on top of MyTasks). Times are UK local, like meeting times.
// ============================================================

public class TaskSchedule
{
    public int      Id          { get; set; }
    public int      TaskId      { get; set; }
    public int      UserId      { get; set; }
    public DateTime Start       { get; set; }
    public DateTime End         { get; set; }
    public string   Uid         { get; set; } = Guid.NewGuid().ToString("N");   // never changes: Outlook updates, not duplicates
    public int      Sequence    { get; set; }                                     // goes up on every change
    public string   Status      { get; set; } = PlannerCodes.Planned;
    public decimal? LoggedHours { get; set; }
    public bool     Pinned      { get; set; } = true;                             // placed by hand
    public DateTime CreatedAt   { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt   { get; set; } = DateTime.UtcNow;
}

public class CalendarFeedKey
{
    public int       UserId        { get; set; }
    public string    KeyHash       { get; set; } = "";
    public DateTime  CreatedAt     { get; set; } = DateTime.UtcNow;
    public DateTime? LastFetchedAt { get; set; }
    public bool      Revoked       { get; set; }
}

public class CalendarBusy
{
    public int      Id            { get; set; }
    public int      UserId        { get; set; }
    public DateTime Start         { get; set; }
    public DateTime End           { get; set; }
    public string   Label         { get; set; } = "Meeting";
    public string   Source        { get; set; } = "";
    public string?  ImportBatchId { get; set; }
    public DateTime CreatedAt     { get; set; } = DateTime.UtcNow;
    // What it goes to: allocated ahead of the meeting (TimesheetEntryId still null) or, once its time
    // is logged, what it went to and the timesheet entry. Kept on a re-import (see SetBusy).
    // TaskId: the meeting is time on one of the person's tasks, so the planner plans that much less for it.
    public int?     TaskId           { get; set; }
    public string?  WorkType         { get; set; }
    public int?     ProjectId        { get; set; }
    public int?     DepartmentId     { get; set; }
    public decimal? LoggedHours      { get; set; }
    public int?     TimesheetEntryId { get; set; }

    public bool Allocated => TaskId != null || ProjectId != null || DepartmentId != null || WorkType != null;
}

// Logging a meeting's time: to one of the person's tasks, a project, a department (Department support)
// or Admin/Training/… Allocating one ahead of the meeting takes the same choice (nothing = clear it).
public class PlannerBusyLogRequest
{
    public decimal? Hours        { get; set; }   // default: the meeting's length
    public int?     TaskId       { get; set; }
    public int?     ProjectId    { get; set; }
    public int?     DepartmentId { get; set; }
    public string?  WorkType     { get; set; }   // also: how to log a task that has no project, department or work type
    public string?  Notes        { get; set; }
}

// Answering a missed block: did (log its hours), partly (log some, say what's left), didnt (its time
// goes back to the tray), taskdone (mark the task done, logging any hours given)
public class PlannerResolveRequest
{
    public string?  Outcome        { get; set; }
    public decimal? Hours          { get; set; }
    public decimal? RemainingHours { get; set; }
    public string?  WorkType       { get; set; }   // tasks without a project, department or work type
}

public class PlannerPlanRequest
{
    public DateTime? Start { get; set; }   // the week's Monday; default this week
    public string?   Mode  { get; set; }   // fill (default) or replan
}

public class PlannerAcceptRequest
{
    public List<PlannerBlockRequest> Blocks    { get; set; } = new();
    public List<int>                 RemoveIds { get; set; } = new();
}

public class PlannerBlockRequest
{
    public int?      TaskId { get; set; }
    public DateTime? Start  { get; set; }
    public DateTime? End    { get; set; }   // leave out on a new block for its default length
    public bool?     Pinned { get; set; }   // false only when Undo puts back a block Plan my week made
}

public static class PlannerModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<TaskSchedule>(e =>
        {
            e.ToTable("TaskSchedules", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Start).HasColumnType("datetime2(0)");
            e.Property(x => x.End).HasColumnType("datetime2(0)");
            e.Property(x => x.Uid).HasMaxLength(100).IsRequired();
            e.Property(x => x.Status).HasMaxLength(20).IsRequired();
            e.Property(x => x.LoggedHours).HasColumnType("decimal(5,2)");
            e.HasIndex(x => new { x.UserId, x.Start });
            e.HasIndex(x => x.TaskId);
        });
        mb.Entity<CalendarFeedKey>(e =>
        {
            e.ToTable("CalendarFeedKeys", "projects");
            e.HasKey(x => x.UserId);
            e.Property(x => x.KeyHash).HasMaxLength(100).IsRequired();
        });
        mb.Entity<CalendarBusy>(e =>
        {
            e.ToTable("CalendarBusy", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Start).HasColumnType("datetime2(0)");
            e.Property(x => x.End).HasColumnType("datetime2(0)");
            e.Property(x => x.Label).HasMaxLength(200).IsRequired();
            e.Property(x => x.Source).HasMaxLength(20).IsRequired();
            e.Property(x => x.ImportBatchId).HasMaxLength(50);
            e.Property(x => x.WorkType).HasMaxLength(30);
            e.Property(x => x.LoggedHours).HasColumnType("decimal(5,2)");
            e.Ignore(x => x.Allocated);
        });
    }
}

public static partial class PlannerOps
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");
    public static string Local(DateTime d) => d.ToString("yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture);
    static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    static TimeSpan Time(IConfiguration config, string key, string fallback) =>
        TimeSpan.TryParse(config[$"Planner:{key}"], CultureInfo.InvariantCulture, out var t) ? t : TimeSpan.Parse(fallback, CultureInfo.InvariantCulture);

    static bool WorksOn(WorkingPattern? p, DayOfWeek d) => p == null ? d is not (DayOfWeek.Saturday or DayOfWeek.Sunday) : d switch
    {
        DayOfWeek.Monday => p.Monday, DayOfWeek.Tuesday => p.Tuesday, DayOfWeek.Wednesday => p.Wednesday,
        DayOfWeek.Thursday => p.Thursday, DayOfWeek.Friday => p.Friday, DayOfWeek.Saturday => p.Saturday, _ => p.Sunday
    };

    // The person's working days in the week starting monday (Mon–Fri, or Mon–Thu on the 4-day
    // pattern), each with its time off and the hours it leaves to plan
    public static async Task<List<PlannerDay>> Week(AppDbContext db, IConfiguration config, int userId, DateTime monday)
    {
        monday = PlannerRules.Monday(monday);
        var sunday = monday.AddDays(6);
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == userId);
        WorkingPattern? pattern = null;
        if (user?.WorkingPatternId != null)
            pattern = await db.WorkingPatterns.AsNoTracking().FirstOrDefaultAsync(w => w.WorkingPatternId == user.WorkingPatternId && w.IsActive);
        pattern ??= await db.WorkingPatterns.AsNoTracking().FirstOrDefaultAsync(w => w.IsDefault && w.IsActive);

        var dates = Enumerable.Range(0, 7).Select(i => monday.AddDays(i)).Where(d => WorksOn(pattern, d.DayOfWeek)).ToList();
        var dailyHours = dates.Count == 0 ? 0 : (pattern?.WeeklyHours ?? 37.5m) / dates.Count;
        var bank = await db.BankHolidays.AsNoTracking().Where(b => b.HolidayDate >= monday && b.HolidayDate <= sunday).ToListAsync();
        var holidays = await db.HolidayRequests.AsNoTracking()
            .Where(h => h.UserId == userId && h.Status == "Booked" && h.StartDate <= sunday && h.EndDate >= monday).ToListAsync();

        var (start, end, lunchStart, lunchEnd) = (Time(config, "DayStart", "08:00"), Time(config, "DayEnd", "16:30"),
            Time(config, "LunchStart", "12:30"), Time(config, "LunchEnd", "13:00"));
        return dates.Select(d =>
        {
            var hol = holidays.FirstOrDefault(h => h.StartDate.Date <= d && h.EndDate.Date >= d);
            return PlannerRules.Day(d, start, end, lunchStart, lunchEnd, true, dailyHours,
                bank.FirstOrDefault(b => b.HolidayDate.Date == d)?.HolidayName, hol != null, hol?.IsHalfDay ?? false);
        }).ToList();
    }

    // The days the person was due to work, from one day to another: not bank holidays or full days of booked holiday
    public static async Task<List<DateTime>> WorkingDays(AppDbContext db, int userId, DateTime from, DateTime to)
    {
        if (to.Date < from.Date) return [];
        DateTime first = from.Date, end = to.Date.AddDays(1);
        var patternId = await db.Users.AsNoTracking().Where(u => u.UserId == userId).Select(u => u.WorkingPatternId).FirstOrDefaultAsync();
        var patterns = await db.WorkingPatterns.AsNoTracking().Where(w => w.IsActive && (w.WorkingPatternId == patternId || w.IsDefault)).ToListAsync();
        var pattern = patterns.FirstOrDefault(w => w.WorkingPatternId == patternId) ?? patterns.FirstOrDefault(w => w.IsDefault);
        var bank = (await db.BankHolidays.AsNoTracking().Where(b => b.HolidayDate >= first && b.HolidayDate < end).Select(b => b.HolidayDate).ToListAsync()).Select(d => d.Date).ToHashSet();
        var off = await db.HolidayRequests.AsNoTracking()
            .Where(h => h.UserId == userId && h.Status == "Booked" && !h.IsHalfDay && h.StartDate < end && h.EndDate >= first).ToListAsync();
        return Enumerable.Range(0, (end - first).Days).Select(i => first.AddDays(i))
            .Where(d => WorksOn(pattern, d.DayOfWeek) && !bank.Contains(d) && !off.Any(h => h.StartDate.Date <= d && h.EndDate.Date >= d)).ToList();
    }

    // The day a block is on, or a non-working day
    public static async Task<PlannerDay> DayOf(AppDbContext db, IConfiguration config, int userId, DateTime date) =>
        (await Week(db, config, userId, date)).FirstOrDefault(d => d.Date == date.Date)
        ?? new PlannerDay(date.Date, TimeSpan.Zero, TimeSpan.Zero, TimeSpan.Zero, TimeSpan.Zero, false, 0, new List<PlannerOff>());

    // What's already on a day for the person: their other blocks (planned or logged) and their meetings
    static async Task<List<(DateTime Start, DateTime End)>> Others(AppDbContext db, int userId, DateTime date, int? except) =>
        (await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == userId && b.Start >= date.Date && b.Start < date.Date.AddDays(1) && b.Id != (except ?? 0) && b.Status != PlannerCodes.Returned)
            .Select(b => new { b.Start, b.End }).ToListAsync())
        .Select(b => (b.Start, b.End))
        .Concat(await Busy(db, userId, date.Date, date.Date.AddDays(1)))
        .ToList();

    // Meetings and blocked-out time between two times
    static async Task<List<(DateTime Start, DateTime End)>> Busy(AppDbContext db, int userId, DateTime from, DateTime to) =>
        (await db.CalendarBusy.AsNoTracking().Where(b => b.UserId == userId && b.Start >= from && b.Start < to)
            .Select(b => new { b.Start, b.End }).ToListAsync())
        .Select(b => (b.Start, b.End)).ToList();

    // Hours each task already has time for: its planned blocks from now on (a block under way counts
    // what's left of it) and the meetings allocated to it that aren't logged yet
    public static async Task<Dictionary<int, decimal>> FuturePlanned(AppDbContext db, List<int> taskIds, DateTime now)
    {
        var planned = (await db.TaskSchedules.AsNoTracking()
                .Where(b => taskIds.Contains(b.TaskId) && b.Status == PlannerCodes.Planned && b.End > now)
                .Select(b => new { b.TaskId, b.Start, b.End }).ToListAsync())
            .GroupBy(b => b.TaskId)
            .ToDictionary(g => g.Key, g => g.Sum(b => PlannerRules.Hours(b.Start > now ? b.Start : now, b.End)));
        foreach (var (taskId, hours) in await MeetingHours(db, taskIds, now))
            planned[taskId] = planned.GetValueOrDefault(taskId) + hours;
        return planned;
    }

    // Meetings allocated to each task and not logged yet. All of a meeting counts, even once it has
    // started or passed, as the task's hours left only go down when the time is logged; one that
    // passed more than four weeks ago without being logged stops counting.
    public static async Task<Dictionary<int, decimal>> MeetingHours(AppDbContext db, List<int> taskIds, DateTime now)
    {
        var from = now.Date.AddDays(-CatchUpDays);
        return (await db.CalendarBusy.AsNoTracking()
                .Where(b => b.TaskId != null && taskIds.Contains(b.TaskId.Value) && b.TimesheetEntryId == null && b.Start >= from)
                .Select(b => new { TaskId = b.TaskId!.Value, b.Start, b.End }).ToListAsync())
            .GroupBy(b => b.TaskId)
            .ToDictionary(g => g.Key, g => g.Sum(b => PlannerRules.Hours(b.Start, b.End)));
    }

    // Marking a task done frees its blocks that haven't started. The caller saves.
    public static List<TaskSchedule> FreeFuture(AppDbContext db, int taskId)
    {
        var now = DateTime.Now;
        var freed = db.TaskSchedules.Where(b => b.TaskId == taskId && b.Status == PlannerCodes.Planned && b.Start >= now).ToList();
        db.TaskSchedules.RemoveRange(freed);
        return freed;
    }

    public const int CatchUpDays = 28;

    // Missed blocks: ended, never logged or returned, and the task isn't finished. Derived when read;
    // stored only once the person answers (Logged or Returned). Last four weeks only.
    public static async Task<List<(TaskSchedule Block, TaskItem Task, TaskView View)>> Missed(AppDbContext db, int me, bool manager, DateTime now)
    {
        var blocks = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == me && (b.Status == PlannerCodes.Missed || (b.Status == PlannerCodes.Planned && b.End <= now)) && b.Start >= now.Date.AddDays(-CatchUpDays))
            .OrderBy(b => b.Start).ToListAsync();
        var ids = blocks.Select(b => b.TaskId).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => ids.Contains(t.Id) && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled).ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, manager)).ToDictionary(v => v.Id);
        return blocks.Where(b => views.ContainsKey(b.TaskId)).Select(b => (b, tasks.First(t => t.Id == b.TaskId), views[b.TaskId])).ToList();
    }

    static async Task<object> CatchUp(AppDbContext db, int me, bool manager, DateTime now) =>
        (await Missed(db, me, manager, now)).Select(m => new
        {
            m.Block.Id, m.Block.TaskId, title = m.Task.Title, forName = m.View.ProjectName ?? m.View.DepartmentName ?? m.View.WorkType,
            start = Local(m.Block.Start), end = Local(m.Block.End), hours = PlannerRules.Hours(m.Block.Start, m.Block.End),
            estHours = m.Task.EstHours, remainingHours = m.View.RemainingHours, taskLoggedHours = m.View.LoggedHours,
            needsWorkType = m.Task.ProjectId == null && m.Task.DepartmentId == null && m.Task.WorkType == null
        }).ToList();

    // Plan my week: a proposal from the next half hour (or the week's Monday, for a later week),
    // around blocks already there. mode "replan" also moves the blocks Plan my week made before
    // (unpinned, not started); blocks placed by hand are never moved. Nothing is saved.
    public static async Task<object> Propose(AppDbContext db, IConfiguration config, int me, bool manager, DateTime monday, bool replan)
    {
        var p = await ProposeData(db, config, me, manager, monday, replan);
        return new
        {
            start = Ymd(p.Monday), from = Local(p.From), replan,
            blocks = p.Blocks.Select(b => new { b.TaskId, b.Title, b.ForName, start = Local(b.Start), end = Local(b.End), hours = PlannerRules.Hours(b.Start, b.End), b.AfterDue }),
            removeIds = p.RemoveIds,
            hours = p.Blocks.Sum(b => PlannerRules.Hours(b.Start, b.End)),
            shortfalls = p.Shortfalls,
            unplaced = p.Unplaced.Select(u => new { u.TaskId, u.Title, u.Hours }),
            noEstimate = p.NoEstimate, noDueDate = p.NoDueDate
        };
    }

    public record ProposedBlock(int TaskId, string Title, string? ForName, DateTime Start, DateTime End, bool AfterDue);
    public record Proposal(DateTime Monday, DateTime From, List<ProposedBlock> Blocks, List<int> RemoveIds, List<string> Shortfalls, List<PlanUnplaced> Unplaced, int NoEstimate, int NoDueDate);

    public static async Task<Proposal> ProposeData(AppDbContext db, IConfiguration config, int me, bool manager, DateTime monday, bool replan)
    {
        monday = PlannerRules.Monday(monday);
        var now = DateTime.Now;
        var from = monday > now ? monday : now;
        var days = await Week(db, config, me, monday);
        // Contractors on site (HS App) up to date first; blocks they displace are planned again below
        await SyncContractors(db, config, me, now);
        var existing = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == me && b.Start >= monday && b.Start < monday.AddDays(7) && b.Status != PlannerCodes.Returned && b.Status != PlannerCodes.Missed).ToListAsync();
        var remove = replan ? existing.Where(b => !b.Pinned && b.Status == PlannerCodes.Planned && b.Start >= PlannerRules.CeilSlot(now)).ToList() : new();
        var taken = existing.Except(remove).Select(b => (b.Start, b.End)).Concat(await Busy(db, me, monday, monday.AddDays(7))).ToList();

        // A task with others is someone else's work: it's chased from My Work, never planned
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled && t.Status != TaskCodes.WithOthers).ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, manager)).ToDictionary(v => v.Id);
        var planned = await FuturePlanned(db, tasks.Select(t => t.Id).ToList(), now);
        foreach (var b in remove) planned[b.TaskId] = planned.GetValueOrDefault(b.TaskId) - PlannerRules.Hours(b.Start, b.End);
        // Only tasks with a due date are planned for you, between their start and due dates: work with no
        // due date is dragged in by hand when you want it, so it never fills the week ahead of real deadlines
        var wanted = tasks.Where(t => views[t.Id].RemainingHours != null && t.DueDate != null)
            .Select(t => new PlanTask(t.Id, t.Title, t.DueDate, PlannerRules.ToPlan(views[t.Id].RemainingHours, planned.GetValueOrDefault(t.Id)), t.StartDate, t.Source == BudgetRules.Source))
            .Where(p => p.Hours > 0).ToList();
        var noEstimate = tasks.Count(t => views[t.Id].RemainingHours == null && planned.GetValueOrDefault(t.Id) <= 0);
        var noDueDate = tasks.Count(t => views[t.Id].RemainingHours != null && t.DueDate == null
            && PlannerRules.ToPlan(views[t.Id].RemainingHours, planned.GetValueOrDefault(t.Id)) > 0);

        var plan = PlannerRules.PlanWeek(wanted, days, taken, from);
        var titles = tasks.ToDictionary(t => t.Id, t => t.Title);
        string? For(int id) => views[id].ProjectName ?? views[id].DepartmentName ?? views[id].WorkType;
        return new Proposal(monday, PlannerRules.CeilSlot(from),
            plan.Blocks.Select(b => new ProposedBlock(b.TaskId, titles[b.TaskId], For(b.TaskId), b.Start, b.End,
                tasks.First(t => t.Id == b.TaskId).DueDate is { } due && b.Start.Date > due.Date)).ToList(),
            remove.Select(b => b.Id).ToList(), plan.Shortfalls.Select(PlannerRules.ShortfallText).ToList(), plan.Unplaced, noEstimate, noDueDate);
    }

    // readOnly: a manager looking at someone else's week (from the Team Overview); personName says whose
    public static async Task<object> WeekView(AppDbContext db, IConfiguration config, int me, bool manager, DateTime monday, bool readOnly = false, string? personName = null, List<string>? notes = null)
    {
        monday = PlannerRules.Monday(monday);
        var now = DateTime.Now;
        var days = await Week(db, config, me, monday);
        var busy = await db.CalendarBusy.AsNoTracking().Where(b => b.UserId == me && b.Start >= monday && b.Start < monday.AddDays(7)).OrderBy(b => b.Start).ToListAsync();
        // Meetings allocated ahead and now passed, not logged yet (any week, the last four): "log them"
        var toLog = readOnly ? new List<CalendarBusy>() : await db.CalendarBusy.AsNoTracking()
            .Where(b => b.UserId == me && b.TimesheetEntryId == null && b.End <= now && b.Start >= now.Date.AddDays(-CatchUpDays)
                        && (b.TaskId != null || b.ProjectId != null || b.DepartmentId != null || b.WorkType != null))
            .OrderBy(b => b.Start).ToListAsync();
        var busyTaskIds = busy.Concat(toLog).Where(b => b.TaskId != null).Select(b => b.TaskId!.Value).Distinct().ToList();
        var busyTasks = await db.Tasks.AsNoTracking().Where(t => busyTaskIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.Title);
        busy = busy.Concat(toLog).DistinctBy(b => b.Id).ToList();
        // What meetings go to (allocated ahead) or went to (logged)
        var busyProjectIds = busy.Where(b => b.ProjectId != null).Select(b => b.ProjectId!.Value).Distinct().ToList();
        var busyProjects = await db.Projects.AsNoTracking().Where(p => busyProjectIds.Contains(p.ProjectId)).ToDictionaryAsync(p => p.ProjectId, p => p.ProjectName);
        var busyDeptIds = busy.Where(b => b.DepartmentId != null).Select(b => b.DepartmentId!.Value).Distinct().ToList();
        var busyDepts = await db.Departments.AsNoTracking().Where(d => busyDeptIds.Contains(d.DepartmentId)).ToDictionaryAsync(d => d.DepartmentId, d => d.DepartmentName);
        var blocks = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == me && b.Start >= monday && b.Start < monday.AddDays(7) && b.Status != PlannerCodes.Returned)
            .OrderBy(b => b.Start).ToListAsync();

        // Open tasks for the tray, and the tasks behind the week's blocks
        var blockTaskIds = blocks.Select(b => b.TaskId).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => !t.IsDraft && (blockTaskIds.Contains(t.Id) ||
                        (t.AssigneeId == me && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)))
            .ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, manager)).ToDictionary(v => v.Id);
        var planned = await FuturePlanned(db, tasks.Select(t => t.Id).ToList(), now);
        var inMeetings = await MeetingHours(db, tasks.Select(t => t.Id).ToList(), now);
        // Phase dates are guide rails: a block outside its task's phase gets a warning
        var phaseIds = tasks.Where(t => t.PhaseId != null).Select(t => t.PhaseId!.Value).Distinct().ToList();
        var phases = await db.ProjectPhases.AsNoTracking().Where(p => phaseIds.Contains(p.ProjectPhaseId)).ToDictionaryAsync(p => p.ProjectPhaseId);

        // Every block of those tasks, in any week: "part 2 of 3", and what's done, missed and still to come
        var taskIds = tasks.Select(t => t.Id).ToList();
        var allBlocks = (await db.TaskSchedules.AsNoTracking()
                .Where(b => taskIds.Contains(b.TaskId) && b.Status != PlannerCodes.Returned).OrderBy(b => b.Start).ToListAsync())
            .GroupBy(b => b.TaskId).ToDictionary(g => g.Key, g => g.ToList());

        string? For(TaskView v) => v.ProjectName ?? (v.DepartmentName != null ? $"Dept: {v.DepartmentName}" : v.WorkType);
        // allocatedTo / loggedTo: what the meeting goes to, before and after its time is logged
        object BusyItem(CalendarBusy b)
        {
            var to = b.TaskId != null ? busyTasks.GetValueOrDefault(b.TaskId.Value) ?? "a task"
                : b.ProjectId != null ? busyProjects.GetValueOrDefault(b.ProjectId.Value)
                : b.DepartmentId != null ? $"Dept: {busyDepts.GetValueOrDefault(b.DepartmentId.Value)}" : b.WorkType;
            var logged = b.TimesheetEntryId != null || b.LoggedHours != null;
            return new
            {
                b.Id, start = Local(b.Start), end = Local(b.End), b.Label, b.Source, b.LoggedHours,
                b.TaskId, b.ProjectId, b.DepartmentId, b.WorkType, hours = PlannerRules.Hours(b.Start, b.End),
                loggedTo = logged ? to : null,
                allocatedTo = !logged ? to : null
            };
        }
        var tray = tasks.Where(t => t.AssigneeId == me && TaskCodes.IsOpen(t.Status) && t.Status != TaskCodes.WithOthers)
            .Select(t =>
            {
                var v = views[t.Id];
                var p = planned.GetValueOrDefault(t.Id);
                decimal? toPlan = v.RemainingHours != null ? PlannerRules.ToPlan(v.RemainingHours, p) : p > 0 ? 0 : null;
                return new { t, v, p, toPlan };
            })
            .Where(x => x.toPlan == null || x.toPlan > 0)
            .OrderBy(x => x.t.DueDate ?? DateTime.MaxValue).ThenBy(x => x.t.Id)
            .Select(x => new
            {
                taskId = x.t.Id, title = x.t.Title, x.t.ProjectId, forName = For(x.v), status = x.t.Status,
                startDate = x.t.StartDate != null ? Ymd(x.t.StartDate.Value) : null,
                dueDate = x.t.DueDate != null ? Ymd(x.t.DueDate.Value) : null, overdue = x.v.Overdue,
                estHours = x.t.EstHours, remainingHours = x.v.RemainingHours, loggedHours = x.v.LoggedHours, plannedHours = x.p, toPlan = x.toPlan,
                meetingHours = inMeetings.GetValueOrDefault(x.t.Id),
                defaultHours = PlannerRules.DefaultLength(x.toPlan)
            }).ToList();

        return new
        {
            start = Ymd(monday), now = Local(now), readOnly, personName, reflow = notes ?? new List<string>(),
            // Project budget hours + other planned work + meetings against the hours free (null: nothing asked)
            capacity = (await BudgetOps.Capacity(db, config, new[] { me }, monday, 1, DateTime.Today)).FirstOrDefault(),
            taskBlocks = allBlocks.ToDictionary(g => g.Key.ToString(), g => g.Value.Select(b => BlockSummary(b, now))),
            catchUp = await CatchUp(db, me, manager, now),
            busy = busy.Where(b => b.Start >= monday && b.Start < monday.AddDays(7)).Select(BusyItem),
            meetingsToLog = toLog.Select(BusyItem),
            // Open tasks a meeting can be allocated to
            meetingTasks = tasks.Where(t => t.AssigneeId == me && TaskCodes.IsOpen(t.Status))
                .OrderBy(t => t.DueDate ?? DateTime.MaxValue).ThenBy(t => t.Id)
                .Select(t => new
                {
                    taskId = t.Id, title = t.Title, forName = For(views[t.Id]), remainingHours = views[t.Id].RemainingHours,
                    needsWorkType = t.ProjectId == null && t.DepartmentId == null && t.WorkType == null
                }),
            dayStart = days.FirstOrDefault()?.DayStart.ToString(@"hh\:mm") ?? "08:00",
            dayEnd = days.FirstOrDefault()?.DayEnd.ToString(@"hh\:mm") ?? "16:30",
            days = days.Select(d =>
            {
                var plannedHours = blocks.Where(b => b.Start.Date == d.Date && b.Status != PlannerCodes.Missed).Sum(b => PlannerRules.Hours(b.Start, b.End));
                var busyHours = busy.Where(b => b.Start.Date == d.Date).Sum(b => PlannerRules.Hours(b.Start, b.End));
                return new
                {
                    date = Ymd(d.Date), working = d.Working, availableHours = d.AvailableHours, plannedHours, busyHours,
                    off = d.Off.Select(o => new { start = Local(o.Start), end = Local(o.End), o.Label, o.Kind }),
                    dueCount = tasks.Count(t => t.AssigneeId == me && TaskCodes.IsOpen(t.Status) && t.DueDate?.Date == d.Date)
                };
            }),
            blocks = blocks.Where(b => views.ContainsKey(b.TaskId)).Select(b =>
            {
                var v = views[b.TaskId];
                var t = tasks.First(x => x.Id == b.TaskId);
                var parts = allBlocks.GetValueOrDefault(b.TaskId) ?? new List<TaskSchedule>();
                return new
                {
                    part = parts.FindIndex(x => x.Id == b.Id) + 1, parts = parts.Count,
                    b.Id, b.TaskId, title = t.Title, t.ProjectId, forName = For(v), start = Local(b.Start), end = Local(b.End),
                    hours = PlannerRules.Hours(b.Start, b.End), b.Status, b.Pinned, b.LoggedHours, taskStatus = t.Status,
                    dueDate = t.DueDate != null ? Ymd(t.DueDate.Value) : null,
                    afterDue = t.DueDate != null && b.Start.Date > t.DueDate.Value.Date,
                    startDate = t.StartDate != null ? Ymd(t.StartDate.Value) : null,
                    beforeStart = t.StartDate != null && b.Start.Date < t.StartDate.Value.Date,
                    past = b.End <= now, estHours = t.EstHours, remainingHours = v.RemainingHours, taskLoggedHours = v.LoggedHours,
                    phaseName = t.PhaseId != null && phases.TryGetValue(t.PhaseId.Value, out var ph) ? ph.PhaseName : null,
                    outsidePhase = t.PhaseId != null && phases.TryGetValue(t.PhaseId.Value, out var ph2) && (b.Start.Date < ph2.StartDate.Date || b.Start.Date > ph2.EndDate.Date)
                };
            }),
            tray
        };
    }

    public static void MapPlanner(this WebApplication app)
    {
        var planner = app.MapGroup("/api/planner").RequireAuthorization().RequireFeature(FeatureKeys.MyTasks).RequireFeature(FeatureKeys.Planner);
        static IResult Bad(string message) => Results.BadRequest(new { success = false, message });
        static IResult NotFound() => Results.NotFound(new { success = false, message = "That block wasn't found." });
        static string When(TaskSchedule b) => $"{b.Start.ToString("ddd d MMM HH:mm", Uk)}–{b.End:HH:mm}";

        // userId: managers can look at someone else's week, read-only
        planner.MapGet("/week", async (string? start, int? userId, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var monday = DateTime.TryParseExact(start, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var s) ? s : DateTime.Today;
            var me = FeatureAuth.UserId(user)!.Value;
            if (userId != null && userId != me)
            {
                if (!FeatureAuth.IsManagerOrAdmin(user)) return Results.Json(new { success = false, message = "Only managers can see someone else's week." }, statusCode: 403);
                var name = await db.Users.AsNoTracking().Where(u => u.UserId == userId).Select(u => u.FullName).FirstOrDefaultAsync();
                if (name == null) return Results.NotFound(new { success = false, message = "That person wasn't found." });
                return Results.Ok(await WeekView(db, config, userId.Value, false, monday, readOnly: true, personName: name));
            }
            // Reading your own week puts the plan right first: missed work moves forward, spare blocks come out
            List<string> notes;
            using (await Lock(me)) notes = await Reflow(db, config, me, DateTime.Now);
            return Results.Ok(await WeekView(db, config, me, FeatureAuth.IsManagerOrAdmin(user), monday, notes: notes));
        });

        // Plan a task: drop it on a slot. With no end it gets its default length, cut short at
        // whatever's next (lunch, time off, another block, the end of the day).
        planner.MapPost("/blocks", async (PlannerBlockRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            if (r.TaskId == null || r.Start == null) return Bad("Pick a task and a time.");
            var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == r.TaskId);
            if (task == null || task.IsDraft) return Bad("Task not found.");
            if (task.AssigneeId != me) return Bad("You can only plan your own tasks.");
            if (!TaskCodes.IsOpen(task.Status)) return Bad("That task is closed.");

            var start = r.Start.Value;
            var day = await DayOf(db, config, me, start);
            var others = await Others(db, me, start, null);
            var end = r.End;
            if (end == null)
            {
                var view = (await TaskEndpoints.Views(db, new List<TaskItem> { task }, me, false))[0];
                var p = (await FuturePlanned(db, new List<int> { task.Id }, DateTime.Now)).GetValueOrDefault(task.Id);
                decimal? toPlan = view.RemainingHours != null ? PlannerRules.ToPlan(view.RemainingHours, p) : null;
                end = PlannerRules.FitEnd(start, PlannerRules.DefaultLength(toPlan), day, others);
                // Dropped on another block: it takes its default length there and the others move later
                end ??= start.AddMinutes((double)(PlannerRules.DefaultLength(toPlan) * 60)) is var e && e <= day.Closes ? e : day.Closes;
            }
            var now = DateTime.Now;
            RoomResult room;
            TaskSchedule block;
            using (await Lock(me))
            {
                room = await MakeRoom(db, config, me, null, start, end.Value, now, startChanged: true);
                if (room.Error != null) return Bad(room.Error);
                block = new TaskSchedule { TaskId = task.Id, UserId = me, Start = start, End = end.Value, Pinned = r.Pinned ?? true };
                db.TaskSchedules.Add(block);
                await db.SaveChangesAsync();
                var moved = await PlaceForward(db, config, me, now, room.Overflow);
                return Results.Ok(new { success = true, message = $"Planned {When(block)}." + PushedText(room, moved), id = block.Id, pushed = room.Pushed });
            }
        });

        // Move (new start and end) or resize (new end)
        planner.MapPatch("/blocks/{id:int}", async (int id, PlannerBlockRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var (error, message, undo) = await MoveBlock(db, config, FeatureAuth.UserId(user)!.Value, id, r.Start, r.End);
            return error != null ? Bad(error) : Results.Ok(new { success = true, message, undo });
        });

        // Unplan a block (the task stays as it is)
        planner.MapDelete("/blocks/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
            if (block == null) return NotFound();
            if (block.Status == PlannerCodes.Logged) return Bad("Time is logged against that block, so it stays.");
            db.TaskSchedules.Remove(block);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Unplanned.", removed = new { block.TaskId, start = Local(block.Start), end = Local(block.End) } });
        });


        // "Log this time": the block's hours (editable) onto the timesheet for its day, then how much is left
        planner.MapPost("/blocks/{id:int}/log", async (int id, TaskLogTimeRequest r, ClaimsPrincipal user, AppDbContext db,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
            if (block == null) return NotFound();
            if (block.Status == PlannerCodes.Logged) return Bad("That block's time is already logged.");
            var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == block.TaskId);
            if (task == null || task.IsDraft) return Bad("Task not found.");
            var hours = r.Hours > 0 ? r.Hours : PlannerRules.Hours(block.Start, block.End);
            // Finished, or a day still to come: the work was done today, so the hours go on today and
            // the block moves to the same time today (planned Friday, done Monday → logged Monday)
            var today = DateTime.Today;
            var date = r.Finished || block.Start.Date > today ? today : block.Start.Date;
            var shift = date - block.Start.Date;
            block.Start += shift;
            block.End += shift;
            // Logged before the hours go in, so finishing the task frees its later blocks but not this one
            block.Status = PlannerCodes.Logged;
            block.LoggedHours = hours;
            block.UpdatedAt = DateTime.UtcNow;
            var result = await TaskOps.LogTime(db, allocated, task, me, hours, date, r.WorkType, r.Notes, r.RemainingHours, r.Finished);
            if (result.Error != null) return Bad(result.Error);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = result.Message, remainingHours = result.RemainingHours });
        });
    }
}
