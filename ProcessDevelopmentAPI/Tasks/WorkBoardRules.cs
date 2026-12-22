using System.Globalization;
using System.Text.Json;

// ============================================================
// MY WORK BOARD RULES — the database-free parts of the diary, risks and focus (see WorkBoard.cs),
// unit tested in ProcessDevelopmentAPI.Tests.
// ============================================================

public record FocusItem(string? Label, string Text);

public static class WorkBoardRules
{
    public const string Red = "Red", Amber = "Amber", Green = "Green";
    public const int MaxText = 20000, MaxLogLine = 500, MaxLogLines = 100, MaxFocus = 4, MaxRiskNote = 2000, MaxFactDays = 100;

    // "red", "R" and "Red" are all Red; anything else isn't a rating
    public static string? Rating(string? s) => (s ?? "").Trim().ToUpperInvariant() switch
    {
        "R" or "RED" => Red, "A" or "AMBER" => Amber, "G" or "GREEN" => Green, _ => null
    };

    public static int Rank(string? rating) => rating switch { Red => 0, Amber => 1, _ => 2 };

    // The log is one line per thing that happened. Blank lines and repeats are dropped.
    public static List<string> CleanLog(IEnumerable<string?>? lines) => (lines ?? [])
        .Select(l => string.Join(" ", (l ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)))
        .Where(l => l.Length > 0)
        .Select(l => l.Length > MaxLogLine ? l[..MaxLogLine] : l)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .Take(MaxLogLines)
        .ToList();

    public static List<string> SplitLog(string? stored) => CleanLog((stored ?? "").Split('\n'));
    public static string? JoinLog(IEnumerable<string?>? lines) => CleanLog(lines) is { Count: > 0 } l ? string.Join("\n", l) : null;

    public static List<FocusItem> CleanFocus(IEnumerable<FocusItem?>? items) => (items ?? [])
        .Where(i => !string.IsNullOrWhiteSpace(i?.Text))
        .Select(i => new FocusItem(Short(i!.Label, 60), Short(i.Text, 300)!))
        .Take(MaxFocus)
        .ToList();

    public static string? FocusJson(IEnumerable<FocusItem?>? items) =>
        CleanFocus(items) is { Count: > 0 } l ? JsonSerializer.Serialize(l) : null;

    public static List<FocusItem> ReadFocus(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try { return CleanFocus(JsonSerializer.Deserialize<List<FocusItem?>>(json)); }
        catch (JsonException) { return []; }
    }

    // Notes are for today and earlier; a focus can be set for the days ahead
    public static string? CheckDiaryDate(DateTime date, DateTime today, bool focusOnly = false) =>
        date.Year < 2000 ? "Enter the date as dd/mm/yyyy."
        : focusOnly && date.Date > today.Date.AddDays(31) ? "Set the focus for a day in the next month."
        : !focusOnly && date.Date > today.Date ? "The diary is for today and earlier days." : null;

    public static string? CheckRange(DateTime from, DateTime to) =>
        from.Date > to.Date ? "The From date is after the To date."
        : (to.Date - from.Date).TotalDays > MaxFactDays ? $"Pick {MaxFactDays} days or fewer." : null;

    static string? Short(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim() is { } t && t.Length > max ? t[..max] : s.Trim();
}

// Which extra facts Copilot can have, and who may ask for them (CopilotFacts.cs)
public static class CopilotRules
{
    public const string Timesheets = "timesheets", Projects = "projects", Costs = "costs", Team = "team";
    static readonly string[] All = [Timesheets, Projects, Costs, Team];

    public static HashSet<string> Sections(string? include) =>
        (include ?? "").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.ToLowerInvariant()).Where(All.Contains).ToHashSet();

    // The same as Claude's tools: only managers see costs, or other people's hours
    public static bool ManagersOnly(IEnumerable<string> sections) => sections.Any(s => s is Costs or Team);

    // "3,7" to ids; null when none are given
    public static List<int>? Ids(string? text)
    {
        var ids = (text ?? "").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(s => int.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0).Where(n => n > 0).Distinct().Take(100).ToList();
        return ids.Count > 0 ? ids : null;
    }

    // The period of the same length just before this one. end is the day after the last.
    public static DateTime Before(DateTime start, DateTime end) => start.AddDays(-(end - start).Days);
}
