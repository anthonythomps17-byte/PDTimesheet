// Repeating tasks: which dates a schedule falls on, what the overnight job makes, and how it reads.

public class RepeatRulesTests
{
    static readonly DateTime Mon26Oct = new(2026, 10, 26);

    static RepeatRule Rule(string unit, int every = 1, int[]? days = null, int? monthDay = null, DateTime? start = null, DateTime? end = null) =>
        new(unit, every, days ?? Array.Empty<int>(), monthDay, start ?? Mon26Oct, end);

    static string Dates(IEnumerable<DateTime> dates) => string.Join(" ", dates.Select(d => d.ToString("ddd dd/MM")));

    static List<DateTime> Next(RepeatRule r, int count)
    {
        var list = new List<DateTime>();
        var d = RepeatRules.OnOrAfter(r, r.Start);
        while (d != null && list.Count < count) { list.Add(d.Value); d = RepeatRules.After(r, d.Value); }
        return list;
    }

    [Fact]
    public void Weekdays_skip_the_weekend()
    {
        Assert.Equal("Mon 26/10 Tue 27/10 Wed 28/10 Thu 29/10 Fri 30/10 Mon 02/11",
            Dates(Next(Rule(RepeatRules.Week, days: new[] { 1, 2, 3, 4, 5 }), 6)));
    }

    [Fact]
    public void Every_two_weeks_keeps_to_the_same_fortnight()
    {
        Assert.Equal("Mon 26/10 Thu 29/10 Mon 09/11 Thu 12/11 Mon 23/11",
            Dates(Next(Rule(RepeatRules.Week, 2, new[] { 1, 4 }), 5)));
    }

    [Fact]
    public void Every_three_days_counts_from_the_start()
    {
        Assert.Equal("Mon 26/10 Thu 29/10 Sun 01/11", Dates(Next(Rule(RepeatRules.Day, 3), 3)));
    }

    [Fact]
    public void Monthly_on_the_31st_uses_the_last_day_of_short_months()
    {
        var r = Rule(RepeatRules.Month, monthDay: 31, start: new DateTime(2027, 1, 31));
        Assert.Equal("Sun 31/01 Sun 28/02 Wed 31/03 Fri 30/04", Dates(Next(r, 4)));
    }

    [Fact]
    public void Every_three_months_on_the_15th()
    {
        var r = Rule(RepeatRules.Month, 3, monthDay: 15, start: new DateTime(2026, 11, 1));
        Assert.Equal("Sun 15/11 Mon 15/02 Sat 15/05", Dates(Next(r, 3)));
    }

    [Fact]
    public void An_end_date_stops_the_schedule()
    {
        var r = Rule(RepeatRules.Day, end: new DateTime(2026, 10, 28));
        Assert.Equal("Mon 26/10 Tue 27/10 Wed 28/10", Dates(Next(r, 10)));
        Assert.Null(RepeatRules.After(r, new DateTime(2026, 10, 28)));
    }

    [Fact]
    public void Overnight_makes_every_date_up_to_today_and_gives_the_next()
    {
        var r = Rule(RepeatRules.Week, days: new[] { 1, 3, 5 });
        var dates = RepeatRules.Due(r, Mon26Oct, new DateTime(2026, 10, 30), out var following);
        Assert.Equal("Mon 26/10 Wed 28/10 Fri 30/10", Dates(dates));
        Assert.Equal(new DateTime(2026, 11, 2), following);

        Assert.Empty(RepeatRules.Due(r, new DateTime(2026, 11, 2), new DateTime(2026, 10, 30), out following));   // nothing due yet
        Assert.Equal(new DateTime(2026, 11, 2), following);
    }

    [Fact]
    public void After_a_long_outage_only_the_last_month_is_made()
    {
        var r = Rule(RepeatRules.Day, start: new DateTime(2026, 1, 1));
        var dates = RepeatRules.Due(r, new DateTime(2026, 1, 1), new DateTime(2026, 10, 30), out _);
        Assert.Equal(RepeatRules.MaxBackfillDays + 1, dates.Count);
        Assert.Equal(new DateTime(2026, 9, 29), dates[0]);
    }

    [Theory]
    [InlineData("Day", 1, "", null, "Every day")]
    [InlineData("Day", 3, "", null, "Every 3 days")]
    [InlineData("Week", 1, "1,2,3,4,5", null, "Every weekday")]
    [InlineData("Week", 2, "4,1", null, "Every 2 weeks on Mon, Thu")]
    [InlineData("Week", 1, "5", null, "Every week on Fri")]
    [InlineData("Month", 1, "", 1, "Every month on the 1st")]
    [InlineData("Month", 3, "", 22, "Every 3 months on the 22nd")]
    [InlineData("Month", 1, "", 31, "Every month on the last day")]
    public void Schedules_read_plainly(string unit, int every, string days, int? monthDay, string text) =>
        Assert.Equal(text, RepeatRules.Describe(Rule(unit, every, RepeatRules.ParseDays(days), monthDay)));

    [Fact]
    public void An_end_date_is_part_of_the_description() =>
        Assert.Equal("Every day until 31/12/2026", RepeatRules.Describe(Rule(RepeatRules.Day, end: new DateTime(2026, 12, 31))));

    [Fact]
    public void Bad_schedules_are_refused()
    {
        Assert.Null(RepeatRules.Check("Week", 1, new[] { 1 }, null, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Year", 1, null, null, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Day", 0, null, null, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Month", 13, null, 1, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Week", 1, Array.Empty<int>(), null, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Month", 1, null, 32, Mon26Oct, null));
        Assert.NotNull(RepeatRules.Check("Day", 1, null, null, Mon26Oct, Mon26Oct.AddDays(-1)));
    }
}
