using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNER — places jobs, re-slots them when absences leave a day short, flags
// missed jobs, and the nightly run that does all three. Runs one at a time (Gate), so the
// nightly run and a "Run planner" click can't both place the same job; the unique index on
// open plans backs that up in the database.
// ============================================================

public sealed class MntRunResult
{
    public int Created        { get; set; }
    public int AtRisk         { get; set; }
    public int AlreadyPlanned { get; set; }
    public int NotDue         { get; set; }
    public int NeedBaseline   { get; set; }
    public List<object> Unplanned { get; } = new();
    public List<object> Plans     { get; } = new();
}

// One job an absence affected, for the toast on the Labour page
public sealed record MntImpact(int PlanId, string Machine, string Task, string FromDate, string Action, string? ToDate, string Detail);

public static class MntPlanner
{
    static readonly SemaphoreSlim Gate = new(1, 1);

    // For endpoints that move plans, so they never interleave with a planner run
    public static async Task<T> Exclusive<T>(Func<Task<T>> work)
    {
        await Gate.WaitAsync();
        try { return await work(); }
        finally { Gate.Release(); }
    }

    // Every active machine gets a state row for every active task of its type
    public static async Task EnsureStates(AppDbContext db)
    {
        var machines = await db.MntMachines.Where(m => m.Active).Select(m => new { m.MachineId, m.MachineTypeId }).ToListAsync();
        var tasks    = await db.MntTasks.Where(t => t.Active).Select(t => new { t.TaskId, t.MachineTypeId }).ToListAsync();
        var existing = (await db.MntMachineTaskStates.Select(s => new { s.MachineId, s.TaskId }).ToListAsync())
            .Select(s => (s.MachineId, s.TaskId)).ToHashSet();

        var added = 0;
        foreach (var m in machines)
            foreach (var t in tasks.Where(t => t.MachineTypeId == m.MachineTypeId))
                if (existing.Add((m.MachineId, t.TaskId)))
                {
                    db.MntMachineTaskStates.Add(new MntMachineTaskState { MachineId = m.MachineId, TaskId = t.TaskId });
                    added++;
                }
        if (added == 0) return;
        try
        {
            await db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            // Another request added the same rows at the same moment; theirs will do
            db.ChangeTracker.Clear();
        }
    }

    static Task<MntWorld> LoadForPlanning(AppDbContext db, DateTime today, bool withHours) =>
        MntWorld.Load(db, today, withHours, today.AddDays(-7), today.AddDays(400));

    // ── Planner run ───────────────────────────────────────────────────────────
    // For each due machine × task with no open plan: the first day up to the due date that passes
    // the rules and has the labour; failing that the first such day after it, flagged AtRisk.
    // With a "do together" rule it first tries to join a stop already booked on the machine within
    // the window before its due date, and after booking brings the machine's other tasks due within
    // the window onto the same stop. Issued weeks are left alone (MntSlots.Find skips them).
    public static async Task<MntRunResult> Run(AppDbContext db, string by)
    {
        await Gate.WaitAsync();
        try
        {
            await EnsureStates(db);
            var today = DateTime.Today;
            var w = await LoadForPlanning(db, today, withHours: true);
            var result = new MntRunResult();

            var due = new List<(MntMachine M, MntTask T, MntDueInfo Due)>();
            foreach (var (m, t, s) in w.ActivePairs())
            {
                if (w.OpenPlan(m.MachineId, t.TaskId) != null) { result.AlreadyPlanned++; continue; }
                var info = MntDue.Compute(t, s, w.HoursFor(m.MachineId), today, w.Settings);
                if (!info.CanPlan) { result.NeedBaseline++; continue; }
                if (!info.Triggered) { result.NotDue++; continue; }
                due.Add((m, t, info));
            }

            var created = Decide(w, due, today, by, result);
            foreach (var (plan, _, _) in created) db.MntPlans.Add(plan);
            await db.SaveChangesAsync();

            // Reported issues the new jobs took on now point at them
            foreach (var (plan, _, _) in created.Where(c => c.Plan.Issues.Count > 0))
            {
                var ids = plan.Issues.Select(i => i.IssueId).ToList();
                await db.MntReportedIssues.Where(i => ids.Contains(i.IssueId) && i.Status == "Open")
                    .ExecuteUpdateAsync(s => s.SetProperty(i => i.PlanId, plan.PlanId));
            }

            foreach (var (plan, m, t) in created)
            {
                db.MntPlanChanges.Add(new MntPlanChange
                {
                    PlanId     = plan.PlanId,
                    ChangeType = plan.AtRisk ? "AtRisk" : "Created",
                    ToDate     = plan.PlannedDate,
                    Reason     = plan.AtRisk
                        ? $"No day before due {MntDates.Short(plan.DueDate!.Value)}" + (plan.BlockedReason != null ? $" ({plan.BlockedReason})" : "")
                        : null,
                    Status     = "Applied",
                    Source     = "Planner",
                    CreatedBy  = by
                });
                result.Plans.Add(new
                {
                    planId = plan.PlanId, machine = m.Code, task = t.Name,
                    plannedDate = MntDates.Ymd(plan.PlannedDate), dueDate = MntDates.Ymd(plan.DueDate!.Value),
                    plan.AtRisk, plan.BlockedReason
                });
            }
            await db.SaveChangesAsync();

            result.Created = created.Count;
            result.AtRisk  = created.Count(c => c.Plan.AtRisk);
            return result;
        }
        finally
        {
            Gate.Release();
        }
    }

