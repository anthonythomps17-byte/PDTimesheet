// Phase 6 week planner: slots, a day's time off and hours, where a block may go, and new block lengths.

public class PlannerRulesTests
{
    // Tuesday 3 November 2026, 10:12
    static readonly DateTime Now = new(2026, 11, 3, 10, 12, 0);
    static readonly TimeSpan Open = new(8, 0, 0), Close = new(16, 30, 0), LunchStart = new(12, 30, 0), LunchEnd = new(13, 0, 0);

    static PlannerDay Day(DateTime d, bool working = true, string? bank = null, bool holiday = false, bool half = false) =>
        PlannerRules.Day(d, Open, Close, LunchStart, LunchEnd, working, 7.5m, bank, holiday, half);

    static DateTime At(int day, int h, int m = 0) => new(2026, 11, day, h, m, 0);
    static readonly List<(DateTime, DateTime)> None = new();

    [Fact]
    public void Slots_round_to_half_hours()
    {
        Assert.Equal(At(3, 10), PlannerRules.FloorSlot(Now));
        Assert.Equal(At(3, 10, 30), PlannerRules.CeilSlot(Now));
        Assert.True(PlannerRules.OnSlot(At(3, 9, 30)));
        Assert.False(PlannerRules.OnSlot(At(3, 9, 15)));
        Assert.Equal(new DateTime(2026, 11, 2), PlannerRules.Monday(Now));
    }

    [Theory]
    [InlineData(null, 1.0)]       // no estimate: an hour
    [InlineData(0.0, 1.0)]
    [InlineData(1.25, 1.5)]       // rounded up to the half hour
    [InlineData(3.0, 3.0)]
    [InlineData(9.0, 4.0)]        // never more than 4h at once
    public void New_blocks_take_what_is_left_to_plan_up_to_4h(double? toPlan, double expected) =>
        Assert.Equal((decimal)expected, PlannerRules.DefaultLength((decimal?)toPlan));

    [Fact]
    public void To_plan_is_hours_left_less_future_blocks()
    {
        Assert.Equal(2m, PlannerRules.ToPlan(5m, 3m));
        Assert.Equal(0m, PlannerRules.ToPlan(2m, 3m));
        Assert.Equal(0m, PlannerRules.ToPlan(null, 0m));
    }

    [Fact]
    public void A_working_day_has_lunch_and_its_pattern_hours()
    {
        var d = Day(At(4, 0));
        Assert.Equal(7.5m, d.AvailableHours);
        Assert.Single(d.Off);
        Assert.Equal("lunch", d.Off[0].Kind);
    }

    [Fact]
    public void Holidays_take_the_day_and_a_half_day_takes_the_afternoon()
    {
        Assert.Equal(0m, Day(At(4, 0), bank: "Christmas Day").AvailableHours);
        Assert.Equal("Christmas Day", Day(At(4, 0), bank: "Christmas Day").Off.Single().Label);
        Assert.Equal(0m, Day(At(4, 0), holiday: true).AvailableHours);
        var half = Day(At(4, 0), holiday: true, half: true);
        Assert.Equal(3.75m, half.AvailableHours);
        Assert.Contains(half.Off, o => o.Kind == "holiday" && o.Start == At(4, 13) && o.End == At(4, 16, 30));
    }

    [Fact]
    public void A_block_fits_inside_working_hours_from_now_on()
    {
        var d = Day(At(4, 0));
        Assert.Null(PlannerRules.CheckBlock(At(4, 9), At(4, 11), d, None, Now));
        Assert.Contains("working hours", PlannerRules.CheckBlock(At(4, 7, 30), At(4, 9), d, None, Now));
        Assert.Contains("working hours", PlannerRules.CheckBlock(At(4, 16), At(4, 17), d, None, Now));
        Assert.Contains("half-hour", PlannerRules.CheckBlock(At(4, 9, 15), At(4, 10), d, None, Now));
        Assert.Contains("lunch", PlannerRules.CheckBlock(At(4, 12), At(4, 13), d, None, Now));
        Assert.Contains("end after", PlannerRules.CheckBlock(At(4, 10), At(4, 10), d, None, Now));
    }

