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
    }
}
