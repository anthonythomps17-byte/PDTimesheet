using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — due list, planner runs, the plan board, rescheduling, completion
// and the "Changes since last plan" panel.
// ============================================================

public static partial class MntEndpoints
{
    static void MapPlan(RouteGroupBuilder mnt)
    {
        // ── Due list ─────────────────────────────────────────────────────────
        // Every machine × task with % of interval used, projected due date and RAG:
        // green below threshold, amber planned, red at risk / overdue / due but not planned,
        // grey when there's no baseline (last done) or reading to work from.
        mnt.MapGet("/due", async ([AsParameters] MntFilter f, ClaimsPrincipal user, AppDbContext db) =>
        {
            await MntPlanner.EnsureStates(db);
            var today = DateTime.Today;
            var w = await MntWorld.Load(db, today, true, today.AddDays(-7), today.AddDays(400));
            // Hours each SCADA machine ran over the last 7 days, beside the longer run rate the due dates use
            var lastWeek = await MntHoursReader.Load(db, w.Machines.Values.Where(m => m.HoursSource is "Scada" or "ScadaShift"),
                new MntSettings { RunRateDays = 7 }, today);

            var rows = new List<object>();
            foreach (var (m, t, s) in w.ActivePairs())
            {
                if (!f.Machine(m) || !f.Task(t)) continue;
                var due  = MntDue.Compute(t, s, w.HoursFor(m.MachineId), today, w.Settings);
                var plan = w.OpenPlan(m.MachineId, t.TaskId);

                string rag, ragText;
                string? blocked = plan?.BlockedReason;
                if (!due.CanPlan) { rag = "grey"; ragText = due.Issues.FirstOrDefault() ?? "No baseline"; }
                else if (plan != null && plan.Status == "Missed") { rag = "red"; ragText = "Missed"; }
                else if (plan != null && plan.AtRisk) { rag = "red"; ragText = "At risk"; }
                else if (plan != null && plan.LabourShort) { rag = "red"; ragText = "Labour short"; }
                else if (plan != null) { rag = "amber"; ragText = "Planned"; }
                else if (due.Triggered || (due.DueDate != null && due.DueDate < today))
                {
                    var overdue = due.DueDate != null && due.DueDate < today;
                    rag = "red"; ragText = overdue ? "Overdue – not planned" : "Due – not planned";
                    // Where the planner would put it and what it skips, so nothing is a silent skip
                    var dueBy = due.DueDate ?? today.AddDays(w.Settings.HorizonDays);
                    var issues = w.IssuesForNewPlan(m);
                    var window = overdue ? new MntSlotResult() : MntSlots.Find(w, m, t, today, dueBy, null, issues);
                    if (window.Date == null)
                    {
                        var after = MntSlots.Find(w, m, t, overdue ? today : dueBy.AddDays(1), dueBy.AddDays(w.Settings.SearchAfterDueDays), null, issues);
                        window.Including(after);
                        blocked = (after.Date != null ? $"no day before due; next possible {MntDates.Short(after.Date.Value)}" : "no valid day found")
                                  + (window.Summary() is { } why ? $" – {why}" : "");
                    }
                    else blocked = window.Summary();
                }
                else { rag = "green"; ragText = "OK"; }

                rows.Add(new
                {
                    machineId = m.MachineId, machine = m.Code, machineName = m.Name, m.Site,
                    type = w.TypeName(m.MachineTypeId), department = w.DeptName(m.DepartmentId),
                    group = m.MachineGroupId != null ? w.GroupName(m.MachineGroupId.Value) : null,
                    taskId = t.TaskId, task = t.Name, t.TriggerType, t.IntervalHours, t.IntervalDays, t.DueThresholdPct,
                    t.MechHours, t.ElecHours,
                    lastDoneDate = s.LastDoneDate.HasValue ? MntDates.Ymd(s.LastDoneDate.Value) : null,
                    s.LastDoneHours,
                    due.CurrentHours, due.RatePerDay, due.HoursUsed, due.PctUsed,
                    last7Days = lastWeek.TryGetValue(m.MachineId, out var wk) && wk.RatePerDay is { } r7 ? Math.Round(r7 * 7, 1) : (decimal?)null,
                    hoursDue = due.HoursDue.HasValue ? MntDates.Ymd(due.HoursDue.Value) : null,
                    calendarDue = due.CalendarDue.HasValue ? MntDates.Ymd(due.CalendarDue.Value) : null,
                    dueDate = due.DueDate.HasValue ? MntDates.Ymd(due.DueDate.Value) : null,
                    daysToDue = due.DueDate.HasValue ? (int?)(due.DueDate.Value - today).TotalDays : null,
                    due.Triggered, due.Issues,
                    plan = plan == null ? null : new
                    {
                        plan.PlanId, plannedDate = MntDates.Ymd(plan.PlannedDate), plan.PlannedWeek, plan.Status,
                        plan.AtRisk, plan.LabourShort
                    },
                    rag, ragText, blocked,
                    sort = rag switch { "red" => 0, "amber" => 1, "grey" => 2, _ => 3 }
                });
            }
            // Open reported issues, for the machines in the filter
            var issueRows = w.Issues.Where(i => w.Machines.TryGetValue(i.MachineId, out var m) && f.Machine(m))
                .OrderByDescending(i => i.ReportedAt).Select(i => IssueView(i, w, user)).ToList();
            return Results.Ok(new { today = MntDates.Ymd(today), horizonDays = w.Settings.HorizonDays, rows, issues = issueRows });
        });

        // Set when a task was last done on a machine (the starting point for its counter)
        mnt.MapPut("/due/baseline", async (MntBaselineRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("set last done");
            var state = await db.MntMachineTaskStates.FindAsync(r.MachineId, r.TaskId);
            if (state == null) return NotFound("Machine task");
            if (r.LastDoneDate == null && r.LastDoneHours == null) return Bad("Enter the date and/or the hours it was last done.");
            if (r.LastDoneDate > DateTime.Today) return Bad("Last done can't be in the future.");
            if (r.LastDoneHours < 0) return Bad("Hours can't be negative.");
            state.LastDoneDate = r.LastDoneDate?.Date;
            state.LastDoneHours = r.LastDoneHours;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Last done saved." });
        });

        // ── Planner ──────────────────────────────────────────────────────────

        mnt.MapPost("/plan/run", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("run the planner");
            var result = await MntPlanner.Run(db, MntAuth.Name(user));
            var msg = result.Created == 0 ? "Planner run: nothing new to plan."
                : $"Planner run: {result.Created} job{(result.Created == 1 ? "" : "s")} planned" + (result.AtRisk > 0 ? $", {result.AtRisk} at risk." : ".");
            if (result.Unplanned.Count > 0) msg += $" {result.Unplanned.Count} couldn't be placed.";
            return Results.Ok(new { success = true, message = msg, result });
        });

