using System.Data;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — the planning engine's read side. MntWorld loads everything the
// planner needs once (small tables); the rule resolver, labour calendar and slot finder
// then work in memory, so a planner run is a handful of queries however many jobs it places.
// Nothing in this file writes to the database.
// ============================================================

public sealed class MachineHours
{
    public decimal?  Current    { get; init; }
    public DateTime? ReadingAt  { get; init; }
    public decimal?  RatePerDay { get; init; }   // average hours/day over the run-rate window
}

public sealed class MntWorld
{
    public DateTime     Today    { get; init; }
    public MntSettings  Settings { get; init; } = new();

    public Dictionary<int, MntDepartment>   Depts    { get; init; } = new();
    public Dictionary<int, MntMachineGroup> Groups   { get; init; } = new();
    public Dictionary<int, MntMachineType>  Types    { get; init; } = new();
    public Dictionary<int, MntMachine>      Machines { get; init; } = new();   // inactive too, for names
    public Dictionary<int, MntTask>         Tasks    { get; init; } = new();
    public List<MntRule>                    Rules    { get; init; } = new();   // active only
    public List<MntMachineTaskState>        States   { get; init; } = new();
    public List<MntPlan>                    Plans    { get; init; } = new();   // open, plus recent others
    public Dictionary<int, DateTime>        CompletedOn { get; init; } = new();
    public Dictionary<int, MachineHours>    Hours    { get; init; } = new();
    public List<MntOneOffJob>               OneOffs  { get; init; } = new();   // not cancelled, overlapping the labour dates
    public Dictionary<DateTime, MntIssuedWeek> Issued { get; init; } = new();  // issued weeks by their Saturday
    public List<MntReportedIssue>           Issues   { get; init; } = new();   // open reported issues

    // Open issues not going with an open job yet: they go with the machine's next one
    public List<MntReportedIssue> WaitingIssues(int machineId) =>
        Issues.Where(i => i.MachineId == machineId && !Plans.Any(p => p.IsOpen && p.PlanId == i.PlanId && i.PlanId != null)).ToList();

    // The issues a new job on the machine takes: its waiting ones, when it has no other open job
    public List<MntReportedIssue>? IssuesForNewPlan(MntMachine m) =>
        Plans.Any(p => p.IsOpen && p.MachineId == m.MachineId) ? null : WaitingIssues(m.MachineId) is { Count: > 0 } list ? list : null;

    // In an issued week: the planner doesn't book there and absences only propose moves
    public bool IsFrozen(DateTime d) => Issued.ContainsKey(MntReports.Saturday(d));
    public MntLabour                        Labour   { get; init; } = null!;
    public MntBookings                      Bookings { get; init; } = null!;

    MntRuleResolver? ruleResolver;
    public MntRuleResolver RuleResolver => ruleResolver ??= new MntRuleResolver(this);

    public string DeptName(int id)  => Depts.TryGetValue(id, out var d) ? d.Name : $"Dept {id}";
    public string GroupName(int id) => Groups.TryGetValue(id, out var g) ? g.Name : $"Group {id}";
    public string TypeName(int id)  => Types.TryGetValue(id, out var t) ? t.Name : $"Type {id}";
    public string MachineCode(int id) => Machines.TryGetValue(id, out var m) ? m.Code : $"#{id}";

    public MachineHours HoursFor(int machineId) =>
        Hours.TryGetValue(machineId, out var h) ? h : new MachineHours();

    // Machine × task pairs the planner looks after: both active, task is for the machine's type
    public IEnumerable<(MntMachine Machine, MntTask Task, MntMachineTaskState State)> ActivePairs()
    {
        foreach (var s in States)
        {
            if (!Machines.TryGetValue(s.MachineId, out var m) || !m.Active) continue;
            if (!Tasks.TryGetValue(s.TaskId, out var t) || !t.Active || t.MachineTypeId != m.MachineTypeId) continue;
            yield return (m, t, s);
        }
    }

    public MntPlan? OpenPlan(int machineId, int taskId) =>
        Plans.FirstOrDefault(p => p.MachineId == machineId && p.TaskId == taskId && p.IsOpen);

    // labourFrom/labourTo: the dates absences and additions are loaded for.
    // Plans: every open plan plus anything planned from planHistoryFrom on (for min-gap rules and boards).
    public static async Task<MntWorld> Load(AppDbContext db, DateTime today, bool withHours,
        DateTime labourFrom, DateTime labourTo, DateTime? planHistoryFrom = null)
    {
        var settings = await MntSettings.Load(db);
        var histFrom = planHistoryFrom ?? today.AddDays(-120);

        var machines = await db.MntMachines.AsNoTracking().ToDictionaryAsync(m => m.MachineId);
        var plans = await db.MntPlans.AsNoTracking()
            .Where(p => p.Status == "Planned" || p.Status == "Missed" || p.PlannedDate >= histFrom)
            .ToListAsync();
        var doneIds = plans.Where(p => p.Status == "Done").Select(p => p.PlanId).ToList();
        var completedOn = await db.MntCompletions.AsNoTracking()
            .Where(c => doneIds.Contains(c.PlanId))
            .ToDictionaryAsync(c => c.PlanId, c => c.CompletedDate);

        var people   = await db.MntLabourPeople.AsNoTracking().ToListAsync();
        var patterns = await db.MntShiftPatterns.AsNoTracking().ToListAsync();
        var absences = await db.MntLabourAbsences.AsNoTracking()
            .Where(a => a.Status != "Cancelled" && a.StartDate <= labourTo && (a.EndDate == null || a.EndDate >= labourFrom))
            .ToListAsync();
        var additions = await db.MntLabourAdditions.AsNoTracking()
            .Where(a => a.Date >= labourFrom && a.Date <= labourTo)
            .ToListAsync();

        var tasks    = await db.MntTasks.AsNoTracking().ToDictionaryAsync(t => t.TaskId);
        var oneOffs  = await db.MntOneOffJobs.AsNoTracking()
            .Where(j => j.Status != "Cancelled" && j.StartDate <= labourTo && j.EndDate >= labourFrom)
            .ToListAsync();
        // Open issues ride on their open job, adding to its days and labour
        var issues = await db.MntReportedIssues.AsNoTracking().Where(i => i.Status == "Open").ToListAsync();
        foreach (var p in plans.Where(p => p.IsOpen))
            p.Issues = issues.Where(i => i.PlanId == p.PlanId).ToList();

        var bookings = new MntBookings(machines, tasks, completedOn);
        foreach (var p in plans) bookings.Add(p);
        foreach (var j in oneOffs) bookings.Add(j);

        return new MntWorld
        {
            Today       = today,
            Settings    = settings,
            Depts       = await db.MntDepartments.AsNoTracking().ToDictionaryAsync(d => d.DepartmentId),
            Groups      = await db.MntMachineGroups.AsNoTracking().ToDictionaryAsync(g => g.MachineGroupId),
            Types       = await db.MntMachineTypes.AsNoTracking().ToDictionaryAsync(t => t.MachineTypeId),
            Machines    = machines,
            Tasks       = tasks,
            Rules       = await db.MntRules.AsNoTracking().Where(r => r.Active).ToListAsync(),
            States      = await db.MntMachineTaskStates.AsNoTracking().ToListAsync(),
            Plans       = plans,
            CompletedOn = completedOn,
            OneOffs     = oneOffs,
            Issues      = issues,
            Issued      = await db.MntIssuedWeeks.AsNoTracking().Where(i => i.WeekStart >= labourFrom.AddDays(-7))
                                  .ToDictionaryAsync(i => i.WeekStart),
            Hours       = withHours ? await MntHoursReader.Load(db, machines.Values, settings, today) : new(),
            Labour      = new MntLabour(people, patterns, absences, additions, settings, today),
            Bookings    = bookings
        };
    }
}

