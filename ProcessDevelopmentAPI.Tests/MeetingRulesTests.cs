// Phase 2 rules: what stops a meeting being issued, file names and subjects, the minutes
// markdown, and the email HTML / plain text.

public class IssueCheckTests
{
    [Fact]
    public void Ready_when_someone_attended_and_every_action_has_an_owner_and_due_date()
    {
        Assert.Empty(IssueCheck.Problems(2, new[] { new IssueAction("Order rollers", true, true) }));
        Assert.Empty(IssueCheck.Problems(1, Array.Empty<IssueAction>()));
    }

    [Fact]
    public void Needs_an_attendee()
    {
        Assert.Equal(new[] { "Add at least one attendee." }, IssueCheck.Problems(0, Array.Empty<IssueAction>()));
    }

    [Fact]
    public void Each_action_says_what_it_is_missing()
    {
        var problems = IssueCheck.Problems(1, new[]
        {
            new IssueAction("A", false, true),
            new IssueAction("B", true, false),
            new IssueAction("C", false, false),
            new IssueAction("D", true, true)
        });
        Assert.Equal(new[] { "\"A\" needs an owner.", "\"B\" needs a due date.", "\"C\" needs an owner and a due date." }, problems);
    }

    [Fact]
    public void Long_action_text_is_shortened_in_the_message()
    {
        var p = IssueCheck.Problems(1, new[] { new IssueAction(new string('x', 100), false, true) }).Single();
        Assert.Contains("…", p);
        Assert.True(p.Length < 90);
    }
}

public class MinutesNamesTests
{
    static readonly DateTime Oct28 = new(2026, 10, 28, 14, 0, 0);

    [Fact]
    public void Subject_with_and_without_a_project()
    {
        Assert.Equal("Minutes – Mini Coating Line – Weekly review – 28 Oct 2026", MinutesNames.Subject("Mini Coating Line", "Weekly review", Oct28));
        Assert.Equal("Minutes – Team meeting – 28 Oct 2026", MinutesNames.Subject(null, "Team meeting", Oct28));
    }

    [Fact]
    public void Pdf_file_name_follows_the_spec_and_drops_characters_windows_refuses()
    {
        Assert.Equal("Minutes – Mini Coating Line – Weekly review – 2026-10-28.pdf", MinutesNames.PdfFile("Mini Coating Line", "Weekly review", Oct28));
        Assert.Equal("Minutes – CF Hybrid Expansion – Q3 review 1 2 – 2026-10-28.pdf",
            MinutesNames.PdfFile("CF/Hybrid Expansion", "Q3 review: 1*2?", Oct28));
    }
}

public class MiniMarkdownTests
{
    [Fact]
    public void Blocks()
    {
        var b = MiniMarkdown.Parse("# Progress\nTrial ran\non Monday.\n\n- first\n* second\n1. one\n2) two\n\nEnd");
        Assert.Equal(new[] { MdKind.Heading, MdKind.Paragraph, MdKind.Bullet, MdKind.Bullet, MdKind.Numbered, MdKind.Numbered, MdKind.Paragraph },
            b.Select(x => x.Kind));
        Assert.Equal("Trial ran on Monday.", MiniMarkdown.PlainSpans(b[1].Spans));   // lines of a paragraph join
        Assert.Equal(2, b[5].Level);
        Assert.Empty(MiniMarkdown.Parse("  \n\n"));
    }

    [Fact]
    public void Bold_and_italic()
    {
        var s = MiniMarkdown.Inline("Use **new rollers** and *check* _tension_ now");
        Assert.Contains(s, x => x.Text == "new rollers" && x.Bold);
        Assert.Contains(s, x => x.Text == "check" && x.Italic);
        Assert.Contains(s, x => x.Text == "tension" && x.Italic);
        Assert.Equal("Use new rollers and check tension now", MiniMarkdown.PlainSpans(s));
    }

    [Fact]
    public void Underscores_inside_words_and_lone_stars_stay_as_typed()
    {
        Assert.Equal("see file_name_v2 and 3 * 4", MiniMarkdown.PlainSpans(MiniMarkdown.Inline("see file_name_v2 and 3 * 4")));
        Assert.All(MiniMarkdown.Inline("see file_name_v2"), x => Assert.False(x.Italic));
    }

    [Fact]
    public void Html_is_escaped()
    {
        Assert.Equal("a &lt;b&gt; <b>c &amp; d</b>", MiniMarkdown.HtmlSpans(MiniMarkdown.Inline("a <b> **c & d**")));
    }
}

public class MinutesTextTests
{
    static MinutesData Sample(bool issued) => new(
        "Mini Coating Line", "Weekly <review>", new DateTime(2026, 10, 28, 14, 0, 0), "PD office",
        issued, issued ? 1 : 0, issued ? new DateTime(2026, 10, 28) : null, issued ? "Anthony Thompson" : null,
        new List<MinutesPerson> { new("Anthony Thompson", null), new("Sam Supplier", null) },
        new List<MinutesPerson> { new("Jo Bloggs", null) },
        "# Progress\n- Trial **passed**",
        new List<string> { "Go to phase 2" },
        new List<MinutesAction>
        {
            new("Order rollers", "Jo Bloggs", "30/10/2026", "To do", true),
            new("Send drawings", "Sam Supplier", "06/11/2026", "Done", false)
        },
        "http://192.168.3.240:8080/#meetings/5");