    // The planner's decisions, in memory: a new plan for each due job (and any brought onto its stop),
    // added to w.Plans and w.Bookings as it goes so later jobs see them. Run saves them.
    public static List<(MntPlan Plan, MntMachine M, MntTask T)> Decide(MntWorld w,
        List<(MntMachine M, MntTask T, MntDueInfo Due)> due, DateTime today, string by, MntRunResult result)
    {
        var created = new List<(MntPlan Plan, MntMachine M, MntTask T)>();
        MntPlan Place(MntMachine m, MntTask t, MntDueInfo info, DateTime dueDate, DateTime date, string? extra, bool atRisk, string? note,
            List<MntReportedIssue>? issues = null)
        {
            var plan = new MntPlan
            {
                Issues        = issues ?? new(),
                MachineId     = m.MachineId,
                TaskId        = t.TaskId,
                PlannedDate   = date,
                ExtraDates    = extra,
                PlannedWeek   = MntDates.IsoWeek(date),
                DueDate       = dueDate,
                HoursAtPlan   = info.CurrentHours,
                Status        = "Planned",
                AtRisk        = atRisk,
                BlockedReason = note,
                CreatedBy     = by
            };
            w.Plans.Add(plan);
            w.Bookings.Add(plan);
            created.Add((plan, m, t));
            return plan;
        }

        foreach (var (m, t, info) in due.OrderBy(x => x.Due.DueDate ?? DateTime.MaxValue).ThenBy(x => x.M.Code))
        {
            if (w.OpenPlan(m.MachineId, t.TaskId) != null) continue;   // already booked onto another task's stop
            var dueDate = info.DueDate ?? today.AddDays(w.Settings.HorizonDays);
            var together = w.RuleResolver.DoTogetherDays(m, today);

            // Do together: join a stop already booked on this machine within the window before due
            if (together > 0)
            {
                var joined = false;
                foreach (var stop in w.Plans.Where(p => p.IsOpen && p.MachineId == m.MachineId && p.PlannedDate >= today
                                                        && p.PlannedDate <= dueDate && p.PlannedDate >= dueDate.AddDays(-together)
                                                        && !w.IsFrozen(p.PlannedDate))
                                            .OrderBy(p => p.PlannedDate).ToList())
                {
                    var at = MntSlots.At(w, m, t, stop.PlannedDate);
                    if (at.RuleProblem != null || at.LabourProblem != null) continue;
                    Place(m, t, info, dueDate, stop.PlannedDate, at.ExtraDates, false, $"With {w.Tasks[stop.TaskId].Name} (do together)");
                    joined = true;
                    break;
                }
                if (joined) continue;
            }

            // The machine's waiting reported issues go with its first job, adding their days and labour
            var issues = w.IssuesForNewPlan(m);
            var slot = dueDate >= today ? MntSlots.Find(w, m, t, today, dueDate, null, issues) : new MntSlotResult();
            var date = slot.Date;
            var extra = slot.ExtraDates;
            var atRisk = false;
            if (date == null)
            {
                var after = MntSlots.Find(w, m, t, dueDate < today ? today : dueDate.AddDays(1),
                                          dueDate.AddDays(w.Settings.SearchAfterDueDays), null, issues);
                slot.Including(after);   // the reason it's late covers both searches
                if (after.Date == null)
                {
                    result.Unplanned.Add(new
                    {
                        machineId = m.MachineId, machine = m.Code, taskId = t.TaskId, task = t.Name,
                        dueDate = MntDates.Ymd(dueDate),
                        reason = slot.Summary() ?? "no valid day"
                    });
                    continue;
                }
                date = after.Date;
                extra = after.ExtraDates;
                atRisk = true;
            }

            Place(m, t, info, dueDate, date.Value, extra, atRisk, slot.Summary(), issues);

            // Do together: bring this machine's other tasks due within the window onto the same stop
            if (together <= 0) continue;
            foreach (var t2 in w.Tasks.Values.Where(x => x.Active && x.MachineTypeId == m.MachineTypeId && x.TaskId != t.TaskId))
            {
                if (w.OpenPlan(m.MachineId, t2.TaskId) != null) continue;
                var s2 = w.States.FirstOrDefault(s => s.MachineId == m.MachineId && s.TaskId == t2.TaskId);
                if (s2 == null) continue;
                var i2 = MntDue.Compute(t2, s2, w.HoursFor(m.MachineId), today, w.Settings);
                if (!i2.CanPlan || i2.DueDate == null || i2.DueDate > date.Value.AddDays(together)) continue;
                var at2 = MntSlots.At(w, m, t2, date.Value);
                if (at2.RuleProblem != null || at2.LabourProblem != null) continue;
                Place(m, t2, i2, i2.DueDate.Value, date.Value, at2.ExtraDates, date.Value > i2.DueDate, $"With {t.Name} (do together)");
            }
        }
        return created;
    }