// ============================================================
// RUN HOURS — current reading from mnt.vw_MachineCurrentHours, run rate from the reading
// RunRateDays ago (SCADA: TOTAL_RUN_HOURS; manual: ManualHourReadings), or for the SCADA shift
// report the hours it rose by over those days.
// ============================================================

public static class MntHoursReader
{
    public static async Task<Dictionary<int, MachineHours>> Load(AppDbContext db, IEnumerable<MntMachine> machines,
        MntSettings settings, DateTime today)
    {
        var current = await db.MntCurrentHours.AsNoTracking().ToListAsync();
        var cutoff  = DateTime.Now.AddDays(-settings.RunRateDays);
        var result  = new Dictionary<int, MachineHours>();

        // SCADA: one old row, every machine column in it
        var scadaThen = new Dictionary<string, (decimal Hours, DateTime At)>(StringComparer.OrdinalIgnoreCase);
        if (machines.Any(m => m.HoursSource == "Scada"))
        {
            try
            {
                await db.Database.OpenConnectionAsync();
                await using var cmd = db.Database.GetDbConnection().CreateCommand();
                // The newest row at or before the cut-off; if SCADA doesn't go back that far, its oldest row
                cmd.CommandText = @"
SELECT s.ScadaKey, s.Hours, s.ReadingAt
FROM mnt.vw_ScadaRunHours s
WHERE s.DataId = (SELECT TOP (1) r.DATA_ID FROM SCADA_LIVE.dbo.TOTAL_RUN_HOURS r WITH (NOLOCK)
                  ORDER BY CASE WHEN r.[DATE] <= @cutoff THEN 0 ELSE 1 END,
                           CASE WHEN r.[DATE] <= @cutoff THEN r.DATA_ID END DESC,
                           r.DATA_ID ASC)
  AND s.Hours IS NOT NULL";
                var p = cmd.CreateParameter();
                p.ParameterName = "@cutoff";
                p.DbType = DbType.DateTime;
                p.Value = cutoff;
                cmd.Parameters.Add(p);
                await using var reader = await cmd.ExecuteReaderAsync();
                while (await reader.ReadAsync())
                    scadaThen[reader.GetString(0)] = (reader.GetDecimal(1), reader.GetDateTime(2));
            }
            catch (Exception)
            {
                // No SCADA on this server (test copies): current hours still come from the view
            }
            finally
            {
                await db.Database.CloseConnectionAsync();
            }
        }

        // SCADA shift report: hours since maintenance, logged every ~45 min. Hours run over the window =
        // the sum of the rises between rows, so a counter reset (a service) in between doesn't matter.
        var shiftRate = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
        if (machines.Any(m => m.HoursSource == "ScadaShift"))
        {
            try
            {
                await db.Database.OpenConnectionAsync();
                await using var cmd = db.Database.GetDbConnection().CreateCommand();
                cmd.CommandText = @"
SELECT x.MACHINE, SUM(CASE WHEN x.Rise > 0 THEN x.Rise ELSE 0 END), MIN(x.[DATE]), MAX(x.[DATE])
FROM (SELECT s.MACHINE, s.[DATE],
             s.RUN_HRS_LAST_MAINT - LAG(s.RUN_HRS_LAST_MAINT) OVER (PARTITION BY s.MACHINE ORDER BY s.DATA_ID) AS Rise
      FROM SCADA_LIVE.dbo.SHIFT_REPORT s WITH (NOLOCK)
      WHERE s.[DATE] >= @cutoff AND s.RUN_HRS_LAST_MAINT IS NOT NULL) x
GROUP BY x.MACHINE";
                var p = cmd.CreateParameter();
                p.ParameterName = "@cutoff";
                p.DbType = DbType.DateTime;
                p.Value = cutoff;
                cmd.Parameters.Add(p);
                await using var reader = await cmd.ExecuteReaderAsync();
                while (await reader.ReadAsync())
                {
                    if (reader.IsDBNull(0) || reader.IsDBNull(1)) continue;
                    var days = (decimal)(reader.GetDateTime(3) - reader.GetDateTime(2)).TotalDays;
                    if (days >= 1) shiftRate[reader.GetString(0)] = Math.Round(reader.GetDecimal(1) / days, 2);
                }
            }
            catch (Exception)
            {
                // No SCADA on this server (test copies): current hours still come from the view
            }
            finally
            {
                await db.Database.CloseConnectionAsync();
            }
        }

        var manualIds = machines.Where(m => m.HoursSource == "Manual").Select(m => m.MachineId).ToList();
        var manual = manualIds.Count == 0
            ? new List<MntManualHourReading>()
            : await db.MntManualHourReadings.AsNoTracking().Where(r => manualIds.Contains(r.MachineId)).ToListAsync();

        foreach (var m in machines)
        {
            var cur = current.FirstOrDefault(c => c.MachineId == m.MachineId);
            if (cur?.CurrentHours == null) continue;

            (decimal Hours, DateTime At)? then = null;
            if (m.HoursSource == "Scada" && m.ScadaKey != null && scadaThen.TryGetValue(m.ScadaKey, out var s))
                then = s;
            else if (m.HoursSource == "Manual")
            {
                // An hours-since-service meter restarts at 0 after each service: only readings since then count
                var since = m.HoursResetOnService
                    ? manual.Where(r => r.MachineId == m.MachineId && r.Hours == 0 && r.ReadingDate <= cur.ReadingAt)
                            .Select(r => r.ReadingDate).DefaultIfEmpty(DateTime.MinValue).Max()
                    : DateTime.MinValue;
                var older = manual.Where(r => r.MachineId == m.MachineId && r.ReadingDate < cur.ReadingAt && r.ReadingDate >= since)
                                  .OrderByDescending(r => r.ReadingDate).ToList();
                var pick = older.FirstOrDefault(r => r.ReadingDate <= cur.ReadingAt!.Value.AddDays(-settings.RunRateDays))
                           ?? older.LastOrDefault();
                if (pick != null) then = (pick.Hours, pick.ReadingDate);
            }

            decimal? rate = null;
            if (m.HoursSource == "ScadaShift" && m.ScadaKey != null && shiftRate.TryGetValue(m.ScadaKey, out var sr))
                rate = sr;
            else if (then != null && cur.ReadingAt != null)
            {
                var days = (decimal)(cur.ReadingAt.Value - then.Value.At).TotalDays;
                if (days >= 1 && cur.CurrentHours >= then.Value.Hours)
                    rate = Math.Round((cur.CurrentHours.Value - then.Value.Hours) / days, 2);
            }

            result[m.MachineId] = new MachineHours { Current = cur.CurrentHours, ReadingAt = cur.ReadingAt, RatePerDay = rate };
        }
        return result;
    }
}

