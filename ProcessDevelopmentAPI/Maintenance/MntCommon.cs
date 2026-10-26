using System.Globalization;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — shared helpers: who may change things, the filter bar, settings,
// ISO weeks and weekday masks.
// ============================================================

public static class MntAuth
{
    // Managers edit setup, rules, labour and the plan; anyone signed in can view, enter
    // meter readings and complete jobs. Admin / Manager as in the PD app, plus a
    // "Maintenance Manager" role for the engineering manager.
    public static bool IsManager(ClaimsPrincipal user) =>
        user.Claims
            .Where(c => c.Type == ClaimTypes.Role || c.Type == "role" || c.Type == "roles")
            .Any(c => c.Value.Equals("Admin", StringComparison.OrdinalIgnoreCase)
                   || c.Value.Equals("Manager", StringComparison.OrdinalIgnoreCase)
                   || c.Value.Replace(" ", "").Equals("MaintenanceManager", StringComparison.OrdinalIgnoreCase));

    public static string Name(ClaimsPrincipal user) =>
        user.FindFirstValue("fullName") ?? user.Identity?.Name ?? "Unknown";

    public static IResult Forbidden(string what = "make this change") =>
        Results.Json(new { success = false, message = $"Only maintenance managers can {what}." }, statusCode: 403);
}

// The shared filter bar: ?site=&dept=&group=&type=&trade= on every list, report and PDF.
public class MntFilter
{
    public string? Site  { get; set; }
    public int?    Dept  { get; set; }
    public int?    Group { get; set; }
    public int?    Type  { get; set; }
    public string? Trade { get; set; }   // Mech / Elec

    public bool Machine(MntMachine m) =>
        (string.IsNullOrWhiteSpace(Site) || string.Equals(m.Site, Site, StringComparison.OrdinalIgnoreCase))
        && (Dept  == null || m.DepartmentId   == Dept)
        && (Group == null || m.MachineGroupId == Group)
        && (Type  == null || m.MachineTypeId  == Type);

    // A task belongs to a trade when it needs that trade's hours
    public bool Task(MntTask t) => Trade switch
    {
        "Mech" => t.MechHours > 0,
        "Elec" => t.ElecHours > 0,
        _      => true
    };

    // Multi-skilled people count for either trade
    public bool Person(MntLabourPerson p) =>
        (string.IsNullOrWhiteSpace(Site) || p.Site == null || string.Equals(p.Site, Site, StringComparison.OrdinalIgnoreCase))
        && (string.IsNullOrWhiteSpace(Trade) || p.Trade == Trade || p.Trade == "Multi");

    public string Describe(MntWorld w)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(Site)) parts.Add($"Site: {Site}");
        if (Dept  != null) parts.Add($"Dept: {w.DeptName(Dept.Value)}");
        if (Group != null) parts.Add($"Group: {w.GroupName(Group.Value)}");
        if (Type  != null) parts.Add($"Type: {w.TypeName(Type.Value)}");
        if (!string.IsNullOrWhiteSpace(Trade)) parts.Add($"Trade: {Trade}");
        return parts.Count == 0 ? "All machines" : string.Join(" · ", parts);
    }
}

public class MntSettings
{
    public int  HorizonDays               { get; set; } = 14;
    public int  RunRateDays               { get; set; } = 28;
    public bool IncludeRequestedHolidays  { get; set; }
    public int  SicknessDefaultReturnDays { get; set; } = 3;
    public int  DefaultAllowedDaysMask    { get; set; } = 31;   // Mon–Fri
    public int  SearchAfterDueDays        { get; set; } = 90;

    static readonly Dictionary<string, string> Keys = new()
    {
        ["HorizonDays"]               = "Mnt.HorizonDays",
        ["RunRateDays"]               = "Mnt.RunRateDays",
        ["IncludeRequestedHolidays"]  = "Mnt.IncludeRequestedHolidays",
        ["SicknessDefaultReturnDays"] = "Mnt.SicknessDefaultReturnDays",
        ["DefaultAllowedDaysMask"]    = "Mnt.DefaultAllowedDaysMask",
        ["SearchAfterDueDays"]        = "Mnt.SearchAfterDueDays"
    };

    public static async Task<MntSettings> Load(AppDbContext db)
    {
        var rows = await db.AppSettings.Where(s => s.SettingKey.StartsWith("Mnt.")).ToListAsync();
        string? Get(string prop) => rows.FirstOrDefault(r => r.SettingKey == Keys[prop])?.SettingValue;
        int Int(string prop, int fallback) => int.TryParse(Get(prop), out var v) ? v : fallback;

        var s = new MntSettings();
        s.HorizonDays               = Math.Clamp(Int("HorizonDays", s.HorizonDays), 1, 365);
        s.RunRateDays               = Math.Clamp(Int("RunRateDays", s.RunRateDays), 1, 365);
        s.IncludeRequestedHolidays  = bool.TryParse(Get("IncludeRequestedHolidays"), out var b) && b;
        s.SicknessDefaultReturnDays = Math.Clamp(Int("SicknessDefaultReturnDays", s.SicknessDefaultReturnDays), 1, 90);
        s.DefaultAllowedDaysMask    = Math.Clamp(Int("DefaultAllowedDaysMask", s.DefaultAllowedDaysMask), 1, 127);
        s.SearchAfterDueDays        = Math.Clamp(Int("SearchAfterDueDays", s.SearchAfterDueDays), 7, 365);
        return s;
    }