        // The nightly steps on demand (sickness roll-forward, missed flags, planner)
        mnt.MapPost("/plan/nightly", async (ClaimsPrincipal user, AppDbContext db, ILoggerFactory lf) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("run the nightly planner");
            var result = await MntPlanner.Nightly(db, lf.CreateLogger("MntNightly"));
            return Results.Ok(new { success = true, message = "Nightly planner run.", result });
        });

        // ── Plan board ───────────────────────────────────────────────────────

        mnt.MapGet("/plan", async (string? week, [AsParameters] MntFilter f, AppDbContext db) =>
        {
            var monday = MntDates.WeekMonday(week) ?? MntDates.Monday(DateTime.Today);
            return Results.Ok(await MntReports.Board(db, monday, f));
        });

        // ── Plan a job by hand ───────────────────────────────────────────────
        // A machine × task on a chosen first day (e.g. SC1–SC4 before their last-done dates are known):
        // the rules must allow it; short labour needs confirming. Its later days follow as usual.
        mnt.MapPost("/plan/add", async (MntAddPlanRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("plan jobs");
            if (r.Date == null) return Bad("Choose the day.");
            var date = r.Date.Value.Date;
            var today = DateTime.Today;
            if (date < today) return Bad("Jobs can't be planned in the past.");

            return await MntPlanner.Exclusive(async () =>
            {
                await MntPlanner.EnsureStates(db);
                var w = await MntWorld.Load(db, today, true, today, date.AddDays(14));
                if (!w.Machines.TryGetValue(r.MachineId, out var m) || !m.Active) return Bad("Choose the machine.");
                if (!w.Tasks.TryGetValue(r.TaskId, out var t) || !t.Active) return Bad("Choose the task.");
                if (t.MachineTypeId != m.MachineTypeId) return Bad($"{t.Name} isn't a task for {m.Code}'s machine type.");
                var open = w.OpenPlan(m.MachineId, t.TaskId);
                if (open != null) return Bad($"{m.Code} {t.Name} is already planned for {MntDates.Short(open.PlannedDate)} – move that job instead.");

                var issues = w.IssuesForNewPlan(m);   // the machine's waiting issues go with its first job
                var at = MntSlots.At(w, m, t, date, null, issues);
                if (at.RuleProblem != null) return Bad($"{MntDates.Short(date)} is blocked: {at.RuleProblem}.");
                if (at.LabourProblem != null && !r.Force)
                    return Results.Json(new { success = false, needsConfirm = true,
                        message = $"{MntDates.Short(date)}: {at.LabourProblem}. Book it anyway?" }, statusCode: 409);

                var state = w.States.FirstOrDefault(s => s.MachineId == m.MachineId && s.TaskId == t.TaskId);
                var due = state != null ? MntDue.Compute(t, state, w.HoursFor(m.MachineId), today, w.Settings) : null;
                var by = MntAuth.Name(user);
                var plan = new MntPlan
                {
                    MachineId     = m.MachineId,
                    TaskId        = t.TaskId,
                    PlannedDate   = date,
                    ExtraDates    = at.ExtraDates,
                    PlannedWeek   = MntDates.IsoWeek(date),
                    DueDate       = due?.DueDate ?? date,
                    HoursAtPlan   = due?.CurrentHours,
                    Status        = "Planned",
                    AtRisk        = due?.DueDate != null && date > due.DueDate,
                    LabourShort   = at.LabourProblem != null,
                    BlockedReason = $"Planned by hand ({by})",
                    CreatedBy     = by
                };
                db.MntPlans.Add(plan);
                await db.SaveChangesAsync();
                db.MntPlanChanges.Add(new MntPlanChange
                {
                    PlanId = plan.PlanId, ChangeType = "Created", ToDate = plan.PlannedDate, Reason = "Planned by hand",
                    Status = "Applied", Source = "User", CreatedBy = by
                });
                await db.SaveChangesAsync();
                if (issues != null) await SyncIssues(db, m.MachineId);
                var withIssues = issues != null ? $" {issues.Count} reported issue{(issues.Count == 1 ? " goes" : "s go")} with it." : "";
                return Results.Ok(new { success = true, message = $"{m.Code} {t.Name} planned for {MntDates.Short(date)}.{withIssues}", plan = PlanView(plan) });
            });
        });

        // ── Issue / unissue a week (Saturday–Friday) ─────────────────────────
        // An issued week is frozen: the planner doesn't book into it and absences only propose moves.

        mnt.MapPost("/plan/issue", async (MntIssueRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("issue the weekly plan");
            if (r.Date == null) return Bad("Choose the week.");
            var saturday = MntReports.Saturday(r.Date.Value);
            if (saturday.AddDays(6) < DateTime.Today) return Bad("That week has already finished.");
            var row = await db.MntIssuedWeeks.FindAsync(saturday);
            if (row == null) db.MntIssuedWeeks.Add(row = new MntIssuedWeek { WeekStart = saturday });
            row.IssuedBy = MntAuth.Name(user);
            row.IssuedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"Week commencing {MntDates.Short(saturday)} issued – it won't change without approval." });
        });

        mnt.MapPost("/plan/unissue", async (MntIssueRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("reopen the weekly plan");
            if (r.Date == null) return Bad("Choose the week.");
            var saturday = MntReports.Saturday(r.Date.Value);
            var row = await db.MntIssuedWeeks.FindAsync(saturday);
            if (row == null) return Bad("That week hasn't been issued.");
            db.MntIssuedWeeks.Remove(row);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"Week commencing {MntDates.Short(saturday)} reopened – the planner can change it again." });
        });

        // Open jobs for the Complete screen, plus completions waiting for sign-off
        mnt.MapGet("/plan/open", async ([AsParameters] MntFilter f, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var w = await MntWorld.Load(db, today, false, today, today, planHistoryFrom: today.AddDays(-30));
            object Card(MntPlan p)
            {
                var m = w.Machines[p.MachineId];
                var t = w.Tasks[p.TaskId];
                return new
                {
                    p.PlanId, machine = m.Code, machineName = m.Name, type = w.TypeName(m.MachineTypeId), task = t.Name,
                    plannedDate = MntDates.Ymd(p.PlannedDate), p.PlannedWeek, p.Status, p.AtRisk, p.LabourShort,
                    t.MechHours, t.ElecHours, issueCount = p.Issues.Count,
                    completedDate = w.CompletedOn.TryGetValue(p.PlanId, out var c) ? MntDates.Ymd(c) : null
                };
            }
            bool Shown(MntPlan p) => w.Machines.TryGetValue(p.MachineId, out var m) && f.Machine(m)
                                     && w.Tasks.TryGetValue(p.TaskId, out var t) && f.Task(t);

            var open = w.Plans.Where(p => p.IsOpen && Shown(p)).OrderBy(p => p.PlannedDate).ThenBy(p => w.MachineCode(p.MachineId)).ToList();
            var doneIds = w.Plans.Where(p => p.Status == "Done" && Shown(p)).Select(p => p.PlanId).ToList();
            var unsigned = await db.MntCompletions.AsNoTracking()
                .Where(c => doneIds.Contains(c.PlanId) && c.SignedOffBy == null).Select(c => c.PlanId).ToListAsync();
            return Results.Ok(new
            {
                today = MntDates.Ymd(today),
                open = open.Select(Card),
                awaitingSignOff = w.Plans.Where(p => unsigned.Contains(p.PlanId)).OrderByDescending(p => w.CompletedOn[p.PlanId]).Select(Card)
            });
        });

        mnt.MapGet("/plan/{id:int}", async (int id, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var plan = await db.MntPlans.AsNoTracking().FirstOrDefaultAsync(p => p.PlanId == id);
            if (plan == null) return NotFound("Planned job");
            var w = await MntWorld.Load(db, today, true, today, today);
            var m = w.Machines[plan.MachineId];
            var t = w.Tasks[plan.TaskId];
            var completion = await db.MntCompletions.AsNoTracking().FirstOrDefaultAsync(c => c.PlanId == id);

            // The chain of moves back to when it was first planned
            var history = new List<object>();
            var prevId = plan.RescheduledFromPlanId;
            while (prevId != null && history.Count < 50)
            {
                var prev = await db.MntPlans.AsNoTracking().FirstOrDefaultAsync(p => p.PlanId == prevId);
                if (prev == null) break;
                history.Add(new { prev.PlanId, plannedDate = MntDates.Ymd(prev.PlannedDate), prev.RescheduleReason, prev.CreatedBy, prev.CreatedAt });
                prevId = prev.RescheduledFromPlanId;
            }
            var weekEnd = MntDates.WeekSunday(plan.PlannedWeek);
            var h = w.HoursFor(m.MachineId);
            // Reported issues going with it (open job) or fixed with it (done)
            var issues = (await db.MntReportedIssues.AsNoTracking().Where(i => i.PlanId == id && i.Status != "Cancelled")
                .OrderBy(i => i.ReportedAt).ToListAsync()).Select(MntIssueBrief.Of).ToList();
            var withIssues = w.Plans.FirstOrDefault(p => p.PlanId == id)?.Issues;
            return Results.Ok(new
            {
                plan = PlanView(plan),
                issues,
                days = MntJobDays.Days(t, withIssues).Select((d, i) => new { name = MntJobDays.DayLabel(t, i, withIssues), d.MechHours, d.ElecHours }),
                machine = new { m.MachineId, m.Code, m.Name, m.HoursSource, m.HoursResetOnService, type = w.TypeName(m.MachineTypeId), department = w.DeptName(m.DepartmentId) },
                task = TaskView(t),
                currentHours = h.Current, readingAt = h.ReadingAt,
                plannedWeekEnds = MntDates.Ymd(weekEnd),
                lateIfCompletedToday = today > weekEnd,
                suggestedDelayReason = plan.DelayReasonCode ?? (plan.LabourShort ? "LabourAbsence" : null),
                completion = completion == null ? null : new
                {
                    completedDate = MntDates.Ymd(completion.CompletedDate), completion.HoursAtCompletion, completion.CompletedBy,
                    checklist = completion.ChecklistResultJson == null ? (JsonElement?)null : JsonSerializer.Deserialize<JsonElement>(completion.ChecklistResultJson),
                    completion.Notes, completion.SignedOffBy, completion.SignedOffAt
                },
                history
            });
        });

        // ── Reschedule (drag on the board) ───────────────────────────────────

        mnt.MapPut("/plan/{id:int}/reschedule", async (int id, MntRescheduleRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("reschedule jobs");
            if (r.Date == null) return Bad("Choose the new date.");
            var notes = Clean(r.Notes, 400);
            var code = r.ReasonCode != null && MntCodes.DelayReasons.ContainsKey(r.ReasonCode) ? r.ReasonCode : null;
            if (code == null && notes == null) return Bad("Give a reason for moving the job.");

            return await MntPlanner.Exclusive(async () =>
            {
                var today = DateTime.Today;
                var plan = await db.MntPlans.AsNoTracking().FirstOrDefaultAsync(p => p.PlanId == id);
                if (plan == null) return NotFound("Planned job");
                if (!plan.IsOpen) return Bad($"This job is {plan.Status.ToLower()} – only open jobs can be moved.");
                var date = r.Date.Value.Date;
                if (date == plan.PlannedDate) return Bad("The job is already on that day.");
                if (date < today) return Bad("Jobs can't be moved into the past.");
                var outOfWeek = date > MntDates.WeekSunday(plan.PlannedWeek);
                if (outOfWeek && code == null)
                    return Bad("Moving the job out of its planned week makes it late – choose a reason code.");

                var w = await MntWorld.Load(db, today, false, today, date.AddDays(7));
                var m = w.Machines[plan.MachineId];
                var t = w.Tasks[plan.TaskId];
                var at = MntSlots.At(w, m, t, date, plan.PlanId, w.Plans.FirstOrDefault(p => p.PlanId == id)?.Issues);
                if (at.RuleProblem != null) return Bad($"{MntDates.Short(date)} is blocked: {at.RuleProblem}.");
                if (at.LabourProblem != null && !r.Force)
                    return Results.Json(new { success = false, needsConfirm = true,
                        message = $"{MntDates.Short(date)}: {at.LabourProblem}. Book it anyway?" }, statusCode: 409);

                var reason = code != null ? MntCodes.DelayText(code) + (notes != null ? $": {notes}" : "") : notes!;
                var moved = await MntPlanner.Reschedule(db, id, date, at.ExtraDates, reason, outOfWeek ? code : null, MntAuth.Name(user), "User");
                return Results.Ok(new { success = true, message = $"{m.Code} {t.Name} moved to {MntDates.Short(date)}.", plan = PlanView(moved) });
            });
        });

        // ── Complete ─────────────────────────────────────────────────────────

        mnt.MapPost("/plan/{id:int}/complete", async (int id, MntCompleteRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var plan = await db.MntPlans.FirstOrDefaultAsync(p => p.PlanId == id);
            if (plan == null) return NotFound("Planned job");
            if (!plan.IsOpen) return Bad($"This job is already {plan.Status.ToLower()}.");
            var date = (r.CompletedDate ?? today).Date;
            if (date > today) return Bad("The completion date can't be in the future.");
            var machine = await db.MntMachines.FindAsync(plan.MachineId);
            if (r.HoursAtCompletion < 0) return Bad("Hours can't be negative.");

            var late = date > MntDates.WeekSunday(plan.PlannedWeek);
            var code = r.DelayReasonCode != null && MntCodes.DelayReasons.ContainsKey(r.DelayReasonCode) ? r.DelayReasonCode : null;
            code ??= plan.DelayReasonCode ?? (plan.LabourShort ? "LabourAbsence" : null);
            if (late && code == null) return Bad("This job is late (after its planned week) – choose the reason.");

            var checklist = r.Checklist ?? new();
            var by = MntAuth.Name(user);
            await using var tx = await db.Database.BeginTransactionAsync();
            db.MntCompletions.Add(new MntCompletion
            {
                PlanId = plan.PlanId,
                CompletedDate = date,
                HoursAtCompletion = machine?.HoursSource == "None" ? null : r.HoursAtCompletion,
                CompletedBy = by,
                ChecklistResultJson = checklist.Count == 0 ? null : JsonSerializer.Serialize(checklist),
                Notes = Clean(r.Notes, 1000),
                // A manager completing a job signs it off at the same time
                SignedOffBy = MntAuth.IsManager(user) && r.SignOff ? by : null,
                SignedOffAt = MntAuth.IsManager(user) && r.SignOff ? DateTime.UtcNow : null
            });
            plan.Status = "Done";
            if (late) { plan.DelayReasonCode = code; plan.DelayNotes = Clean(r.DelayNotes, 500) ?? plan.DelayNotes; }
            plan.ModifiedBy = by;
            plan.ModifiedAt = DateTime.UtcNow;

            // Reset the counter: last done is now this completion
            var state = await db.MntMachineTaskStates.FindAsync(plan.MachineId, plan.TaskId);
            if (state == null)
            {
                state = new MntMachineTaskState { MachineId = plan.MachineId, TaskId = plan.TaskId };
                db.MntMachineTaskStates.Add(state);
            }
            if (state.LastDoneDate == null || date >= state.LastDoneDate)
            {
                state.LastDoneDate = date;
                if (machine?.HoursSource == "ScadaShift")
                    // SCADA's hours-since-maintenance goes back to 0 when the service is recorded in SCADA
                    state.LastDoneHours = 0;
                else if (machine is { HoursSource: "Manual", HoursResetOnService: true })
                {
                    // Hours-since-service meter: it goes back to 0 now, so the next reading counts from 0
                    state.LastDoneHours = 0;
                    db.MntManualHourReadings.Add(new MntManualHourReading
                    {
                        MachineId = machine.MachineId,
                        ReadingDate = date == today ? DateTime.Now : date.AddDays(1).AddSeconds(-1),
                        Hours = 0,
                        EnteredBy = $"Service completed ({by})"
                    });
                }
                else if (r.HoursAtCompletion != null && machine?.HoursSource != "None") state.LastDoneHours = r.HoursAtCompletion;
            }
            // A move still waiting for approval no longer applies
            foreach (var c in await db.MntPlanChanges.Where(c => c.PlanId == id && c.Status == "Pending").ToListAsync())
            {
                c.Status = "Rejected";
                c.DecidedBy = $"Job completed ({by})";
                c.DecidedAt = DateTime.UtcNow;
            }

            // Reported issues that went with it: the ticked ones are fixed (and keep this job); the rest go on
            var fixedIds = r.FixedIssueIds ?? new();
            var issues = await db.MntReportedIssues.Where(i => i.PlanId == id && i.Status == "Open").ToListAsync();
            foreach (var i in issues)
            {
                if (fixedIds.Contains(i.IssueId))
                {
                    i.Status = "Fixed";
                    i.ClosedBy = by;
                    i.ClosedAt = DateTime.UtcNow;
                }
                else i.PlanId = null;
            }
            await db.SaveChangesAsync();
            await tx.CommitAsync();

            var message = late ? "Job completed (late)." : "Job completed.";
            var left = issues.Count(i => i.Status == "Open");
            if (left > 0)
            {
                var where = await MntPlanner.Exclusive(() => SyncIssues(db, plan.MachineId));
                message += $" {left} issue{(left == 1 ? " wasn't" : "s weren't")} fixed – {where.Replace("It goes", left == 1 ? "it goes" : "they go")}";
            }
            return Results.Ok(new { success = true, message });
        });

        mnt.MapPost("/plan/{id:int}/sign-off", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("sign off completed jobs");
            var c = await db.MntCompletions.FindAsync(id);
            if (c == null) return Bad("This job hasn't been completed yet.");
            if (c.SignedOffBy != null) return Bad($"Already signed off by {c.SignedOffBy}.");
            c.SignedOffBy = MntAuth.Name(user);
            c.SignedOffAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Signed off." });
        });

        mnt.MapPost("/plan/{id:int}/cancel", async (int id, MntReasonRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("cancel jobs");
            var notes = Clean(r.Notes, 500);
            if (notes == null) return Bad("Give a reason for cancelling.");
            var plan = await db.MntPlans.FirstOrDefaultAsync(p => p.PlanId == id);
            if (plan == null) return NotFound("Planned job");
            if (!plan.IsOpen) return Bad($"This job is {plan.Status.ToLower()} – only open jobs can be cancelled.");
            plan.Status = "Cancelled";
            plan.DelayNotes = notes;
            plan.ModifiedBy = MntAuth.Name(user);
            plan.ModifiedAt = DateTime.UtcNow;
            foreach (var c in await db.MntPlanChanges.Where(c => c.PlanId == id && c.Status == "Pending").ToListAsync())
            {
                c.Status = "Rejected";
                c.DecidedBy = $"Job cancelled ({MntAuth.Name(user)})";
                c.DecidedAt = DateTime.UtcNow;
            }
            // Its reported issues go on to the machine's next job
            var issues = await db.MntReportedIssues.Where(i => i.PlanId == id && i.Status == "Open").ToListAsync();
            foreach (var i in issues) i.PlanId = null;
            await db.SaveChangesAsync();
            var message = "Job cancelled. The planner will plan it again when it's next due.";
            if (issues.Count > 0)
                message += " " + (await MntPlanner.Exclusive(() => SyncIssues(db, plan.MachineId)))
                    .Replace("It goes", issues.Count == 1 ? "Its reported issue goes" : $"Its {issues.Count} reported issues go");
            return Results.Ok(new { success = true, message });
        });

        // Reason code for a late or missed job (adherence report)
        mnt.MapPut("/plan/{id:int}/reason", async (int id, MntReasonRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("set reasons");
            if (r.ReasonCode == null || !MntCodes.DelayReasons.ContainsKey(r.ReasonCode)) return Bad("Choose a reason.");
            var plan = await db.MntPlans.FirstOrDefaultAsync(p => p.PlanId == id);
            if (plan == null) return NotFound("Planned job");
            plan.DelayReasonCode = r.ReasonCode;
            plan.DelayNotes = Clean(r.Notes, 500);
            plan.ModifiedBy = MntAuth.Name(user);
            plan.ModifiedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Reason saved." });
        });

        // ── Changes since last plan ──────────────────────────────────────────

        mnt.MapGet("/plan/changes", async (int? days, AppDbContext db) =>
        {
            var since = DateTime.UtcNow.AddDays(-Math.Clamp(days ?? 7, 1, 90));
            var changes = await db.MntPlanChanges.AsNoTracking()
                .Where(c => c.Status == "Pending" || c.CreatedAt >= since)
                .OrderByDescending(c => c.Status == "Pending").ThenByDescending(c => c.CreatedAt)
                .Take(300).ToListAsync();
            var planIds = changes.Select(c => c.PlanId).Distinct().ToList();
            var plans = await db.MntPlans.AsNoTracking().Where(p => planIds.Contains(p.PlanId)).ToDictionaryAsync(p => p.PlanId);
            var machines = await db.MntMachines.AsNoTracking().ToDictionaryAsync(m => m.MachineId, m => m.Code);
            var tasks = await db.MntTasks.AsNoTracking().ToDictionaryAsync(t => t.TaskId, t => t.Name);
            var lastRun = await db.AppSettings.Where(s => s.SettingKey == "Mnt.LastNightlyRun").Select(s => s.SettingValue).FirstOrDefaultAsync();
            return Results.Ok(new
            {
                lastNightlyRun = lastRun,
                changes = changes.Select(c =>
                {
                    plans.TryGetValue(c.PlanId, out var p);
                    return new
                    {
                        c.ChangeId, c.PlanId, c.ChangeType, c.Status, c.Source, c.Reason, c.CreatedBy, c.CreatedAt, c.DecidedBy, c.DecidedAt,
                        fromDate = c.FromDate.HasValue ? MntDates.Ymd(c.FromDate.Value) : null,
                        toDate = c.ToDate.HasValue ? MntDates.Ymd(c.ToDate.Value) : null,
                        machine = p != null ? machines.GetValueOrDefault(p.MachineId) : null,
                        task = p != null ? tasks.GetValueOrDefault(p.TaskId) : null,
                        planStatus = p?.Status
                    };
                })
            });
        });

        mnt.MapPost("/plan/changes/{id:int}/approve", async (int id, bool? force, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("approve plan changes");
            return await MntPlanner.Exclusive(async () =>
            {
                var change = await db.MntPlanChanges.FirstOrDefaultAsync(c => c.ChangeId == id);
                if (change == null) return NotFound("Change");
                if (change.Status != "Pending" || change.ToDate == null) return Bad("This change has already been decided.");
                var plan = await db.MntPlans.AsNoTracking().FirstOrDefaultAsync(p => p.PlanId == change.PlanId);
                if (plan == null || !plan.IsOpen) return Bad("The job is no longer open – reject this change.");
                var today = DateTime.Today;
                var date = change.ToDate.Value < today ? today : change.ToDate.Value;
                var w = await MntWorld.Load(db, today, false, today, date.AddDays(7));
                var m = w.Machines[plan.MachineId];
                var at = MntSlots.At(w, m, w.Tasks[plan.TaskId], date, plan.PlanId, w.Plans.FirstOrDefault(p => p.PlanId == plan.PlanId)?.Issues);
                if (at.RuleProblem != null)
                    return Bad($"{MntDates.Short(date)} is no longer allowed: {at.RuleProblem}. Reject this and move the job on the board.");
                // Labour may have changed since the move was proposed
                if (at.LabourProblem != null && force != true)
                    return Results.Json(new { success = false, needsConfirm = true,
                        message = $"{MntDates.Short(date)} is now {at.LabourProblem}. Move it there anyway?" }, statusCode: 409);

                var by = MntAuth.Name(user);
                var moved = await MntPlanner.Reschedule(db, plan.PlanId, date, at.ExtraDates, change.Reason ?? "Approved plan change",
                    date > MntDates.WeekSunday(plan.PlannedWeek) ? "LabourAbsence" : null, by, "Absence", labourShort: true);
                change.Status = "Approved";   // Reschedule marked it superseded; this is the one that won
                change.DecidedBy = by;
                change.DecidedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                return Results.Ok(new { success = true, message = $"Moved to {MntDates.Short(date)}.", plan = PlanView(moved) });
            });
        });

        mnt.MapPost("/plan/changes/{id:int}/reject", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("reject plan changes");
            var change = await db.MntPlanChanges.FirstOrDefaultAsync(c => c.ChangeId == id);
            if (change == null) return NotFound("Change");
            if (change.Status != "Pending") return Bad("This change has already been decided.");
            change.Status = "Rejected";
            change.DecidedBy = MntAuth.Name(user);
            change.DecidedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Change rejected – the job stays where it is." });
        });
    }

    static object PlanView(MntPlan p) => new
    {
        p.PlanId, p.MachineId, p.TaskId, plannedDate = MntDates.Ymd(p.PlannedDate),
        dates = MntJobDays.Dates(p).Select(MntDates.Ymd).ToList(), p.PlannedWeek,
        dueDate = p.DueDate.HasValue ? MntDates.Ymd(p.DueDate.Value) : null, p.HoursAtPlan, p.Status, p.AtRisk, p.LabourShort,
        p.BlockedReason, p.RescheduledFromPlanId, p.RescheduleReason, p.DelayReasonCode,
        delayReason = MntCodes.DelayText(p.DelayReasonCode), p.DelayNotes, p.CreatedBy, p.CreatedAt
    };
}