// ============================================================
// DUE DATES
// Hours:            today + (IntervalHours − used) / daily run rate
// Calendar:         LastDoneDate + IntervalDays
// HoursOrCalendar:  whichever is earlier
// Triggered when used ≥ DueThresholdPct of the interval, or the calendar due date is within the horizon.
// ============================================================

public sealed class MntDueInfo
{
    public bool      CanPlan     { get; set; }   // enough baseline/hours to work out a due date
    public List<string> Issues   { get; } = new();
    public decimal?  CurrentHours { get; set; }
    public decimal?  HoursUsed   { get; set; }
    public decimal?  RatePerDay  { get; set; }
    public decimal?  PctUsed     { get; set; }   // the larger of hours % and calendar %
    public DateTime? HoursDue    { get; set; }
    public DateTime? CalendarDue { get; set; }
    public DateTime? DueDate     { get; set; }
    public bool      Triggered   { get; set; }
}

public static class MntDue
{
    public static MntDueInfo Compute(MntTask task, MntMachineTaskState state, MachineHours hours, DateTime today, MntSettings settings)
    {
        var info = new MntDueInfo { CurrentHours = hours.Current, RatePerDay = hours.RatePerDay };
        var usesHours = task.TriggerType is "Hours" or "HoursOrCalendar" && task.IntervalHours > 0;
        var usesCal   = task.TriggerType is "Calendar" or "HoursOrCalendar" && task.IntervalDays > 0;
        bool hoursOk = false, calOk = false;
        decimal? hoursPct = null, calPct = null;

        if (usesHours)
        {
            var interval = task.IntervalHours!.Value;
            if (hours.Current == null)
                info.Issues.Add("No run hours reading");
            else if (state.LastDoneHours == null)
                info.Issues.Add("Set last done hours");
            else if (hours.Current < state.LastDoneHours)
                info.Issues.Add("Hours counter is below last done – reset last done");
            else
            {
                hoursOk = true;
                var used = hours.Current.Value - state.LastDoneHours.Value;
                info.HoursUsed = used;
                hoursPct = Math.Round(used / interval * 100m, 1);
                var remaining = interval - used;
                var rate = hours.RatePerDay ?? 0;
                if (remaining <= 0)
                    // Overdue: when it went over, if we know the rate
                    info.HoursDue = rate > 0 ? today.AddDays(-(double)Math.Floor(-remaining / rate)) : today;
                else if (rate > 0)
                    info.HoursDue = today.AddDays((double)Math.Ceiling(remaining / rate));
                if (hoursPct >= task.DueThresholdPct)
                {
                    info.Triggered = true;
                    // Over the threshold but not running lately: no projection, so aim for the horizon
                    info.HoursDue ??= today.AddDays(settings.HorizonDays);
                }
            }
        }

        if (usesCal)
        {
            if (state.LastDoneDate == null)
                info.Issues.Add("Set last done date");
            else
            {
                calOk = true;
                info.CalendarDue = state.LastDoneDate.Value.AddDays(task.IntervalDays!.Value);
                calPct = Math.Round((decimal)(today - state.LastDoneDate.Value).TotalDays / task.IntervalDays!.Value * 100m, 1);
                if (info.CalendarDue <= today.AddDays(settings.HorizonDays)) info.Triggered = true;
            }
        }

        info.CanPlan = hoursOk || calOk;
        info.PctUsed = hoursPct.HasValue && calPct.HasValue ? Math.Max(hoursPct.Value, calPct.Value) : hoursPct ?? calPct;
        info.DueDate = (info.HoursDue, info.CalendarDue) switch
        {
            ({ } h, { } c) => h < c ? h : c,
            ({ } h, null)  => h,
            (null, { } c)  => c,
            _              => null
        };
        if (!info.CanPlan) info.Triggered = false;
        return info;
    }
}

// ============================================================
// JOB DAYS — a task done over several days (DaysJson: Oven one day, Twister the next) and the
// dates a planned job takes (PlannedDate = day 1, ExtraDates = the rest). One-day tasks have one
// day: the task's own Mech/Elec hours and people.
// ============================================================

public sealed record MntTaskDay(string? Name, decimal MechHours, decimal ElecHours, int MechPeople, int ElecPeople);

public static class MntJobDays
{
    sealed class DayJson
    {
        public string? Name { get; set; }
        public decimal MechHours { get; set; }
        public decimal ElecHours { get; set; }
        public int MechPeople { get; set; }
        public int ElecPeople { get; set; }
    }

    static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public static List<MntTaskDay> Days(MntTask t)
    {
        if (!string.IsNullOrWhiteSpace(t.DaysJson))
        {
            try
            {
                var days = JsonSerializer.Deserialize<List<DayJson>>(t.DaysJson, Json);
                if (days is { Count: > 1 })
                    return days.Select(d => new MntTaskDay(string.IsNullOrWhiteSpace(d.Name) ? null : d.Name.Trim(),
                        d.MechHours, d.ElecHours, d.MechPeople, d.ElecPeople)).ToList();
            }
            catch (JsonException) { }
        }
        return new() { new MntTaskDay(null, t.MechHours, t.ElecHours, t.MechPeople, t.ElecPeople) };
    }

    public static string? ToJson(IReadOnlyList<MntTaskDay> days) =>
        days.Count < 2 ? null : JsonSerializer.Serialize(days.Select(d => new DayJson
        {
            Name = d.Name, MechHours = d.MechHours, ElecHours = d.ElecHours, MechPeople = d.MechPeople, ElecPeople = d.ElecPeople
        }), Json);

    // Day i of a task; a plan made before the task changed its days uses the last one
    public static MntTaskDay Day(MntTask t, int i)
    {
        var days = Days(t);
        return days[Math.Clamp(i, 0, days.Count - 1)];
    }

    public static string DayLabel(MntTask t, int i) => Day(t, i).Name ?? $"Day {i + 1}";

    // A reported issue's person-day: one full shift
    public const decimal IssueShiftHours = 8m;