    [Fact]
    public void Past_time_takes_no_new_blocks_but_the_current_slot_does()
    {
        var today = Day(At(3, 0));
        Assert.Contains("gone", PlannerRules.CheckBlock(At(3, 9), At(3, 10), today, None, Now));
        Assert.Null(PlannerRules.CheckBlock(At(3, 10), At(3, 11), today, None, Now));   // 10:00 slot is under way
        // Lengthening a block that has started is fine; shortening it to end in the past isn't
        Assert.Null(PlannerRules.CheckBlock(At(3, 9), At(3, 11), today, None, Now, startChanged: false));
        Assert.Contains("over", PlannerRules.CheckBlock(At(3, 9), At(3, 10), today, None, Now, startChanged: false));
    }

    [Fact]
    public void Blocks_avoid_time_off_and_each_other()
    {
        Assert.Equal("You're off then (Holiday).", PlannerRules.CheckBlock(At(4, 9), At(4, 10), Day(At(4, 0), holiday: true), None, Now));
        Assert.Contains("isn't one of your working days", PlannerRules.CheckBlock(At(6, 9), At(6, 10), Day(At(6, 0), working: false), None, Now));
        var others = new List<(DateTime, DateTime)> { (At(4, 10), At(4, 11)) };
        Assert.Contains("overlaps", PlannerRules.CheckBlock(At(4, 10, 30), At(4, 11, 30), Day(At(4, 0)), others, Now));
        Assert.Null(PlannerRules.CheckBlock(At(4, 11), At(4, 12), Day(At(4, 0)), others, Now));   // touching is fine
    }

    [Fact]
    public void A_dropped_block_is_cut_short_at_the_next_thing_in_the_way()
    {
        var d = Day(At(4, 0));
        Assert.Equal(At(4, 12, 30), PlannerRules.FitEnd(At(4, 11), 4m, d, None));            // lunch
        Assert.Equal(At(4, 16, 30), PlannerRules.FitEnd(At(4, 15), 4m, d, None));            // end of day
        var others = new List<(DateTime, DateTime)> { (At(4, 9, 30), At(4, 10)) };
        Assert.Equal(At(4, 9, 30), PlannerRules.FitEnd(At(4, 8), 2m, d, others));            // next block
        Assert.Equal(At(4, 10), PlannerRules.FitEnd(At(4, 8), 2m, d, None));
        Assert.Null(PlannerRules.FitEnd(At(4, 9, 30), 1m, d, others));                        // no room
    }

    [Fact]
    public void A_dropped_block_pushes_the_others_later_round_lunch_and_meetings()
    {
        var d = Day(At(4, 0));
        // Dropped 09:00–11:00 onto A (09:00–10:00); B (10:00–12:00) is next; C (14:00–15:00) is clear
        var dropped = new List<(DateTime, DateTime)> { (At(4, 9), At(4, 11)) };
        var movable = new[] { (1, At(4, 9), At(4, 10)), (2, At(4, 10), At(4, 12)), (3, At(4, 14), At(4, 15)) };
        var r = PlannerRules.Push(d, dropped, movable);
        Assert.Equal((At(4, 11), At(4, 12)), r.Moves[1]);              // straight after the dropped block
        Assert.Equal((At(4, 13), At(4, 15)), r.Moves[2]);              // 2h won't fit before lunch: straight after it
        Assert.Equal((At(4, 15), At(4, 16)), r.Moves[3]);              // which pushes C along in turn
        Assert.Empty(r.Overflow);
    }

