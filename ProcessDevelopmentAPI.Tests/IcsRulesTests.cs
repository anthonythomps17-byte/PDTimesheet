// Phase 6 step 3: calendar files — the Outlook feed/download, and reading an Outlook export as busy time.

public class IcsRulesTests
{
    [Fact]
    public void Text_is_escaped_and_long_lines_folded()
    {
        Assert.Equal("a\\, b\\; c\\\\d\\nnext", IcsRules.Escape("a, b; c\\d\nnext"));
        var folded = IcsRules.Fold("SUMMARY:" + new string('x', 100));
        Assert.All(folded.Split("\r\n"), l => Assert.True(System.Text.Encoding.UTF8.GetByteCount(l) <= 75));
        Assert.StartsWith(" ", folded.Split("\r\n")[1]);
    }

    [Fact]
    public void Calendar_has_stable_uids_sequence_london_times_and_a_refresh_hint()
    {
        var ics = IcsRules.Calendar("PD Planner – Anthony Thompson",
            new[] { new IcsEvent("abc123", 3, new DateTime(2026, 11, 3, 9, 0, 0), new DateTime(2026, 11, 3, 11, 30, 0), "Write trial report", "Mini Coating Line", "Mini Coating Line") },
            new DateTime(2026, 11, 2, 10, 0, 0, DateTimeKind.Utc));
        Assert.Contains("UID:abc123@pd\r\n", ics);
        Assert.Contains("SEQUENCE:3\r\n", ics);
        Assert.Contains("DTSTART;TZID=Europe/London:20261103T090000\r\n", ics);
        Assert.Contains("DTEND;TZID=Europe/London:20261103T113000\r\n", ics);
        Assert.Contains("BEGIN:VTIMEZONE", ics);
        Assert.Contains("REFRESH-INTERVAL;VALUE=DURATION:PT30M", ics);
        Assert.Contains("X-PUBLISHED-TTL:PT30M", ics);
        Assert.Contains("TRANSP:OPAQUE", ics);
        Assert.Contains("X-WR-CALNAME:PD Planner – Anthony Thompson", ics);
        Assert.EndsWith("END:VCALENDAR\r\n", ics);
    }

    const string Head = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n";
    const string Tail = "END:VCALENDAR\r\n";
    static readonly DateTime From = new(2026, 10, 26), To = new(2026, 12, 31);

    [Fact]
    public void Reads_utc_and_zoned_times_as_uk_time()
    {
        var ics = Head +
            "BEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Summer UTC\r\nDTSTART:20261028T090000Z\r\nDTEND:20261028T100000Z\r\nEND:VEVENT\r\n" +    // GMT: same
            "BEGIN:VEVENT\r\nUID:2\r\nSUMMARY:Coating\r\n  review\r\nDTSTART;TZID=GMT Standard Time:20261104T140000\r\nDTEND;TZID=GMT Standard Time:20261104T150000\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:3\r\nSUMMARY:US call\r\nDTSTART;TZID=Eastern Standard Time:20261105T090000\r\nDURATION:PT30M\r\nEND:VEVENT\r\n" + Tail;
        var busy = IcsRules.ReadBusy(ics, From, To);
        Assert.Equal(3, busy.Count);
        Assert.Equal(new IcsBusy(new DateTime(2026, 10, 28, 9, 0, 0), new DateTime(2026, 10, 28, 10, 0, 0), "Summer UTC"), busy[0]);
        Assert.Equal("Coating review", busy[1].Title);   // folded line joined
        Assert.Equal(new DateTime(2026, 11, 4, 14, 0, 0), busy[1].Start);
        Assert.Equal(new DateTime(2026, 11, 5, 14, 0, 0), busy[2].Start);   // 09:00 New York = 14:00 London
        Assert.Equal(new DateTime(2026, 11, 5, 14, 30, 0), busy[2].End);
    }