    // ── Nightly ───────────────────────────────────────────────────────────────
    // 1. open-ended sickness: roll the expected return forward, and re-check the extra days
    // 2. Planned jobs whose planned week has ended become Missed (open until done or cancelled)
    // 3. run the planner
    public static async Task<object> Nightly(AppDbContext db, ILogger logger)
    {
        var today = DateTime.Today;
        var settings = await MntSettings.Load(db);
        const string by = "Nightly planner";

        var stillOff = await db.MntLabourAbsences
            .Where(a => a.AbsenceType == "Sickness" && a.EndDate == null && a.Status != "Cancelled" && a.StartDate <= today
                        && (a.ExpectedReturnDate == null || a.ExpectedReturnDate <= today))
            .ToListAsync();
        var impacts = new List<MntImpact>();
        foreach (var a in stillOff)
        {
            var oldBack = a.ExpectedReturnDate ?? today;
            a.ExpectedReturnDate = today.AddDays(settings.SicknessDefaultReturnDays);
            a.ModifiedBy = by;
            a.ModifiedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            impacts.AddRange(await AbsenceImpact(db, oldBack < today ? today : oldBack, a.ExpectedReturnDate.Value.AddDays(-1), by));
        }

        var thisWeek = MntDates.IsoWeek(today);
        var missed = await db.MntPlans.Where(p => p.Status == "Planned" && string.Compare(p.PlannedWeek, thisWeek) < 0).ToListAsync();
        foreach (var p in missed)
        {
            p.Status = "Missed";
            p.ModifiedBy = by;
            p.ModifiedAt = DateTime.UtcNow;
            if (p.LabourShort && p.DelayReasonCode == null) p.DelayReasonCode = "LabourAbsence";
        }
        await db.SaveChangesAsync();

        var run = await Run(db, by);

        var last = await db.AppSettings.FirstOrDefaultAsync(s => s.SettingKey == "Mnt.LastNightlyRun");
        if (last == null) db.AppSettings.Add(new AppSetting { SettingKey = "Mnt.LastNightlyRun", SettingValue = MntDates.Ymd(today) });
        else last.SettingValue = MntDates.Ymd(today);
        await db.SaveChangesAsync();

        logger.LogInformation("Maintenance nightly: {Sick} sickness rolled, {Missed} missed, {Created} planned ({AtRisk} at risk)",
            stillOff.Count, missed.Count, run.Created, run.AtRisk);
        return new { sicknessRolled = stillOff.Count, missed = missed.Count, impacts, run };
    }

