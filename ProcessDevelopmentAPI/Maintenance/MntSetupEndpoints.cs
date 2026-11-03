using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — API under /api/mnt (all signed in; changes need a maintenance manager).
// This file: lookups, settings, departments, groups, machine types, machines, task library,
// rules (with audit and preview) and run hours. Labour and plan endpoints are in their own files.
// ============================================================

public static partial class MntEndpoints
{
    public static void MapMaintenance(this WebApplication app)
    {
        var mnt = app.MapGroup("/api/mnt").RequireAuthorization();
        MapSetup(mnt);
        MapRules(mnt);
        MapHours(mnt);
        MapLabour(mnt);
        MapPlan(mnt);
        MapOneOffs(mnt);
        MapIssues(mnt);
        MapReports(mnt);
    }

    static IResult Bad(string message) => Results.BadRequest(new { success = false, message });
    static IResult NotFound(string what) => Results.NotFound(new { success = false, message = $"{what} not found." });
    static string? Clean(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : (s.Trim().Length > max ? s.Trim()[..max] : s.Trim());

    // ── Lookups, settings ─────────────────────────────────────────────────────

    static void MapSetup(RouteGroupBuilder mnt)
    {
        // Everything the filter bar and pickers need, in one call
        mnt.MapGet("/meta", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var depts    = await db.MntDepartments.AsNoTracking().OrderBy(d => d.SortOrder).ThenBy(d => d.Name).ToListAsync();
            var groups   = await db.MntMachineGroups.AsNoTracking().OrderBy(g => g.SortOrder).ThenBy(g => g.Name).ToListAsync();
            var types    = await db.MntMachineTypes.AsNoTracking().OrderBy(t => t.Name).ToListAsync();
            var machines = await db.MntMachines.AsNoTracking().OrderBy(m => m.Code).ToListAsync();
            var people   = await db.MntLabourPeople.AsNoTracking().Select(p => p.Site).ToListAsync();
            var sites = depts.Select(d => d.Site).Concat(machines.Select(m => m.Site)).Concat(people)
                .Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(s => s).ToList();

            return Results.Ok(new
            {
                isManager = MntAuth.IsManager(user),
                userName  = MntAuth.Name(user),
                today     = MntDates.Ymd(DateTime.Today),
                thisWeek  = MntDates.IsoWeek(DateTime.Today),
                sites, departments = depts, groups, types, machines,
                delayReasons = MntCodes.DelayReasons.Select(kv => new { code = kv.Key, text = kv.Value }),
                settings = await MntSettings.Load(db)
            });
        });

        mnt.MapGet("/settings", async (AppDbContext db) => Results.Ok(await MntSettings.Load(db)));

        mnt.MapPut("/settings", async (MntSettings request, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change settings");
            var s = new MntSettings
            {
                HorizonDays               = Math.Clamp(request.HorizonDays, 1, 365),
                RunRateDays               = Math.Clamp(request.RunRateDays, 1, 365),
                IncludeRequestedHolidays  = request.IncludeRequestedHolidays,
                SicknessDefaultReturnDays = Math.Clamp(request.SicknessDefaultReturnDays, 1, 90),
                DefaultAllowedDaysMask    = Math.Clamp(request.DefaultAllowedDaysMask, 1, 127),
                SearchAfterDueDays        = Math.Clamp(request.SearchAfterDueDays, 7, 365)
            };
            await s.Save(db);
            return Results.Ok(new { success = true, message = "Settings saved.", settings = s });
        });

        // ── Departments ──────────────────────────────────────────────────────

        mnt.MapGet("/departments", async (AppDbContext db) =>
            Results.Ok(await db.MntDepartments.AsNoTracking().OrderBy(d => d.SortOrder).ThenBy(d => d.Name).ToListAsync()));

        mnt.MapPost("/departments", async (MntDepartmentRequest r, ClaimsPrincipal user, AppDbContext db) =>
            await SaveDepartment(null, r, user, db));
        mnt.MapPut("/departments/{id:int}", async (int id, MntDepartmentRequest r, ClaimsPrincipal user, AppDbContext db) =>
            await SaveDepartment(id, r, user, db));

        // ── Machine groups ───────────────────────────────────────────────────

        mnt.MapGet("/groups", async (int? dept, AppDbContext db) =>
            Results.Ok(await db.MntMachineGroups.AsNoTracking()
                .Where(g => dept == null || g.DepartmentId == dept)
                .OrderBy(g => g.SortOrder).ThenBy(g => g.Name).ToListAsync()));

        mnt.MapPost("/groups", async (MntGroupRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveGroup(null, r, user, db));
        mnt.MapPut("/groups/{id:int}", async (int id, MntGroupRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveGroup(id, r, user, db));

        // ── Machine types ────────────────────────────────────────────────────

        mnt.MapGet("/machine-types", async (AppDbContext db) =>
            Results.Ok(await db.MntMachineTypes.AsNoTracking().OrderBy(t => t.Name).ToListAsync()));

        mnt.MapPost("/machine-types", async (MntTypeRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveType(null, r, user, db));
        mnt.MapPut("/machine-types/{id:int}", async (int id, MntTypeRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveType(id, r, user, db));

        // ── Machines ─────────────────────────────────────────────────────────

        mnt.MapGet("/machines", async ([AsParameters] MntFilter f, AppDbContext db) =>
        {
            var machines = await db.MntMachines.AsNoTracking().OrderBy(m => m.Code).ToListAsync();
            return Results.Ok(machines.Where(f.Machine));
        });

        mnt.MapPost("/machines", async (MntMachineRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveMachine(null, r, user, db));
        mnt.MapPut("/machines/{id:int}", async (int id, MntMachineRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveMachine(id, r, user, db));

        // SCADA machine columns, and which machine (if any) each one is mapped to
        mnt.MapGet("/machines/scada-keys", async (AppDbContext db) =>
        {
            var keys = await ScadaKeys(db);
            var mapped = await db.MntMachines.AsNoTracking().Where(m => m.ScadaKey != null)
                .Select(m => new { m.ScadaKey, m.MachineId, m.Code }).ToListAsync();
            return Results.Ok(keys.Select(k =>
            {
                var m = mapped.FirstOrDefault(x => string.Equals(x.ScadaKey, k.Key, StringComparison.OrdinalIgnoreCase));
                return new { scadaKey = k.Key, hours = k.Hours, machineId = m?.MachineId, machineCode = m?.Code };
            }));
        });

        // Add a machine for each chosen SCADA column (code and name = the column, hours from SCADA),
        // all in one department and type – change any of them afterwards with Edit. Columns that
        // already have a machine (or whose code is taken) are skipped.
        mnt.MapPost("/machines/from-scada", async (MntMachinesFromScadaRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change setup");
            var dept = await db.MntDepartments.FindAsync(r.DepartmentId);
            if (dept == null) return Bad("Choose the machines' department.");
            if (!await db.MntMachineTypes.AnyAsync(t => t.MachineTypeId == r.MachineTypeId)) return Bad("Choose the machine type.");
            if (r.MachineGroupId != null && !await db.MntMachineGroups.AnyAsync(g => g.MachineGroupId == r.MachineGroupId && g.DepartmentId == r.DepartmentId))
                return Bad("That group isn't in the chosen department.");

            var live = (await ScadaKeys(db)).Select(k => k.Key).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var wanted = (r.ScadaKeys ?? new List<string>())
                .Select(k => (k ?? "").Trim())
                .Where(k => k.Length is > 0 and <= 50 && live.Contains(k))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            if (wanted.Count == 0) return Bad("Tick at least one SCADA machine.");

            var existing = await db.MntMachines.AsNoTracking().Select(m => new { m.Code, m.ScadaKey, m.HoursSource }).ToListAsync();
            var added   = new List<string>();
            var skipped = new List<string>();
            foreach (var key in wanted)
            {
                if (existing.Any(m => string.Equals(m.Code, key, StringComparison.OrdinalIgnoreCase)
                                   || (m.HoursSource == "Scada" && string.Equals(m.ScadaKey, key, StringComparison.OrdinalIgnoreCase))))
                {
                    skipped.Add(key);
                    continue;
                }
                db.MntMachines.Add(new MntMachine
                {
                    Code = key, Name = key, MachineTypeId = r.MachineTypeId, DepartmentId = r.DepartmentId,
                    MachineGroupId = r.MachineGroupId, Site = dept.Site, HoursSource = "Scada", ScadaKey = key, Active = true
                });
                added.Add(key);
            }
            if (added.Count > 0)
            {
                await db.SaveChangesAsync();
                await MntPlanner.EnsureStates(db);
            }

            var message = $"Added {added.Count} machine{(added.Count == 1 ? "" : "s")} from SCADA."
                        + (skipped.Count > 0 ? $" Skipped {string.Join(", ", skipped)} (already set up)." : "");
            return Results.Ok(new { success = true, message, added, skipped });
        });

        // ── Task library ─────────────────────────────────────────────────────

        mnt.MapGet("/tasks", async (int? type, AppDbContext db) =>
        {
            var tasks = await db.MntTasks.AsNoTracking().Where(t => type == null || t.MachineTypeId == type)
                .OrderBy(t => t.MachineTypeId).ThenBy(t => t.Name).ToListAsync();
            return Results.Ok(tasks.Select(TaskView));
        });

        mnt.MapPost("/tasks", async (MntTaskRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveTask(null, r, user, db));
        mnt.MapPut("/tasks/{id:int}", async (int id, MntTaskRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveTask(id, r, user, db));
    }

    static async Task<IResult> SaveDepartment(int? id, MntDepartmentRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change setup");
        var name = Clean(r.Name, 100);
        if (name == null) return Bad("Enter a department name.");
        var row = id == null ? new MntDepartment() : await db.MntDepartments.FindAsync(id.Value);
        if (row == null) return NotFound("Department");
        if (await db.MntDepartments.AnyAsync(d => d.Name == name && d.Site == Clean(r.Site, 100) && d.DepartmentId != row.DepartmentId))
            return Bad($"There is already a {name} department on that site.");
        row.Name = name;
        row.Site = Clean(r.Site, 100);
        row.SortOrder = r.SortOrder;
        row.Active = r.Active;
        if (id == null) db.MntDepartments.Add(row);
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Department saved.", item = row });
    }

    static async Task<IResult> SaveGroup(int? id, MntGroupRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change setup");
        var name = Clean(r.Name, 100);
        if (name == null) return Bad("Enter a group name.");
        if (!await db.MntDepartments.AnyAsync(d => d.DepartmentId == r.DepartmentId)) return Bad("Choose the group's department.");
        var row = id == null ? new MntMachineGroup() : await db.MntMachineGroups.FindAsync(id.Value);
        if (row == null) return NotFound("Group");
        if (id != null && row.DepartmentId != r.DepartmentId
            && await db.MntMachines.AnyAsync(m => m.MachineGroupId == id && m.DepartmentId != r.DepartmentId))
            return Bad("Machines in this group belong to its current department – move them first.");
        row.DepartmentId = r.DepartmentId;
        row.Name = name;
        row.SortOrder = r.SortOrder;
        row.Active = r.Active;
        if (id == null) db.MntMachineGroups.Add(row);
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Group saved.", item = row });
    }

    static async Task<IResult> SaveType(int? id, MntTypeRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change setup");
        var name = Clean(r.Name, 100);
        if (name == null) return Bad("Enter a machine type name.");
        var row = id == null ? new MntMachineType() : await db.MntMachineTypes.FindAsync(id.Value);
        if (row == null) return NotFound("Machine type");
        if (await db.MntMachineTypes.AnyAsync(t => t.Name == name && t.MachineTypeId != row.MachineTypeId))
            return Bad($"There is already a {name} machine type.");
        row.Name = name;
        row.Active = r.Active;
        if (id == null) db.MntMachineTypes.Add(row);
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Machine type saved.", item = row });
    }

    // SCADA machine columns with a value in the last 48 hours, and each one's latest total
    static async Task<List<(string Key, decimal? Hours)>> ScadaKeys(AppDbContext db)
    {
        var keys = new List<(string Key, decimal? Hours)>();
        await db.Database.OpenConnectionAsync();
        try
        {
            await using var cmd = db.Database.GetDbConnection().CreateCommand();
            cmd.CommandText = @"SELECT ScadaKey, MAX(Hours) FROM mnt.vw_ScadaRecentRunHours GROUP BY ScadaKey ORDER BY ScadaKey";
            await using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync())
                keys.Add((reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetDecimal(1)));
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
        return keys;
    }

    static async Task<IResult> SaveMachine(int? id, MntMachineRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change setup");
        var code = Clean(r.Code, 50);
        if (code == null) return Bad("Enter a machine code.");
        var dept = await db.MntDepartments.FindAsync(r.DepartmentId);
        if (dept == null) return Bad("Choose the machine's department.");
        if (!await db.MntMachineTypes.AnyAsync(t => t.MachineTypeId == r.MachineTypeId)) return Bad("Choose the machine type.");
        if (r.MachineGroupId != null && !await db.MntMachineGroups.AnyAsync(g => g.MachineGroupId == r.MachineGroupId && g.DepartmentId == r.DepartmentId))
            return Bad("That group isn't in the machine's department.");
        var source = MntCodes.HoursSources.FirstOrDefault(s => s.Equals(r.HoursSource ?? "", StringComparison.OrdinalIgnoreCase));
        if (source == null) return Bad("Hours source must be Scada, ScadaShift, Manual or None.");
        var fromScada = source is "Scada" or "ScadaShift";
        var scadaKey = Clean(r.ScadaKey, 128);
        if (source == "Scada" && scadaKey == null) return Bad("Enter the machine's SCADA column (e.g. H12).");
        if (source == "ScadaShift" && scadaKey == null) return Bad("Enter the machine's name in SCADA's shift report (e.g. PC1 or R2).");

        var row = id == null ? new MntMachine() : await db.MntMachines.FindAsync(id.Value);
        if (row == null) return NotFound("Machine");
        if (await db.MntMachines.AnyAsync(m => m.Code == code && m.MachineId != row.MachineId))
            return Bad($"Machine code {code} is already used.");
        if (scadaKey != null && fromScada
            && await db.MntMachines.AnyAsync(m => m.ScadaKey == scadaKey && m.HoursSource == source && m.MachineId != row.MachineId))
            return Bad($"SCADA {(source == "Scada" ? "column" : "machine")} {scadaKey} is already mapped to another machine.");
        if (id != null && row.MachineTypeId != r.MachineTypeId && await db.MntPlans.AnyAsync(p => p.MachineId == id && (p.Status == "Planned" || p.Status == "Missed")))
            return Bad("This machine has open planned jobs – complete or cancel them before changing its type.");

        row.Code = code;
        row.Name = Clean(r.Name, 150) ?? code;
        row.MachineTypeId = r.MachineTypeId;
        row.DepartmentId = r.DepartmentId;
        row.MachineGroupId = r.MachineGroupId;
        row.Site = Clean(r.Site, 100) ?? dept.Site;
        var nowShift = source == "ScadaShift" && row.HoursSource != "ScadaShift";
        row.HoursSource = source;
        row.ScadaKey = fromScada ? scadaKey : null;
        row.HoursResetOnService = source == "Manual" && r.HoursResetOnService;
        row.Active = r.Active;
        if (id == null) db.MntMachines.Add(row);
        // Shift-report hours already count from the last maintenance, so last done is 0 hours
        if (nowShift && id != null)
            foreach (var s in await db.MntMachineTaskStates.Where(s => s.MachineId == id).ToListAsync())
                s.LastDoneHours = 0;
        await db.SaveChangesAsync();
        await MntPlanner.EnsureStates(db);
        return Results.Ok(new { success = true, message = "Machine saved.", item = row });
    }

    static object TaskView(MntTask t) => new
    {
        t.TaskId, t.MachineTypeId, t.Name, t.Description, t.TriggerType, t.IntervalHours, t.IntervalDays,
        t.DueThresholdPct, t.MechHours, t.ElecHours, t.MechPeople, t.ElecPeople,
        days = t.DaysJson != null ? MntJobDays.Days(t) : null,
        checklist = Checklist(t.ChecklistJson), t.Active
    };

    public static List<string> Checklist(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return JsonSerializer.Deserialize<List<string>>(json) ?? new(); }
        catch (JsonException) { return new(); }
    }

    static async Task<IResult> SaveTask(int? id, MntTaskRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change the task library");
        var name = Clean(r.Name, 150);
        if (name == null) return Bad("Enter a task name.");
        if (!await db.MntMachineTypes.AnyAsync(t => t.MachineTypeId == r.MachineTypeId)) return Bad("Choose the machine type the task is for.");
        var trigger = MntCodes.TriggerTypes.FirstOrDefault(t => t.Equals(r.TriggerType ?? "", StringComparison.OrdinalIgnoreCase));
        if (trigger == null) return Bad("Trigger must be Hours, Calendar or HoursOrCalendar.");
        if (trigger != "Calendar" && !(r.IntervalHours > 0)) return Bad("Enter the interval in run hours.");
        if (trigger != "Hours" && !(r.IntervalDays > 0)) return Bad("Enter the interval in days.");
        if (r.DueThresholdPct is < 1 or > 100) return Bad("Start planning at between 1% and 100% of the interval.");
        if (r.MechHours < 0 || r.ElecHours < 0 || r.MechHours > 999 || r.ElecHours > 999) return Bad("Mech and Elec hours must be between 0 and 999.");
        if (r.MechPeople is < 0 or > 20 || r.ElecPeople is < 0 or > 20) return Bad("Mech and Elec people must be between 0 and 20.");
        if (r.MechPeople > 0 && r.MechHours <= 0) return Bad("Enter the Mech hours the crew needs (people × hours each).");
        if (r.ElecPeople > 0 && r.ElecHours <= 0) return Bad("Enter the Elec hours the crew needs (people × hours each).");

        // Done over several days (e.g. Oven, then Twister): each day its own labour; the task's
        // hours become the totals and its people the largest crew
        List<MntTaskDay>? days = null;
        if (r.Days is { Count: > 1 })
        {
            if (r.Days.Count > 5) return Bad("A task can run over at most 5 days.");
            days = new();
            foreach (var (d, i) in r.Days.Select((d, i) => (d, i)))
            {
                var dayName = Clean(d.Name, 40);
                if (dayName == null) return Bad($"Name day {i + 1} (e.g. Oven, Twister).");
                if (d.MechHours is < 0 or > 999 || d.ElecHours is < 0 or > 999) return Bad($"{dayName}: Mech and Elec hours must be between 0 and 999.");
                if (d.MechPeople is < 0 or > 20 || d.ElecPeople is < 0 or > 20) return Bad($"{dayName}: people must be between 0 and 20.");
                if (d.MechPeople > 0 && d.MechHours <= 0) return Bad($"{dayName}: enter the Mech hours the crew needs.");
                if (d.ElecPeople > 0 && d.ElecHours <= 0) return Bad($"{dayName}: enter the Elec hours the crew needs.");
                days.Add(new MntTaskDay(dayName, d.MechHours, d.ElecHours, d.MechPeople, d.ElecPeople));
            }
        }

        var row = id == null ? new MntTask() : await db.MntTasks.FindAsync(id.Value);
        if (row == null) return NotFound("Task");
        if (id != null && row.MachineTypeId != r.MachineTypeId && await db.MntPlans.AnyAsync(p => p.TaskId == id))
            return Bad("This task has been planned already – make a new task for the other machine type.");

        var checklist = (r.Checklist ?? new()).Select(c => c?.Trim()).Where(c => !string.IsNullOrEmpty(c)).Select(c => c!).ToList();
        row.MachineTypeId = r.MachineTypeId;
        row.Name = name;
        row.Description = Clean(r.Description, 1000);
        row.TriggerType = trigger;
        row.IntervalHours = trigger == "Calendar" ? null : r.IntervalHours;
        row.IntervalDays = trigger == "Hours" ? null : r.IntervalDays;
        row.DueThresholdPct = r.DueThresholdPct;
        row.MechHours = days?.Sum(d => d.MechHours) ?? r.MechHours;
        row.ElecHours = days?.Sum(d => d.ElecHours) ?? r.ElecHours;
        row.MechPeople = days?.Max(d => d.MechPeople) ?? r.MechPeople;
        row.ElecPeople = days?.Max(d => d.ElecPeople) ?? r.ElecPeople;
        row.DaysJson = days != null ? MntJobDays.ToJson(days) : null;
        row.ChecklistJson = checklist.Count == 0 ? null : JsonSerializer.Serialize(checklist);
        row.Active = r.Active;
        if (id == null) db.MntTasks.Add(row);
        await db.SaveChangesAsync();
        await MntPlanner.EnsureStates(db);
        return Results.Ok(new { success = true, message = "Task saved.", item = TaskView(row) });
    }

    // ── Rules ─────────────────────────────────────────────────────────────────

    static void MapRules(RouteGroupBuilder mnt)
    {
        mnt.MapGet("/rules", async ([AsParameters] MntFilter f, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var w = await MntWorld.Load(db, today, false, today, today);
            var rules = await db.MntRules.AsNoTracking().OrderBy(r => r.RuleKind).ThenBy(r => r.Name).ToListAsync();
            return Results.Ok(rules.Where(r => RuleTouches(w, r, f)).Select(r => RuleView(w, r)));
        });

        mnt.MapGet("/rules/{id:int}/audit", async (int id, AppDbContext db) =>
            Results.Ok(await db.MntRuleAudits.AsNoTracking().Where(a => a.RuleId == id).OrderByDescending(a => a.ChangedAt).ToListAsync()));

        // A machine's effective rules and its next valid days (rules only; labour shown per day)
        mnt.MapGet("/rules/preview", async (int machineId, int? days, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var w = await MntWorld.Load(db, today, false, today, today.AddDays(180));
            if (!w.Machines.TryGetValue(machineId, out var m)) return NotFound("Machine");
            var want = Math.Clamp(days ?? 10, 1, 60);

            var valid = new List<object>();
            var rejected = new List<object>();
            for (var d = today; d <= today.AddDays(180) && valid.Count < want; d = d.AddDays(1))
            {
                var check = w.RuleResolver.Check(m, d);
                if (check.Ok)
                {
                    var cap = w.Labour.Day(d, m.Site);
                    var (bm, be) = w.Bookings.Load(d, m.Site);
                    valid.Add(new { date = MntDates.Ymd(d), freeMech = cap.Free("Mech", bm, be), freeElec = cap.Free("Elec", bm, be) });
                }
                else rejected.Add(new { date = MntDates.Ymd(d), reasons = check.Reasons });
            }

            return Results.Ok(new
            {
                machine = new { m.MachineId, m.Code, m.Name, type = w.TypeName(m.MachineTypeId), department = w.DeptName(m.DepartmentId),
                                group = m.MachineGroupId != null ? w.GroupName(m.MachineGroupId.Value) : null },
                allowedDays = w.RuleResolver.AllowedDaysText(m, today),
                effective = w.RuleResolver.Effective(m, today),
                nextValidDays = valid,
                rejectedDays = rejected
            });
        });

        mnt.MapPost("/rules", async (MntRuleRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveRule(null, r, user, db));
        mnt.MapPut("/rules/{id:int}", async (int id, MntRuleRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveRule(id, r, user, db));

        mnt.MapDelete("/rules/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change rules");
            var row = await db.MntRules.FindAsync(id);
            if (row == null) return NotFound("Rule");
            var before = JsonSerializer.Serialize(RuleAuditShape(row));
            db.MntRules.Remove(row);
            db.MntRuleAudits.Add(new MntRuleAudit { RuleId = id, ChangedBy = MntAuth.Name(user), BeforeJson = before, AfterJson = null });
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Rule deleted." });
        });
    }

    // Does a rule touch the filtered machines? (Rules page filter)
    static bool RuleTouches(MntWorld w, MntRule r, MntFilter f)
    {
        if (f.Dept == null && f.Group == null && f.Type == null && string.IsNullOrWhiteSpace(f.Site)) return true;
        return r.ScopeType switch
        {
            "Department" => (f.Dept == null || r.ScopeId == f.Dept) && f.Group == null && f.Type == null
                            && (string.IsNullOrWhiteSpace(f.Site) || !w.Depts.TryGetValue(r.ScopeId, out var d) || MntLabour.SameSite(d.Site, f.Site)),
            "Group"      => w.Groups.TryGetValue(r.ScopeId, out var g) && (f.Dept == null || g.DepartmentId == f.Dept) && (f.Group == null || g.MachineGroupId == f.Group)
                            && (f.Type == null || w.Machines.Values.Any(m => m.MachineGroupId == g.MachineGroupId && m.MachineTypeId == f.Type)),
            "Type"       => (f.Type == null || r.ScopeId == f.Type) && w.Machines.Values.Any(m => m.MachineTypeId == r.ScopeId && f.Machine(m)),
            "Machine"    => w.Machines.TryGetValue(r.ScopeId, out var m) && f.Machine(m),
            _            => false
        };
    }

    static object RuleView(MntWorld w, MntRule r) => new
    {
        r.RuleId, r.Name, r.ScopeType, r.ScopeId, scopeName = w.RuleResolver.ScopeName(r), r.RuleKind,
        r.DaysMask, days = r.DaysMask != null ? MntDates.MaskText(r.DaysMask.Value) : null, r.IntValue,
        dateFrom = r.DateFrom.HasValue ? MntDates.Ymd(r.DateFrom.Value) : null,
        dateTo   = r.DateTo.HasValue ? MntDates.Ymd(r.DateTo.Value) : null,
        r.Active, r.CreatedBy, r.CreatedAt, r.ModifiedBy, r.ModifiedAt,
        summary = RuleSummary(w, r)
    };

    static string RuleSummary(MntWorld w, MntRule r)
    {
        var scope = w.RuleResolver.ScopeName(r);
        var text = r.RuleKind switch
        {
            "AllowedDays"       => $"{scope} = {MntDates.MaskText(r.DaysMask ?? 0)} only",
            "MaxConcurrentDown" => $"max {r.IntValue} machine{(r.IntValue == 1 ? "" : "s")} a day in {scope}",
            "MaxPerWeek"        => $"max {r.IntValue} machine{(r.IntValue == 1 ? "" : "s")} a week in {scope} (Sat–Fri)",
            "DoTogetherDays"    => $"tasks due within {r.IntValue} days of each other on one stop ({scope})",
            "Blackout"          => $"no maintenance in {scope}",
            "MinGapDays"        => r.ScopeType == "Machine"
                                       ? $"at least {r.IntValue} days between jobs on {scope}"
                                       : $"at least {r.IntValue} days between jobs on each {scope} machine",
            _                   => r.RuleKind
        };
        if (r.DateFrom != null || r.DateTo != null)
            text += $" ({(r.DateFrom.HasValue ? MntDates.Short(r.DateFrom.Value) : "…")} – {(r.DateTo.HasValue ? MntDates.Short(r.DateTo.Value) : "…")})";
        return text;
    }

    static object RuleAuditShape(MntRule r) => new
    {
        r.Name, r.ScopeType, r.ScopeId, r.RuleKind, r.DaysMask, r.IntValue,
        DateFrom = r.DateFrom.HasValue ? MntDates.Ymd(r.DateFrom.Value) : null,
        DateTo   = r.DateTo.HasValue ? MntDates.Ymd(r.DateTo.Value) : null,
        r.Active
    };

    static async Task<IResult> SaveRule(int? id, MntRuleRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change rules");
        var scopeType = MntCodes.ScopeTypes.FirstOrDefault(s => s.Equals(r.ScopeType ?? "", StringComparison.OrdinalIgnoreCase));
        var kind = MntCodes.RuleKinds.FirstOrDefault(k => k.Equals(r.RuleKind ?? "", StringComparison.OrdinalIgnoreCase));
        if (scopeType == null) return Bad("Choose what the rule applies to: a department, group, type or machine.");
        if (kind == null) return Bad("Choose the kind of rule.");
        var scopeExists = scopeType switch
        {
            "Department" => await db.MntDepartments.AnyAsync(x => x.DepartmentId == r.ScopeId),
            "Group"      => await db.MntMachineGroups.AnyAsync(x => x.MachineGroupId == r.ScopeId),
            "Type"       => await db.MntMachineTypes.AnyAsync(x => x.MachineTypeId == r.ScopeId),
            _            => await db.MntMachines.AnyAsync(x => x.MachineId == r.ScopeId)
        };
        if (!scopeExists) return Bad($"Choose the {scopeType.ToLower()} the rule applies to.");
        if (r.DateFrom != null && r.DateTo != null && r.DateTo < r.DateFrom) return Bad("The end date must be on or after the start date.");
        switch (kind)
        {
            case "AllowedDays" when r.DaysMask is not (>= 1 and <= 127): return Bad("Tick at least one allowed day.");
            case "MaxConcurrentDown" when r.IntValue is not (>= 1 and <= 999): return Bad("Enter how many machines may be in maintenance on one day (1 or more).");
            case "MaxPerWeek" when r.IntValue is not (>= 1 and <= 999): return Bad("Enter how many machines may be done in a week (1 or more).");
            case "DoTogetherDays" when r.IntValue is not (>= 1 and <= 90): return Bad("Enter the window in days (1 to 90).");
            case "MinGapDays" when r.IntValue is not (>= 1 and <= 365): return Bad("Enter the minimum gap in days (1 to 365).");
            case "Blackout" when r.DateFrom == null || r.DateTo == null: return Bad("A blackout needs a from and a to date.");
        }

        var row = id == null ? new MntRule { CreatedBy = MntAuth.Name(user), CreatedAt = DateTime.UtcNow } : await db.MntRules.FindAsync(id.Value);
        if (row == null) return NotFound("Rule");
        var before = id == null ? null : JsonSerializer.Serialize(RuleAuditShape(row));

        row.ScopeType = scopeType;
        row.ScopeId = r.ScopeId;
        row.RuleKind = kind;
        row.DaysMask = kind == "AllowedDays" ? r.DaysMask : null;
        row.IntValue = kind is "MaxConcurrentDown" or "MaxPerWeek" or "MinGapDays" or "DoTogetherDays" ? r.IntValue : null;
        row.DateFrom = r.DateFrom?.Date;
        row.DateTo = r.DateTo?.Date;
        row.Active = r.Active;
        var today = DateTime.Today;
        var w = await MntWorld.Load(db, today, false, today, today);
        row.Name = Clean(r.Name, 150) ?? RuleSummary(w, row);
        if (row.Name.Length > 150) row.Name = row.Name[..150];
        if (id != null) { row.ModifiedBy = MntAuth.Name(user); row.ModifiedAt = DateTime.UtcNow; }
        else db.MntRules.Add(row);
        await db.SaveChangesAsync();

        db.MntRuleAudits.Add(new MntRuleAudit
        {
            RuleId = row.RuleId, ChangedBy = MntAuth.Name(user), BeforeJson = before,
            AfterJson = JsonSerializer.Serialize(RuleAuditShape(row))
        });
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Rule saved.", item = RuleView(w, row) });
    }

    // ── Run hours ─────────────────────────────────────────────────────────────

    static void MapHours(RouteGroupBuilder mnt)
    {
        // Current hours and run rate per machine
        mnt.MapGet("/hours", async ([AsParameters] MntFilter f, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var w = await MntWorld.Load(db, today, true, today, today);
            return Results.Ok(w.Machines.Values.Where(m => m.Active && f.Machine(m)).OrderBy(m => m.Code).Select(m =>
            {
                var h = w.HoursFor(m.MachineId);
                return new { m.MachineId, m.Code, m.Name, m.HoursSource, m.ScadaKey, currentHours = h.Current, readingAt = h.ReadingAt, ratePerDay = h.RatePerDay };
            }));
        });

        mnt.MapGet("/manual-hours", async (int? machineId, [AsParameters] MntFilter f, AppDbContext db) =>
        {
            var machines = (await db.MntMachines.AsNoTracking().Where(m => m.HoursSource == "Manual").ToListAsync())
                .Where(m => f.Machine(m) && (machineId == null || m.MachineId == machineId)).ToList();
            var ids = machines.Select(m => m.MachineId).ToList();
            var readings = await db.MntManualHourReadings.AsNoTracking().Where(r => ids.Contains(r.MachineId))
                .OrderByDescending(r => r.ReadingDate).ThenByDescending(r => r.Id).Take(200).ToListAsync();
            var latest = await db.MntManualHourReadings.AsNoTracking().Where(r => ids.Contains(r.MachineId))
                .GroupBy(r => r.MachineId)
                .Select(g => g.OrderByDescending(r => r.ReadingDate).ThenByDescending(r => r.Id).First())
                .ToListAsync();
            return Results.Ok(new
            {
                machines = machines.OrderBy(m => m.Code).Select(m =>
                {
                    var l = latest.FirstOrDefault(r => r.MachineId == m.MachineId);
                    return new { m.MachineId, m.Code, m.Name, m.Active, latestHours = l?.Hours, latestAt = l?.ReadingDate };
                }),
                readings = readings.Select(r => new
                {
                    r.Id, r.MachineId, machine = machines.First(m => m.MachineId == r.MachineId).Code,
                    r.ReadingDate, r.Hours, r.EnteredBy, r.EnteredAt
                })
            });
        });

        // Anyone signed in can enter a meter reading
        mnt.MapPost("/manual-hours", async (MntManualHoursRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var m = await db.MntMachines.FindAsync(r.MachineId);
            if (m == null) return Bad("Choose the machine.");
            if (m.HoursSource != "Manual") return Bad($"{m.Code} takes its hours from {m.HoursSource}, not meter readings.");
            if (r.Hours < 0 || r.Hours > 9_999_999) return Bad("Enter the meter reading in hours.");
            var at = r.ReadingDate ?? DateTime.Now;
            if (at > DateTime.Now.AddHours(1)) return Bad("The reading can't be in the future.");
            var before = await db.MntManualHourReadings.Where(x => x.MachineId == m.MachineId && x.ReadingDate <= at)
                .OrderByDescending(x => x.ReadingDate).FirstOrDefaultAsync();
            if (before != null && r.Hours < before.Hours)
                return Bad($"That's lower than the {before.Hours:0.##} h read on {MntDates.Short(before.ReadingDate)}. Meter readings only go up.");
            var after = await db.MntManualHourReadings.Where(x => x.MachineId == m.MachineId && x.ReadingDate > at)
                .OrderBy(x => x.ReadingDate).FirstOrDefaultAsync();
            if (after != null && r.Hours > after.Hours)
                return Bad($"That's higher than the {after.Hours:0.##} h read later, on {MntDates.Short(after.ReadingDate)}.");

            var row = new MntManualHourReading { MachineId = m.MachineId, ReadingDate = at, Hours = r.Hours, EnteredBy = MntAuth.Name(user) };
            db.MntManualHourReadings.Add(row);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = $"{m.Code}: {r.Hours:0.##} h saved.", item = row });
        });
    }
}

public class MntDepartmentRequest { public string? Name { get; set; } public string? Site { get; set; } public int SortOrder { get; set; } public bool Active { get; set; } = true; }
public class MntGroupRequest      { public int DepartmentId { get; set; } public string? Name { get; set; } public int SortOrder { get; set; } public bool Active { get; set; } = true; }
public class MntTypeRequest       { public string? Name { get; set; } public bool Active { get; set; } = true; }

public class MntMachineRequest
{
    public string? Code           { get; set; }
    public string? Name           { get; set; }
    public int     MachineTypeId  { get; set; }
    public int     DepartmentId   { get; set; }
    public int?    MachineGroupId { get; set; }
    public string? Site           { get; set; }
    public string? HoursSource    { get; set; }
    public string? ScadaKey       { get; set; }
    public bool    Active         { get; set; } = true;
    public bool    HoursResetOnService { get; set; }   // manual meter only: shows hours since service
}

public class MntTaskDayRequest
{
    public string? Name       { get; set; }
    public decimal MechHours  { get; set; }
    public decimal ElecHours  { get; set; }
    public int     MechPeople { get; set; }
    public int     ElecPeople { get; set; }
}

public class MntMachinesFromScadaRequest
{
    public int           DepartmentId   { get; set; }
    public int           MachineTypeId  { get; set; }
    public int?          MachineGroupId { get; set; }
    public List<string>? ScadaKeys      { get; set; }   // SCADA columns to add, e.g. ["H12", "P4"]
}

public class MntTaskRequest
{
    public int           MachineTypeId   { get; set; }
    public string?       Name            { get; set; }
    public string?       Description     { get; set; }
    public string?       TriggerType     { get; set; }
    public decimal?      IntervalHours   { get; set; }
    public int?          IntervalDays    { get; set; }
    public int           DueThresholdPct { get; set; } = 90;
    public decimal       MechHours       { get; set; }
    public decimal       ElecHours       { get; set; }
    public int           MechPeople      { get; set; }   // crew needed at once (0 = don't check)
    public int           ElecPeople      { get; set; }
    public List<MntTaskDayRequest>? Days { get; set; }   // 2+ days (e.g. Oven, Twister); null or one = a one-day task
    public List<string>? Checklist       { get; set; }
    public bool          Active          { get; set; } = true;
}

public class MntRuleRequest
{
    public string?   Name      { get; set; }
    public string?   ScopeType { get; set; }
    public int       ScopeId   { get; set; }
    public string?   RuleKind  { get; set; }
    public int?      DaysMask  { get; set; }
    public int?      IntValue  { get; set; }
    public DateTime? DateFrom  { get; set; }
    public DateTime? DateTo    { get; set; }
    public bool      Active    { get; set; } = true;
}

public class MntManualHoursRequest { public int MachineId { get; set; } public DateTime? ReadingDate { get; set; } public decimal Hours { get; set; } }
