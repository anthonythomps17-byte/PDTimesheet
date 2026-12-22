using System.Globalization;
using System.Text.RegularExpressions;

// ============================================================
// MY TASKS — the rules with no database behind them: quick-add parsing, project matching,
// feature-flag resolution, My Day sections and the checks on logging hours. Kept free of EF
// and ASP.NET so ProcessDevelopmentAPI.Tests can compile this file on its own.
// ============================================================

public static class TaskCodes
{
    public const string ToDo = "ToDo", InProgress = "InProgress", Blocked = "Blocked", WithOthers = "WithOthers", Done = "Done", Cancelled = "Cancelled";
    // WithOthers is set by handing a task off (HandOffRules), never as a plain status change
    public static readonly string[] Statuses = { ToDo, InProgress, Blocked, WithOthers, Done, Cancelled };

    public const string Manual = "Manual", Email = "Email", Assigned = "Assigned", Meeting = "Meeting", Mcp = "Mcp", Repeat = "Repeat", Research = "Research";

    public static bool IsOpen(string status) => status != Done && status != Cancelled;

    public static string StatusText(string status) => status switch
    {
        ToDo       => "To do",
        InProgress => "In progress",
        WithOthers => "With others",
        _          => status
    };

    // Work types a task without a project can log to the timesheet (DepartmentSupport needs a department)
    public static readonly string[] NonProjectWorkTypes = { "Admin", "Training", "Reporting", "Other" };
    public const string DepartmentSupport = "DepartmentSupport";   // the timesheet's work type for a department task's hours
}

