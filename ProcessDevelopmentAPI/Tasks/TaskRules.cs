using System.Globalization;
using System.Text.RegularExpressions;

// ============================================================
// MY TASKS — the rules with no database behind them: quick-add parsing, project matching,
// feature-flag resolution, My Day sections and the checks on logging hours. Kept free of EF
// and ASP.NET so ProcessDevelopmentAPI.Tests can compile this file on its own.
// ============================================================

public static class TaskCodes
{
    public const string ToDo = "ToDo", InProgress = "InProgress", Blocked = "Blocked", Done = "Done", Cancelled = "Cancelled";
    public static readonly string[] Statuses = { ToDo, InProgress, Blocked, Done, Cancelled };

    public const string Manual = "Manual", Email = "Email", Assigned = "Assigned", Meeting = "Meeting", Mcp = "Mcp";

    public static bool IsOpen(string status) => status != Done && status != Cancelled;

    public static string StatusText(string status) => status switch
    {
        ToDo       => "To do",
        InProgress => "In progress",
        _          => status
    };

    // Work types a task without a project can log to the timesheet (DepartmentSupport needs a department)
    public static readonly string[] NonProjectWorkTypes = { "Admin", "Training", "Reporting", "Other" };
}

public static class FeatureKeys
{
    public const string MyTasks = "MyTasks", Meetings = "Meetings", McpAccess = "McpAccess", McpCost = "McpCost",
        EmailCapture = "EmailCapture";
}

public static class FeatureRules
{
    // A user's row for a feature wins; without one the feature's default applies
    public static HashSet<string> Resolve(
        IEnumerable<(string Key, bool DefaultOn)> features,
        IEnumerable<(string Key, bool Enabled)> userOverrides)
    {
        var overrides = userOverrides.ToDictionary(o => o.Key, o => o.Enabled, StringComparer.OrdinalIgnoreCase);
        return features
            .Where(f => overrides.TryGetValue(f.Key, out var on) ? on : f.DefaultOn)
            .Select(f => f.Key)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }
}

// ── Quick-add ────────────────────────────────────────────────────────────────
// "Check coater tension #coating @fri ~2h": #word picks a project, @when the due date,
// ~2h / ~30m the estimate; the rest is the title. Due defaults to today.

public class QuickAddResult
{
    public string    Title      { get; set; } = "";
    public string?   ProjectTag { get; set; }
    public DateTime? DueDate    { get; set; }
    public decimal?  EstHours   { get; set; }
}

public static partial class QuickAddParser
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    static readonly Dictionary<string, DayOfWeek> Days = new(StringComparer.OrdinalIgnoreCase)
    {
        ["mon"] = DayOfWeek.Monday,    ["monday"]    = DayOfWeek.Monday,
        ["tue"] = DayOfWeek.Tuesday,   ["tues"]      = DayOfWeek.Tuesday,   ["tuesday"]  = DayOfWeek.Tuesday,
        ["wed"] = DayOfWeek.Wednesday, ["wednesday"] = DayOfWeek.Wednesday,
        ["thu"] = DayOfWeek.Thursday,  ["thur"]      = DayOfWeek.Thursday,  ["thurs"]    = DayOfWeek.Thursday, ["thursday"] = DayOfWeek.Thursday,
        ["fri"] = DayOfWeek.Friday,    ["friday"]    = DayOfWeek.Friday,
        ["sat"] = DayOfWeek.Saturday,  ["saturday"]  = DayOfWeek.Saturday,
        ["sun"] = DayOfWeek.Sunday,    ["sunday"]    = DayOfWeek.Sunday
    };

    // 1 = minutes only (~30m); 2 = hours (~2, ~1.5h), 3 = minutes after the h (~1h30m)
    [GeneratedRegex(@"^~(?:(\d+)m|(\d+(?:\.\d+)?)(?:h(?:(\d+)m?)?)?)$", RegexOptions.IgnoreCase)]
    private static partial Regex EstimatePattern();

    public static QuickAddResult Parse(string? text, DateTime today)
    {
        today = today.Date;
        var result = new QuickAddResult { DueDate = today };
        var titleWords = new List<string>();

        foreach (var word in (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            if (word.Length > 1 && word[0] == '#' && result.ProjectTag == null)
            {
                // #coater-tension and #coater_tension search for "coater tension"
                result.ProjectTag = word[1..].Replace('-', ' ').Replace('_', ' ').Trim();
                continue;
            }
            if (word.Length > 1 && word[0] == '@' && TryDate(word[1..], today, out var due))
            {
                result.DueDate = due;
                continue;
            }
            if (word.Length > 1 && word[0] == '~' && TryEstimate(word, out var est))
            {
                result.EstHours = est;
                continue;
            }
            titleWords.Add(word);
        }

        result.Title = string.Join(' ', titleWords);
        return result;
    }

    // @today, @tomorrow, @mon…@sun (the next one, today included), @dd/mm, @dd/mm/yyyy, @nodate
    public static bool TryDate(string s, DateTime today, out DateTime? due)
    {
        due = null;
        switch (s.ToLowerInvariant())
        {
            case "today":                       due = today;             return true;
            case "tomorrow": case "tom": case "tmr": due = today.AddDays(1); return true;
            case "nodate": case "none":         due = null;              return true;
        }
        if (Days.TryGetValue(s, out var dow))
        {
            due = today.AddDays(((int)dow - (int)today.DayOfWeek + 7) % 7);
            return true;
        }

        if (DateTime.TryParseExact(s, new[] { "d/M/yyyy", "d/M/yy" }, Uk, DateTimeStyles.None, out var full))
        {
            due = full.Date;
            return true;
        }
        if (DateTime.TryParseExact($"{s}/{today.Year}", "d/M/yyyy", Uk, DateTimeStyles.None, out var dm))
        {
            // No year: this year, unless that's long gone (typing 05/01 in December means next January)
            due = dm < today.AddDays(-60) ? dm.AddYears(1) : dm;
            return true;
        }
        return false;
    }

    // ~2h, ~1.5h, ~30m, ~1h30m (or ~1h30), ~2 (hours)
    static bool TryEstimate(string s, out decimal? hours)
    {
        hours = null;
        var m = EstimatePattern().Match(s);
        if (!m.Success) return false;

        decimal h;
        if (m.Groups[1].Success)
            h = decimal.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) / 60m;
        else
        {
            h = decimal.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
            if (m.Groups[3].Success) h += decimal.Parse(m.Groups[3].Value, CultureInfo.InvariantCulture) / 60m;
        }
        if (h <= 0 || h >= 1000) return false;
        hours = Math.Round(h, 2);
        return true;
    }
}