    // The task's days with the job's reported issues on top. Each issue runs from the first day for its
    // Days, adding People × a shift of its trade's hours, and needs its People together (the crew is the
    // larger of the task's and the issue's). Issues longer than the task add days ("Issues").
    public static List<MntTaskDay> Days(MntTask t, IReadOnlyCollection<MntReportedIssue>? issues)
    {
        var days = Days(t);
        if (issues is not { Count: > 0 }) return days;
        var count = Math.Max(days.Count, issues.Max(x => x.Days));
        return Enumerable.Range(0, count).Select(i =>
        {
            var b = i < days.Count ? days[i] : new MntTaskDay("Issues", 0, 0, 0, 0);
            var on = issues.Where(x => i < x.Days).ToList();
            decimal Hours(string trade) => on.Where(x => x.Trade == trade).Sum(x => x.People * IssueShiftHours);
            int Crew(string trade) => on.Where(x => x.Trade == trade).Select(x => x.People).DefaultIfEmpty(0).Max();
            return new MntTaskDay(b.Name, b.MechHours + Hours("Mech"), b.ElecHours + Hours("Elec"),
                Math.Max(b.MechPeople, Crew("Mech")), Math.Max(b.ElecPeople, Crew("Elec")));
        }).ToList();
    }

    public static MntTaskDay Day(MntTask t, int i, IReadOnlyCollection<MntReportedIssue>? issues)
    {
        if (issues is not { Count: > 0 }) return Day(t, i);
        var days = Days(t, issues);
        return days[Math.Clamp(i, 0, days.Count - 1)];
    }

    public static string DayLabel(MntTask t, int i, IReadOnlyCollection<MntReportedIssue>? issues) =>
        Day(t, i, issues).Name ?? $"Day {i + 1}";

