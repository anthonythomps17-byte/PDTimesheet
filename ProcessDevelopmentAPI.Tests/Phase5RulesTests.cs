// Phase 5 rules: reading a dropped email, and who can give tasks to whom.

public class EmailTextTests
{
    [Theory]
    [InlineData("RE: FW: Roller quote", "Roller quote")]
    [InlineData("Fwd: re:  Coater   tension", "Coater tension")]
    [InlineData("AW: WG: Termin", "Termin")]
    [InlineData("RE[2]: Trial results", "Trial results")]
    [InlineData("Re: Fw: ", "")]
    [InlineData("Freight quote", "Freight quote")]          // "Fre..." isn't a prefix
    [InlineData("Return of rollers", "Return of rollers")]
    public void Subjects_lose_reply_and_forward_prefixes(string subject, string title) =>
        Assert.Equal(title, EmailText.CleanSubject(subject));

    [Fact]
    public void Html_bodies_become_readable_text()
    {
        var html = "<html><head><style>p{color:red}</style></head><body><p>Hi Anthony,</p><p>Rollers ship <b>Friday</b>&nbsp;&amp; invoice follows.</p>" +
                   "<ul><li>Two rollers</li><li>One bearing</li></ul><!-- tracking --><script>alert(1)</script><br><br><br><br>Thanks</body></html>";
        Assert.Equal("Hi Anthony,\nRollers ship Friday & invoice follows.\n- Two rollers\n- One bearing\n\nThanks", EmailText.HtmlToText(html));
    }

    [Fact]
    public void Notes_prefer_plain_text_and_are_cut_to_4000()
    {
        Assert.Equal("Plain wins", EmailText.Notes("  Plain wins \r\n", "<p>html</p>"));
        Assert.Equal("html", EmailText.Notes("", "<p>html</p>"));
        Assert.Null(EmailText.Notes(null, "<p> </p>"));
        var longText = new string('x', 5000);
        var cut = EmailText.Notes(longText, null)!;
        Assert.Equal(4000, cut.Length);
        Assert.EndsWith("…", cut);
    }

    [Fact]
    public void Sender_names_and_addresses()
    {
        Assert.Equal("Sam Supplier <sam@acme.com>", EmailText.From("Sam Supplier", "sam@acme.com"));
        Assert.Equal("sam@acme.com", EmailText.From("'sam@acme.com'", "sam@acme.com"));
        Assert.Equal("sam@acme.com", EmailText.From("", "sam@acme.com"));
        Assert.Equal("Sam", EmailText.From("Sam", null));
        Assert.Null(EmailText.From(" ", ""));
    }

    [Theory]
    [InlineData("quote.pdf", "quote.pdf")]
    [InlineData(@"..\..\windows\win.ini", "win.ini")]          // never a path
    [InlineData("../../etc/passwd", "passwd")]
    [InlineData("a<b>:c?.txt", "a_b__c_.txt")]
    [InlineData("...", "attachment")]
    [InlineData("", "attachment")]
    public void File_names_are_safe(string name, string safe) =>
        Assert.Equal(safe, EmailText.SafeFileName(name, "attachment"));

    [Fact]
    public void Long_file_names_keep_their_extension()
    {
        var safe = EmailText.SafeFileName(new string('a', 300) + ".pdf", "x");
        Assert.Equal(120, safe.Length);
        Assert.EndsWith(".pdf", safe);
    }

    [Fact]
    public void Two_attachments_with_one_name_both_survive()
    {
        var taken = new List<string> { "pending.json" };
        Assert.Equal("quote.pdf", EmailText.Unique("quote.pdf", taken));
        Assert.Equal("quote (2).pdf", EmailText.Unique("quote.pdf", taken));
        Assert.Equal("Quote (3).pdf", EmailText.Unique("Quote.pdf", taken));   // clashes ignore case
        Assert.Equal("pending (2).json", EmailText.Unique("pending.json", taken));
    }

    [Theory]
    [InlineData("mail.msg", true)]
    [InlineData("MAIL.EML", true)]
    [InlineData("mail.msg.exe", false)]
    [InlineData("report.pdf", false)]
    [InlineData(null, false)]
    public void Only_msg_and_eml_are_emails(string? name, bool ok) => Assert.Equal(ok, EmailText.IsEmailFile(name));
}

public class AssignmentRulesTests
{
    [Fact]
    public void Managers_assign_anyone_others_only_themselves()
    {
        Assert.Null(AssignmentRules.CheckAssigner(1, manager: true, assigneeId: 2));
        Assert.Null(AssignmentRules.CheckAssigner(3, manager: false, assigneeId: 3));
        Assert.Equal("Only managers can give tasks to other people.", AssignmentRules.CheckAssigner(3, manager: false, assigneeId: 2));
    }

    [Theory]
    [InlineData(2, 1, null, "ToDo", true)]          // given by someone else, not answered
    [InlineData(2, 1, true, "ToDo", false)]         // accepted
    [InlineData(2, 1, false, "ToDo", false)]        // pushed back: answered
    [InlineData(2, 2, null, "ToDo", false)]         // gave it to themselves
    [InlineData(2, null, null, "ToDo", false)]      // their own task
    [InlineData(2, 1, null, "Done", false)]         // closed: nothing to answer
    [InlineData(null, 1, null, "ToDo", false)]      // owned outside PD
    public void Waiting_for_an_answer(int? assignee, int? assignedBy, bool? accepted, string status, bool waiting) =>
        Assert.Equal(waiting, AssignmentRules.AwaitingAnswer(assignee, assignedBy, accepted, status));

    [Fact]
    public void Pushed_back_comes_first_then_unanswered_then_accepted()
    {
        var order = new bool?[] { true, null, false }.OrderBy(AssignmentRules.Order).ToArray();
        Assert.Equal(new bool?[] { false, null, true }, order);
    }
}
