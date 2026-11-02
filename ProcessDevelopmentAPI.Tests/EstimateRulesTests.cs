// Estimates, remaining and overruns: logged hours are fact, hours left are the person's answer,
// forecast = logged + left, and the estimate is fixed once time is logged.

public class EstimateRulesTests
{
    static readonly DateTime Now = new(2026, 11, 2, 9, 0, 0, DateTimeKind.Utc);

    [Theory]
    [InlineData(3.0, 4.0, 1.0, 1.0, 2.0)]    // 3h left, log 1h → 2h left
    [InlineData(1.0, 4.0, 3.0, 2.0, 0.0)]    // logging past what's left stops at 0 ("estimate used up")
    [InlineData(null, 4.0, 1.0, 1.0, 2.0)]   // no answer yet: estimate less everything logged, less this
    [InlineData(null, 4.0, 5.0, 1.0, 0.0)]
    public void Remaining_prompt_default_is_what_was_left_less_the_hours_just_logged(
        double? remaining, double? est, double loggedBefore, double hours, double expected) =>
        Assert.Equal((decimal)expected, EstimateRules.LeftAfter((decimal?)remaining, (decimal?)est, (decimal)loggedBefore, (decimal)hours));

    [Fact]
    public void No_estimate_and_no_answer_means_no_default() =>
        Assert.Null(EstimateRules.LeftAfter(null, null, 2m, 1m));

    [Fact]
    public void Forecast_is_logged_plus_left_and_variance_is_forecast_less_estimate()
    {
        var f = EstimateRules.Figures(4m, 3m, 2m, TaskCodes.InProgress);
        Assert.Equal(2m, f.Remaining);
        Assert.Equal(5m, f.Forecast);
        Assert.Equal(1m, f.Variance);
        Assert.Equal(25, f.VariancePct);
        Assert.Equal(EstimateRules.Overrunning, f.State);
        Assert.Equal("overrunning +1h (+25%)", EstimateRules.Describe(f));
    }

    [Fact]
    public void Overrun_when_logged_alone_passes_the_estimate()
    {
        var f = EstimateRules.Figures(4m, 6m, 0m, TaskCodes.InProgress);
        Assert.Equal(EstimateRules.Overrunning, f.State);
        Assert.Equal(2m, f.Variance);
        Assert.Equal(50, f.VariancePct);
    }

    [Fact]
    public void Within_the_estimate_is_on_track()
    {
        var f = EstimateRules.Figures(4m, 1m, 2m, TaskCodes.ToDo);
        Assert.Equal(EstimateRules.OnTrack, f.State);
        Assert.Equal(-1m, f.Variance);
        Assert.Equal("", EstimateRules.Describe(f));
    }

    [Fact]
    public void Remaining_is_never_just_estimate_less_logged_once_answered()
    {
        // 1h logged of 4h, but the person says 6h are still to do
        var f = EstimateRules.Figures(4m, 1m, 6m, TaskCodes.InProgress);
        Assert.Equal(7m, f.Forecast);
        Assert.Equal(EstimateRules.Overrunning, f.State);
    }

    [Fact]
    public void Done_uses_actual_against_estimate()
    {
        var over = EstimateRules.Figures(4m, 6m, 3m, TaskCodes.Done);   // whatever was left, done means nothing left
        Assert.Equal(0m, over.Remaining);
        Assert.Equal(6m, over.Forecast);
        Assert.Equal(EstimateRules.FinishedOver, over.State);
        Assert.Equal("6h vs 4h est, +50%", EstimateRules.Describe(over));

        var under = EstimateRules.Figures(4m, 3m, null, TaskCodes.Done);
        Assert.Equal(EstimateRules.FinishedUnder, under.State);
        Assert.Equal("3h vs 4h est, −25%", EstimateRules.Describe(under));
    }

    [Fact]
    public void Done_with_no_hours_logged_has_no_verdict() =>
        Assert.Null(EstimateRules.Figures(4m, 0m, null, TaskCodes.Done).State);