    // ── Reschedule ────────────────────────────────────────────────────────────
    // A move is a new plan row pointing back at the old one (now Rescheduled). It keeps the
    // original PlannedWeek, so adherence is still measured against the week first planned.
    // extraDates: a multi-day job's later days from its new start (MntSlots.At).
    public static async Task<MntPlan> Reschedule(AppDbContext db, int planId, DateTime newDate, string? extraDates, string reason,
        string? delayReasonCode, string by, string source, bool labourShort = false)
    {
        var ownTx = db.Database.CurrentTransaction == null;
        await using var tx = ownTx ? await db.Database.BeginTransactionAsync() : null;

        var old = await db.MntPlans.FirstAsync(p => p.PlanId == planId);
        var wasStatus = old.Status;
        var oldDate = old.PlannedDate;
        old.Status = "Rescheduled";
        old.ModifiedBy = by;
        old.ModifiedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();   // first, so the open-plan unique index allows the new row

        var weekEnded = MntDates.WeekSunday(old.PlannedWeek) < DateTime.Today;
        var plan = new MntPlan
        {
            MachineId             = old.MachineId,
            TaskId                = old.TaskId,
            PlannedDate           = newDate.Date,
            ExtraDates            = extraDates,
            PlannedWeek           = old.PlannedWeek,
            DueDate               = old.DueDate,
            HoursAtPlan           = old.HoursAtPlan,
            Status                = wasStatus == "Missed" || weekEnded ? "Missed" : "Planned",
            AtRisk                = old.DueDate != null && newDate.Date > old.DueDate,
            LabourShort           = old.LabourShort || labourShort,
            BlockedReason         = old.BlockedReason,
            RescheduledFromPlanId = old.PlanId,
            RescheduleReason      = reason.Length > 500 ? reason[..500] : reason,
            DelayReasonCode       = delayReasonCode ?? old.DelayReasonCode,
            DelayNotes            = old.DelayNotes,
            CreatedBy             = by
        };
        db.MntPlans.Add(plan);
        await db.SaveChangesAsync();

        // Its reported issues go with it
        await db.MntReportedIssues.Where(i => i.PlanId == old.PlanId && i.Status == "Open")
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.PlanId, plan.PlanId));

        // Anything still waiting on the old row is overtaken by this move
        var pending = await db.MntPlanChanges.Where(c => c.PlanId == old.PlanId && c.Status == "Pending").ToListAsync();
        foreach (var c in pending)
        {
            c.Status = "Rejected";
            c.DecidedBy = $"Superseded ({by})";
            c.DecidedAt = DateTime.UtcNow;
        }
        db.MntPlanChanges.Add(new MntPlanChange
        {
            PlanId = plan.PlanId, ChangeType = "Moved", FromDate = oldDate, ToDate = plan.PlannedDate,
            Reason = plan.RescheduleReason, Status = "Applied", Source = source, CreatedBy = by
        });
        await db.SaveChangesAsync();

        if (tx != null) await tx.CommitAsync();
        return plan;
    }

    // ── Absence impact ────────────────────────────────────────────────────────
    // After an absence is saved, edited, extended or returned: any day in its range that is now
    // short of labour gives up jobs (most slack first) until it fits, and any job whose crew size is
    // no longer in that day moves too. Each goes to the next good
    // day before its due date — straight away if that's in the same week, otherwise as a change
    // waiting for approval. With no day before due it is flagged AtRisk.
    public static async Task<List<MntImpact>> AbsenceImpact(AppDbContext db, DateTime from, DateTime to, string by)
    {
        var today = DateTime.Today;
        if (from < today) from = today;
        if (to < from) return new();

        await Gate.WaitAsync();
        try
        {
            var w = await LoadForPlanning(db, today, withHours: false);
            var impacts = new List<MntImpact>();
            var handled = new HashSet<int>();   // each job moves at most once (and proposed-day holds aren't jobs)

            for (var d = from; d <= to; d = d.AddDays(1))
            {
                var sites = w.Bookings.On(d).Select(p => w.Machines[p.MachineId].Site).Distinct().ToList();
                foreach (var site in sites)
                {
                    var cap = w.Labour.Day(d, site);
                    var (bm, be) = w.Bookings.Load(d, site);
                    if (cap.Shortfall(bm, be) > 0)
                    {
                        var candidates = w.Bookings.Entries(d)
                            .Where(x => !handled.Contains(x.Plan.PlanId) && MntLabour.SameSite(w.Machines[x.Plan.MachineId].Site, site))
                            .OrderByDescending(x => x.Plan.DueDate ?? DateTime.MaxValue)
                            .ToList();

                        foreach (var (p, i) in candidates)
                        {
                            (bm, be) = w.Bookings.Load(d, site);
                            if (cap.Shortfall(bm, be) <= 0) break;
                            var day = MntJobDays.Day(w.Tasks[p.TaskId], i, p.Issues);
                            var helps = (day.MechHours > 0 && bm > cap.Mech.Capacity) || (day.ElecHours > 0 && be > cap.Elec.Capacity);
                            if (!helps) continue;

                            var impact = await MoveOff(db, w, p, d, by);
                            handled.Add(p.PlanId);
                            handled.Add(impact.PlanId);
                            impacts.Add(impact);
                        }
                    }

                    // Jobs that no longer have their crew that day (hours can fit while people don't)
                    var crewless = w.Bookings.Entries(d)
                        .Where(x => !handled.Contains(x.Plan.PlanId) && MntLabour.SameSite(w.Machines[x.Plan.MachineId].Site, site)
                                    && MntJobDays.Day(w.Tasks[x.Plan.TaskId], x.Day, x.Plan.Issues) is var day
                                    && cap.CrewShort(day.MechPeople, day.ElecPeople).Count > 0)
                        .Select(x => x.Plan)
                        .ToList();
                    foreach (var p in crewless)
                    {
                        var impact = await MoveOff(db, w, p, d, by);
                        handled.Add(p.PlanId);
                        handled.Add(impact.PlanId);
                        impacts.Add(impact);
                    }
                }
            }
            return impacts;
        }
        finally
        {
            Gate.Release();
        }
    }

    static async Task<MntImpact> MoveOff(AppDbContext db, MntWorld w, MntPlan p, DateTime d, string by)
    {
        var m = w.Machines[p.MachineId];
        var t = w.Tasks[p.TaskId];
        w.Bookings.Remove(p);

        var due = p.DueDate ?? d;
        var slot = due > d ? MntSlots.Find(w, m, t, d.AddDays(1), due, p.PlanId, p.Issues) : new MntSlotResult();
        var tracked = await db.MntPlans.FirstAsync(x => x.PlanId == p.PlanId);
        tracked.LabourShort = true;
        tracked.ModifiedBy = by;
        tracked.ModifiedAt = DateTime.UtcNow;

        // Moves straight away within its week – unless that week's plan has been issued, when it's only proposed
        var frozen = w.IsFrozen(d);
        if (slot.Date != null && !frozen && MntDates.IsoWeek(slot.Date.Value) == MntDates.IsoWeek(d))
        {
            await db.SaveChangesAsync();
            var moved = await Reschedule(db, p.PlanId, slot.Date.Value, slot.ExtraDates, $"Labour – absence: re-slotted from {MntDates.Short(d)}",
                "LabourAbsence", by, "Absence", labourShort: true);
            moved.Issues = p.Issues;
            w.Bookings.Add(moved);
            return new MntImpact(moved.PlanId, m.Code, t.Name, MntDates.Ymd(d), "Moved", MntDates.Ymd(slot.Date.Value),
                $"Moved to {MntDates.Short(slot.Date.Value)} (same week)");
        }

        var target = slot.Date;
        var targetExtra = slot.ExtraDates;
        if (target == null)
        {
            tracked.AtRisk = true;
            var after = MntSlots.Find(w, m, t, (due > d ? due : d).AddDays(1), due.AddDays(w.Settings.SearchAfterDueDays), p.PlanId, p.Issues);
            target = after.Date;
            targetExtra = after.ExtraDates;
        }
        if (target != null)
        {
            // A fresh proposal replaces any earlier one still waiting for this job
            foreach (var old in await db.MntPlanChanges.Where(c => c.PlanId == p.PlanId && c.Status == "Pending").ToListAsync())
            {
                old.Status = "Rejected";
                old.DecidedBy = $"Superseded ({by})";
                old.DecidedAt = DateTime.UtcNow;
            }
            db.MntPlanChanges.Add(new MntPlanChange
            {
                PlanId = p.PlanId, ChangeType = "ProposedMove", FromDate = d, ToDate = target,
                Reason = slot.Date == null ? $"Labour – absence: no free day before due {MntDates.Short(due)}"
                       : frozen ? "Labour – absence: its week's plan has been issued, so the move needs approval"
                       : "Labour – absence: next free day is in a different week",
                Status = "Pending", Source = "Absence", CreatedBy = by
            });
            // Hold the proposed day so the next job doesn't take the same hours
            w.Bookings.Add(new MntPlan { PlanId = p.PlanId, MachineId = p.MachineId, TaskId = p.TaskId, PlannedDate = target.Value, ExtraDates = targetExtra, Status = "Planned", Issues = p.Issues });
        }
        else
        {
            w.Bookings.Add(p);   // nowhere to go: it stays, short
        }
        await db.SaveChangesAsync();

        var action = slot.Date != null ? "NeedsApproval" : "AtRisk";
        var detail = slot.Date != null
            ? frozen
                ? $"Week issued – move to {MntDates.Short(target!.Value)} waiting for approval"
                : $"Next free day {MntDates.Short(target!.Value)} is another week – waiting for approval"
            : target != null
                ? $"No free day before due {MntDates.Short(due)} – proposed {MntDates.Short(target.Value)}"
                : $"No free day before due {MntDates.Short(due)}";
        return new MntImpact(p.PlanId, m.Code, t.Name, MntDates.Ymd(d), action, target.HasValue ? MntDates.Ymd(target.Value) : null, detail);
    }
}

