// Phase 6 step 2: Plan my week from now — free time, filling by due date, pinned blocks, shortfalls.

public class PlanWeekTests
{
    static readonly TimeSpan Open = new(8, 0, 0), Close = new(16, 30, 0), LunchStart = new(12, 30, 0), LunchEnd = new(13, 0, 0);
    static DateTime At(int day, int h, int m = 0) => new(2026, 11, day, h, m, 0);
    static PlannerDay Day(int day, decimal hours = 7.5m, bool holiday = false) =>
        PlannerRules.Day(At(day, 0), Open, Close, LunchStart, LunchEnd, true, hours, null, holiday, false);
    static List<PlannerDay> Week() => Enumerable.Range(2, 5).Select(d => Day(d)).ToList();   // Mon 2 – Fri 6 Nov
    static readonly List<(DateTime, DateTime)> None = new();

    [Fact]
    public void Free_time_starts_at_the_next_half_hour()
    {
        var free = PlannerRules.FreeTime(Day(3), None, At(3, 10, 12));
        Assert.Equal(new[] { (At(3, 10, 30), At(3, 12, 30)), (At(3, 13), At(3, 16, 30)) }, free);
    }

    [Fact]
    public void Free_time_goes_round_blocks_and_skips_past_days()
    {
        var taken = new List<(DateTime, DateTime)> { (At(4, 9), At(4, 10)), (At(4, 14), At(4, 16, 30)) };
        Assert.Equal(new[] { (At(4, 8), At(4, 9)), (At(4, 10), At(4, 12, 30)), (At(4, 13), At(4, 14)) },
            PlannerRules.FreeTime(Day(4), taken, At(3, 10)));
        Assert.Empty(PlannerRules.FreeTime(Day(2), None, At(3, 10)));
        Assert.Empty(PlannerRules.FreeTime(Day(4, 0, holiday: true), None, At(3, 10)));
    }

    [Fact]
    public void Plans_from_mid_day_earliest_due_first_in_blocks_of_up_to_4h()
    {
        var tasks = new[]
        {
            new PlanTask(1, "Report", At(6, 0), 2m),
            new PlanTask(2, "Trial prep", At(3, 0), 6m)
        };
        var r = PlannerRules.PlanWeek(tasks, Week(), None, At(3, 10, 12));
        // Trial prep is due today: 10:30–12:30, then 13:00–16:00 rather than 16:30, so what's left
        // over is a whole hour, not half an hour that's gone before you've refocused
        Assert.Equal(new PlanBlock(2, At(3, 10, 30), At(3, 12, 30)), r.Blocks[0]);
        Assert.Equal(new PlanBlock(2, At(3, 13), At(3, 16)), r.Blocks[1]);
        Assert.Equal(1m, r.Shortfalls.Single(s => s.TaskId == 2).Hours);
        Assert.Equal("Trial prep: 1h short before Tue 3 Nov", PlannerRules.ShortfallText(r.Shortfalls[0]));
        // Its last hour goes after the due date, on Wednesday, then the report
        Assert.Equal(new PlanBlock(2, At(4, 8), At(4, 9)), r.Blocks[2]);
        Assert.Equal(new PlanBlock(1, At(4, 9), At(4, 11)), r.Blocks[3]);
        Assert.Empty(r.Unplaced);
    }

    [Fact]
    public void Nothing_is_planned_before_a_task_starts()
    {
        // Needed by Friday but can't start until Thursday: Thursday morning, not Monday
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Order rollers", At(6, 0), 2m, At(5, 0)) }, Week(), None, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(5, 8), At(5, 10)), r.Blocks.Single());
        // Starting after the week: nothing this week, and it comes back as not placed
        r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Order rollers", At(20, 0), 2m, At(16, 0)) }, Week(), None, At(2, 7));
        Assert.Empty(r.Blocks);
        Assert.Equal(2m, r.Unplaced.Single().Hours);
    }

    [Fact]
    public void Pinned_blocks_are_left_alone_and_planned_around()
    {
        var pinned = new List<(DateTime, DateTime)> { (At(4, 8), At(4, 12, 30)) };
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Report", At(6, 0), 2m) }, Week(), pinned, At(4, 7));
        Assert.Equal(new PlanBlock(1, At(4, 13), At(4, 15)), r.Blocks.Single());
    }

    [Fact]
    public void A_day_never_takes_more_than_its_available_hours()
    {
        var days = new List<PlannerDay> { Day(5, 3m) };
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Big job", null, 6m) }, days, None, At(5, 7));
        Assert.Equal(3m, r.Blocks.Sum(b => PlannerRules.Hours(b.Start, b.End)));
        Assert.Equal(3m, r.Unplaced.Single().Hours);
        Assert.Empty(r.Shortfalls);   // no due date, so nothing is "short", it just doesn't fit
    }