    public async Task Save(AppDbContext db)
    {
        var values = new Dictionary<string, string>
        {
            [Keys["HorizonDays"]]               = HorizonDays.ToString(CultureInfo.InvariantCulture),
            [Keys["RunRateDays"]]               = RunRateDays.ToString(CultureInfo.InvariantCulture),
            [Keys["IncludeRequestedHolidays"]]  = IncludeRequestedHolidays ? "true" : "false",
            [Keys["SicknessDefaultReturnDays"]] = SicknessDefaultReturnDays.ToString(CultureInfo.InvariantCulture),
            [Keys["DefaultAllowedDaysMask"]]    = DefaultAllowedDaysMask.ToString(CultureInfo.InvariantCulture),
            [Keys["SearchAfterDueDays"]]        = SearchAfterDueDays.ToString(CultureInfo.InvariantCulture)
        };
        var rows = await db.AppSettings.Where(s => s.SettingKey.StartsWith("Mnt.")).ToListAsync();
        foreach (var (key, value) in values)
        {
            var row = rows.FirstOrDefault(r => r.SettingKey == key);
            if (row == null) db.AppSettings.Add(new AppSetting { SettingKey = key, SettingValue = value });
            else row.SettingValue = value;
        }
        await db.SaveChangesAsync();
    }
}

public static class MntDates
{
    static readonly string[] DayNames = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };

    public static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    public static string Short(DateTime d) => d.ToString("ddd d MMM", CultureInfo.GetCultureInfo("en-GB"));
    public static DateTime Monday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));

    // ISO week, "yyyy-ww" (zero-padded, so it sorts as text)
    public static string IsoWeek(DateTime d) =>
        $"{ISOWeek.GetYear(d):D4}-{ISOWeek.GetWeekOfYear(d):D2}";

    public static DateTime? WeekMonday(string? isoWeek)
    {
        if (string.IsNullOrWhiteSpace(isoWeek)) return null;
        var parts = isoWeek.Trim().Replace("W", "", StringComparison.OrdinalIgnoreCase).Split('-');
        if (parts.Length != 2 || !int.TryParse(parts[0], out var y) || !int.TryParse(parts[1], out var w)) return null;
        if (y < 2000 || y > 2100 || w < 1 || w > ISOWeek.GetWeeksInYear(y)) return null;
        return ISOWeek.ToDateTime(y, w, DayOfWeek.Monday);
    }

    public static DateTime WeekSunday(string isoWeek) => WeekMonday(isoWeek)!.Value.AddDays(6);

    // Weekday bit: Mon=1, Tue=2, Wed=4, Thu=8, Fri=16, Sat=32, Sun=64
    public static int DayBit(DateTime d) => 1 << (((int)d.DayOfWeek + 6) % 7);

    public static string MaskText(int mask)
    {
        if ((mask & 127) == 127) return "any day";
        if ((mask & 127) == 31)  return "Mon–Fri";
        var days = Enumerable.Range(0, 7).Where(i => (mask & (1 << i)) != 0).Select(i => DayNames[i]).ToList();
        return days.Count == 0 ? "no days" : string.Join("/", days);
    }

    public static IEnumerable<DateTime> Range(DateTime from, DateTime to)
    {
        for (var d = from.Date; d <= to.Date; d = d.AddDays(1)) yield return d;
    }
}

public static class MntCodes
{
    // Scada: TOTAL_RUN_HOURS running total · ScadaShift: SHIFT_REPORT hours since maintenance
    public static readonly string[] HoursSources  = { "Scada", "ScadaShift", "Manual", "None" };
    public static readonly string[] ScopeTypes    = { "Department", "Group", "Type", "Machine" };
    public static readonly string[] RuleKinds     = { "AllowedDays", "MaxConcurrentDown", "MaxPerWeek", "Blackout", "MinGapDays", "DoTogetherDays" };
    public static readonly string[] TriggerTypes  = { "Hours", "Calendar", "HoursOrCalendar" };
    public static readonly string[] Trades        = { "Mech", "Elec", "Multi" };
    public static readonly string[] AbsenceTypes  = { "Holiday", "Sickness", "Training", "OtherWork", "Other" };
    public static readonly string[] Portions      = { "Full", "AM", "PM", "Hours" };
    public static readonly string[] AbsenceStatus = { "Requested", "Approved", "Cancelled" };
    public static readonly string[] AdditionTypes = { "Overtime", "Contractor", "Cover" };

    // Late / missed reason codes for the adherence report
    public static readonly Dictionary<string, string> DelayReasons = new()
    {
        ["LabourAbsence"]      = "Labour – absence",
        ["LabourBreakdown"]    = "Labour – breakdown cover",
        ["MachineNotReleased"] = "Machine not released by production",
        ["Parts"]              = "Parts",
        ["Other"]              = "Other"
    };

    public static string DelayText(string? code) =>
        code != null && DelayReasons.TryGetValue(code, out var t) ? t : "";
}
