using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — labour: people, shift patterns, absences, additions and the capacity grid.
// Saving an absence re-checks the planned jobs in its dates (MntPlanner.AbsenceImpact).
// Absence types are shown to managers only; everyone else sees "Unavailable" (sickness stays private).
// ============================================================

public static partial class MntEndpoints
{
    static void MapLabour(RouteGroupBuilder mnt)
    {
        // ── People ───────────────────────────────────────────────────────────

        mnt.MapGet("/labour/people", async ([AsParameters] MntFilter f, AppDbContext db) =>
        {
            var people   = await db.MntLabourPeople.AsNoTracking().ToListAsync();
            var patterns = await db.MntShiftPatterns.AsNoTracking().ToDictionaryAsync(p => p.ShiftPatternId, p => p.Name);
            return Results.Ok(people.Where(f.Person)
                .OrderBy(p => TradeOrder(p.Trade)).ThenBy(p => p.Name)
                .Select(p => new
                {
                    p.PersonId, p.Name, p.Trade, p.Site, p.ShiftPatternId,
                    shiftPattern = p.ShiftPatternId != null && patterns.TryGetValue(p.ShiftPatternId.Value, out var n) ? n : null,
                    p.MaintenanceAllocationPct, p.IsApprentice, p.Active,
                    startDate = p.StartDate.HasValue ? MntDates.Ymd(p.StartDate.Value) : null,
                    endDate   = p.EndDate.HasValue ? MntDates.Ymd(p.EndDate.Value) : null
                }));
        });

        mnt.MapPost("/labour/people", async (MntPersonRequest r, ClaimsPrincipal user, AppDbContext db) => await SavePerson(null, r, user, db));
        mnt.MapPut("/labour/people/{id:int}", async (int id, MntPersonRequest r, ClaimsPrincipal user, AppDbContext db) => await SavePerson(id, r, user, db));

        // ── Shift patterns ───────────────────────────────────────────────────

        mnt.MapGet("/labour/shift-patterns", async (AppDbContext db) =>
        {
            var patterns = await db.MntShiftPatterns.AsNoTracking().OrderBy(p => p.Name).ToListAsync();
            return Results.Ok(patterns.Select(PatternView));
        });

        mnt.MapPost("/labour/shift-patterns", async (MntShiftPatternRequest r, ClaimsPrincipal user, AppDbContext db) => await SavePattern(null, r, user, db));
        mnt.MapPut("/labour/shift-patterns/{id:int}", async (int id, MntShiftPatternRequest r, ClaimsPrincipal user, AppDbContext db) => await SavePattern(id, r, user, db));

        // ── Absences ─────────────────────────────────────────────────────────

        mnt.MapGet("/labour/absences", async (DateTime? from, DateTime? to, int? personId, ClaimsPrincipal user, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var settings = await MntSettings.Load(db);
            var dFrom = (from ?? today.AddDays(-30)).Date;
            var dTo   = (to ?? today.AddDays(90)).Date;
            var people = await db.MntLabourPeople.AsNoTracking().ToDictionaryAsync(p => p.PersonId, p => p.Name);
            var rows = await db.MntLabourAbsences.AsNoTracking()
                .Where(a => (personId == null || a.PersonId == personId) && a.StartDate <= dTo)
                .OrderBy(a => a.StartDate).ToListAsync();
            var manager = MntAuth.IsManager(user);
            return Results.Ok(rows
                .Where(a => MntLabour.LastDayOff(a, today, settings) >= dFrom)
                .Select(a => AbsenceView(a, manager, people.GetValueOrDefault(a.PersonId, "?"), today, settings)));
        });

        mnt.MapPost("/labour/absences", async (MntAbsenceRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveAbsence(null, r, user, db));
        mnt.MapPut("/labour/absences/{id:int}", async (int id, MntAbsenceRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveAbsence(id, r, user, db));

        mnt.MapDelete("/labour/absences/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change absences");
            var row = await db.MntLabourAbsences.FindAsync(id);
            if (row == null) return NotFound("Absence");
            db.MntLabourAbsences.Remove(row);   // more labour, so no job can become short
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Absence deleted." });
        });

        // Close open-ended sickness: returnDate is the first day back
        mnt.MapPut("/labour/absences/{id:int}/return", async (int id, MntReturnRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change absences");
            var row = await db.MntLabourAbsences.FindAsync(id);
            if (row == null) return NotFound("Absence");
            if (row.EndDate != null) return Bad("This absence already has an end date – edit it instead.");
            var today = DateTime.Today;
            var settings = await MntSettings.Load(db);
            var oldLast = MntLabour.LastDayOff(row, today, settings);
            var back = (r.ReturnDate ?? today).Date;
            row.EndDate = back.AddDays(-1) < row.StartDate ? row.StartDate : back.AddDays(-1);
            row.ExpectedReturnDate = back;
            row.ModifiedBy = MntAuth.Name(user);
            row.ModifiedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();

            // Back later than planned for: the extra days may now be short
            var impacts = row.EndDate > oldLast
                ? await MntPlanner.AbsenceImpact(db, oldLast.AddDays(1), row.EndDate.Value, MntAuth.Name(user))
                : new List<MntImpact>();
            var name = await db.MntLabourPeople.Where(p => p.PersonId == row.PersonId).Select(p => p.Name).FirstOrDefaultAsync();
            return Results.Ok(new { success = true, message = $"{name} marked back on {MntDates.Short(back)}.", impacts });
        });

        // ── Additions (overtime, contractors, cover) ─────────────────────────

        mnt.MapGet("/labour/additions", async (DateTime? from, DateTime? to, AppDbContext db) =>
        {
            var dFrom = (from ?? DateTime.Today.AddDays(-30)).Date;
            var dTo   = (to ?? DateTime.Today.AddDays(90)).Date;
            var people = await db.MntLabourPeople.AsNoTracking().ToDictionaryAsync(p => p.PersonId, p => p.Name);
            var rows = await db.MntLabourAdditions.AsNoTracking().Where(a => a.Date >= dFrom && a.Date <= dTo).OrderBy(a => a.Date).ToListAsync();
            return Results.Ok(rows.Select(a => AdditionView(a, people)));
        });

        mnt.MapPost("/labour/additions", async (MntAdditionRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("add labour");
            var person = r.PersonId != null ? await db.MntLabourPeople.FindAsync(r.PersonId.Value) : null;
            if (r.PersonId != null && person == null) return Bad("That person wasn't found.");
            var trade = MntCodes.Trades.FirstOrDefault(t => t.Equals(r.Trade ?? person?.Trade ?? "", StringComparison.OrdinalIgnoreCase));
            if (trade == null) return Bad("Choose the trade: Mech, Elec or Multi.");
            var type = MntCodes.AdditionTypes.FirstOrDefault(t => t.Equals(r.AdditionType ?? "", StringComparison.OrdinalIgnoreCase));
            if (type == null) return Bad("Choose overtime, contractor or cover.");
            if (r.Date == null) return Bad("Choose the date.");
            if (r.Hours <= 0 || r.Hours > 200) return Bad("Enter the extra hours (up to 200).");
            if (person == null && Clean(r.Name, 150) == null) return Bad("Enter who the hours are from (e.g. the contractor).");

            var people = await db.MntLabourPeople.AsNoTracking().ToDictionaryAsync(p => p.PersonId, p => p.Name);
            var rows = new List<MntLabourAddition>();
            var last = (r.DateTo ?? r.Date).Value.Date;
            if (last < r.Date.Value.Date || (last - r.Date.Value.Date).TotalDays > 62) return Bad("Add up to two months at a time.");
            foreach (var d in MntDates.Range(r.Date.Value, last))
                rows.Add(new MntLabourAddition
                {
                    PersonId = person?.PersonId, Trade = trade, Date = d, Hours = r.Hours, AdditionType = type,
                    Name = Clean(r.Name, 150) ?? person?.Name, Site = Clean(r.Site, 100) ?? person?.Site, CreatedBy = MntAuth.Name(user)
                });
            db.MntLabourAdditions.AddRange(rows);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = rows.Count == 1 ? "Hours added." : $"Hours added on {rows.Count} days.",
                                    items = rows.Select(a => AdditionView(a, people)) });
        });

        mnt.MapDelete("/labour/additions/{id:int}", async (int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change labour");
            var row = await db.MntLabourAdditions.FindAsync(id);
            if (row == null) return NotFound("Addition");
            var day = row.Date;
            db.MntLabourAdditions.Remove(row);
            await db.SaveChangesAsync();
            // Less labour: that day may now be short
            var impacts = await MntPlanner.AbsenceImpact(db, day, day, MntAuth.Name(user));
            return Results.Ok(new { success = true, message = "Hours removed.", impacts });
        });

        // ── Capacity grid ────────────────────────────────────────────────────
        // People × days (rostered hours, absences, additions) and per-day totals per trade against
        // the planned load. Load and totals cover the whole site's pool; the trade filter picks rows.
        mnt.MapGet("/labour/capacity", async (DateTime? from, DateTime? to, [AsParameters] MntFilter f, ClaimsPrincipal user, AppDbContext db) =>
        {
            var today = DateTime.Today;
            var dFrom = (from ?? MntDates.Monday(today)).Date;
            var dTo   = (to ?? dFrom.AddDays(6)).Date;
            if (dTo < dFrom) return Bad("The to date must be on or after the from date.");
            if ((dTo - dFrom).TotalDays > 62) return Bad("Choose up to two months.");

            var w = await MntWorld.Load(db, today, false, dFrom, dTo, planHistoryFrom: dFrom);
            var manager = MntAuth.IsManager(user);
            var days = MntDates.Range(dFrom, dTo).ToList();
            var site = string.IsNullOrWhiteSpace(f.Site) ? null : f.Site;

            var people = w.Labour.People
                .Where(p => f.Person(p) && days.Any(d => w.Labour.Employed(p, d)))
                .OrderBy(p => TradeOrder(p.Trade)).ThenBy(p => p.Name).ToList();
            var names = w.Labour.People.ToDictionary(p => p.PersonId, p => p.Name);

            var rows = people.Select(p => new
            {
                p.PersonId, p.Name, p.Trade, p.Site, p.MaintenanceAllocationPct, p.IsApprentice,
                cells = days.Select(d =>
                {
                    var pd = w.Labour.PersonDay(p, d);
                    var extra = w.Labour.Additions.Where(a => a.PersonId == p.PersonId && a.Date == d).Sum(a => a.Hours);
                    return new
                    {
                        date = MntDates.Ymd(d), shift = pd.Shift, rostered = pd.Rostered, available = pd.Available,
                        absenceId = pd.Absence?.AbsenceId,
                        absenceType = pd.Absence == null ? null : manager ? pd.Absence.AbsenceType : "Unavailable",
                        portion = pd.Absence?.Portion,
                        tentative = pd.TentativeHours > 0,
                        openEnded = pd.Absence != null && pd.Absence.EndDate == null,
                        additions = extra
                    };
                })
            }).ToList();

            var totals = days.Select(d =>
            {
                var cap = w.Labour.Day(d, site);
                var (bm, be) = w.Bookings.Load(d, site);
                return new
                {
                    date = MntDates.Ymd(d),
                    mech  = TradeTotals(cap.Mech),
                    elec  = TradeTotals(cap.Elec),
                    multi = TradeTotals(cap.Multi),
                    apprentices = cap.Apprentices,
                    cover = cap.Cover(),
                    load  = new { mech = bm, elec = be },
                    shortfall = cap.Shortfall(bm, be),
                    freeMech  = cap.Free("Mech", bm, be),
                    freeElec  = cap.Free("Elec", bm, be)
                };
            }).ToList();

            var shownIds = people.Select(p => p.PersonId).ToHashSet();
            return Results.Ok(new
            {
                from = MntDates.Ymd(dFrom), to = MntDates.Ymd(dTo), today = MntDates.Ymd(today), isManager = manager,
                includeRequestedHolidays = w.Settings.IncludeRequestedHolidays,
                days = days.Select(MntDates.Ymd), people = rows, totals,
                absences = w.Labour.Absences.Where(a => shownIds.Contains(a.PersonId))
                    .Select(a => AbsenceView(a, manager, names.GetValueOrDefault(a.PersonId, "?"), today, w.Settings)),
                additions = w.Labour.Additions.Select(a => AdditionView(a, names))
            });
        });
    }

    static int TradeOrder(string trade) => trade switch { "Mech" => 0, "Elec" => 1, _ => 2 };

    static object TradeTotals(MntTradeCap t) => new
    {
        rostered = t.Rostered, absent = t.Absent, tentative = t.Tentative, allocated = t.Allocated,
        additions = t.Additions, capacity = t.Capacity
    };

    static object AbsenceView(MntLabourAbsence a, bool manager, string person, DateTime today, MntSettings settings) => new
    {
        a.AbsenceId, a.PersonId, person,
        absenceType = manager ? a.AbsenceType : "Unavailable",
        startDate = MntDates.Ymd(a.StartDate),
        endDate = a.EndDate.HasValue ? MntDates.Ymd(a.EndDate.Value) : null,
        expectedReturnDate = a.ExpectedReturnDate.HasValue ? MntDates.Ymd(a.ExpectedReturnDate.Value) : null,
        lastDayOff = MntDates.Ymd(MntLabour.LastDayOff(a, today, settings)),
        openEnded = a.EndDate == null,
        a.Portion, a.Hours,
        status = manager ? a.Status : (a.Status == "Requested" ? "Tentative" : "Confirmed"),
        notes = manager ? a.Notes : null,
        createdBy = manager ? a.CreatedBy : null,
        modifiedBy = manager ? a.ModifiedBy : null
    };

    static object AdditionView(MntLabourAddition a, Dictionary<int, string> people) => new
    {
        a.Id, a.PersonId, person = a.PersonId != null ? people.GetValueOrDefault(a.PersonId.Value) : null,
        a.Trade, date = MntDates.Ymd(a.Date), a.Hours, a.AdditionType, a.Name, a.Site, a.CreatedBy
    };

    static object PatternView(MntShiftPattern p) => new
    {
        p.ShiftPatternId, p.Name, p.CycleLengthDays, cycleStartDate = MntDates.Ymd(p.CycleStartDate),
        days = MntLabour.ParseDays(p.DaysJson).Select(d => new { shift = d.Shift, hours = d.Hours }),
        weeklyHours = Math.Round(MntLabour.ParseDays(p.DaysJson).Sum(d => d.Hours) * 7m / Math.Max(1, p.CycleLengthDays), 1)
    };

    static async Task<IResult> SavePerson(int? id, MntPersonRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change labour");
        var name = Clean(r.Name, 150);
        if (name == null) return Bad("Enter the person's name.");
        var trade = MntCodes.Trades.FirstOrDefault(t => t.Equals(r.Trade ?? "", StringComparison.OrdinalIgnoreCase));
        if (trade == null) return Bad("Trade must be Mech, Elec or Multi.");
        if (r.ShiftPatternId != null && !await db.MntShiftPatterns.AnyAsync(p => p.ShiftPatternId == r.ShiftPatternId)) return Bad("Choose a shift pattern.");
        if (r.MaintenanceAllocationPct is < 0 or > 100) return Bad("Time for planned maintenance must be 0–100%.");
        if (r.StartDate != null && r.EndDate != null && r.EndDate < r.StartDate) return Bad("The end date must be on or after the start date.");

        var row = id == null ? new MntLabourPerson() : await db.MntLabourPeople.FindAsync(id.Value);
        if (row == null) return NotFound("Person");
        var lessLabour = id != null && (r.MaintenanceAllocationPct < row.MaintenanceAllocationPct || r.ShiftPatternId != row.ShiftPatternId
                                        || !r.Active || r.EndDate != null || trade != row.Trade || (r.IsApprentice && !row.IsApprentice));
        row.Name = name;
        row.Trade = trade;
        row.Site = Clean(r.Site, 100);
        row.ShiftPatternId = r.ShiftPatternId;
        row.MaintenanceAllocationPct = r.MaintenanceAllocationPct;
        row.IsApprentice = r.IsApprentice;
        row.Active = r.Active;
        row.StartDate = r.StartDate?.Date;
        row.EndDate = r.EndDate?.Date;
        if (id == null) db.MntLabourPeople.Add(row);
        await db.SaveChangesAsync();

        // A change that can only take labour away re-checks the next eight weeks of jobs
        var impacts = lessLabour
            ? await MntPlanner.AbsenceImpact(db, DateTime.Today, DateTime.Today.AddDays(56), MntAuth.Name(user))
            : new List<MntImpact>();
        return Results.Ok(new { success = true, message = "Person saved.", item = row, impacts });
    }

    static async Task<IResult> SavePattern(int? id, MntShiftPatternRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change shift patterns");
        var name = Clean(r.Name, 100);
        if (name == null) return Bad("Enter a name for the shift pattern.");
        if (r.CycleLengthDays is < 1 or > 366) return Bad("The cycle must be 1 to 366 days long.");
        if (r.CycleStartDate == null) return Bad("Choose the date the cycle starts on (its first day).");
        var days = r.Days ?? new();
        if (days.Count != r.CycleLengthDays) return Bad($"Give a shift for each of the {r.CycleLengthDays} days in the cycle.");
        if (days.Any(d => d.Hours < 0 || d.Hours > 24)) return Bad("Each day's hours must be 0 to 24.");

        var row = id == null ? new MntShiftPattern() : await db.MntShiftPatterns.FindAsync(id.Value);
        if (row == null) return NotFound("Shift pattern");
        row.Name = name;
        row.CycleLengthDays = r.CycleLengthDays;
        row.CycleStartDate = r.CycleStartDate.Value.Date;
        row.DaysJson = JsonSerializer.Serialize(days.Select(d => new
        {
            shift = d.Hours > 0 ? (Clean(d.Shift, 30) ?? "Days") : "Off",
            hours = d.Hours
        }));
        if (id == null) db.MntShiftPatterns.Add(row);
        await db.SaveChangesAsync();

        var impacts = id != null
            ? await MntPlanner.AbsenceImpact(db, DateTime.Today, DateTime.Today.AddDays(56), MntAuth.Name(user))
            : new List<MntImpact>();
        return Results.Ok(new { success = true, message = "Shift pattern saved.", item = PatternView(row), impacts });
    }

    static async Task<IResult> SaveAbsence(int? id, MntAbsenceRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change absences");
        var person = await db.MntLabourPeople.FindAsync(r.PersonId);
        if (person == null) return Bad("Choose the person.");
        var type = MntCodes.AbsenceTypes.FirstOrDefault(t => t.Equals(r.AbsenceType ?? "", StringComparison.OrdinalIgnoreCase));
        if (type == null) return Bad("Choose holiday, sickness, training, other work or other.");
        var portion = MntCodes.Portions.FirstOrDefault(p => p.Equals(r.Portion ?? "Full", StringComparison.OrdinalIgnoreCase));
        if (portion == null) return Bad("Choose a full day, AM, PM or a number of hours.");
        if (r.StartDate == null) return Bad("Choose the first day off.");
        var start = r.StartDate.Value.Date;
        DateTime? end = r.EndDate?.Date;
        if (end == null && type != "Sickness") end = start;   // only sickness may be open-ended
        if (end != null && end < start) return Bad("The last day off must be on or after the first.");
        if (end != null && (end.Value - start).TotalDays > 366) return Bad("Enter absences of up to a year at a time.");
        if (portion == "Hours" && r.Hours is not (> 0 and <= 24)) return Bad("Enter the hours off (up to 24).");
        var status = type == "Holiday"
            ? MntCodes.AbsenceStatus.FirstOrDefault(s => s.Equals(r.Status ?? "Approved", StringComparison.OrdinalIgnoreCase))
            : (string.Equals(r.Status, "Cancelled", StringComparison.OrdinalIgnoreCase) ? "Cancelled" : "Approved");
        if (status == null) return Bad("A holiday is Requested, Approved or Cancelled.");
        DateTime? expectedBack = end == null ? r.ExpectedReturnDate?.Date : null;
        if (expectedBack != null && expectedBack <= start) return Bad("The expected return must be after the first day off.");

        var today = DateTime.Today;
        var settings = await MntSettings.Load(db);
        var row = id == null ? new MntLabourAbsence { CreatedBy = MntAuth.Name(user) } : await db.MntLabourAbsences.FindAsync(id.Value);
        if (row == null) return NotFound("Absence");
        DateTime? oldStart = id == null ? null : row.StartDate;
        DateTime? oldLast  = id == null ? null : MntLabour.LastDayOff(row, today, settings);

        var candidate = new MntLabourAbsence { StartDate = start, EndDate = end, ExpectedReturnDate = expectedBack };
        var newLast = MntLabour.LastDayOff(candidate, today, settings);
        if (status != "Cancelled")
        {
            var others = await db.MntLabourAbsences.AsNoTracking()
                .Where(a => a.PersonId == person.PersonId && a.AbsenceId != row.AbsenceId && a.Status != "Cancelled" && a.StartDate <= newLast)
                .ToListAsync();
            var clash = others.FirstOrDefault(a => MntLabour.LastDayOff(a, today, settings) >= start);
            if (clash != null)
                return Bad($"{person.Name} already has an absence from {MntDates.Short(clash.StartDate)} – edit that one instead.");
        }

        row.PersonId = person.PersonId;
        row.AbsenceType = type;
        row.StartDate = start;
        row.EndDate = end;
        row.ExpectedReturnDate = expectedBack;
        row.Portion = portion;
        row.Hours = portion == "Hours" ? r.Hours : null;
        row.Status = status;
        row.Notes = Clean(r.Notes, 500);
        if (id == null) db.MntLabourAbsences.Add(row);
        else { row.ModifiedBy = MntAuth.Name(user); row.ModifiedAt = DateTime.UtcNow; }
        await db.SaveChangesAsync();

        // Re-check every planned job in the old and new dates
        var from = oldStart != null && oldStart < start ? oldStart.Value : start;
        var to   = oldLast != null && oldLast > newLast ? oldLast.Value : newLast;
        var impacts = await MntPlanner.AbsenceImpact(db, from, to, MntAuth.Name(user));

        return Results.Ok(new
        {
            success = true,
            message = impacts.Count == 0 ? "Absence saved." : $"Absence saved – {impacts.Count} planned job{(impacts.Count == 1 ? "" : "s")} affected.",
            item = AbsenceView(row, true, person.Name, today, settings),
            impacts
        });
    }
}