    [Fact]
    public void Work_that_will_not_fit_comes_back_unplaced_and_overdue_tasks_are_not_short()
    {
        var days = new List<PlannerDay> { Day(6) };   // Friday only
        var tasks = new[] { new PlanTask(1, "Late one", At(2, 0), 5m), new PlanTask(2, "Next week", At(10, 0), 4m) };
        var r = PlannerRules.PlanWeek(tasks, days, None, At(6, 7));
        Assert.Equal(5m, r.Blocks.Where(b => b.TaskId == 1).Sum(b => PlannerRules.Hours(b.Start, b.End)));
        Assert.Equal(2.5m, r.Blocks.Where(b => b.TaskId == 2).Sum(b => PlannerRules.Hours(b.Start, b.End)));
        Assert.Equal(1.5m, r.Unplaced.Single(u => u.TaskId == 2).Hours);
        Assert.DoesNotContain(r.Shortfalls, s => s.TaskId == 1);
        Assert.Contains(r.Shortfalls, s => s.TaskId == 2 && s.Hours == 1.5m);
    }

    [Fact]
    public void Hours_round_up_to_the_half_hour_and_zero_hours_are_skipped()
    {
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Quick", null, 0.25m), new PlanTask(2, "None", null, 0m) }, Week(), None, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(2, 8), At(2, 8, 30)), r.Blocks.Single());
    }

    [Fact]
    public void Blocks_are_at_least_an_hour_and_leave_no_half_hour_crumbs()
    {
        // 4.5h: 3.5h + 1h, not 4h + 0.5h
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Drawing pack", null, 4.5m) }, Week(), None, At(2, 7));
        Assert.Equal(new[] { new PlanBlock(1, At(2, 8), At(2, 11, 30)), new PlanBlock(1, At(2, 11, 30), At(2, 12, 30)) }, r.Blocks);

        // A half-hour gap isn't used for a bigger task; the next hour-long gap is
        var taken = new List<(DateTime, DateTime)> { (At(2, 8, 30), At(2, 12, 30)), (At(2, 13), At(2, 16, 30)) };
        r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Report", null, 2m) }, new List<PlannerDay> { Day(2), Day(3) }, taken, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(3, 8), At(3, 10)), r.Blocks.Single());

        // 1.5h won't split into 1h + 0.5h: it waits for a gap that takes it whole
        taken = new List<(DateTime, DateTime)> { (At(2, 9), At(2, 12, 30)), (At(2, 13), At(2, 16, 30)) };
        r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Check", null, 1.5m) }, new List<PlannerDay> { Day(2), Day(3) }, taken, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(3, 8), At(3, 9, 30)), r.Blocks.Single());

        // A task with under an hour left still gets its half hour
        r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Quick call", null, 0.5m) }, new List<PlannerDay> { Day(2) }, taken, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(2, 8), At(2, 8, 30)), r.Blocks.Single());
        Assert.All(PlannerRules.PlanWeek(new[] { new PlanTask(1, "Big", null, 9m) }, Week(), None, At(2, 7)).Blocks,
            b => Assert.True(PlannerRules.Hours(b.Start, b.End) >= 1m));
    }

    [Fact]
    public void Carry_over_plans_next_week_from_its_monday()
    {
        var nextWeek = Enumerable.Range(9, 5).Select(d => Day(d)).ToList();
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Leftover", null, 2m) }, nextWeek, None, At(9, 8));
        Assert.Equal(new PlanBlock(1, At(9, 8), At(9, 10)), r.Blocks.Single());
    }

    // ── Project hours spread over the week ───────────────────────────────────

    static decimal On(PlanResult r, int taskId, int day) =>
        r.Blocks.Where(b => b.TaskId == taskId && b.Start.Day == day).Sum(b => PlannerRules.Hours(b.Start, b.End));

    [Fact]
    public void Project_hours_go_in_first_thing_as_a_share_of_every_day()
    {
        var tasks = new[]
        {
            new PlanTask(1, "Report", At(2, 0), 4m),
            new PlanTask(2, "PD-003-26 Line trials", At(6, 0), 15m, At(2, 0), Spread: true)
        };
        var r = PlannerRules.PlanWeek(tasks, Week(), None, At(2, 7));
        foreach (var d in Enumerable.Range(2, 5))
            Assert.Contains(new PlanBlock(2, At(d, 8), At(d, 11)), r.Blocks);
        // The report due Monday still fits round it on Monday
        Assert.Equal(4m, On(r, 1, 2));
        Assert.Empty(r.Shortfalls);
        Assert.Empty(r.Unplaced);
    }