public static class FeatureKeys
{
    public const string MyTasks = "MyTasks", Meetings = "Meetings", McpAccess = "McpAccess", McpCost = "McpCost",
        EmailCapture = "EmailCapture", Planner = "Planner", WorkBoard = "WorkBoard", Copilot = "Copilot";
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
    public DateTime? StartDate  { get; set; }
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
        var dueGiven = false;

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
                dueGiven = true;
                continue;
            }
            // ^mon: can't start before then (the planner waits for it); with no @date it has no due date either
            if (word.Length > 1 && word[0] == '^' && TryDate(word[1..], today, out var start))
            {
                result.StartDate = start;
                continue;
            }
            if (word.Length > 1 && word[0] == '~' && TryEstimate(word, out var est))
            {
                result.EstHours = est;
                continue;
            }
            titleWords.Add(word);
        }

        if (result.StartDate != null && !dueGiven) result.DueDate = null;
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
    public const string Overdue = "overdue", Today = "today", Week = "week", Later = "later", NoDate = "noDate", BlockedBucket = "blocked",
        Chase = "chase", WithOthersBucket = "withOthers";
    public static readonly string[] All = { Chase, Overdue, Today, Week, Later, NoDate, BlockedBucket, WithOthersBucket };

    // Open tasks only. Blocked tasks sit in Blocked whatever their date; "this week" runs to Sunday.
    // A task with others is in Chase when it's due a chase (HandOffRules.ChaseDue), otherwise in With others.
    public static string For(string status, DateTime? due, DateTime today, DateTime? nextChase = null)
    {
        today = today.Date;
        if (status == TaskCodes.WithOthers) return HandOffRules.ChaseDue(status, nextChase, due, today) ? Chase : WithOthersBucket;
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

// ── Handing off and chasing, and priority ────────────────────────────────────
// A task you stay accountable for but someone else is doing: status WithOthers, who has it, when you
// contacted them and when to chase next. How often to chase comes from the priority unless it's set.

public static class HandOffRules
{
    public const string High = "High", Normal = "Normal", Low = "Low";
    public static readonly string[] Priorities = { High, Normal, Low };
    public const int MaxChaseDays = 90;

    // Chase outcomes
    public const string Still = "still", Back = "back", Done = "done";

    public static string? PriorityOf(string? text) =>
        Priorities.FirstOrDefault(p => p.Equals((text ?? "").Trim(), StringComparison.OrdinalIgnoreCase));

    // High first
    public static int Rank(string? priority) => priority == High ? 0 : priority == Low ? 2 : 1;

    public static int DefaultChaseDays(string? priority) => priority == High ? 2 : priority == Low ? 14 : 7;
    public static int ChaseDays(int? every, string? priority) => every ?? DefaultChaseDays(priority);

    // A weekend date moves on to the Monday
    public static DateTime Weekday(DateTime d) =>
        d.DayOfWeek == DayOfWeek.Saturday ? d.Date.AddDays(2) : d.DayOfWeek == DayOfWeek.Sunday ? d.Date.AddDays(1) : d.Date;

    // `days` after `from`, on a weekday
    public static DateTime NextChase(DateTime from, int days) => Weekday(from.Date.AddDays(days));

    // Due a chase: it's with others, and the chase date has come or the task itself is overdue
    public static bool ChaseDue(string status, DateTime? nextChase, DateTime? due, DateTime today) =>
        status == TaskCodes.WithOthers &&
        ((nextChase != null && nextChase.Value.Date <= today.Date) || (due != null && due.Value.Date < today.Date));

    public static string? CheckHandOff(int? withUserId, string? withName, DateTime? contacted, int? every, DateTime? nextChase, DateTime today)
    {
        if (withUserId == null && string.IsNullOrWhiteSpace(withName)) return "Say who has it.";
        if (contacted != null && contacted.Value.Date > today.Date) return "The date you contacted them can't be in the future.";
        if (every != null && (every < 1 || every > MaxChaseDays)) return $"Chase every 1 to {MaxChaseDays} days.";
        if (nextChase != null && nextChase.Value.Date < today.Date) return "The next chase can't be in the past.";
        return null;
    }

    // "Next chase Mon 24/11" / "chase today" / "chase overdue (Fri 21/11)"
    public static string ChaseText(DateTime? nextChase, DateTime today)
    {
        if (nextChase == null) return "no chase date";
        var d = nextChase.Value.Date;
        var uk = CultureInfo.GetCultureInfo("en-GB");
        return d < today.Date ? $"chase overdue ({d.ToString("ddd dd/MM", uk)})"
             : d == today.Date ? "chase today"
             : $"next chase {d.ToString("ddd dd/MM", uk)}";
    }
}

// ── Logging hours from a task ────────────────────────────────────────────────

public record WeekEntry(DateTime Date, decimal Hours, string? WorkType, int? ProjectId, int? DepartmentId);

public static class TimesheetRules
{
    public const decimal MaxEntryHours = 15m;   // same limit as the timesheet page
    public const decimal MaxDayHours   = 24m;

    // Null when a whole week can be saved. Rows with no hours are left out of the save, so they aren't checked
    public static string? CheckWeek(DateTime weekStart, IEnumerable<WeekEntry> entries)
    {
        var rows = entries.Where(e => e.Hours > 0).ToList();
        var last = weekStart.Date.AddDays(6);
        if (rows.Any(e => e.Hours > MaxEntryHours)) return $"One entry is over {MaxEntryHours:0} hours. Please check the timesheet.";
        if (rows.FirstOrDefault(e => e.Date.Date < weekStart.Date || e.Date.Date > last) is { } outside)
            return $"{outside.Date:dd/MM/yyyy} isn't in the week starting {weekStart:dd/MM/yyyy}.";
        if (rows.GroupBy(e => e.Date.Date).FirstOrDefault(g => g.Sum(e => e.Hours) > MaxDayHours) is { } day)
            return $"{day.Key:dd/MM/yyyy} comes to {day.Sum(e => e.Hours):0.##} hours. A day can't be over {MaxDayHours:0}.";
        if (rows.Any(e => e.WorkType == "Project" && e.ProjectId == null)) return "Project work requires a project.";
        if (rows.Any(e => e.WorkType == "DepartmentSupport" && e.DepartmentId == null)) return "Department support requires a department.";
        return null;
    }

    // Null when the entry can go on the timesheet, otherwise the message for the user.
    // Mirrors /api/timesheets/save: hours over 0 and at most 15, project work needs a project,
    // a submitted week is locked. On top of that: no future dates, and a day can't pass 24h.
    // A department task's time is Department support for that department.
    public static string? CheckLog(decimal hours, DateTime date, DateTime today, string workType, int? projectId,
        decimal dayHoursAlready, bool weekSubmitted, int? departmentId = null)
    {
        if (hours <= 0) return "Enter the hours to log.";
        if (hours > MaxEntryHours) return $"One entry can't be over {MaxEntryHours:0} hours.";
        if (decimal.Round(hours * 4) != hours * 4) return "Log hours in quarter-hour steps (0.25).";
        if (date.Date > today.Date) return "You can't log time for a future date.";
        if (workType == "Project" && projectId == null) return "Project work needs a project.";
        if (workType == TaskCodes.DepartmentSupport && departmentId == null) return "Department support needs a department.";
        if (workType != "Project" && workType != TaskCodes.DepartmentSupport && !TaskCodes.NonProjectWorkTypes.Contains(workType))
            return "Choose Admin, Training, Reporting or Other for a task without a project.";
        if (weekSubmitted) return "That week's timesheet is submitted. Reopen it on the Timesheets page before logging more time.";
        if (dayHoursAlready + hours > MaxDayHours)
            return $"That would take {date:dd/MM/yyyy} to {dayHoursAlready + hours:0.##} hours.";
        return null;
    }
}

// ── Estimates, remaining and overruns ────────────────────────────────────────
// Logged hours are fact (timesheet entries carrying the task's id). Remaining is the person's own
// answer to "how much is left?", never just estimate − logged. Forecast = logged + remaining;
// variance = forecast − estimate (actual − estimate once done). The estimate is fixed from the
// first hours logged, so overruns stay visible.

public record EstimateFigures(decimal? Est, decimal Logged, decimal? Remaining, decimal? Forecast, decimal? Variance, int? VariancePct, string? State);
public record EstimateSample(string Status, decimal? Est, decimal Logged, DateTime? CompletedAt);

public static class EstimateRules
{
    public const string OnTrack = "OnTrack", Overrunning = "Overrunning",
        FinishedUnder = "FinishedUnder", FinishedOver = "FinishedOver", FinishedOn = "FinishedOn";
    public const int AccuracyDays = 90;

    // What's left with no answer yet: the estimate less what's logged, never below 0
    public static decimal? DefaultRemaining(decimal? est, decimal logged) => est == null ? null : Math.Max(0, est.Value - logged);

    // "How much is left?" after logging, pre-filled with what was left less the hours just logged.
    // Null when the task has neither an estimate nor a remaining figure.
    public static decimal? LeftAfter(decimal? remaining, decimal? est, decimal loggedBefore, decimal hours)
    {
        var before = remaining ?? DefaultRemaining(est, loggedBefore);
        return before == null ? null : Math.Max(0, before.Value - hours);
    }

    public static EstimateFigures Figures(decimal? est, decimal logged, decimal? remaining, string status)
    {
        if (status == TaskCodes.Cancelled) return new(est, logged, null, null, null, null, null);
        var done = status == TaskCodes.Done;
        var left = done ? 0 : remaining ?? DefaultRemaining(est, logged);
        decimal? forecast = left != null ? logged + left.Value : null;
        decimal? variance = est != null && forecast != null ? forecast - est : null;
        int? pct = variance != null && est > 0 ? (int)Math.Round(variance.Value / est!.Value * 100m, MidpointRounding.AwayFromZero) : null;
        string? state = est == null || variance == null ? null
            : done ? (logged == 0 ? null : variance > 0 ? FinishedOver : variance < 0 ? FinishedUnder : FinishedOn)
            : variance > 0 ? Overrunning : OnTrack;
        return new(est, logged, left, forecast, variance, pct, state);
    }

    // "+2h (+50%)", "6h vs 4h est, +50%" — empty when there's nothing to say
    public static string Describe(EstimateFigures f)
    {
        static string H(decimal h) => $"{h:0.##}h";
        static string Signed(decimal h) => (h > 0 ? "+" : h < 0 ? "−" : "") + H(Math.Abs(h));
        static string Pct(int p) => (p > 0 ? "+" : p < 0 ? "−" : "") + Math.Abs(p) + "%";
        return f.State switch
        {
            Overrunning => $"overrunning {Signed(f.Variance!.Value)}" + (f.VariancePct != null ? $" ({Pct(f.VariancePct.Value)})" : ""),
            FinishedOver or FinishedUnder => $"{H(f.Logged)} vs {H(f.Est!.Value)} est" + (f.VariancePct != null ? $", {Pct(f.VariancePct.Value)}" : ""),
            FinishedOn => $"{H(f.Logged)}, on estimate",
            _ => ""
        };
    }

    // Actual ÷ estimate over tasks finished in the last 90 days that had an estimate and logged
    // hours. Open and cancelled tasks don't count. Null with nothing to go on.
    public static (decimal? Ratio, int Tasks) Accuracy(IEnumerable<EstimateSample> tasks, DateTime nowUtc, int days = AccuracyDays)
    {
        var since = nowUtc.AddDays(-days);
        var done = tasks.Where(t => t.Status == TaskCodes.Done && t.CompletedAt >= since && t.Est > 0 && t.Logged > 0).ToList();
        if (done.Count == 0) return (null, 0);
        return (Math.Round(done.Sum(t => t.Logged) / done.Sum(t => t.Est!.Value), 2), done.Count);
    }

    // "You usually take 1.4× on similar tasks": only from 3 or more tasks, and only when well off
    public static string? UsuallyTakes((decimal? Ratio, int Tasks) a, string? project) =>
        a.Ratio == null || a.Tasks < 3 || (a.Ratio < 1.2m && a.Ratio > 0.8m) ? null
            : $"You usually take {a.Ratio:0.#}× your estimate on {(project != null ? project + " tasks" : "similar tasks")}.";

    public static string? CheckRemaining(decimal? remaining) =>
        remaining != null && (remaining < 0 || remaining >= 1000) ? "Hours left must be 0 or more, and under 1000." : null;

    // The estimate is fixed once time is logged against the task; managers can change it with a reason
    public static string? CheckEstChange(bool locked, bool manager, string? reason)
    {
        if (!locked) return null;
        if (!manager) return "The estimate is fixed once time is logged. Change how much is left instead, or ask a manager to change the estimate.";
        return string.IsNullOrWhiteSpace(reason) ? "Time is logged against this task, so say why the estimate is changing." : null;
    }
}

// ── Phase 5: emails dropped on My Day ────────────────────────────────────────
public static class EmailText
{
    public const long MaxBytes = 25L * 1024 * 1024;
    public const int MaxNotes = 4000;

    public static bool IsEmailFile(string? fileName)
    {
        var ext = Path.GetExtension(fileName ?? "").ToLowerInvariant();
        return ext is ".msg" or ".eml";
    }

    // "RE: FW: Fwd: Rollers" → "Rollers"; an empty subject becomes "Email from …" later
    static readonly Regex Prefix = new(@"^\s*(re|fw|fwd|aw|wg|sv|vs)\s*(\[\d+\])?\s*:\s*", RegexOptions.IgnoreCase);
    public static string CleanSubject(string? subject)
    {
        var s = (subject ?? "").Trim();
        string before;
        do { before = s; s = Prefix.Replace(s, "").Trim(); } while (s != before);
        return Regex.Replace(s, @"\s+", " ");
    }

    // HTML body → readable plain text: block tags become line breaks, scripts and styles go
    public static string HtmlToText(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        var s = Regex.Replace(html, @"<(script|style|head)\b[^>]*>.*?</\1\s*>", "", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        s = Regex.Replace(s, @"<!--.*?-->", "", RegexOptions.Singleline);
        s = Regex.Replace(s, @"<\s*(br|/p|/div|/tr|/li|/h[1-6]|/table)\b[^>]*>", "\n", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"<\s*li\b[^>]*>", "- ", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"<[^>]+>", "");
        s = System.Net.WebUtility.HtmlDecode(s).Replace('\u00a0', ' ');
        return Tidy(s);
    }

    // Trailing spaces off, at most one blank line in a row
    static string Tidy(string s)
    {
        var lines = s.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n').Select(l => l.TrimEnd());
        var text = string.Join("\n", lines);
        return Regex.Replace(text, @"\n{3,}", "\n\n").Trim();
    }

    // The plain-text body (or the HTML one, stripped), cut to fit the task's notes
    public static string? Notes(string? text, string? html, int max = MaxNotes)
    {
        var body = !string.IsNullOrWhiteSpace(text) ? Tidy(text) : HtmlToText(html);
        if (body.Length == 0) return null;
        return body.Length <= max ? body : body[..(max - 1)].TrimEnd() + "…";
    }

    // "Sam Supplier <sam@acme.com>"
    public static string? From(string? name, string? email)
    {
        name = (name ?? "").Trim().Trim('"', '\'');
        email = (email ?? "").Trim();
        if (name.Length == 0) return email.Length == 0 ? null : email;
        if (email.Length == 0 || name.Equals(email, StringComparison.OrdinalIgnoreCase)) return name;
        return $"{name} <{email}>";
    }

    // A name that's safe as a file in the task's folder, never a path
    public static string SafeFileName(string? name, string fallback)
    {
        var n = Path.GetFileName((name ?? "").Replace('\\', '/').Split('/').Last()).Trim().Trim('.');
        foreach (var c in Path.GetInvalidFileNameChars().Concat(new[] { '<', '>', ':', '"', '|', '?', '*' })) n = n.Replace(c, '_');
        if (n.Length == 0) n = fallback;
        if (n.Length > 120)
        {
            var ext = Path.GetExtension(n);
            n = n[..(120 - Math.Min(ext.Length, 20))] + (ext.Length <= 20 ? ext : "");
        }
        return n;
    }

    // a.pdf, a (2).pdf, a (3).pdf … so two attachments with one name both survive
    public static string Unique(string name, ICollection<string> taken)
    {
        var candidate = name;
        for (var i = 2; taken.Contains(candidate, StringComparer.OrdinalIgnoreCase); i++)
            candidate = $"{Path.GetFileNameWithoutExtension(name)} ({i}){Path.GetExtension(name)}";
        taken.Add(candidate);
        return candidate;
    }
}

// ── Phase 5: managers giving tasks to people ─────────────────────────────────
public static class AssignmentRules
{
    // Managers can give a task to anyone; everyone else only to themselves
    public static string? CheckAssigner(int me, bool manager, int assigneeId) =>
        assigneeId == me || manager ? null : "Only managers can give tasks to other people.";

    // Given by someone else and not yet accepted or pushed back
    public static bool AwaitingAnswer(int? assigneeId, int? assignedById, bool? accepted, string status) =>
        assigneeId != null && assignedById != null && assignedById != assigneeId && accepted == null && TaskCodes.IsOpen(status);

    // Assigned by me: pushed back first, then waiting for an answer, then accepted; soonest due first
    public static int Order(bool? accepted) => accepted == false ? 0 : accepted == null ? 1 : 2;
}

// ── Repeating tasks ──────────────────────────────────────────────────────────
// A schedule is every N days, every N weeks on chosen weekdays, or every N months on a day of
// the month (31 = the last day). Weeks and months count from the start date, so "every 2 weeks"
// keeps to the same fortnight. The overnight job makes a copy of the task for each scheduled date.

public record RepeatRule(string Unit, int Every, int[] Days, int? MonthDay, DateTime Start, DateTime? End);

public static class RepeatRules
{
    public const string Day = "Day", Week = "Week", Month = "Month";
    public static readonly string[] Units = { Day, Week, Month };
    public const int MaxBackfillDays = 31;   // after downtime, missed dates older than this aren't made

    static readonly string[] DayNames = { "", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };

    public static int IsoDay(DateTime d) => ((int)d.DayOfWeek + 6) % 7 + 1;   // Mon = 1 … Sun = 7
    static DateTime Monday(DateTime d) => d.Date.AddDays(1 - IsoDay(d));

    // Null when the schedule is usable, otherwise the message for the user
    public static string? Check(string? unit, int every, int[]? days, int? monthDay, DateTime start, DateTime? end)
    {
        if (!Units.Contains(unit ?? "")) return "Choose days, weeks or months.";
        var max = unit == Month ? 12 : 52;
        if (every < 1 || every > max) return $"Repeat every 1 to {max} {unit!.ToLowerInvariant()}s.";
        if (unit == Week && (days == null || days.Length == 0 || days.Any(d => d < 1 || d > 7))) return "Pick the days of the week it repeats on.";
        if (unit == Month && monthDay is < 1 or > 31) return "Pick a day of the month from 1 to 31.";
        if (end != null && end.Value.Date < start.Date) return "The end date is before the start.";
        return null;
    }

    public static bool Matches(RepeatRule r, DateTime date)
    {
        var d = date.Date;
        var s = r.Start.Date;
        if (d < s || (r.End != null && d > r.End.Value.Date)) return false;
        switch (r.Unit)
        {
            case Day:
                return (d - s).Days % r.Every == 0;
            case Week:
                return (Monday(d) - Monday(s)).Days / 7 % r.Every == 0 && r.Days.Contains(IsoDay(d));
            case Month:
                var months = (d.Year - s.Year) * 12 + d.Month - s.Month;
                return months % r.Every == 0 && d.Day == Math.Min(r.MonthDay ?? s.Day, DateTime.DaysInMonth(d.Year, d.Month));
            default:
                return false;
        }
    }

    // The first scheduled date on or after `from`; null once the schedule has ended
    public static DateTime? OnOrAfter(RepeatRule r, DateTime from)
    {
        var d = from.Date < r.Start.Date ? r.Start.Date : from.Date;
        var limit = d.AddYears(5);   // every 12 months is the longest gap
        for (; d <= limit; d = d.AddDays(1))
        {
            if (r.End != null && d > r.End.Value.Date) return null;
            if (Matches(r, d)) return d;
        }
        return null;
    }

    public static DateTime? After(RepeatRule r, DateTime date) => OnOrAfter(r, date.Date.AddDays(1));

    // The dates the overnight job should make copies for, oldest first: from `next` up to today,
    // skipping any more than MaxBackfillDays old
    public static List<DateTime> Due(RepeatRule r, DateTime next, DateTime today, out DateTime? following)
    {
        var dates = new List<DateTime>();
        DateTime? d = next.Date < today.Date.AddDays(-MaxBackfillDays) ? OnOrAfter(r, today.Date.AddDays(-MaxBackfillDays)) : next.Date;
        while (d != null && d.Value <= today.Date)
        {
            dates.Add(d.Value);
            d = After(r, d.Value);
        }
        following = d;
        return dates;
    }

    static string Ordinal(int n) => n + (n % 100 is 11 or 12 or 13 ? "th" : (n % 10) switch { 1 => "st", 2 => "nd", 3 => "rd", _ => "th" });

    // "Every weekday", "Every 2 weeks on Mon, Thu", "Every month on the 1st", "Every 3 days until 31/12/2026"
    public static string Describe(RepeatRule r)
    {
        var text = r.Unit switch
        {
            Day => r.Every == 1 ? "Every day" : $"Every {r.Every} days",
            Week when r.Every == 1 && r.Days.OrderBy(x => x).SequenceEqual(new[] { 1, 2, 3, 4, 5 }) => "Every weekday",
            Week when r.Every == 1 && r.Days.Distinct().Count() == 7 => "Every day",
            Week => $"{(r.Every == 1 ? "Every week" : $"Every {r.Every} weeks")} on {string.Join(", ", r.Days.Distinct().OrderBy(x => x).Select(x => DayNames[x]))}",
            Month => $"{(r.Every == 1 ? "Every month" : $"Every {r.Every} months")} on the {((r.MonthDay ?? r.Start.Day) >= 31 ? "last day" : Ordinal(r.MonthDay ?? r.Start.Day))}",
            _ => "Repeats"
        };
        return r.End != null ? $"{text} until {r.End.Value:dd/MM/yyyy}" : text;
    }

    public static int[] ParseDays(string? days) =>
        (days ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n is >= 1 and <= 7).Distinct().OrderBy(n => n).ToArray();
}