    public static List<DateTime> Dates(MntPlan p)
    {
        var dates = new List<DateTime> { p.PlannedDate.Date };
        if (!string.IsNullOrWhiteSpace(p.ExtraDates))
            foreach (var s in p.ExtraDates.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                if (DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                    dates.Add(d.Date);
        return dates;
    }

    public static string? Extra(IEnumerable<DateTime> laterDays)
    {
        var list = laterDays.Select(MntDates.Ymd).ToList();
        return list.Count == 0 ? null : string.Join(",", list);
    }

    public static IEnumerable<DateTime> Dates(MntOneOffJob j) => MntDates.Range(j.StartDate.Date, j.EndDate.Date);
}

// ============================================================
// BOOKINGS — open plans (each of their days) and one-off jobs by day, and plans by machine,
// kept up to date as the planner places jobs
// ============================================================

public sealed class MntBookings
{
    readonly Dictionary<int, MntMachine> machines;
    readonly Dictionary<int, MntTask> tasks;
    readonly Dictionary<int, DateTime> completedOn;
    readonly Dictionary<DateTime, List<(MntPlan Plan, int Day)>> byDate = new();
    readonly Dictionary<DateTime, List<MntOneOffJob>> oneOffs = new();
    readonly Dictionary<int, List<MntPlan>> byMachine = new();

    public MntBookings(Dictionary<int, MntMachine> machines, Dictionary<int, MntTask> tasks, Dictionary<int, DateTime> completedOn)
    {
        this.machines = machines;
        this.tasks = tasks;
        this.completedOn = completedOn;
    }

    public void Add(MntPlan p)
    {
        if (p.IsOpen)
        {
            var dates = MntJobDays.Dates(p);
            for (var i = 0; i < dates.Count; i++)
            {
                if (!byDate.TryGetValue(dates[i], out var day)) byDate[dates[i]] = day = new();
                day.Add((p, i));
            }
        }
        if (p.IsOpen || p.Status == "Done")
        {
            if (!byMachine.TryGetValue(p.MachineId, out var list)) byMachine[p.MachineId] = list = new();
            list.Add(p);
        }
    }

    public void Remove(MntPlan p)
    {
        foreach (var d in MntJobDays.Dates(p))
            if (byDate.TryGetValue(d, out var day)) day.RemoveAll(x => ReferenceEquals(x.Plan, p));
        if (byMachine.TryGetValue(p.MachineId, out var list)) list.Remove(p);
    }

    // Planned one-off jobs take labour (and their machine) on each of their days
    public void Add(MntOneOffJob j)
    {
        if (j.Status != "Planned") return;
        foreach (var d in MntJobDays.Dates(j))
        {
            if (!oneOffs.TryGetValue(d, out var list)) oneOffs[d] = list = new();
            list.Add(j);
        }
    }

    // Planned jobs on a day, with which of their days it is (0 = first)
    public IEnumerable<(MntPlan Plan, int Day)> Entries(DateTime date, int? ignorePlanId = null) =>
        byDate.TryGetValue(date, out var day) ? day.Where(x => ignorePlanId == null || x.Plan.PlanId != ignorePlanId) : Enumerable.Empty<(MntPlan, int)>();

    public IEnumerable<MntPlan> On(DateTime date, int? ignorePlanId = null) => Entries(date, ignorePlanId).Select(x => x.Plan).Distinct();

    public IEnumerable<MntOneOffJob> OneOffsOn(DateTime date) =>
        oneOffs.TryGetValue(date, out var list) ? list : Enumerable.Empty<MntOneOffJob>();

    public HashSet<int> MachinesDown(DateTime date, int? ignorePlanId = null)
    {
        var down = On(date, ignorePlanId).Select(p => p.MachineId).ToHashSet();
        foreach (var j in OneOffsOn(date)) if (j.MachineId != null) down.Add(j.MachineId.Value);
        return down;
    }

    // Machines with a job between from and to (open: any of its planned days; done: its completed date)
    public HashSet<int> MachinesWithJobs(DateTime from, DateTime to, int? ignorePlanId = null)
    {
        var ids = new HashSet<int>();
        foreach (var (machineId, list) in byMachine)
            if (list.Any(p => (ignorePlanId == null || p.PlanId != ignorePlanId)
                              && (p.Status == "Done" && completedOn.TryGetValue(p.PlanId, out var c)
                                    ? c >= from && c <= to
                                    : MntJobDays.Dates(p).Any(d => d >= from && d <= to))))
                ids.Add(machineId);
        return ids;
    }

    // Dates of other jobs on a machine (open: every planned day; done: completed date)
    public IEnumerable<DateTime> JobDates(int machineId, int? ignorePlanId = null) =>
        byMachine.TryGetValue(machineId, out var list)
            ? list.Where(p => ignorePlanId == null || p.PlanId != ignorePlanId)
                  .SelectMany(p => p.Status == "Done" && completedOn.TryGetValue(p.PlanId, out var c) ? new List<DateTime> { c } : MntJobDays.Dates(p))
            : Enumerable.Empty<DateTime>();

    // Mech / Elec hours booked on a day, for machines on a site (null = every site): each job's hours
    // for that day of it (its reported issues included), plus one-off jobs (no machine = any site)
    public (decimal Mech, decimal Elec) Load(DateTime date, string? site, int? ignorePlanId = null)
    {
        decimal m = 0, e = 0;
        foreach (var (p, i) in Entries(date, ignorePlanId))
        {
            if (site != null && machines.TryGetValue(p.MachineId, out var mc) && !MntLabour.SameSite(mc.Site, site)) continue;
            if (!tasks.TryGetValue(p.TaskId, out var t)) continue;
            var day = MntJobDays.Day(t, i, p.Issues);
            m += day.MechHours;
            e += day.ElecHours;
        }
        foreach (var j in OneOffsOn(date))
        {
            if (site != null && j.MachineId != null && machines.TryGetValue(j.MachineId.Value, out var mc) && !MntLabour.SameSite(mc.Site, site)) continue;
            m += j.MechHours;
            e += j.ElecHours;
        }
        return (m, e);
    }
}

// ============================================================
// RULE RESOLVER — the machine's effective rules for a date, with the reason a date is rejected.
//   AllowedDays:       most specific scope wins (Machine > Type > Group > Department); at that
//                      level a dated (temporary) rule beats an undated one; several rules there
//                      add their days together. No AllowedDays rule = the default days setting.
//   MaxConcurrentDown: "max machines per day" – every matching rule must hold.
//   MaxPerWeek:        every matching rule must hold: machines in scope with a job (planned, or done)
//                      in the same Saturday–Friday week, this one included, may not exceed it.
//   Blackout:          any matching blackout blocks the date.
//   MinGapDays:        the largest matching gap; same-day jobs on one machine are allowed (one stop).
//   DoTogetherDays:    the largest matching window: the planner books a machine's tasks due within it
//                      of each other on one stop (see MntPlanner.Run). Not a limit, so not in Check.
// ============================================================

public sealed record MntRuleCheck(bool Ok, List<string> Reasons);

public sealed class MntRuleResolver
{
    readonly MntWorld w;
    public MntRuleResolver(MntWorld world) { w = world; }

    static int Level(string scopeType) => scopeType switch
    {
        "Machine" => 4, "Type" => 3, "Group" => 2, "Department" => 1, _ => 0
    };

    public static bool InRange(MntRule r, DateTime d) =>
        (r.DateFrom == null || d >= r.DateFrom) && (r.DateTo == null || d <= r.DateTo);

    static bool Dated(MntRule r) => r.DateFrom != null || r.DateTo != null;

    public bool InScope(MntRule r, MntMachine m) => r.ScopeType switch
    {
        "Machine"    => r.ScopeId == m.MachineId,
        "Type"       => r.ScopeId == m.MachineTypeId,
        "Group"      => r.ScopeId == m.MachineGroupId,
        "Department" => r.ScopeId == m.DepartmentId,
        _            => false
    };

    public string ScopeName(MntRule r) => ScopeName(r.ScopeType, r.ScopeId);

    public string ScopeName(string scopeType, int scopeId) => scopeType switch
    {
        "Machine"    => w.MachineCode(scopeId),
        "Type"       => w.TypeName(scopeId),
        "Group"      => w.GroupName(scopeId),
        "Department" => w.DeptName(scopeId),
        _            => "?"
    };

    public IEnumerable<MntRule> Matching(MntMachine m) => w.Rules.Where(r => InScope(r, m));

    // Allowed weekdays on a date, and the rules that set them (empty = default setting)
    public (int Mask, List<MntRule> From) AllowedDays(MntMachine m, DateTime date)
    {
        var candidates = Matching(m).Where(r => r.RuleKind == "AllowedDays" && InRange(r, date)).ToList();
        if (candidates.Count == 0) return (w.Settings.DefaultAllowedDaysMask, new());
        var top  = candidates.Max(r => Level(r.ScopeType));
        var atTop = candidates.Where(r => Level(r.ScopeType) == top).ToList();
        var use  = atTop.Any(Dated) ? atTop.Where(Dated).ToList() : atTop;
        return (use.Aggregate(0, (mask, r) => mask | (r.DaysMask ?? 0)), use);
    }

    public string AllowedDaysText(MntMachine m, DateTime date)
    {
        var (mask, from) = AllowedDays(m, date);
        var who = from.Count == 0 ? "default" : string.Join(", ", from.Select(ScopeName).Distinct());
        return $"{who} = {MntDates.MaskText(mask)} only";
    }

    // "Do together" window for a machine on a date: tasks due within this many days share a stop (0 = off)
    public int DoTogetherDays(MntMachine m, DateTime date) =>
        Matching(m).Where(r => r.RuleKind == "DoTogetherDays" && r.IntValue > 0 && InRange(r, date))
                   .Select(r => r.IntValue!.Value).DefaultIfEmpty(0).Max();

    // The machine may come down that day at all: an allowed day with no blackout (a multi-day job's
    // later days go on the next such day; Check then applies the rest of the rules)
    public bool MayBeDown(MntMachine m, DateTime date) =>
        (AllowedDays(m, date).Mask & MntDates.DayBit(date)) != 0
        && !Matching(m).Any(r => r.RuleKind == "Blackout" && InRange(r, date));

    public MntRuleCheck Check(MntMachine m, DateTime date, int? ignorePlanId = null)
    {
        var reasons = new List<string>();

        var (mask, _) = AllowedDays(m, date);
        if ((mask & MntDates.DayBit(date)) == 0)
            reasons.Add(AllowedDaysText(m, date));

        var matching = Matching(m).Where(r => InRange(r, date)).ToList();

        foreach (var r in matching.Where(r => r.RuleKind == "Blackout"))
            reasons.Add($"blackout: {r.Name}");

        var concurrencyRules = matching.Where(r => r.RuleKind == "MaxConcurrentDown" && r.IntValue != null).ToList();
        if (concurrencyRules.Count > 0)
        {
            var down = w.Bookings.MachinesDown(date, ignorePlanId);
            down.Remove(m.MachineId);
            foreach (var r in concurrencyRules)
            {
                var already = down.Count(id => w.Machines.TryGetValue(id, out var other) && InScope(r, other));
                if (already + 1 > r.IntValue)
                    reasons.Add($"max {r.IntValue} a day in {ScopeName(r)} ({already} already that day)");
            }
        }

        var weeklyRules = matching.Where(r => r.RuleKind == "MaxPerWeek" && r.IntValue != null).ToList();
        if (weeklyRules.Count > 0)
        {
            var saturday = MntReports.Saturday(date);
            var inWeek = w.Bookings.MachinesWithJobs(saturday, saturday.AddDays(6), ignorePlanId);
            inWeek.Remove(m.MachineId);
            foreach (var r in weeklyRules)
            {
                var already = inWeek.Count(id => w.Machines.TryGetValue(id, out var other) && InScope(r, other));
                if (already + 1 > r.IntValue)
                    reasons.Add($"max {r.IntValue} a week in {ScopeName(r)} ({already} already w/c {MntDates.Short(saturday)})");
            }
        }

        var gap = matching.Where(r => r.RuleKind == "MinGapDays" && r.IntValue > 0).Select(r => r.IntValue!.Value).DefaultIfEmpty(0).Max();
        if (gap > 0)
        {
            var clash = w.Bookings.JobDates(m.MachineId, ignorePlanId)
                .Where(d => d != date && Math.Abs((d - date).TotalDays) < gap)
                .OrderBy(d => Math.Abs((d - date).TotalDays))
                .Cast<DateTime?>().FirstOrDefault();
            if (clash != null)
                reasons.Add($"min gap {gap} days ({m.Code} has a job {MntDates.Short(clash.Value)})");
        }

        return new MntRuleCheck(reasons.Count == 0, reasons);
    }

    // For the Rules page preview: every rule that touches the machine, and what it does today
    public List<object> Effective(MntMachine m, DateTime today)
    {
        var (_, allowedFrom) = AllowedDays(m, today);
        var winners = allowedFrom.Select(r => r.RuleId).ToHashSet();
        return Matching(m)
            .OrderBy(r => r.RuleKind).ThenByDescending(r => Level(r.ScopeType))
            .Select(r => (object)new
            {
                r.RuleId, r.Name, r.ScopeType, r.ScopeId, scopeName = ScopeName(r), r.RuleKind,
                r.DaysMask, days = r.DaysMask != null ? MntDates.MaskText(r.DaysMask.Value) : null,
                r.IntValue,
                dateFrom = r.DateFrom.HasValue ? MntDates.Ymd(r.DateFrom.Value) : null,
                dateTo   = r.DateTo.HasValue ? MntDates.Ymd(r.DateTo.Value) : null,
                status = r.RuleKind != "AllowedDays"
                    ? (InRange(r, today) ? "Applies" : (r.DateTo < today ? "Expired" : "Not yet in force"))
                    : winners.Contains(r.RuleId) ? "Applies"
                    : !InRange(r, today) ? (r.DateTo < today ? "Expired" : "Not yet in force")
                    : "Overridden by a more specific rule"
            })
            .ToList();
    }
}

// ============================================================
// LABOUR — available hours by day and trade
//   1. rostered hours from each person's shift pattern
//   2. less absences (full day = all rostered hours; AM/PM = half; Hours = stated hours)
//      Approved holidays count; Requested ones only with the "include requested" setting.
//      Open-ended sickness runs to the day before ExpectedReturnDate (today + default if blank or past).
//   3. × MaintenanceAllocationPct (the rest is breakdown cover)
//   4. + additions (overtime, contractors, cover)
//   5. − planned task hours (MntBookings)
// Multi-skilled people form a shared pool that covers whichever trade is short.
// People in: everyone with planned-work hours that day, plus one per addition (overtime, contractor,
// cover) for someone not already counted — checked against a task's crew size (MechPeople/ElecPeople),
// which has to come from one shift (a days and an afternoons electrician are never in together).
// Apprentices are counted (Apprentices: rostered and not off, or on overtime) but add no hours or heads.
// ============================================================

public sealed class MntTradeCap
{
    public decimal Rostered  { get; set; }   // from shift patterns
    public decimal Absent    { get; set; }   // deducted absence hours
    public decimal Tentative { get; set; }   // requested holidays not deducted
    public decimal Allocated { get; set; }   // (rostered − absent) × allocation %
    public decimal Additions { get; set; }
    public int     People    { get; set; }   // heads in for planned work
    public decimal Capacity => Allocated + Additions;

    // Heads by the shift they're on (Days, Afternoons, Nights…); AnyShift = overtime/contractor/cover
    // heads, whose shift isn't recorded, so they can join whichever shift needs them
    public Dictionary<string, int> ByShift { get; } = new(StringComparer.OrdinalIgnoreCase);
    public int AnyShift { get; set; }
    public int On(string shift) => ByShift.TryGetValue(shift, out var n) ? n : 0;
}

public sealed class MntDayCap
{
    public DateTime    Date  { get; init; }
    public MntTradeCap Mech  { get; } = new();
    public MntTradeCap Elec  { get; } = new();
    public MntTradeCap Multi { get; } = new();
    public int         Apprentices { get; set; }   // in that day, not in the labour pool

    public MntTradeCap For(string trade) => trade switch { "Elec" => Elec, "Multi" => Multi, _ => Mech };

    // Hours short when mech/elec hours are booked: what Mech and Elec can't cover, less the multi pool
    public decimal Shortfall(decimal mech, decimal elec)
    {
        var over = Math.Max(0, mech - Mech.Capacity) + Math.Max(0, elec - Elec.Capacity);
        return Math.Max(0, Math.Round(over - Multi.Capacity, 2));
    }

    // Free hours for a trade once mech/elec are booked, counting what's left of the multi pool
    public decimal Free(string trade, decimal mech, decimal elec)
    {
        var overM = Math.Max(0, mech - Mech.Capacity);
        var overE = Math.Max(0, elec - Elec.Capacity);
        var multiLeft = Math.Max(0, Multi.Capacity - overM - overE);
        var own = trade == "Elec" ? Math.Max(0, Elec.Capacity - elec) : Math.Max(0, Mech.Capacity - mech);
        return Math.Round(own + multiLeft, 2);
    }

    // Trades a job's crew can't be found for. The crew has to be in together, so it must come from one
    // shift (plus anyone on overtime/cover): Mech/Elec people short of the crew on that shift, less the
    // multi-skilled on it (each covers one gap). Empty = some shift has the crew. Jobs share people
    // through the day, so this is per job; the hours check covers the day's total load.
    public List<string> CrewShort(int mechPeople, int elecPeople)
    {
        if (mechPeople <= 0 && elecPeople <= 0) return new();
        var shifts = Mech.ByShift.Keys.Concat(Elec.ByShift.Keys).Concat(Multi.ByShift.Keys)
            .Distinct(StringComparer.OrdinalIgnoreCase).DefaultIfEmpty("").ToList();
        (int M, int E)? best = null;
        foreach (var s in shifts)
        {
            var gapM = Math.Max(0, mechPeople - Mech.On(s) - Mech.AnyShift);
            var gapE = Math.Max(0, elecPeople - Elec.On(s) - Elec.AnyShift);
            if (gapM + gapE <= Multi.On(s) + Multi.AnyShift) return new();
            if (best == null || gapM + gapE < best.Value.M + best.Value.E) best = (gapM, gapE);
        }
        var trades = new List<string>();
        if (best!.Value.M > 0) trades.Add("Mech");
        if (best.Value.E > 0) trades.Add("Elec");
        return trades;
    }

    // Who's in on each shift (Days first, then Afternoons, Nights, anything else), for the Labour page
    // and Plan board; overtime/cover heads are listed as "Extra"
    public List<MntShiftCover> Cover()
    {
        static int Order(string s) => s.ToLowerInvariant() switch { "days" => 0, "afternoons" => 1, "nights" => 2, _ => 3 };
        var rows = Mech.ByShift.Keys.Concat(Elec.ByShift.Keys).Concat(Multi.ByShift.Keys)
            .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(Order).ThenBy(s => s)
            .Select(s => new MntShiftCover(s, Mech.On(s), Elec.On(s), Multi.On(s)))
            .ToList();
        if (Mech.AnyShift + Elec.AnyShift + Multi.AnyShift > 0)
            rows.Add(new MntShiftCover("Extra", Mech.AnyShift, Elec.AnyShift, Multi.AnyShift));
        return rows;
    }
}

public sealed record MntShiftCover(string Shift, int Mech, int Elec, int Multi);

// TentativeHours: a requested holiday's hours, shown but not deducted
public sealed record MntPersonDay(decimal Rostered, string? Shift, MntLabourAbsence? Absence, decimal AbsentHours,
    decimal TentativeHours, decimal Available);

public sealed class MntLabour
{
    readonly List<MntLabourPerson> people;
    readonly Dictionary<int, (int Length, DateTime Start, List<(string Shift, decimal Hours)> Days)> patterns = new();
    readonly List<MntLabourAbsence> absences;
    readonly List<MntLabourAddition> additions;
    readonly MntSettings settings;
    readonly DateTime today;
    readonly Dictionary<(DateTime, string?), MntDayCap> cache = new();

    public IReadOnlyList<MntLabourPerson> People => people;
    public IReadOnlyList<MntLabourAbsence> Absences => absences;
    public IReadOnlyList<MntLabourAddition> Additions => additions;

    public MntLabour(List<MntLabourPerson> people, List<MntShiftPattern> patterns, List<MntLabourAbsence> absences,
        List<MntLabourAddition> additions, MntSettings settings, DateTime today)
    {
        this.people = people;
        this.absences = absences;
        this.additions = additions;
        this.settings = settings;
        this.today = today;
        foreach (var p in patterns)
            this.patterns[p.ShiftPatternId] = (Math.Max(1, p.CycleLengthDays), p.CycleStartDate.Date, ParseDays(p.DaysJson));
    }

    // DaysJson entries: {"shift":"Days","hours":12}, a bare number of hours, or null / {"hours":0} for off
    public static List<(string Shift, decimal Hours)> ParseDays(string? json)
    {
        var days = new List<(string, decimal)>();
        if (string.IsNullOrWhiteSpace(json)) return days;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return days;
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                if (el.ValueKind == JsonValueKind.Number) { var h = el.GetDecimal(); days.Add((h > 0 ? "On" : "Off", h)); continue; }
                if (el.ValueKind != JsonValueKind.Object) { days.Add(("Off", 0)); continue; }
                var hours = el.TryGetProperty("hours", out var hv) && hv.ValueKind == JsonValueKind.Number ? hv.GetDecimal() : 0;
                var shift = el.TryGetProperty("shift", out var sv) && sv.ValueKind == JsonValueKind.String ? sv.GetString() ?? "" : "";
                days.Add((hours > 0 ? (shift == "" ? "On" : shift) : "Off", Math.Max(0, hours)));
            }
        }
        catch (JsonException) { }
        return days;
    }