public class MntBaselineRequest { public int MachineId { get; set; } public int TaskId { get; set; } public DateTime? LastDoneDate { get; set; } public decimal? LastDoneHours { get; set; } }

public class MntIssueRequest { public DateTime? Date { get; set; } }   // any day in the Saturday–Friday week

public class MntAddPlanRequest
{
    public int       MachineId { get; set; }
    public int       TaskId    { get; set; }
    public DateTime? Date      { get; set; }   // first day
    public bool      Force     { get; set; }   // book even if labour is short
}

public class MntRescheduleRequest
{
    public DateTime? Date       { get; set; }
    public string?   ReasonCode { get; set; }
    public string?   Notes      { get; set; }
    public bool      Force      { get; set; }   // book even though the day is short of labour
}

public class MntChecklistResult { public string? Item { get; set; } public bool Done { get; set; } public string? Note { get; set; } }

public class MntCompleteRequest
{
    public DateTime?                 CompletedDate     { get; set; }
    public decimal?                  HoursAtCompletion { get; set; }
    public List<MntChecklistResult>? Checklist         { get; set; }
    public string?                   Notes             { get; set; }
    public string?                   DelayReasonCode   { get; set; }
    public string?                   DelayNotes        { get; set; }
    public bool                      SignOff           { get; set; }
    public List<int>?                FixedIssueIds     { get; set; }   // reported issues fixed with this job
}

public class MntReasonRequest { public string? ReasonCode { get; set; } public string? Notes { get; set; } }
