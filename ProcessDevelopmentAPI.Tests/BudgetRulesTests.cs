// Weekly budget hours: a person's planned hours on a project spread over the weeks left, less what's booked.

public class BudgetRulesTests
{
    // Monday 2 November 2026 and the three weeks after it
    static readonly DateTime W1 = new(2026, 11, 2), W2 = W1.AddDays(7), W3 = W1.AddDays(14), W4 = W1.AddDays(21);
    static readonly DateTime[] FourWeeks = { W1, W2, W3, W4 };

    [Fact]
    public void Spreads_evenly_over_the_weeks()
    {
        var p = BudgetRules.Spread(20, FourWeeks, 0, 0, W1);
        Assert.Equal(5, p.ThisWeek);
        Assert.Equal(5, p.ThisWeekLeft);
        Assert.Equal(new[] { 5m, 5m, 5m, 5m }, p.Weekly.Values);
        Assert.Equal(4, p.WeeksLeft);
    }

    [Fact]
    public void Booking_this_week_counts_down_this_week_and_respreads_the_rest()
    {
        // 10 h booked in week 1 of 4: week 1 is done, the other 10 h go over 3 weeks
        var p = BudgetRules.Spread(20, FourWeeks, 0, 10, W1);
        Assert.Equal(5, p.ThisWeek);
        Assert.Equal(0, p.ThisWeekLeft);
        Assert.Equal(3.33m, p.Weekly[W2]);
        Assert.Equal(3.33m, p.Weekly[W4]);

        // Booking only 2 h keeps 3 h left this week and leaves later weeks at 5 h
        var q = BudgetRules.Spread(20, FourWeeks, 0, 2, W1);
        Assert.Equal(3, q.ThisWeekLeft);
        Assert.Equal(5, q.Weekly[W2]);
    }

    [Fact]
    public void Next_week_starts_from_what_is_left()
    {
        var p = BudgetRules.Spread(20, FourWeeks, 10, 0, W2);
        Assert.Equal(3.33m, p.ThisWeek);
        Assert.Equal(3, p.WeeksLeft);
        Assert.False(p.Weekly.ContainsKey(W1));
    }

    [Fact]
    public void Over_budget_shows_the_overrun_and_asks_for_nothing()
    {
        var p = BudgetRules.Spread(20, FourWeeks, 18, 7, W2);
        Assert.Equal(5, p.Overrun);
        Assert.Equal(0, p.Remaining);
        Assert.Equal(0, p.ThisWeekLeft);
        Assert.All(p.Weekly.Values, h => Assert.Equal(0, h));
    }

    [Fact]
    public void A_project_that_has_not_started_spreads_over_all_its_weeks()
    {
        var p = BudgetRules.Spread(12, new[] { W3, W4 }, 0, 0, W1);
        Assert.Equal(0, p.ThisWeek);
        Assert.Equal(6, p.Weekly[W3]);
        Assert.Equal(2, p.WeeksLeft);
    }

    [Fact]
    public void Past_the_end_with_hours_left_is_flagged()
    {
        var p = BudgetRules.Spread(20, new[] { W1, W2 }, 8, 0, W4);
        Assert.True(p.PastEnd);
        Assert.Empty(p.Weekly);
        Assert.Equal(12, p.Remaining);
    }

    [Fact]
    public void Weeks_cover_every_week_a_range_touches()
    {
        // Wednesday 4 Nov to Monday 16 Nov touches three weeks
        Assert.Equal(new[] { W1, W2, W3 }, BudgetRules.Weeks(new DateTime(2026, 11, 4), new DateTime(2026, 11, 16)));
    }

    [Fact]
    public void Title_says_the_hours_this_week()
    {
        Assert.Equal("PD-003-26 Line trials — 3.3 h this week", BudgetRules.Title("PD-003-26", "Line trials", 3.333m));
        Assert.Equal("PD-003-26 Line trials — 5 h this week", BudgetRules.Title("PD-003-26", "Line trials", 5m));
        Assert.True(BudgetRules.Title("PD-1", new string('x', 300), 5m).Length <= 200);
    }

    [Fact]
    public void Combine_adds_budgets_week_by_week()
    {
        // The project's hours are used up; an overrun phase has 12 h of its own over weeks 3-4
        var project = BudgetRules.Spread(20, FourWeeks, 25, 0, W3);
        var phase = BudgetRules.Spread(12, new[] { W3, W4 }, 0, 0, W3);
        var both = BudgetRules.Combine(new[] { project, phase });
        Assert.Equal(6, both.ThisWeek);
        Assert.Equal(5, both.Overrun);
        Assert.Equal(12, both.Remaining);
        Assert.Equal(6, both.Weekly[W4]);
    }

    [Fact]
    public void Over_capacity_ignores_rounding()
    {
        Assert.False(BudgetRules.Over(30.02m, 30m));
        Assert.True(BudgetRules.Over(31m, 30m));
    }
}