    // Null or blank site on either side matches any site
    public static bool SameSite(string? a, string? b) =>
        string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b) || string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);

    public bool Employed(MntLabourPerson p, DateTime d) =>
        p.Active && (p.StartDate == null || d >= p.StartDate) && (p.EndDate == null || d <= p.EndDate);

    public (string? Shift, decimal Hours) Rostered(MntLabourPerson p, DateTime d)
    {
        if (!Employed(p, d) || p.ShiftPatternId == null || !patterns.TryGetValue(p.ShiftPatternId.Value, out var pat) || pat.Days.Count == 0)
            return (null, 0);
        var idx = (int)(((d.Date - pat.Start).Days % pat.Length + pat.Length) % pat.Length);
        return idx < pat.Days.Count ? pat.Days[idx] : ("Off", 0);
    }

    // Last day off for an absence: EndDate, or for open-ended sickness the day before the
    // expected return. With no expected return (or one that has passed while they're still off)
    // they're planned as back the default number of days after today, or after the first day
    // off if that's still to come.
    public DateTime LastDayOff(MntLabourAbsence a) => LastDayOff(a, today, settings);

    public static DateTime LastDayOff(MntLabourAbsence a, DateTime today, MntSettings settings)
    {
        if (a.EndDate != null) return a.EndDate.Value;
        var back = a.ExpectedReturnDate;
        if (back == null || back <= today)
            back = (a.StartDate > today ? a.StartDate : today).AddDays(settings.SicknessDefaultReturnDays);
        return back.Value.AddDays(-1) < a.StartDate ? a.StartDate : back.Value.AddDays(-1);
    }

    public bool Counts(MntLabourAbsence a) =>
        a.Status == "Approved" || (a.Status == "Requested" && settings.IncludeRequestedHolidays);

    public MntPersonDay PersonDay(MntLabourPerson p, DateTime d)
    {
        var (shift, rostered) = Rostered(p, d);
        var abs = absences
            .Where(a => a.PersonId == p.PersonId && a.Status != "Cancelled" && a.StartDate <= d && LastDayOff(a) >= d)
            .OrderByDescending(a => a.Status == "Approved").ThenByDescending(a => a.Portion == "Full")
            .FirstOrDefault();
        decimal absent = 0, tentative = 0;
        if (abs != null)
        {
            var hours = abs.Portion switch
            {
                "AM" or "PM" => rostered / 2,
                "Hours"      => Math.Min(rostered, abs.Hours ?? 0),
                _            => rostered
            };
            if (Counts(abs)) absent = hours;
            else tentative = hours;
        }
        // Apprentices are never available for planned work: they don't count as labour
        var available = p.IsApprentice ? 0 : Math.Round((rostered - absent) * p.MaintenanceAllocationPct / 100m, 2);
        return new MntPersonDay(rostered, shift, abs, absent, tentative, available);
    }

    // Capacity on a day for one site (null = all sites), optionally only some people (filter bar)
    public MntDayCap Day(DateTime d, string? site, Func<MntLabourPerson, bool>? personFilter = null)
    {
        var key = (d.Date, site);
        if (personFilter == null && cache.TryGetValue(key, out var hit)) return hit;

        var cap = new MntDayCap { Date = d.Date };
        var inToday = new HashSet<int>();
        foreach (var p in people)
        {
            if (!SameSite(p.Site, site) || (personFilter != null && !personFilter(p))) continue;
            var pd = PersonDay(p, d);
            if (p.IsApprentice)
            {
                if (pd.Rostered - pd.AbsentHours > 0 && inToday.Add(p.PersonId)) cap.Apprentices++;
                continue;
            }
            var t = cap.For(p.Trade);
            t.Rostered += pd.Rostered;
            t.Absent += pd.AbsentHours;
            t.Tentative += pd.TentativeHours;
            t.Allocated += pd.Available;
            if (pd.Available > 0)
            {
                t.People++;
                var shift = pd.Shift ?? "On";
                t.ByShift[shift] = t.On(shift) + 1;
                inToday.Add(p.PersonId);
            }
        }
        var byId = people.ToDictionary(p => p.PersonId);
        foreach (var a in additions.Where(a => a.Date == d.Date))
        {
            var person = a.PersonId != null && byId.TryGetValue(a.PersonId.Value, out var pp) ? pp : null;
            if (!SameSite(a.Site ?? person?.Site, site)) continue;
            if (personFilter != null && person != null && !personFilter(person)) continue;
            if (person?.IsApprentice == true)
            {
                // An apprentice's overtime: counted as in that day, but still not labour
                if (a.Hours > 0 && inToday.Add(person.PersonId)) cap.Apprentices++;
                continue;
            }
            cap.For(a.Trade).Additions += a.Hours;
            // A contractor/cover entry, or overtime by someone not otherwise in, is one more person
            if (a.Hours > 0 && (person == null || inToday.Add(person.PersonId)))
            {
                cap.For(a.Trade).People++;
                cap.For(a.Trade).AnyShift++;
            }
        }
        if (personFilter == null) cache[key] = cap;
        return cap;
    }
}

