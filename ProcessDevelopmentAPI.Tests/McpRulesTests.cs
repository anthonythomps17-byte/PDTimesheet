// Phase 4 rules: API keys, matching names to people, reading due dates, and task lines.

public class ApiKeyCodesTests
{
    [Fact]
    public void Keys_are_long_random_and_url_safe()
    {
        var a = ApiKeyCodes.NewKey();
        var b = ApiKeyCodes.NewKey();
        Assert.NotEqual(a, b);
        Assert.StartsWith("pdk_", a);
        Assert.Equal(44, a.Length);
        Assert.DoesNotContain('+', a);
        Assert.DoesNotContain('/', a);
        Assert.DoesNotContain('=', a);
        Assert.Equal(a[..8], ApiKeyCodes.Prefix(a));
    }

    [Fact]
    public void Only_the_hash_is_stored_and_it_is_stable()
    {
        var key = ApiKeyCodes.NewKey();
        var hash = ApiKeyCodes.Hash(key);
        Assert.Equal(64, hash.Length);
        Assert.Matches("^[0-9a-f]{64}$", hash);
        Assert.Equal(hash, ApiKeyCodes.Hash(key + "  "));   // stray spaces from a copy-paste don't matter
        Assert.NotEqual(hash, ApiKeyCodes.Hash(ApiKeyCodes.NewKey()));
        Assert.DoesNotContain(key[4..], hash);
    }
}

public class PeopleMatcherTests
{
    static readonly (int, string)[] People = { (1, "Anthony Thompson"), (2, "Jo Bloggs"), (3, "Pat Smith"), (4, "Pat Jones") };

    [Theory]
    [InlineData("Jo Bloggs", 2)]
    [InlineData("jo bloggs", 2)]
    [InlineData("Jo", 2)]
    [InlineData("Thompson", 1)]
    [InlineData("Pat Smith", 3)]
    public void One_person(string typed, int id)
    {
        var m = PeopleMatcher.Match(typed, People);
        Assert.Equal(PersonMatchKind.Single, m.Kind);
        Assert.Equal(id, m.Id);
    }

    [Fact]
    public void Two_people_with_the_same_first_name_need_asking()
    {
        var m = PeopleMatcher.Match("Pat", People);
        Assert.Equal(PersonMatchKind.Ambiguous, m.Kind);
        Assert.Equal(new[] { "Pat Smith", "Pat Jones" }, m.Candidates);
    }

    [Fact]
    public void Anyone_else_is_outside_PD()
    {
        Assert.Equal(PersonMatchKind.None, PeopleMatcher.Match("Sam Supplier (Acme)", People).Kind);
        Assert.Equal(PersonMatchKind.None, PeopleMatcher.Match("", People).Kind);
    }
}

public class McpTextTests
{
    static readonly DateTime Wed = new(2026, 10, 28);

    [Theory]
    [InlineData("2026-10-30", 2026, 10, 30)]
    [InlineData("2026-10-30T14:00", 2026, 10, 30)]
    [InlineData("30/10/2026", 2026, 10, 30)]
    [InlineData("30/10", 2026, 10, 30)]
    [InlineData("fri", 2026, 10, 30)]
    [InlineData("@tomorrow", 2026, 10, 29)]
    public void Due_dates_as_people_type_them(string text, int y, int m, int d)
    {
        Assert.True(McpText.TryDue(text, Wed, out var due));
        Assert.Equal(new DateTime(y, m, d), due);
    }

    [Fact]
    public void Blank_and_nodate_mean_no_date_and_rubbish_is_refused()
    {
        Assert.True(McpText.TryDue("", Wed, out var blank));
        Assert.Null(blank);
        Assert.True(McpText.TryDue("nodate", Wed, out var none));
        Assert.Null(none);
        Assert.False(McpText.TryDue("next sprint", Wed, out _));
    }

    [Fact]
    public void Task_lines_match_the_spec_format()
    {
        Assert.Equal("#142 | Coating trial | Due Fri 30 Oct | 2h est | InProgress",
            McpText.TaskLine(142, "Coating trial", null, new DateTime(2026, 10, 30), 2m, 0, "InProgress", Wed));
        Assert.Equal("#7 | Order rollers | Slitter rewind | Overdue (due Mon 26 Oct) | 0.5h logged | Blocked: Waiting on supplier",
            McpText.TaskLine(7, "Order rollers", "Slitter rewind", new DateTime(2026, 10, 26), null, 0.5m, "Blocked", Wed, "Waiting on supplier"));
        Assert.Equal("#8 | Tidy drive | No date | ToDo", McpText.TaskLine(8, "Tidy drive", null, null, null, 0, "ToDo", Wed));
    }

    [Fact]
    public void Every_tool_description_carries_the_data_scope()
    {
        Assert.Contains("never costs, supplier rates or holiday data", McpText.Scope);
        Assert.StartsWith("Work data in the NGF Process Development (PD) platform", McpText.Intro);
        Assert.Contains("never per person", McpText.CostScope);
    }

