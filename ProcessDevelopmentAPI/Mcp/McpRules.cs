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

    public const string Scope =
        "Returns only titles, dates, hours, statuses and names - never costs, supplier rates or holiday data.";

    public static string Day(DateTime d) => d.ToString("ddd d MMM", Uk);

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
    public static string TaskLine(int id, string title, string? project, DateTime? due, decimal? est, decimal logged, string status, DateTime today, string? blockedReason = null)
    {
        var parts = new List<string> { $"#{id}", title };
        if (!string.IsNullOrWhiteSpace(project)) parts.Add(project);
        parts.Add(DueText(due, status, today));
        if (est != null) parts.Add($"{Hours(est.Value)} est");
        if (logged > 0) parts.Add($"{Hours(logged)} logged");
        parts.Add(status == TaskCodes.Blocked && blockedReason != null ? $"Blocked: {blockedReason}" : status);
        return string.Join(" | ", parts);
    }
}