    [Fact]
    public void A_pushed_block_takes_the_first_gap_it_fits_and_overflows_when_the_day_is_full()
    {
        var d = Day(At(4, 0));
        // A meeting 13:00–15:00 is fixed; the dropped block takes 10:00–12:30
        var fixedTimes = new List<(DateTime, DateTime)> { (At(4, 10), At(4, 12, 30)), (At(4, 13), At(4, 15)) };
        var r = PlannerRules.Push(d, fixedTimes, new[] { (1, At(4, 10), At(4, 11, 30)), (2, At(4, 11, 30), At(4, 12, 30)), (3, At(4, 15), At(4, 16, 30)) });
        Assert.Equal((At(4, 15), At(4, 16, 30)), r.Moves[1]);          // after lunch and the meeting
        Assert.Equal(new[] { 2, 3 }, r.Overflow);                      // nothing left that day for the other two
        // Nothing in the way: nothing moves
        r = PlannerRules.Push(d, new List<(DateTime, DateTime)> { (At(4, 8), At(4, 9)) }, new[] { (1, At(4, 9), At(4, 10)) });
        Assert.Empty(r.Moves);
        Assert.Empty(r.Overflow);
    }

    [Fact]
    public void Meeting_time_under_a_task_block_is_counted_once()
    {
        // Monday 2 Nov on QA: meetings 11–13 and 13–15, blocks 11–12 and 13:30–14:30
        var meetings = new List<(DateTime, DateTime)> { (At(2, 11), At(2, 13)), (At(2, 13), At(2, 15)), (At(2, 12), At(2, 12, 30)) };
        var blocks = new List<(DateTime, DateTime)> { (At(2, 11), At(2, 12)), (At(2, 13, 30), At(2, 14, 30)) };
        Assert.Equal(4m, PlannerRules.UnionHours(meetings));                       // the 12:00 one is inside 11–13
        Assert.Equal(2m, PlannerRules.MeetingHoursOutside(meetings, blocks));
        Assert.Equal(1.5m, PlannerRules.MeetingHoursOutside(new List<(DateTime, DateTime)> { (At(2, 15), At(2, 16, 30)) }, blocks));
        Assert.Equal(0m, PlannerRules.MeetingHoursOutside(None, blocks));
    }

    [Fact]
    public void A_reimported_meeting_only_fills_the_time_around_logged_ones()
    {
        var logged = new List<(DateTime, DateTime)> { (At(4, 10), At(4, 11)) };
        Assert.Equal(new List<(DateTime, DateTime)> { (At(4, 9), At(4, 10)), (At(4, 11), At(4, 13)) },
            PlannerRules.Outside((At(4, 9), At(4, 13)), logged));                          // split round it
        Assert.Empty(PlannerRules.Outside((At(4, 10), At(4, 11)), logged));                 // the same meeting
        Assert.Equal(new List<(DateTime, DateTime)> { (At(4, 11), At(4, 12)) },
            PlannerRules.Outside((At(4, 10, 30), At(4, 12)), logged));
        Assert.Single(PlannerRules.Outside((At(4, 14), At(4, 15)), logged));                // nothing in the way
    }

    [Fact]
    public void A_reimported_meeting_keeps_the_allocation_of_the_one_it_overlaps_most()
    {
        var before = new List<(DateTime, DateTime)> { (At(4, 9), At(4, 10)), (At(4, 10), At(4, 12)), (At(5, 9), At(5, 10)) };
        Assert.Equal(0, PlannerRules.MatchMeeting((At(4, 9), At(4, 10)), before));          // unchanged
        Assert.Equal(1, PlannerRules.MatchMeeting((At(4, 9, 30), At(4, 11, 30)), before));  // 1.5h with the second, 0.5h with the first
        Assert.Equal(0, PlannerRules.MatchMeeting((At(4, 8, 30), At(4, 9, 30)), before));   // moved half an hour earlier
        Assert.Equal(-1, PlannerRules.MatchMeeting((At(4, 14), At(4, 15)), before));        // a new meeting
        Assert.Equal(-1, PlannerRules.MatchMeeting((At(6, 9), At(6, 10)), before));         // same time, another day
        Assert.Equal(-1, PlannerRules.MatchMeeting((At(4, 12), At(4, 13)), before));        // touching isn't overlapping
        Assert.Equal(-1, PlannerRules.MatchMeeting((At(4, 9), At(4, 10)), new List<(DateTime, DateTime)>()));
    }
}