// ============================================================
// SLOT FINDER — first date in a window that passes the machine's rules and has the labour
// ============================================================

public sealed class MntSlotResult
{
    public DateTime? Date { get; set; }
    public string? ExtraDates { get; set; }   // a multi-day job's later days (MntPlan.ExtraDates)
    public Dictionary<string, int> Rejected { get; } = new();

    // Add another search's rejected days (e.g. before and after the due date)
    public MntSlotResult Including(MntSlotResult other)
    {
        foreach (var (k, v) in other.Rejected) Rejected[k] = Rejected.GetValueOrDefault(k) + v;
        return this;
    }

    // e.g. "4 days skipped: 4SP = Tue only ×3, labour short (Mech) ×1"
    public string? Summary()
    {
        if (Rejected.Count == 0) return null;
        var total = Rejected.Values.Sum();
        var text = $"{total} day{(total == 1 ? "" : "s")} skipped: " +
                   string.Join(", ", Rejected.OrderByDescending(kv => kv.Value).Select(kv => $"{kv.Key} ×{kv.Value}"));
        return text.Length > 480 ? text[..480] + "…" : text;
    }
}

// A job placed from a start date: its dates, and the first rule / labour problem on any of its days
public sealed record MntJobAt(List<DateTime> Dates, string? RuleProblem, string? LabourProblem)
{
    public string? ExtraDates => MntJobDays.Extra(Dates.Skip(1));
}

