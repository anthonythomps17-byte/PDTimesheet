using System.Globalization;
using System.Security.Cryptography;
using System.Text;

// ============================================================
// CLAUDE ACCESS (MCP) — the parts with no database behind them: API keys, matching a typed
// name to a person, reading a due date, and the compact lines the tools return.
// ProcessDevelopmentAPI.Tests compiles this file on its own.
// ============================================================

public static class ApiKeyCodes
{
    public const string Header = "X-PD-Key";

    // pdk_ + 40 URL-safe characters (30 random bytes)
    public static string NewKey() =>
        "pdk_" + Convert.ToBase64String(RandomNumberGenerator.GetBytes(30)).Replace('+', '-').Replace('/', '_').TrimEnd('=');

    // What's stored: SHA-256 of the key as 64 lower-case hex characters
    public static string Hash(string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key.Trim()))).ToLowerInvariant();

    // Shown in the list so people can tell their keys apart
    public static string Prefix(string key) => key.Length <= 8 ? key : key[..8];
}

public enum PersonMatchKind { None, Single, Ambiguous }
public record PersonMatch(PersonMatchKind Kind, int? Id, List<string> Candidates);

public static class PeopleMatcher
{
    // A typed name to one PD person: the full name, else a single name containing it, else a
    // single first name. Anything else is someone outside PD (or needs asking).
    public static PersonMatch Match(string? typed, IEnumerable<(int Id, string Name)> people)
    {
        var name = (typed ?? "").Trim();
        if (name.Length == 0) return new(PersonMatchKind.None, null, new());
        var list = people.ToList();

        var exact = list.Where(p => p.Name.Trim().Equals(name, StringComparison.OrdinalIgnoreCase)).ToList();
        if (exact.Count == 1) return new(PersonMatchKind.Single, exact[0].Id, new());

        var contains = list.Where(p => p.Name.Contains(name, StringComparison.OrdinalIgnoreCase)).ToList();
        if (contains.Count == 1) return new(PersonMatchKind.Single, contains[0].Id, new());

        var first = list.Where(p => p.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?
            .Equals(name, StringComparison.OrdinalIgnoreCase) == true).ToList();
        if (first.Count == 1) return new(PersonMatchKind.Single, first[0].Id, new());

        var many = (exact.Count > 1 ? exact : contains.Count > 1 ? contains : first).Select(p => p.Name).ToList();
        return many.Count > 1 ? new(PersonMatchKind.Ambiguous, null, many) : new(PersonMatchKind.None, null, new());
    }
}

public static class McpText
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    // Every tool description starts with this, so Claude doesn't mix these up with Google or other task tools
    public const string Intro = "Work data in the NGF Process Development (PD) platform. ";

    public const string Scope =
        "Returns only titles, dates, hours, statuses and names - never costs, supplier rates or holiday data.";

    public const string CostScope =
        "With pd_get_project_status (includeCost), the only PD tools that return money. Labour cost is only ever totalled per project or month, never per person; " +
        "no individual rates and no holiday data.";

    // Put in the descriptions of tools that save research
    public const string ResearchRules =
        "For research: give a source link for every claim, say the date the research was done, mark safety, legal or compliance points " +
        "\"verify against source\", and list what will be saved and get the person's OK before calling this tool.";

    public static string Day(DateTime d) => d.ToString("ddd d MMM", Uk);

    public static string Money(decimal amount) => (amount < 0 ? "-£" : "£") + Math.Abs(amount).ToString("#,##0", Uk);

    public static string Share(decimal part, decimal total) =>
        total == 0 ? "0%" : Math.Round(part / total * 100, 0, MidpointRounding.AwayFromZero).ToString("0", Uk) + "%";

    // A date as typed, for a range: 2026-10-01, 01/10/2026, today, yesterday, mon (the latest one, not the next)
    public static bool TryPastDate(string? text, DateTime today, out DateTime? date)
    {
        date = null;
        var s = (text ?? "").Trim().TrimStart('@');
        if (s.Length == 0) return true;
        if (s.Equals("yesterday", StringComparison.OrdinalIgnoreCase))
        {
            date = today.AddDays(-1);
            return true;
        }
        if (!TryDue(s, today, out date) || date == null) return false;
        if (date > today && !s.Contains('/') && !s.Contains('-')) date = date.Value.AddDays(-7);
        return true;
    }

    // "October 2026", "Oct 2026", "2026-10", "10/2026", "october" (this year) → the 1st of that month
    public static bool TryMonth(string? text, DateTime today, out DateTime first)
    {
        first = new DateTime(today.Year, today.Month, 1);
        var s = (text ?? "").Trim();
        if (s.Length == 0 || s.Equals("this month", StringComparison.OrdinalIgnoreCase)) return true;
        if (s.Equals("last month", StringComparison.OrdinalIgnoreCase)) { first = first.AddMonths(-1); return true; }
        if (DateTime.TryParseExact(s, new[] { "MMMM yyyy", "MMM yyyy", "yyyy-MM", "MM/yyyy", "M/yyyy" }, Uk, DateTimeStyles.None, out var d))
        {
            first = new DateTime(d.Year, d.Month, 1);
            return true;
        }
        if (DateTime.TryParseExact(s, new[] { "MMMM", "MMM" }, Uk, DateTimeStyles.None, out var m))
        {
            first = new DateTime(today.Year, m.Month, 1);
            return true;
        }
        return false;
    }

    // The working day before today: Friday on a Monday
    public static DateTime PreviousWorkingDay(DateTime today) => today.DayOfWeek switch
    {
        DayOfWeek.Monday => today.AddDays(-3),
        DayOfWeek.Sunday => today.AddDays(-2),
        _ => today.AddDays(-1)
    };

    public static string WeekLabel(DateTime d)
    {
        var monday = d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));
        return "w/c " + monday.ToString("d MMM yyyy", Uk);
    }

    public static string MonthLabel(DateTime d) => d.ToString("MMM yyyy", Uk);

    // A due date as typed: 2026-10-30, 30/10/2026, 30/10, today, tomorrow, fri, nodate
    public static bool TryDue(string? text, DateTime today, out DateTime? due)
    {
        due = null;
        var s = (text ?? "").Trim().TrimStart('@');
        if (s.Length == 0) return true;
        if (DateTime.TryParseExact(s, new[] { "yyyy-MM-dd", "yyyy-MM-ddTHH:mm", "yyyy-MM-ddTHH:mm:ss" }, CultureInfo.InvariantCulture, DateTimeStyles.None, out var iso))
        {
            due = iso.Date;
            return true;
        }
        return QuickAddParser.TryDate(s, today, out due);
    }

    public static string DueText(DateTime? due, string status, DateTime today) =>
        due == null ? "No date"
        : TaskBuckets.IsOverdue(status, due, today) ? $"Overdue (due {Day(due.Value)})"
        : $"Due {Day(due.Value)}";

    public static string Hours(decimal h) => h.ToString("0.##", CultureInfo.InvariantCulture) + "h";

    // #142 | Check coater tension | Mini Coating Line | Due Fri 30 Oct | 2h est | InProgress
    public static string TaskLine(int id, string title, string? project, DateTime? due, decimal? est, decimal logged, string status, DateTime today, string? blockedReason = null,
        decimal? remaining = null, string? estimateText = null)
    {
        var parts = new List<string> { $"#{id}", title };
        if (!string.IsNullOrWhiteSpace(project)) parts.Add(project);
        parts.Add(DueText(due, status, today));
        if (est != null) parts.Add($"{Hours(est.Value)} est");
        if (logged > 0) parts.Add($"{Hours(logged)} logged");
        if (remaining != null && TaskCodes.IsOpen(status) && (logged > 0 || remaining != est)) parts.Add($"{Hours(remaining.Value)} left");
        if (!string.IsNullOrWhiteSpace(estimateText)) parts.Add(estimateText);
        parts.Add(status == TaskCodes.Blocked && blockedReason != null ? $"Blocked: {blockedReason}" : status);
        return string.Join(" | ", parts);
    }
}