    [Fact]
    public void Skips_all_day_free_and_cancelled_events()
    {
        var ics = Head +
            "BEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261104\r\nDTEND;VALUE=DATE:20261105\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:2\r\nSUMMARY:Optional\r\nDTSTART:20261104T090000\r\nDTEND:20261104T100000\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:3\r\nSUMMARY:Free\r\nDTSTART:20261104T090000\r\nDTEND:20261104T100000\r\nX-MICROSOFT-CDO-BUSYSTATUS:FREE\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:4\r\nSUMMARY:Off\r\nDTSTART:20261104T090000\r\nDTEND:20261104T100000\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:5\r\nSUMMARY:Real\r\nDTSTART:20261104T110000\r\nDTEND:20261104T120000\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nEND:VEVENT\r\n" + Tail;
        Assert.Equal("Real", IcsRules.ReadBusy(ics, From, To).Single().Title);
    }

    [Fact]
    public void Expands_a_weekly_meeting_with_an_exception_and_a_moved_occurrence()
    {
        var ics = Head +
            "BEGIN:VEVENT\r\nUID:wk\r\nSUMMARY:Weekly trial review\r\nDTSTART:20261102T100000\r\nDTEND:20261102T110000\r\n" +
            "RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6\r\nEXDATE:20261105T100000\r\nEND:VEVENT\r\n" +
            "BEGIN:VEVENT\r\nUID:wk\r\nSUMMARY:Weekly trial review (moved)\r\nRECURRENCE-ID:20261109T100000\r\nDTSTART:20261109T150000\r\nDTEND:20261109T160000\r\nEND:VEVENT\r\n" + Tail;
        var busy = IcsRules.ReadBusy(ics, From, To);
        Assert.Equal(new[]
        {
            new DateTime(2026, 11, 2, 10, 0, 0),    // Mon
            new DateTime(2026, 11, 9, 15, 0, 0),    // Mon 9th moved to 15:00 (the 10:00 one is replaced); Thu 5th excluded
            new DateTime(2026, 11, 12, 10, 0, 0),   // Thu
            new DateTime(2026, 11, 16, 10, 0, 0),   // Mon
            new DateTime(2026, 11, 19, 10, 0, 0)    // Thu: the 6th, counting the excluded and moved ones
        }, busy.Select(b => b.Start));
    }

    [Fact]
    public void Daily_and_fortnightly_repeats_stop_at_until()
    {
        Assert.Equal(3, IcsRules.Occurrences(new DateTime(2026, 11, 2, 9, 0, 0), "FREQ=DAILY;UNTIL=20261104T235959Z", To).Count);
        var fortnightly = IcsRules.Occurrences(new DateTime(2026, 11, 2, 9, 0, 0), "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", new DateTime(2026, 12, 1));
        Assert.Equal(new[] { 2, 16, 30 }, fortnightly.Select(d => d.Day));
    }

    [Fact]
    public void Meetings_round_out_to_half_hours_inside_the_working_day()
    {
        var open = new TimeSpan(8, 0, 0);
        var close = new TimeSpan(16, 30, 0);
        Assert.Equal((new DateTime(2026, 11, 4, 9, 0, 0), new DateTime(2026, 11, 4, 10, 30, 0)),
            IcsRules.FitToDay(new DateTime(2026, 11, 4, 9, 15, 0), new DateTime(2026, 11, 4, 10, 10, 0), open, close));
        Assert.Equal((new DateTime(2026, 11, 4, 8, 0, 0), new DateTime(2026, 11, 4, 9, 0, 0)),
            IcsRules.FitToDay(new DateTime(2026, 11, 4, 7, 0, 0), new DateTime(2026, 11, 4, 9, 0, 0), open, close));
        Assert.Null(IcsRules.FitToDay(new DateTime(2026, 11, 4, 17, 0, 0), new DateTime(2026, 11, 4, 18, 0, 0), open, close));
    }
}
