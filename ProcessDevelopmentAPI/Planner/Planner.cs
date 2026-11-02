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
        });
    }
}

public static class PlannerOps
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

    // The day a block is on, or a non-working day
    static async Task<PlannerDay> DayOf(AppDbContext db, IConfiguration config, int userId, DateTime date) =>
        (await Week(db, config, userId, date)).FirstOrDefault(d => d.Date == date.Date)
        ?? new PlannerDay(date.Date, TimeSpan.Zero, TimeSpan.Zero, TimeSpan.Zero, TimeSpan.Zero, false, 0, new List<PlannerOff>());

    // The person's other blocks on a day (planned or logged)
    static async Task<List<(DateTime Start, DateTime End)>> Others(AppDbContext db, int userId, DateTime date, int? except) =>
        (await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == userId && b.Start >= date.Date && b.Start < date.Date.AddDays(1) && b.Id != (except ?? 0) && b.Status != PlannerCodes.Returned)
            .Select(b => new { b.Start, b.End }).ToListAsync())
        .Select(b => (b.Start, b.End)).ToList();

    // Hours in each task's planned blocks from now on (a block under way counts what's left of it)
    public static async Task<Dictionary<int, decimal>> FuturePlanned(AppDbContext db, List<int> taskIds, DateTime now) =>
        (await db.TaskSchedules.AsNoTracking()
            .Where(b => taskIds.Contains(b.TaskId) && b.Status == PlannerCodes.Planned && b.End > now)
            .Select(b => new { b.TaskId, b.Start, b.End }).ToListAsync())
        .GroupBy(b => b.TaskId)
        .ToDictionary(g => g.Key, g => g.Sum(b => PlannerRules.Hours(b.Start > now ? b.Start : now, b.End)));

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
            .Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && b.End <= now && b.Start >= now.Date.AddDays(-CatchUpDays))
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
        monday = PlannerRules.Monday(monday);
        var now = DateTime.Now;
        var from = monday > now ? monday : now;
        var days = await Week(db, config, me, monday);
        var existing = await db.TaskSchedules.AsNoTracking()
            .Where(b => b.UserId == me && b.Start >= monday && b.Start < monday.AddDays(7) && b.Status != PlannerCodes.Returned).ToListAsync();
        var remove = replan ? existing.Where(b => !b.Pinned && b.Status == PlannerCodes.Planned && b.Start >= PlannerRules.CeilSlot(now)).ToList() : new();
        var taken = existing.Except(remove).Select(b => (b.Start, b.End)).ToList();

        var tasks = await db.Tasks.AsNoTracking()
            .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled).ToListAsync();
        var views = (await TaskEndpoints.Views(db, tasks, me, manager)).ToDictionary(v => v.Id);
        var planned = await FuturePlanned(db, tasks.Select(t => t.Id).ToList(), now);
        foreach (var b in remove) planned[b.TaskId] = planned.GetValueOrDefault(b.TaskId) - PlannerRules.Hours(b.Start, b.End);
        var wanted = tasks.Where(t => views[t.Id].RemainingHours != null)
            .Select(t => new PlanTask(t.Id, t.Title, t.DueDate, PlannerRules.ToPlan(views[t.Id].RemainingHours, planned.GetValueOrDefault(t.Id))))
            .Where(p => p.Hours > 0).ToList();
        var noEstimate = tasks.Count(t => views[t.Id].RemainingHours == null && planned.GetValueOrDefault(t.Id) <= 0);

        var plan = PlannerRules.PlanWeek(wanted, days, taken, from);
        var titles = tasks.ToDictionary(t => t.Id, t => t.Title);
        string? For(int id) => views[id].ProjectName ?? views[id].DepartmentName ?? views[id].WorkType;
        return new
        {
            start = Ymd(monday), from = Local(PlannerRules.CeilSlot(from)), replan,
            blocks = plan.Blocks.Select(b => new { b.TaskId, title = titles[b.TaskId], forName = For(b.TaskId), start = Local(b.Start), end = Local(b.End),
                hours = PlannerRules.Hours(b.Start, b.End), afterDue = tasks.First(t => t.Id == b.TaskId).DueDate is { } due && b.Start.Date > due.Date }),
            removeIds = remove.Select(b => b.Id),
            hours = plan.Blocks.Sum(b => PlannerRules.Hours(b.Start, b.End)),
            shortfalls = plan.Shortfalls.Select(PlannerRules.ShortfallText),
            unplaced = plan.Unplaced.Select(u => new { u.TaskId, u.Title, u.Hours }),
            noEstimate
        };
    }

    public static async Task<object> WeekView(AppDbContext db, IConfiguration config, int me, bool manager, DateTime monday)
    {
        monday = PlannerRules.Monday(monday);
        var now = DateTime.Now;
        var days = await Week(db, config, me, monday);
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

        string? For(TaskView v) => v.ProjectName ?? (v.DepartmentName != null ? $"Dept: {v.DepartmentName}" : v.WorkType);
        var tray = tasks.Where(t => t.AssigneeId == me && TaskCodes.IsOpen(t.Status))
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
                dueDate = x.t.DueDate != null ? Ymd(x.t.DueDate.Value) : null, overdue = x.v.Overdue,
                estHours = x.t.EstHours, remainingHours = x.v.RemainingHours, plannedHours = x.p, toPlan = x.toPlan,
                defaultHours = PlannerRules.DefaultLength(x.toPlan)
            }).ToList();

        return new
        {
            start = Ymd(monday), now = Local(now),
            catchUp = await CatchUp(db, me, manager, now),
            dayStart = days.FirstOrDefault()?.DayStart.ToString(@"hh\:mm") ?? "08:00",
            dayEnd = days.FirstOrDefault()?.DayEnd.ToString(@"hh\:mm") ?? "16:30",
            days = days.Select(d =>
            {
                var plannedHours = blocks.Where(b => b.Start.Date == d.Date).Sum(b => PlannerRules.Hours(b.Start, b.End));
                return new
                {
                    date = Ymd(d.Date), working = d.Working, availableHours = d.AvailableHours, plannedHours,
                    off = d.Off.Select(o => new { start = Local(o.Start), end = Local(o.End), o.Label, o.Kind }),
                    dueCount = tasks.Count(t => t.AssigneeId == me && TaskCodes.IsOpen(t.Status) && t.DueDate?.Date == d.Date)
                };
            }),
            blocks = blocks.Where(b => views.ContainsKey(b.TaskId)).Select(b =>
            {
                var v = views[b.TaskId];
                var t = tasks.First(x => x.Id == b.TaskId);
                return new
                {
                    b.Id, b.TaskId, title = t.Title, t.ProjectId, forName = For(v), start = Local(b.Start), end = Local(b.End),
                    hours = PlannerRules.Hours(b.Start, b.End), b.Status, b.Pinned, b.LoggedHours, taskStatus = t.Status,
                    dueDate = t.DueDate != null ? Ymd(t.DueDate.Value) : null,
                    afterDue = t.DueDate != null && b.Start.Date > t.DueDate.Value.Date,
                    past = b.End <= now, estHours = t.EstHours, remainingHours = v.RemainingHours, taskLoggedHours = v.LoggedHours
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

        planner.MapGet("/week", async (string? start, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var monday = DateTime.TryParseExact(start, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var s) ? s : DateTime.Today;
            return Results.Ok(await WeekView(db, config, FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user), monday));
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
                if (end == null) return Bad(PlannerRules.CheckBlock(start, start.AddMinutes(PlannerRules.SlotMinutes), day, others, DateTime.Now) ?? "There's no room at that time.");
            }
            var error = PlannerRules.CheckBlock(start, end.Value, day, others, DateTime.Now);
            if (error != null) return Bad(error);

            var block = new TaskSchedule { TaskId = task.Id, UserId = me, Start = start, End = end.Value, Pinned = r.Pinned ?? true };
            db.TaskSchedules.Add(block);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"Planned {When(block)}.", id = block.Id });
        });

        // Move (new start and end) or resize (new end)
        planner.MapPatch("/blocks/{id:int}", async (int id, PlannerBlockRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
            if (block == null) return NotFound();
            if (block.Status != PlannerCodes.Planned) return Bad("Time is logged against that block, so it stays where it is.");
            var start = r.Start ?? block.Start;
            var end = r.End ?? start + (block.End - block.Start);
            var error = PlannerRules.CheckBlock(start, end, await DayOf(db, config, me, start), await Others(db, me, start, block.Id),
                DateTime.Now, startChanged: start != block.Start);
            if (error != null) return Bad(error);
            var resized = start == block.Start;
            block.Start = start;
            block.End = end;
            block.Sequence++;
            block.Pinned = true;
            block.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = resized ? $"Now {When(block)}." : $"Moved to {When(block)}." });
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

        // ── Missed blocks ────────────────────────────────────────────────────
        planner.MapPost("/blocks/{id:int}/resolve", async (int id, PlannerResolveRequest r, ClaimsPrincipal user, AppDbContext db,
            [Microsoft.AspNetCore.Mvc.FromServices] AllocatedHoursForWeek allocated) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var block = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id && b.UserId == me);
            if (block == null) return NotFound();
            if (block.Status != PlannerCodes.Planned) return Bad("That block is already answered.");
            if (block.End > DateTime.Now) return Bad("That block hasn't finished yet.");
            var task = await db.Tasks.FirstOrDefaultAsync(t => t.Id == block.TaskId);
            if (task == null || task.IsDraft) return Bad("Task not found.");
            var outcome = (r.Outcome ?? "").Trim().ToLowerInvariant();
            if (outcome is not ("did" or "partly" or "didnt" or "taskdone")) return Bad("Answer did, partly, didn't or task done.");

            var hours = r.Hours ?? (outcome == "did" ? PlannerRules.Hours(block.Start, block.End) : 0);
            string message;
            if (outcome == "didnt" || (outcome == "taskdone" && hours <= 0))
            {
                if (outcome == "taskdone")
                {
                    var (error, done) = await TaskOps.SetStatus(db, task, me, TaskCodes.Done, null, null);
                    if (error != null) return Bad(error);
                    message = done;
                }
                else message = "Its time is back on your list to plan.";
                block.Status = PlannerCodes.Returned;
            }
            else
            {
                if (outcome == "partly" && hours <= 0) return Bad("Say how many hours you did.");
                var result = await TaskOps.LogTime(db, allocated, task, me, hours, block.Start.Date, r.WorkType, null,
                    outcome == "partly" ? r.RemainingHours : null, outcome == "taskdone");
                if (result.Error != null) return Bad(result.Error);
                block = await db.TaskSchedules.FirstAsync(b => b.Id == id);
                block.Status = PlannerCodes.Logged;
                block.LoggedHours = hours;
                message = result.Message;
            }
            block.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message });
        });

        // ── Plan my week ─────────────────────────────────────────────────────
        // A proposal only; Accept saves it
        planner.MapPost("/plan", async (PlannerPlanRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
            Results.Ok(await Propose(db, config, FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user),
                r.Start ?? DateTime.Today, string.Equals(r.Mode, "replan", StringComparison.OrdinalIgnoreCase))));

        planner.MapPost("/plan/accept", async (PlannerAcceptRequest r, ClaimsPrincipal user, AppDbContext db, IConfiguration config) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var now = DateTime.Now;
            if (r.Blocks.Count == 0 && r.RemoveIds.Count == 0) return Bad("There's nothing in the plan.");
            const string Changed = "Your week changed since this plan was made. Run Plan my week again.";

            // Only Plan my week's own blocks that haven't started can be moved
            var remove = await db.TaskSchedules.Where(b => r.RemoveIds.Contains(b.Id) && b.UserId == me).ToListAsync();
            if (remove.Count != r.RemoveIds.Count || remove.Any(b => b.Pinned || b.Status != PlannerCodes.Planned || b.Start < now)) return Bad(Changed);
            var openTasks = (await db.Tasks.AsNoTracking()
                .Where(t => t.AssigneeId == me && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .Select(t => t.Id).ToListAsync()).ToHashSet();

            var added = new List<TaskSchedule>();
            var dayCache = new Dictionary<DateTime, PlannerDay>();
            foreach (var b in r.Blocks.OrderBy(b => b.Start))
            {
                if (b.TaskId == null || b.Start == null || b.End == null || !openTasks.Contains(b.TaskId.Value)) return Bad(Changed);
                var date = b.Start.Value.Date;
                if (!dayCache.TryGetValue(date, out var day)) dayCache[date] = day = await DayOf(db, config, me, date);
                var others = (await Others(db, me, date, null))
                    .Where(o => !remove.Any(x => x.Start == o.Start && x.End == o.End))
                    .Concat(added.Where(a => a.Start.Date == date).Select(a => (a.Start, a.End)));
                if (PlannerRules.CheckBlock(b.Start.Value, b.End.Value, day, others, now) != null) return Bad(Changed);
                added.Add(new TaskSchedule { TaskId = b.TaskId.Value, UserId = me, Start = b.Start.Value, End = b.End.Value, Pinned = false });
            }
            db.TaskSchedules.RemoveRange(remove);
            db.TaskSchedules.AddRange(added);
            await db.SaveChangesAsync();
            return Results.Ok(new
            {
                success = true,
                message = $"Planned {added.Count} block{(added.Count == 1 ? "" : "s")} ({added.Sum(a => PlannerRules.Hours(a.Start, a.End)):0.##}h)" +
                          (remove.Count > 0 ? $", replacing {remove.Count} from the last plan." : "."),
                ids = added.Select(a => a.Id), removed = remove.Select(x => new { x.TaskId, start = Local(x.Start), end = Local(x.End), pinned = false })
            });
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
            var result = await TaskOps.LogTime(db, allocated, task, me, hours, block.Start.Date, r.WorkType, r.Notes, r.RemainingHours, r.Finished);
            if (result.Error != null) return Bad(result.Error);
            // Finishing the task may have freed later blocks; this one stays, logged
            var logged = await db.TaskSchedules.FirstOrDefaultAsync(b => b.Id == id);
            if (logged != null)
            {
                logged.Status = PlannerCodes.Logged;
                logged.LoggedHours = hours;
                logged.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
            }
            return Results.Ok(new { success = true, message = result.Message, remainingHours = result.RemainingHours });
        });
    }
}