// Runs MntPlanner.Nightly once a day after Maintenance:NightlyHour (default 02:00). It checks every
// 15 minutes, so if IIS had the site stopped overnight the run happens soon after it next starts.
public sealed class MntNightlyService : BackgroundService
{
    readonly IServiceScopeFactory scopes;
    readonly ILogger<MntNightlyService> logger;
    readonly int hour;
    readonly bool enabled;

    public MntNightlyService(IServiceScopeFactory scopes, ILogger<MntNightlyService> logger, IConfiguration config)
    {
        this.scopes = scopes;
        this.logger = logger;
        hour    = Math.Clamp(config.GetValue("Maintenance:NightlyHour", 2), 0, 23);
        enabled = config.GetValue("Maintenance:NightlyEnabled", true);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!enabled) return;
        try { await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken); } catch (OperationCanceledException) { return; }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (DateTime.Now.Hour >= hour)
                {
                    using var scope = scopes.CreateScope();
                    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                    var today = MntDates.Ymd(DateTime.Today);
                    var last = await db.AppSettings.Where(s => s.SettingKey == "Mnt.LastNightlyRun")
                        .Select(s => s.SettingValue).FirstOrDefaultAsync(stoppingToken);
                    if (last != today) await MntPlanner.Nightly(db, logger);
                }
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(ex, "Maintenance nightly planner failed; will retry");
            }

            try { await Task.Delay(TimeSpan.FromMinutes(15), stoppingToken); } catch (OperationCanceledException) { return; }
        }
    }
}
