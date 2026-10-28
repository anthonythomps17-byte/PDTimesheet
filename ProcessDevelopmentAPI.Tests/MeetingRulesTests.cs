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