    [Fact]
    public void Project_hours_come_before_work_due_sooner()
    {
        var tasks = new[]
        {
            new PlanTask(1, "Trial prep", At(2, 0), 6m),
            new PlanTask(2, "Project", At(6, 0), 20m, Spread: true)
        };
        var r = PlannerRules.PlanWeek(tasks, Week(), None, At(2, 7));
        Assert.All(Enumerable.Range(2, 5), d => Assert.Equal(4m, On(r, 2, d)));
        // Monday has 3.5h left for the trial prep, so it's reported short and finished on Tuesday
        Assert.Equal(3.5m, On(r, 1, 2));
        Assert.Equal(2.5m, r.Shortfalls.Single(s => s.TaskId == 1).Hours);
        Assert.Equal(2.5m, On(r, 1, 3));
    }

    [Fact]
    public void Project_hours_planned_mid_week_share_the_days_left()
    {
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Project", At(6, 0), 9m, At(2, 0), Spread: true) }, Week(), None, At(4, 10, 12));
        Assert.Equal(new[] { new PlanBlock(1, At(4, 10, 30), At(4, 12, 30)), new PlanBlock(1, At(4, 13), At(4, 14)) },
            r.Blocks.Where(b => b.Start.Day == 4));
        Assert.Equal(3m, On(r, 1, 5));
        Assert.Equal(3m, On(r, 1, 6));
    }

    // ── Contractors on site (HS App) ─────────────────────────────────────────

    [Fact]
    public void Free_time_after_a_quarter_hour_meeting_starts_on_the_half_hour()
    {
        var taken = new List<(DateTime, DateTime)> { (At(2, 8, 15), At(2, 9, 15)) };
        Assert.Equal((At(2, 9, 30), At(2, 12, 30)), PlannerRules.FreeTime(Day(2), taken, At(2, 7)).First());
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Report", At(2, 0), 2m) }, Week(), taken, At(2, 7));
        Assert.Equal(new PlanBlock(1, At(2, 9, 30), At(2, 11, 30)), r.Blocks.Single());
    }

    [Fact]
    public void Contractor_prep_is_three_quarters_of_an_hour_then_a_quarter_for_each_more()
    {
        Assert.Equal(0m, PlannerRules.ContractorPrepHours(0, 0.75m, 0.25m));
        Assert.Equal(0.75m, PlannerRules.ContractorPrepHours(1, 0.75m, 0.25m));
        Assert.Equal(1.25m, PlannerRules.ContractorPrepHours(3, 0.75m, 0.25m));
    }

    [Theory]
    [InlineData("Anthony Thompson", true)]
    [InlineData("  anthony  thompson ", true)]
    [InlineData("A. Thompson", true)]
    [InlineData("A Thompson", true)]
    [InlineData("J. Thompson", false)]
    [InlineData("Anthony", false)]
    [InlineData("Andy Lowe", false)]
    [InlineData(null, false)]
    public void A_visit_host_matches_by_full_name_or_initial_and_surname(string? host, bool match) =>
        Assert.Equal(match, PlannerRules.IsHost(host, "Anthony Thompson"));

    [Fact]
    public void A_day_with_contractors_gets_one_block_from_quarter_past_eight()
    {
        var b = PlannerRules.ContractorPrep(Day(2), new[] { "Shalon Plant Hire", "Applied Integration", "applied  integration" },
            new TimeSpan(8, 15, 0), 0.75m, 0.25m)!;
        Assert.Equal((At(2, 8, 15), At(2, 9, 15)), (b.Start, b.End));   // two companies: 0.75h + 0.25h
        Assert.Equal("Contractors on site · Applied Integration, Shalon Plant Hire", b.Label);
        Assert.Null(PlannerRules.ContractorPrep(Day(2, 0, holiday: true), new[] { "Synergy" }, new TimeSpan(8, 15, 0), 0.75m, 0.25m));
        Assert.Null(PlannerRules.ContractorPrep(Day(2), Array.Empty<string>(), new TimeSpan(8, 15, 0), 0.75m, 0.25m));
        // Before the day opens: from the open
        Assert.Equal(At(2, 8), PlannerRules.ContractorPrep(Day(2), new[] { "Synergy" }, new TimeSpan(7, 0, 0), 0.75m, 0.25m)!.Start);
    }

    [Fact]
    public void A_short_day_passes_its_project_hours_on_to_the_rest()
    {
        var days = Week();
        days[0] = Day(2, 2m);
        var r = PlannerRules.PlanWeek(new[] { new PlanTask(1, "Project", At(6, 0), 15m, Spread: true) }, days, None, At(2, 7));
        Assert.Equal(new[] { 2m, 3.5m, 3.5m, 3m, 3m }, Enumerable.Range(2, 5).Select(d => On(r, 1, d)));
        Assert.Empty(r.Unplaced);
    }
}