    [Fact]
    public void No_estimate_means_no_variance_or_state()
    {
        var f = EstimateRules.Figures(null, 2m, 1m, TaskCodes.InProgress);
        Assert.Equal(3m, f.Forecast);
        Assert.Null(f.Variance);
        Assert.Null(f.State);
    }

    [Fact]
    public void Cancelled_tasks_have_no_figures()
    {
        var f = EstimateRules.Figures(4m, 2m, 2m, TaskCodes.Cancelled);
        Assert.Null(f.Forecast);
        Assert.Null(f.State);
    }

    [Fact]
    public void Accuracy_ratio_counts_only_finished_tasks_in_the_last_90_days()
    {
        var tasks = new[]
        {
            new EstimateSample(TaskCodes.Done, 4m, 6m, Now.AddDays(-5)),
            new EstimateSample(TaskCodes.Done, 2m, 2m, Now.AddDays(-30)),
            new EstimateSample(TaskCodes.InProgress, 2m, 10m, null),            // open: left out
            new EstimateSample(TaskCodes.Cancelled, 2m, 5m, Now.AddDays(-1)),   // cancelled: left out
            new EstimateSample(TaskCodes.Done, 8m, 1m, Now.AddDays(-120)),      // too old: left out
            new EstimateSample(TaskCodes.Done, null, 3m, Now.AddDays(-2)),      // no estimate: left out
            new EstimateSample(TaskCodes.Done, 3m, 0m, Now.AddDays(-2))         // nothing logged: left out
        };
        var (ratio, count) = EstimateRules.Accuracy(tasks, Now);
        Assert.Equal(2, count);
        Assert.Equal(1.33m, ratio);   // 8h actual ÷ 6h estimated
    }

    [Fact]
    public void Accuracy_with_nothing_finished_is_null() =>
        Assert.Equal((null, 0), EstimateRules.Accuracy(new[] { new EstimateSample(TaskCodes.ToDo, 4m, 1m, null) }, Now));

    [Fact]
    public void Usually_takes_hint_needs_three_tasks_and_a_clear_difference()
    {
        Assert.Equal("You usually take 1.4× your estimate on Mini Coating Line tasks.", EstimateRules.UsuallyTakes((1.4m, 5), "Mini Coating Line"));
        Assert.Null(EstimateRules.UsuallyTakes((1.4m, 2), "Mini Coating Line"));
        Assert.Null(EstimateRules.UsuallyTakes((1.1m, 9), null));
        Assert.Equal("You usually take 0.6× your estimate on similar tasks.", EstimateRules.UsuallyTakes((0.6m, 4), null));
    }

    [Fact]
    public void Estimate_is_fixed_once_time_is_logged_except_for_managers_with_a_reason()
    {
        Assert.Null(EstimateRules.CheckEstChange(false, false, null));
        Assert.NotNull(EstimateRules.CheckEstChange(true, false, "please"));
        Assert.NotNull(EstimateRules.CheckEstChange(true, true, "  "));
        Assert.Null(EstimateRules.CheckEstChange(true, true, "Scope grew: second trial added"));
    }

    [Theory]
    [InlineData(-1.0, false)]
    [InlineData(0.0, true)]
    [InlineData(999.75, true)]
    [InlineData(1000.0, false)]
    public void Hours_left_must_be_zero_or_more(double value, bool ok) =>
        Assert.Equal(ok, EstimateRules.CheckRemaining((decimal)value) == null);

    [Fact]
    public void Task_line_shows_hours_left_and_overrun()
    {
        var wed = new DateTime(2026, 10, 28);
        Assert.Equal("#142 | Coating trial | Due Fri 30 Oct | 4h est | 3h logged | 2h left | overrunning +1h (+25%) | InProgress",
            McpText.TaskLine(142, "Coating trial", null, new DateTime(2026, 10, 30), 4m, 3m, "InProgress", wed, null, 2m, "overrunning +1h (+25%)"));
        // Nothing logged and left still equal to the estimate: no need to say it
        Assert.Equal("#8 | Tidy drive | No date | 2h est | ToDo", McpText.TaskLine(8, "Tidy drive", null, null, 2m, 0, "ToDo", wed, null, 2m));
    }
}