    [Fact]
    public void Draft_output_carries_the_banner_and_issued_output_does_not()
    {
        Assert.Contains("DRAFT", MinutesText.Html(Sample(false)));
        Assert.Contains("DRAFT", MinutesText.Text(Sample(false)));
        Assert.DoesNotContain("DRAFT", MinutesText.Html(Sample(true)));
        Assert.Contains("Revision 1", MinutesText.Html(Sample(true)));
    }

    [Fact]
    public void Html_is_email_safe_and_has_every_section()
    {
        var html = MinutesText.Html(Sample(true));
        Assert.DoesNotContain("<style", html);
        Assert.DoesNotContain("class=", html);
        Assert.Contains("Calibri", html);
        Assert.Contains("Weekly &lt;review&gt;", html);
        foreach (var part in new[] { "Attended:", "Apologies:", "Minutes", "Decisions", "Actions", "Go to phase 2", "<b>passed</b>", "#meetings/5" })
            Assert.Contains(part, html);
        Assert.Contains("Jo Bloggs (chase manually)", html);
    }

    [Fact]
    public void Plain_text_actions_line_up_in_columns()
    {
        var lines = MinutesText.ActionsText(Sample(true)).Split('\n');
        Assert.Equal(4, lines.Length);   // header, rule, two rows
        var ownerCol = lines[0].IndexOf("Owner", StringComparison.Ordinal);
        Assert.Equal(ownerCol, lines[2].IndexOf("Jo Bloggs", StringComparison.Ordinal));
        Assert.Equal(ownerCol, lines[3].IndexOf("Sam Supplier", StringComparison.Ordinal));
        Assert.Equal("No actions.", MinutesText.ActionsText(Sample(true) with { Actions = new() }));
    }

    [Fact]
    public void Subject_and_date_text()
    {
        Assert.Equal("Minutes – Mini Coating Line – Weekly <review> – 28 Oct 2026", Sample(true).Subject);
        Assert.Equal("Wednesday 28 October 2026, 14:00", Sample(true).DateText);
    }
}

// Phase 3: which earlier actions a meeting reviews, and how they appear in the minutes
public class CarryForwardTests
{
    static readonly DateTime Mon = new(2026, 10, 26, 10, 0, 0), Wed = new(2026, 10, 28, 10, 0, 0), Fri = new(2026, 10, 30, 10, 0, 0);

    [Fact]
    public void Open_actions_from_earlier_meetings_only()
    {
        var actions = new[]
        {
            new CarryCandidate(1, 10, Mon, "ToDo", false),        // earlier, open: carried
            new CarryCandidate(2, 10, Mon, "Done", false),        // done: no
            new CarryCandidate(3, 10, Mon, "Cancelled", false),   // cancelled: no
            new CarryCandidate(4, 10, Mon, "Blocked", false),     // blocked is still open: carried
            new CarryCandidate(5, 20, Wed, "ToDo", false),        // this meeting's own action: no
            new CarryCandidate(6, 30, Fri, "ToDo", false),        // a later meeting: no
            new CarryCandidate(7, 11, Mon, "InProgress", true),   // earlier meeting still a draft: no
        };
        Assert.Equal(new[] { 1, 4 }, CarryForward.Select(actions, Wed, 20).Select(a => a.TaskId));
    }

    [Fact]
    public void Oldest_meeting_first_and_same_time_goes_by_which_was_set_up_first()
    {
        var actions = new[]
        {
            new CarryCandidate(9, 12, Wed, "ToDo", false),
            new CarryCandidate(8, 11, Mon, "ToDo", false),
            new CarryCandidate(7, 13, Wed, "ToDo", false),
        };
        // meeting 13 is at the same time as 12 but was set up after it, so 12 counts as earlier
        Assert.Equal(new[] { 8, 9 }, CarryForward.Select(actions, Wed, 13).Select(a => a.TaskId));
        Assert.True(CarryForward.IsEarlier(Wed, 12, Wed, 13));
        Assert.False(CarryForward.IsEarlier(Wed, 13, Wed, 12));
    }

    static MinutesData WithPrevious(bool issued) => new(
        "Mini Coating Line", "Week 44 review", Fri, null, issued, 0, issued ? Fri : null, null,
        new() { new("Anthony Thompson", null) }, new(), null, new(), new(), null,
        new() { new("Order rollers", "Jo Bloggs", "30/10/2026", "In progress", "Week 43 review (26/10/2026)", "Supplier confirmed delivery") });

    [Fact]
    public void Minutes_list_previous_actions_with_where_they_came_from()
    {
        var html = MinutesText.Html(WithPrevious(true));
        Assert.Contains("Previous actions (status when issued)", html);
        Assert.Contains("From Week 43 review (26/10/2026)", html);
        Assert.Contains("Latest: Supplier confirmed delivery", html);
        Assert.Contains("Previous actions (open now)", MinutesText.Html(WithPrevious(false)));

        var text = MinutesText.Text(WithPrevious(true));
        Assert.Contains("PREVIOUS ACTIONS (STATUS WHEN ISSUED)", text);
        Assert.Contains("Week 43 review (26/10/2026)", text);
    }

    [Fact]
    public void No_previous_section_when_there_are_none()
    {
        var none = WithPrevious(true) with { Previous = null };
        Assert.DoesNotContain("Previous actions", MinutesText.Html(none));
        Assert.DoesNotContain("PREVIOUS ACTIONS", MinutesText.Text(none));
    }
}