public static class MntSlots
{
    // Labour for one day of a task on a date: crew size first, then hours against what's free.
    // issues: the reported issues going with the job (they add to its days and labour).
    public static string? LabourProblem(MntWorld w, MntMachine m, MntTask t, DateTime d, int? ignorePlanId = null, int day = 0,
        IReadOnlyCollection<MntReportedIssue>? issues = null)
    {
        var td = MntJobDays.Day(t, day, issues);
        if (td.MechHours <= 0 && td.ElecHours <= 0) return null;
        var cap = w.Labour.Day(d, m.Site);
        var crew = cap.CrewShort(td.MechPeople, td.ElecPeople);
        if (crew.Count > 0) return $"too few people ({string.Join("+", crew)})";
        var (bm, be) = w.Bookings.Load(d, m.Site, ignorePlanId);
        var shortBy = cap.Shortfall(bm + td.MechHours, be + td.ElecHours);
        if (shortBy <= 0) return null;
        var trades = new List<string>();
        if (td.MechHours > 0 && bm + td.MechHours > cap.Mech.Capacity) trades.Add("Mech");
        if (td.ElecHours > 0 && be + td.ElecHours > cap.Elec.Capacity) trades.Add("Elec");
        return $"labour short ({(trades.Count == 0 ? "Mech/Elec" : string.Join("+", trades))})";
    }

    // The job starting on `start`: day 1 on that date, each later day on the next date (within a week)
    // the machine may come down — so a Friday oven day takes its twister day on Monday when weekends
    // aren't allowed. Every day must then pass the full rules and have its own labour.
    public static MntJobAt At(MntWorld w, MntMachine m, MntTask t, DateTime start, int? ignorePlanId = null,
        IReadOnlyCollection<MntReportedIssue>? issues = null)
    {
        var days = MntJobDays.Days(t, issues);
        var dates = new List<DateTime>();
        string? rule = null, labour = null;
        string Why(int i, string reason)
        {
            var key = reason.StartsWith("min gap") ? "min gap" : reason;
            return days.Count < 2 ? key : $"{MntJobDays.DayLabel(t, i, issues)}: {key}";
        }

        for (var i = 0; i < days.Count; i++)
        {
            var d = start.Date;
            if (i > 0)
            {
                d = Enumerable.Range(1, 7).Select(k => dates[i - 1].AddDays(k)).FirstOrDefault(x => w.RuleResolver.MayBeDown(m, x));
                if (d == default) { rule ??= Why(i, "no allowed day within a week"); break; }
            }
            dates.Add(d);
            if (rule == null)
            {
                var check = w.RuleResolver.Check(m, d, ignorePlanId);
                if (!check.Ok) rule = Why(i, check.Reasons[0]);
            }
            labour ??= LabourProblem(w, m, t, d, ignorePlanId, i, issues) is { } problem ? Why(i, problem) : null;
        }
        return new MntJobAt(dates, rule, labour);
    }

    // The first day from..to a job fits. Only the planner and absence re-slotting search, so days in an
    // issued week are skipped: what's been issued only changes by hand (or by an approved proposal).
    public static MntSlotResult Find(MntWorld w, MntMachine m, MntTask t, DateTime from, DateTime to, int? ignorePlanId = null,
        IReadOnlyCollection<MntReportedIssue>? issues = null)
    {
        var result = new MntSlotResult();
        for (var d = from.Date; d <= to.Date; d = d.AddDays(1))
        {
            var at = At(w, m, t, d, ignorePlanId, issues);
            var problem = at.Dates.Any(w.IsFrozen) ? "week issued" : at.RuleProblem ?? at.LabourProblem;
            if (problem != null)
            {
                result.Rejected[problem] = result.Rejected.GetValueOrDefault(problem) + 1;
                continue;
            }
            result.Date = d;
            result.ExtraDates = at.ExtraDates;
            return result;
        }
        return result;
    }
}
