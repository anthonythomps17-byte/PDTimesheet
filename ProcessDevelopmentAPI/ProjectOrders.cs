// ============================================================
// PROJECT INTERNAL ORDERS — a large project can have several internal order (600xxx) numbers,
// kept in Projects.InternalOrderNumber as "600659, 600660". Everything that matches costs to a
// project reads them through here. Kept free of EF so ProcessDevelopmentAPI.Tests can compile it.
// ============================================================

public static class ProjectOrders
{
    public const int MaxLength = 100;   // Projects.InternalOrderNumber column

    static readonly char[] Separators = { ',', ';', '\n', '\r', '\t', ' ' };

    // The order numbers in the field, in the order typed, without repeats. Placeholders with no
    // digit in them ("N/A", "none", "-", used on QA) aren't order numbers.
    public static List<string> Parse(string? field) =>
        (field ?? "").Split(Separators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(o => o.Any(char.IsDigit))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    // The tidy form saved back: "600659, 600660", or null when there are none
    public static string? Format(IEnumerable<string> orders)
    {
        var list = orders.Select(o => o.Trim()).Where(o => o.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return list.Count == 0 ? null : string.Join(", ", list);
    }

    public static bool Has(string? field, string? order) =>
        !string.IsNullOrWhiteSpace(order) && Parse(field).Contains(order.Trim(), StringComparer.OrdinalIgnoreCase);

    // Tidies a typed field and checks it against the other projects' numbers.
    // others: (project name, its InternalOrderNumber field) for every other project.
    // keep: numbers this project already has, which are let through even if another project shares them
    public static (string? Value, string? Error) Check(string? typed, IEnumerable<(string Name, string? Orders)> others, string? keep = null)
    {
        var orders = Parse(typed);
        var value = Format(orders);
        if (value != null && value.Length > MaxLength)
            return (null, $"That's too many internal order numbers to fit ({value.Length} characters, {MaxLength} at most).");
        var mine = Parse(keep);
        foreach (var o in orders.Where(o => !mine.Contains(o, StringComparer.OrdinalIgnoreCase)))
        {
            var clash = others.FirstOrDefault(p => Has(p.Orders, o));
            if (clash.Name != null)
                return (null, $"Internal order {o} is already on {clash.Name}. A cost on that order can only go to one project.");
        }
        return (value, null);
    }

    // Order number -> project, over every number of every project (first project wins a shared number)
    public static Dictionary<string, T> Index<T>(IEnumerable<T> projects, Func<T, string?> field)
    {
        var map = new Dictionary<string, T>(StringComparer.OrdinalIgnoreCase);
        foreach (var p in projects)
            foreach (var o in Parse(field(p)))
                map.TryAdd(o, p);
        return map;
    }
}
