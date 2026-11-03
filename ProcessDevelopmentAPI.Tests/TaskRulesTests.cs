// Phase 1 rules: quick-add parsing, project matching, feature-flag resolution,
// My Day sections and the checks on logging hours from a task.

public class QuickAddParserTests
{
    // Wednesday 28 October 2026
    static readonly DateTime Today = new(2026, 10, 28);

    [Fact]
    public void Spec_example_splits_into_title_project_due_and_estimate()
    {
        var r = QuickAddParser.Parse("Check coater tension #coating @fri ~2h", Today);
        Assert.Equal("Check coater tension", r.Title);
        Assert.Equal("coating", r.ProjectTag);
        Assert.Equal(new DateTime(2026, 10, 30), r.DueDate);
        Assert.Equal(2m, r.EstHours);
    }

    [Fact]
    public void Plain_text_is_due_today_with_no_project_or_estimate()
    {
        var r = QuickAddParser.Parse("  Ring the supplier  ", Today);
        Assert.Equal("Ring the supplier", r.Title);
        Assert.Null(r.ProjectTag);
        Assert.Equal(Today, r.DueDate);
        Assert.Null(r.EstHours);
    }

    [Fact]
    public void Caret_date_is_the_start_and_drops_the_default_due_date()
    {
        var r = QuickAddParser.Parse("Order rollers ^16/11 ~1h", Today);
        Assert.Equal("Order rollers", r.Title);
        Assert.Equal(new DateTime(2026, 11, 16), r.StartDate);
        Assert.Null(r.DueDate);   // not needed by any date: dragged in by hand
        r = QuickAddParser.Parse("Order rollers ^mon @20/11", Today);
        Assert.Equal(new DateTime(2026, 11, 2), r.StartDate);
        Assert.Equal(new DateTime(2026, 11, 20), r.DueDate);
        Assert.Null(QuickAddParser.Parse("Ring the supplier", Today).StartDate);
    }

    [Theory]
    [InlineData("@today",      2026, 10, 28)]
    [InlineData("@tomorrow",   2026, 10, 29)]
    [InlineData("@wed",        2026, 10, 28)]   // today is a Wednesday: the next one is today
    [InlineData("@thu",        2026, 10, 29)]
    [InlineData("@FRIDAY",     2026, 10, 30)]
    [InlineData("@sun",        2026, 11, 1)]
    [InlineData("@mon",        2026, 11, 2)]
    [InlineData("@tue",        2026, 11, 3)]
    [InlineData("@31/10",      2026, 10, 31)]
    [InlineData("@3/11",       2026, 11, 3)]
    [InlineData("@20/10",      2026, 10, 20)]   // a week ago: kept, shows as overdue
    [InlineData("@05/01",      2027, 1, 5)]     // long past this year: next year
    [InlineData("@31/12/2026", 2026, 12, 31)]
    [InlineData("@1/2/27",     2027, 2, 1)]
    public void Due_words_and_uk_dates(string token, int y, int m, int d)
    {
        var r = QuickAddParser.Parse($"Task {token}", Today);
        Assert.Equal(new DateTime(y, m, d), r.DueDate);
        Assert.Equal("Task", r.Title);
    }

    [Fact]
    public void Nodate_clears_the_default_due_date()
    {
        Assert.Null(QuickAddParser.Parse("Someday maybe @nodate", Today).DueDate);
    }

    [Theory]
    [InlineData("@32/10")]
    [InlineData("@someone")]
    [InlineData("@")]
    public void Unrecognised_at_words_stay_in_the_title(string token)
    {
        var r = QuickAddParser.Parse($"Ask {token}", Today);
        Assert.Equal($"Ask {token}", r.Title);
        Assert.Equal(Today, r.DueDate);
    }

    [Theory]
    [InlineData("~2h",    2.0)]
    [InlineData("~1.5h",  1.5)]
    [InlineData("~30m",   0.5)]
    [InlineData("~20m",   0.33)]
    [InlineData("~1h30m", 1.5)]
    [InlineData("~2",     2.0)]
    public void Estimates(string token, double hours)
    {
        Assert.Equal((decimal)hours, QuickAddParser.Parse($"Job {token}", Today).EstHours);
    }

