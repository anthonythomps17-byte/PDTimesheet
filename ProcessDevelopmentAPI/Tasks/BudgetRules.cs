using System.Globalization;

// ============================================================
// WEEKLY BUDGET HOURS — the rules with no database behind them.
// A person's planned hours on a project (ProjectAllocations.AllocatedHours) are spread evenly over
// the weeks they're on it that are still to come (the project's weeks, or the weeks of their
// phases). Hours already booked come off the budget and what's left is spread again, so:
//   20 h over 4 weeks = 5 h a week; book 10 h in week 1 and weeks 2–4 get 10 h ÷ 3 = 3.33 h.
// Booking more than the budget is an overrun: nothing more is asked for, never a negative.
// Kept free of EF and ASP.NET so ProcessDevelopmentAPI.Tests can compile this file on its own.
// ============================================================

// thisWeek: the hours asked for in the current week (0 when the current week isn't one of theirs).
// thisWeekLeft: thisWeek less what's booked this week. weekly: each week still to come, Monday → hours,
// including the current one. overrun: booked beyond the budget.
public record BudgetPlan(decimal Budget, decimal Booked, decimal Remaining, decimal Overrun,
    decimal ThisWeek, decimal ThisWeekLeft, IReadOnlyDictionary<DateTime, decimal> Weekly, int WeeksLeft, bool PastEnd);

public static class BudgetRules
{
    public const string Source = "Budget";   // projects.Tasks.Source of the weekly budget tasks
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    public static DateTime Monday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));

    // Every week (Monday) that a date range touches; end is inclusive
    public static IEnumerable<DateTime> Weeks(DateTime start, DateTime end)
    {
        for (var w = Monday(start); w <= end.Date; w = w.AddDays(7)) yield return w;
    }

    // weeks: the Mondays of the weeks the person is on the project (any order, duplicates fine).
    // bookedBefore: booked before thisMonday; bookedThisWeek: booked from thisMonday on.
    public static BudgetPlan Spread(decimal budget, IEnumerable<DateTime> weeks, decimal bookedBefore, decimal bookedThisWeek, DateTime thisMonday)
    {
        thisMonday = Monday(thisMonday);
        budget = Math.Max(0, budget);
        var booked = bookedBefore + bookedThisWeek;
        var overrun = Math.Max(0, booked - budget);
        var remaining = Math.Max(0, budget - booked);
        var all = weeks.Select(Monday).Distinct().OrderBy(w => w).ToList();
        var ahead = all.Where(w => w >= thisMonday).ToList();
        var weekly = new Dictionary<DateTime, decimal>();
        decimal thisWeek = 0, thisLeft = 0;

        if (overrun > 0)
        {
            foreach (var w in ahead) weekly[w] = 0;   // over budget: nothing more is asked for
        }
        else if (ahead.Count > 0 && ahead[0] == thisMonday)
        {
            // This week's share is set from what was left when the week began, so booking time
            // this week counts down this week's hours rather than shrinking them
            thisWeek = Math.Max(0, budget - bookedBefore) / ahead.Count;
            thisLeft = Math.Max(0, thisWeek - bookedThisWeek);
            weekly[thisMonday] = Round(thisWeek);
            var later = ahead.Count - 1;
            var forLater = Math.Max(0, budget - bookedBefore - Math.Max(thisWeek, bookedThisWeek));
            foreach (var w in ahead.Skip(1)) weekly[w] = later > 0 ? Round(forLater / later) : 0;
        }
        else
        {
            foreach (var w in ahead) weekly[w] = Round(remaining / ahead.Count);
        }

        return new BudgetPlan(budget, booked, remaining, overrun, Round(thisWeek), Round(thisLeft), weekly,
            ahead.Count, ahead.Count == 0 && all.Count > 0 && remaining > 0);
    }

    // Several budgets for one person on one project (the project's planned hours plus hours set on
    // a phase, e.g. an overrun phase) as one: hours added up, week by week
    public static BudgetPlan Combine(IReadOnlyCollection<BudgetPlan> plans)
    {
        if (plans.Count == 1) return plans.First();
        var weekly = plans.SelectMany(p => p.Weekly).GroupBy(w => w.Key).OrderBy(g => g.Key).ToDictionary(g => g.Key, g => g.Sum(w => w.Value));
        return new BudgetPlan(plans.Sum(p => p.Budget), plans.Sum(p => p.Booked), plans.Sum(p => p.Remaining), plans.Sum(p => p.Overrun),
            plans.Sum(p => p.ThisWeek), plans.Sum(p => p.ThisWeekLeft), weekly, plans.Max(p => p.WeeksLeft), plans.Any(p => p.PastEnd));
    }

    public static decimal Round(decimal h) => Math.Round(h, 2, MidpointRounding.AwayFromZero);

    // "3.3 h": one decimal place, no trailing .0
    public static string H(decimal h) => Math.Round(h, 1, MidpointRounding.AwayFromZero).ToString("0.#", Inv) + " h";

    // The weekly task's title: "PD-003-26 Line 4 trials — 5 h this week"
    public static string Title(string code, string name, decimal thisWeek)
    {
        var tail = $" — {H(thisWeek)} this week";
        var head = $"{code} {name}".Trim();
        return head.Length + tail.Length <= 200 ? head + tail : head[..(200 - tail.Length - 1)] + "…" + tail;
    }

    public static string Notes(BudgetPlan p, DateTime? estimateAsOf = null) =>
        (estimateAsOf != null
            ? $"Estimate to complete from {estimateAsOf.Value.ToString("d MMM yyyy", CultureInfo.GetCultureInfo("en-GB"))}: {H(p.Budget)}. Booked since: {H(p.Booked)}. "
            : $"Planned hours on this project: {H(p.Budget)}. Booked so far: {H(p.Booked)}. ") +
        (p.Overrun > 0 ? $"Over budget by {H(p.Overrun)}." : $"{H(p.Remaining)} left over {p.WeeksLeft} week{(p.WeeksLeft == 1 ? "" : "s")}.") +
        " Updated automatically as time is booked; book your time to the project to count it down.";

    // Is the week over capacity? Demand above what's available, by more than rounding
    public static bool Over(decimal demand, decimal available) => demand - available > 0.05m;
}