public enum ProjectMatchKind { None, Single, Ambiguous }

public record ProjectMatch(ProjectMatchKind Kind, int? ProjectId, int Count);

public static class ProjectMatcher
{
    // The active project whose name contains the tag (case-insensitive). An exact name, or a
    // single name with a word starting with the tag, settles a tie; anything else is left for
    // the user to pick.
    public static ProjectMatch Match(string? tag, IEnumerable<(int Id, string Name)> activeProjects)
    {
        if (string.IsNullOrWhiteSpace(tag)) return new(ProjectMatchKind.None, null, 0);
        tag = tag.Trim();

        var hits = activeProjects
            .Where(p => p.Name.Contains(tag, StringComparison.OrdinalIgnoreCase))
            .ToList();
        if (hits.Count == 0) return new(ProjectMatchKind.None, null, 0);
        if (hits.Count == 1) return new(ProjectMatchKind.Single, hits[0].Id, 1);

        var exact = hits.Where(p => p.Name.Trim().Equals(tag, StringComparison.OrdinalIgnoreCase)).ToList();
        if (exact.Count == 1) return new(ProjectMatchKind.Single, exact[0].Id, hits.Count);

        var wordStart = hits.Where(p => p.Name
            .Split(new[] { ' ', '-', '_', '/', '(', ')' }, StringSplitOptions.RemoveEmptyEntries)
            .Any(w => w.StartsWith(tag, StringComparison.OrdinalIgnoreCase))).ToList();
        if (wordStart.Count == 1) return new(ProjectMatchKind.Single, wordStart[0].Id, hits.Count);

        return new(ProjectMatchKind.Ambiguous, null, hits.Count);
    }
}

// ── My Day sections ──────────────────────────────────────────────────────────

public static class TaskBuckets
{
    public const string Overdue = "overdue", Today = "today", Week = "week", Later = "later", NoDate = "noDate", BlockedBucket = "blocked";
    public static readonly string[] All = { Overdue, Today, Week, Later, NoDate, BlockedBucket };

    // Open tasks only. Blocked tasks sit in Blocked whatever their date; "this week" runs to Sunday.
    public static string For(string status, DateTime? due, DateTime today)
    {
        today = today.Date;
        if (status == TaskCodes.Blocked) return BlockedBucket;
        if (due == null) return NoDate;
        var d = due.Value.Date;
        if (d < today) return Overdue;
        if (d == today) return Today;
        var sunday = today.AddDays((7 - (int)today.DayOfWeek) % 7);
        return d <= sunday ? Week : Later;
    }

    public static bool IsOverdue(string status, DateTime? due, DateTime today) =>
        due != null && due.Value.Date < today.Date && TaskCodes.IsOpen(status);
}

// ── Logging hours from a task ────────────────────────────────────────────────

public static class TimesheetRules
{
    public const decimal MaxEntryHours = 15m;   // same limit as the timesheet page
    public const decimal MaxDayHours   = 24m;

    // Null when the entry can go on the timesheet, otherwise the message for the user.
    // Mirrors /api/timesheets/save: hours over 0 and at most 15, project work needs a project,
    // a submitted week is locked. On top of that: no future dates, and a day can't pass 24h.
    public static string? CheckLog(decimal hours, DateTime date, DateTime today, string workType, int? projectId,
        decimal dayHoursAlready, bool weekSubmitted)
    {
        if (hours <= 0) return "Enter the hours to log.";
        if (hours > MaxEntryHours) return $"One entry can't be over {MaxEntryHours:0} hours.";
        if (decimal.Round(hours * 4) != hours * 4) return "Log hours in quarter-hour steps (0.25).";
        if (date.Date > today.Date) return "You can't log time for a future date.";
        if (workType == "Project" && projectId == null) return "Project work needs a project.";
        if (workType != "Project" && !TaskCodes.NonProjectWorkTypes.Contains(workType))
            return "Choose Admin, Training, Reporting or Other for a task without a project.";
        if (weekSubmitted) return "That week's timesheet is submitted. Reopen it on the Timesheets page before logging more time.";
        if (dayHoursAlready + hours > MaxDayHours)
            return $"That would take {date:dd/MM/yyyy} to {dayHoursAlready + hours:0.##} hours.";
        return null;
    }
}