    [Theory]
    [InlineData("~abc")]
    [InlineData("~0h")]
    [InlineData("~")]
    public void Bad_estimates_stay_in_the_title(string token)
    {
        var r = QuickAddParser.Parse($"Job {token}", Today);
        Assert.Null(r.EstHours);
        Assert.Equal($"Job {token}", r.Title);
    }

    [Fact]
    public void Tokens_can_go_anywhere_and_only_the_first_hash_is_the_project()
    {
        var r = QuickAddParser.Parse("~30m #coater-tension Check #2 roller @tomorrow", Today);
        Assert.Equal("coater tension", r.ProjectTag);
        Assert.Equal("Check #2 roller", r.Title);
        Assert.Equal(0.5m, r.EstHours);
        Assert.Equal(new DateTime(2026, 10, 29), r.DueDate);
    }

    [Fact]
    public void Only_tokens_leaves_an_empty_title()
    {
        Assert.Equal("", QuickAddParser.Parse("#coating @fri ~2h", Today).Title);
        Assert.Equal("", QuickAddParser.Parse(null, Today).Title);
    }
}

public class ProjectMatcherTests
{
    static readonly (int, string)[] Projects =
    {
        (1, "Coating line trial"),
        (2, "Coater tension upgrade"),
        (3, "Slitter rewind"),
        (5, "Recoat pilot"),
    };

    [Fact]
    public void One_name_containing_the_word_is_a_match()
    {
        Assert.Equal(new ProjectMatch(ProjectMatchKind.Single, 1, 1), ProjectMatcher.Match("COATING", Projects));
        Assert.Equal(3, ProjectMatcher.Match("rewind", Projects).ProjectId);
    }

    [Fact]
    public void Several_matches_are_ambiguous()
    {
        var m = ProjectMatcher.Match("coat", Projects);   // Coating, Coater both start with it
        Assert.Equal(ProjectMatchKind.Ambiguous, m.Kind);
        Assert.Null(m.ProjectId);
        Assert.Equal(3, m.Count);
    }

    [Fact]
    public void No_match_and_no_tag()
    {
        Assert.Equal(ProjectMatchKind.None, ProjectMatcher.Match("extruder", Projects).Kind);
        Assert.Equal(ProjectMatchKind.None, ProjectMatcher.Match(null, Projects).Kind);
        Assert.Equal(ProjectMatchKind.None, ProjectMatcher.Match("  ", Projects).Kind);
    }

    [Fact]
    public void Exact_name_settles_a_tie()
    {
        var withExact = Projects.Append((9, "Coating")).ToArray();
        Assert.Equal(9, ProjectMatcher.Match("coating", withExact).ProjectId);
    }

    [Fact]
    public void Single_word_start_settles_a_tie()
    {
        (int, string)[] projects = { (5, "Recoat pilot"), (6, "Coat weight study") };
        Assert.Equal(6, ProjectMatcher.Match("coat", projects).ProjectId);
    }
}

public class FeatureRulesTests
{
    static readonly (string, bool)[] Features =
    {
        ("MyTasks", false), ("Meetings", false), ("McpAccess", false), ("EmailCapture", true)
    };

    [Fact]
    public void Without_overrides_the_defaults_apply()
    {
        var on = FeatureRules.Resolve(Features, Array.Empty<(string, bool)>());
        Assert.Equal(new[] { "EmailCapture" }, on);
    }

    [Fact]
    public void A_user_row_wins_over_the_default_either_way()
    {
        var on = FeatureRules.Resolve(Features, new[] { ("MyTasks", true), ("EmailCapture", false) });
        Assert.Contains("MyTasks", on);
        Assert.DoesNotContain("EmailCapture", on);
        Assert.DoesNotContain("Meetings", on);
    }

    [Fact]
    public void Keys_compare_without_case_and_unknown_overrides_are_ignored()
    {
        var on = FeatureRules.Resolve(Features, new[] { ("mytasks", true), ("Retired", true) });
        Assert.True(on.Contains("MYTASKS"));
        Assert.DoesNotContain("Retired", on);
    }
}