// One timesheet entry or cost line, ready to total by any of its dimensions
public record RollupItem(DateTime Date, decimal Value, IReadOnlyDictionary<string, string> Labels);
public record RollupRow(string Label, decimal Value);

public static class Rollup
{
    public const string Week = "week", Month = "month";

    // "project, month" → [project, month]; at most two, each one of the allowed names
    public static bool TryDimensions(string? text, string[] allowed, string fallback, out List<string> dims, out string? error)
    {
        dims = (string.IsNullOrWhiteSpace(text) ? fallback : text)
            .Split(new[] { ',', '/', '+', '&', ' ' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(d => d.Trim().ToLowerInvariant()).Where(d => d != "and" && d != "by").Distinct().ToList();
        var bad = dims.Where(d => !allowed.Contains(d)).ToList();
        error = bad.Count > 0 ? $"Can't group by {string.Join(", ", bad)}. Use {string.Join(", ", allowed)} (or two of them, e.g. \"{allowed[0]}, {Month}\")."
              : dims.Count > 2 ? "Group by at most two things at once."
              : null;
        return error == null;
    }

    static (string Label, DateTime Sort) Key(RollupItem item, string dim) => dim switch
    {
        Week  => (McpText.WeekLabel(item.Date), item.Date.Date.AddDays(-(((int)item.Date.DayOfWeek + 6) % 7))),
        Month => (McpText.MonthLabel(item.Date), new DateTime(item.Date.Year, item.Date.Month, 1)),
        _     => (item.Labels.GetValueOrDefault(dim) ?? "-", DateTime.MinValue)
    };

    // Totals per group, labelled "A | B". Weeks and months run in date order; anything else
    // runs biggest first, and the second level sorts the same way inside the first.
    public static List<RollupRow> Group(IEnumerable<RollupItem> items, IReadOnlyList<string> dims)
    {
        var list = items.ToList();
        IEnumerable<(string Label, DateTime Sort, decimal Total, List<RollupItem> Items)> Level(List<RollupItem> src, string dim) =>
            src.GroupBy(i => Key(i, dim).Label)
               .Select(g => (Label: g.Key, Sort: Key(g.First(), dim).Sort, Total: g.Sum(i => i.Value), Items: g.ToList()))
               .OrderBy(g => g.Sort)
               .ThenByDescending(g => dim is Week or Month ? 0 : g.Total)
               .ThenBy(g => g.Label, StringComparer.OrdinalIgnoreCase);

        var rows = new List<RollupRow>();
        foreach (var a in Level(list, dims[0]))
        {
            if (dims.Count == 1) { rows.Add(new RollupRow(a.Label, a.Total)); continue; }
            rows.AddRange(Level(a.Items, dims[1]).Select(b => new RollupRow($"{a.Label} | {b.Label}", b.Total)));
        }
        return rows;
    }
}
