using Xunit;

public class WorkBoardRulesTests
{
    static readonly DateTime Tue = new(2026, 12, 22);

    [Theory]
    [InlineData("R", "Red")]
    [InlineData(" amber ", "Amber")]
    [InlineData("Green", "Green")]
    [InlineData("Severe", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Ratings_as_people_and_Copilot_write_them(string? text, string? rating) => Assert.Equal(rating, WorkBoardRules.Rating(text));

    [Fact]
    public void Log_lines_are_tidied_and_repeats_dropped()
    {
        var log = WorkBoardRules.JoinLog(["  Pump\n fitted ", "", null, "pump fitted", "Quote in"]);
        Assert.Equal("Pump fitted\nQuote in", log);
        Assert.Equal(["Pump fitted", "Quote in"], WorkBoardRules.SplitLog(log));
        Assert.Null(WorkBoardRules.JoinLog([" ", null]));
        Assert.Empty(WorkBoardRules.SplitLog(null));
    }

    [Fact]
    public void Focus_keeps_four_items_with_text_and_survives_bad_data()
    {
        var items = Enumerable.Range(1, 6).Select(i => new FocusItem(i == 1 ? " " : $"L{i}", i == 2 ? "" : $"Do {i}"));
        var read = WorkBoardRules.ReadFocus(WorkBoardRules.FocusJson(items));
        Assert.Equal(["Do 1", "Do 3", "Do 4", "Do 5"], read.Select(f => f.Text));
        Assert.Null(read[0].Label);
        Assert.Null(WorkBoardRules.FocusJson([]));
        Assert.Empty(WorkBoardRules.ReadFocus("not json"));
    }

    [Fact]
    public void Notes_stop_at_today_but_a_focus_can_be_ahead()
    {
        Assert.Null(WorkBoardRules.CheckDiaryDate(Tue, Tue));
        Assert.Null(WorkBoardRules.CheckDiaryDate(Tue.AddDays(-400), Tue));
        Assert.NotNull(WorkBoardRules.CheckDiaryDate(Tue.AddDays(1), Tue));
        Assert.Null(WorkBoardRules.CheckDiaryDate(Tue.AddDays(1), Tue, focusOnly: true));
        Assert.NotNull(WorkBoardRules.CheckDiaryDate(Tue.AddDays(60), Tue, focusOnly: true));
    }

    [Fact]
    public void Copilot_period_runs_forwards_and_has_a_limit()
    {
        Assert.Null(WorkBoardRules.CheckRange(Tue, Tue));
        Assert.NotNull(WorkBoardRules.CheckRange(Tue, Tue.AddDays(-1)));
        Assert.NotNull(WorkBoardRules.CheckRange(Tue.AddDays(-101), Tue));
    }

    [Fact]
    public void Copilot_adds_only_known_sections_and_keeps_costs_and_team_for_managers()
    {
        Assert.Empty(CopilotRules.Sections(null));
        Assert.Equal(["costs", "timesheets"], CopilotRules.Sections(" Costs,timesheets,,rates,costs").Order());
        Assert.False(CopilotRules.ManagersOnly(["timesheets", "projects"]));
        Assert.True(CopilotRules.ManagersOnly(["timesheets", "costs"]));
        Assert.True(CopilotRules.ManagersOnly(["team"]));
        Assert.Equal([3, 7], CopilotRules.Ids("3, 7,x,-1,3")!);
        Assert.Null(CopilotRules.Ids(" ,"));
    }

    [Fact]
    public void Copilot_compares_with_the_same_number_of_days_before() =>
        Assert.Equal(new DateTime(2026, 6, 1), CopilotRules.Before(new DateTime(2026, 6, 8), new DateTime(2026, 6, 15)));
}