    [Theory]
    [InlineData("yesterday", 2026, 10, 27)]
    [InlineData("mon", 2026, 10, 26)]        // the Monday just gone, not next week's
    [InlineData("wed", 2026, 10, 28)]
    [InlineData("2026-10-01", 2026, 10, 1)]
    [InlineData("01/10/2026", 2026, 10, 1)]
    public void Range_dates_look_back(string text, int y, int m, int d)
    {
        Assert.True(McpText.TryPastDate(text, Wed, out var date));
        Assert.Equal(new DateTime(y, m, d), date);
    }

    [Theory]
    [InlineData("", 2026, 10)]
    [InlineData("this month", 2026, 10)]
    [InlineData("last month", 2026, 9)]
    [InlineData("October 2026", 2026, 10)]
    [InlineData("Sep 2026", 2026, 9)]
    [InlineData("2026-03", 2026, 3)]
    [InlineData("03/2026", 2026, 3)]
    [InlineData("june", 2026, 6)]
    public void Months_as_people_say_them(string text, int y, int m)
    {
        Assert.True(McpText.TryMonth(text, Wed, out var first));
        Assert.Equal(new DateTime(y, m, 1), first);
    }

    [Fact]
    public void Rubbish_months_are_refused() => Assert.False(McpText.TryMonth("Q3", Wed, out _));

    [Fact]
    public void The_last_working_day_skips_the_weekend()
    {
        Assert.Equal(new DateTime(2026, 10, 23), McpText.PreviousWorkingDay(new DateTime(2026, 10, 26)));  // Mon → Fri
        Assert.Equal(new DateTime(2026, 10, 23), McpText.PreviousWorkingDay(new DateTime(2026, 10, 25)));  // Sun → Fri
        Assert.Equal(new DateTime(2026, 10, 27), McpText.PreviousWorkingDay(Wed));
    }

    [Fact]
    public void Money_weeks_and_shares()
    {
        Assert.Equal("£12,346", McpText.Money(12345.6m));
        Assert.Equal("-£50", McpText.Money(-50m));
        Assert.Equal("w/c 26 Oct 2026", McpText.WeekLabel(new DateTime(2026, 11, 1)));   // a Sunday belongs to the week before
        Assert.Equal("Oct 2026", McpText.MonthLabel(Wed));
        Assert.Equal("33%", McpText.Share(1, 3));
        Assert.Equal("0%", McpText.Share(5, 0));
    }
}

public class RollupTests
{
    static readonly string[] Dims = { "project", "person", Rollup.Week, Rollup.Month };

    static RollupItem Item(int day, decimal hours, string project, string person = "Jo") =>
        new(new DateTime(2026, 10, day), hours, new Dictionary<string, string> { ["project"] = project, ["person"] = person });

    [Fact]
    public void Group_by_names_are_checked()
    {
        Assert.True(Rollup.TryDimensions(null, Dims, "project", out var d1, out _));
        Assert.Equal(new[] { "project" }, d1);
        Assert.True(Rollup.TryDimensions("Project, Month", Dims, "project", out var d2, out _));
        Assert.Equal(new[] { "project", "month" }, d2);
        Assert.True(Rollup.TryDimensions("person by week", Dims, "project", out var d3, out _));
        Assert.Equal(new[] { "person", "week" }, d3);
        Assert.False(Rollup.TryDimensions("supplier", Dims, "project", out _, out var e1));
        Assert.Contains("supplier", e1);
        Assert.False(Rollup.TryDimensions("project, person, month", Dims, "project", out _, out _));
    }

    [Fact]
    public void Biggest_first_for_names_and_date_order_for_time()
    {
        var items = new[] { Item(1, 2, "Coating"), Item(2, 5, "Doffing"), Item(30, 1.5m, "Coating"), Item(3, 1, "Slitter") };

        Assert.Equal(new[] { new RollupRow("Doffing", 5), new RollupRow("Coating", 3.5m), new RollupRow("Slitter", 1) },
            Rollup.Group(items, new[] { "project" }));

        Assert.Equal(new[] { "w/c 28 Sep 2026", "w/c 26 Oct 2026" },     // 1-3 Oct sit in the week starting Mon 28 Sep
            Rollup.Group(items, new[] { Rollup.Week }).Select(r => r.Label));
    }

    [Fact]
    public void Two_levels_sort_inside_the_first()
    {
        var items = new[] { Item(1, 2, "Coating"), Item(2, 5, "Doffing"), Item(30, 1.5m, "Coating"),
                            new RollupItem(new DateTime(2026, 9, 15), 4, new Dictionary<string, string> { ["project"] = "Coating" }) };
        var rows = Rollup.Group(items, new[] { "project", Rollup.Month });
        Assert.Equal(new[]
        {
            new RollupRow("Coating | Sep 2026", 4), new RollupRow("Coating | Oct 2026", 3.5m),   // Coating's 7.5h beats Doffing's 5h
            new RollupRow("Doffing | Oct 2026", 5)
        }, rows);
        Assert.Equal("-", Rollup.Group(new[] { Item(1, 1, "X") }, new[] { "phase" })[0].Label);
    }
}
