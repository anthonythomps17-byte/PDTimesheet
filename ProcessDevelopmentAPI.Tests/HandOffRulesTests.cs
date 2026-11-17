using Xunit;

public class HandOffRulesTests
{
    static readonly DateTime Mon = new(2026, 11, 16);
    static readonly DateTime Wed = new(2026, 11, 18);

    [Theory]
    [InlineData("High", 2)]
    [InlineData("Normal", 7)]
    [InlineData("Low", 14)]
    [InlineData(null, 7)]
    public void Chase_interval_comes_from_the_priority(string? priority, int days)
    {
        Assert.Equal(days, HandOffRules.DefaultChaseDays(priority));
        Assert.Equal(days, HandOffRules.ChaseDays(null, priority));
        Assert.Equal(3, HandOffRules.ChaseDays(3, priority));   // set by hand, it wins
    }

    [Fact]
    public void Next_chase_skips_the_weekend()
    {
        Assert.Equal(new DateTime(2026, 11, 18), HandOffRules.NextChase(Mon, 2));
        Assert.Equal(new DateTime(2026, 11, 23), HandOffRules.NextChase(Mon, 5));   // Sat → Mon
        Assert.Equal(new DateTime(2026, 11, 23), HandOffRules.NextChase(Mon, 6));   // Sun → Mon
        Assert.Equal(new DateTime(2026, 11, 23), HandOffRules.NextChase(Mon, 7));
        Assert.Equal(new DateTime(2026, 11, 30), HandOffRules.NextChase(Mon, 14));
    }

    [Fact]
    public void Due_a_chase_on_the_chase_date_or_when_the_task_is_overdue()
    {
        Assert.True(HandOffRules.ChaseDue("WithOthers", Wed, null, Wed));
        Assert.True(HandOffRules.ChaseDue("WithOthers", Mon, null, Wed));
        Assert.False(HandOffRules.ChaseDue("WithOthers", Wed.AddDays(1), null, Wed));
        Assert.True(HandOffRules.ChaseDue("WithOthers", Wed.AddDays(5), Mon, Wed));        // overdue task
        Assert.False(HandOffRules.ChaseDue("WithOthers", Wed.AddDays(5), Wed, Wed));       // due today isn't overdue
        Assert.False(HandOffRules.ChaseDue("InProgress", Mon, Mon, Wed));                  // only tasks with others
    }

    [Fact]
    public void With_others_has_its_own_sections()
    {
        Assert.Equal("chase", TaskBuckets.For("WithOthers", null, Wed, Wed));
        Assert.Equal("withOthers", TaskBuckets.For("WithOthers", Wed.AddDays(3), Wed, Wed.AddDays(1)));
        Assert.Equal("chase", TaskBuckets.For("WithOthers", Mon, Wed, Wed.AddDays(1)));
        Assert.Equal("today", TaskBuckets.For("ToDo", Wed, Wed, Mon));   // a chase date means nothing on other tasks
    }

    [Fact]
    public void Hand_off_checks()
    {
        Assert.Equal("Say who has it.", HandOffRules.CheckHandOff(null, " ", null, null, null, Wed));
        Assert.Null(HandOffRules.CheckHandOff(null, "Dave (Acme)", Wed, null, null, Wed));
        Assert.Null(HandOffRules.CheckHandOff(12, null, null, 3, Wed, Wed));
        Assert.NotNull(HandOffRules.CheckHandOff(12, null, Wed.AddDays(1), null, null, Wed));
        Assert.NotNull(HandOffRules.CheckHandOff(12, null, null, 0, null, Wed));
        Assert.NotNull(HandOffRules.CheckHandOff(12, null, null, 91, null, Wed));
        Assert.NotNull(HandOffRules.CheckHandOff(12, null, null, null, Mon, Wed));
    }

    [Fact]
    public void Priority_reads_any_case_and_ranks_high_first()
    {
        Assert.Equal("High", HandOffRules.PriorityOf(" high "));
        Assert.Null(HandOffRules.PriorityOf("urgent"));
        Assert.True(HandOffRules.Rank("High") < HandOffRules.Rank("Normal"));
        Assert.True(HandOffRules.Rank("Normal") < HandOffRules.Rank("Low"));
    }

    [Fact]
    public void Chase_text()
    {
        Assert.Equal("chase today", HandOffRules.ChaseText(Wed, Wed));
        Assert.Equal("next chase Mon 23/11", HandOffRules.ChaseText(new DateTime(2026, 11, 23), Wed));
        Assert.Equal("chase overdue (Mon 16/11)", HandOffRules.ChaseText(Mon, Wed));
        Assert.Equal("With others", TaskCodes.StatusText("WithOthers"));
    }
}