public class TaskBucketsTests
{
    static readonly DateTime Wed = new(2026, 10, 28);

    [Theory]
    [InlineData(2026, 10, 27, "overdue")]
    [InlineData(2026, 10, 28, "today")]
    [InlineData(2026, 10, 30, "week")]
    [InlineData(2026, 11, 1,  "week")]    // Sunday ends the week
    [InlineData(2026, 11, 2,  "later")]
    public void Sections_by_due_date(int y, int m, int d, string bucket)
    {
        Assert.Equal(bucket, TaskBuckets.For("ToDo", new DateTime(y, m, d), Wed));
        Assert.Equal(bucket, TaskBuckets.For("InProgress", new DateTime(y, m, d), Wed));
    }

    [Fact]
    public void No_date_and_blocked()
    {
        Assert.Equal("noDate", TaskBuckets.For("ToDo", null, Wed));
        Assert.Equal("blocked", TaskBuckets.For("Blocked", new DateTime(2026, 10, 1), Wed));
        Assert.Equal("blocked", TaskBuckets.For("Blocked", null, Wed));
    }

    [Fact]
    public void On_a_sunday_this_week_is_just_today()
    {
        var sun = new DateTime(2026, 11, 1);
        Assert.Equal("today", TaskBuckets.For("ToDo", sun, sun));
        Assert.Equal("later", TaskBuckets.For("ToDo", sun.AddDays(1), sun));
    }

    [Fact]
    public void Overdue_means_due_before_today_and_still_open()
    {
        var yesterday = Wed.AddDays(-1);
        Assert.True(TaskBuckets.IsOverdue("ToDo", yesterday, Wed));
        Assert.True(TaskBuckets.IsOverdue("Blocked", yesterday, Wed));
        Assert.False(TaskBuckets.IsOverdue("Done", yesterday, Wed));
        Assert.False(TaskBuckets.IsOverdue("Cancelled", yesterday, Wed));
        Assert.False(TaskBuckets.IsOverdue("ToDo", Wed, Wed));
        Assert.False(TaskBuckets.IsOverdue("ToDo", null, Wed));
    }
}

public class TimesheetRulesTests
{
    static readonly DateTime Today = new(2026, 10, 28);

    static string? Check(decimal hours, DateTime? date = null, string workType = "Project", int? projectId = 7,
        decimal dayAlready = 0, bool submitted = false) =>
        TimesheetRules.CheckLog(hours, date ?? Today, Today, workType, projectId, dayAlready, submitted);

    [Fact]
    public void A_normal_project_entry_is_fine()
    {
        Assert.Null(Check(2));
        Assert.Null(Check(0.25m, Today.AddDays(-3)));
        Assert.Null(Check(1.5m, workType: "Admin", projectId: null));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(15.25)]
    [InlineData(1.1)]
    public void Hours_must_be_positive_quarter_hours_up_to_15(double hours)
    {
        Assert.NotNull(Check((decimal)hours));
    }

    [Fact]
    public void Same_rules_as_the_timesheet_page()
    {
        Assert.NotNull(Check(2, projectId: null));                          // project work needs a project
        Assert.NotNull(Check(2, workType: "DepartmentSupport", projectId: null)); // needs a department
        Assert.NotNull(Check(2, workType: "", projectId: null));
        Assert.NotNull(Check(2, submitted: true));                          // locked week
        Assert.Contains("Reopen", Check(2, submitted: true));
    }

    [Fact]
    public void A_department_task_logs_department_support()
    {
        Assert.Null(TimesheetRules.CheckLog(2, Today, Today, TaskCodes.DepartmentSupport, null, 0, false, departmentId: 3));
        Assert.Equal("Department support needs a department.",
            TimesheetRules.CheckLog(2, Today, Today, TaskCodes.DepartmentSupport, null, 0, false));
    }

    [Fact]
    public void No_future_dates_and_no_day_over_24_hours()
    {
        Assert.NotNull(Check(1, Today.AddDays(1)));
        Assert.Null(Check(4, dayAlready: 20));
        Assert.NotNull(Check(4.25m, dayAlready: 20));
    }
}