public class MntPersonRequest
{
    public string?   Name                     { get; set; }
    public string?   Trade                    { get; set; }
    public string?   Site                     { get; set; }
    public int?      ShiftPatternId           { get; set; }
    public int       MaintenanceAllocationPct { get; set; } = 100;
    public bool      IsApprentice             { get; set; }   // counted, but not in the labour pool
    public bool      Active                   { get; set; } = true;
    public DateTime? StartDate                { get; set; }
    public DateTime? EndDate                  { get; set; }
}

public class MntShiftDay { public string? Shift { get; set; } public decimal Hours { get; set; } }

public class MntShiftPatternRequest
{
    public string?            Name            { get; set; }
    public int                CycleLengthDays { get; set; }
    public DateTime?          CycleStartDate  { get; set; }
    public List<MntShiftDay>? Days            { get; set; }
}

public class MntAbsenceRequest
{
    public int       PersonId           { get; set; }
    public string?   AbsenceType        { get; set; }
    public DateTime? StartDate          { get; set; }
    public DateTime? EndDate            { get; set; }
    public DateTime? ExpectedReturnDate { get; set; }
    public string?   Portion            { get; set; }
    public decimal?  Hours              { get; set; }
    public string?   Status             { get; set; }
    public string?   Notes              { get; set; }
}

public class MntReturnRequest { public DateTime? ReturnDate { get; set; } }

public class MntAdditionRequest
{
    public int?      PersonId     { get; set; }
    public string?   Trade        { get; set; }
    public DateTime? Date         { get; set; }
    public DateTime? DateTo       { get; set; }   // optional: same hours every day to here
    public decimal   Hours        { get; set; }
    public string?   AdditionType { get; set; }
    public string?   Name         { get; set; }
    public string?   Site         { get; set; }
}
