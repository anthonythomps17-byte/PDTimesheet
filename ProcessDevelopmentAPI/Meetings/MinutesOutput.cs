using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MimeKit;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

// ============================================================
// MEETING MINUTES OUTPUT — one MinutesData built from the database feeds the PDF, the copy /
// email HTML and text, and the Outlook .eml draft, so all of them say the same thing.
// ============================================================

public record MinutesRecipient(string Name, string? Email);

public static class MinutesOutput
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    // Meetings:AppUrl is the PD front end (index.html); a meeting opens at #meetings/{id}
    public static string AppLink(IConfiguration config, int meetingId)
    {
        var baseUrl = config["Meetings:AppUrl"] ?? "http://192.168.3.240:8080/";
        return $"{baseUrl.TrimEnd('/')}/#meetings/{meetingId}";
    }

    public static async Task<MinutesData> Load(AppDbContext db, FeatureService features, IConfiguration config, Meeting m)
    {
        var projectName = m.ProjectId == null ? null
            : await db.Projects.AsNoTracking().Where(p => p.ProjectId == m.ProjectId).Select(p => p.ProjectName).FirstOrDefaultAsync();
        var attendees = await db.MeetingAttendees.AsNoTracking().Where(a => a.MeetingId == m.Id)
            .OrderBy(a => a.SortOrder).ThenBy(a => a.Id).ToListAsync();
        var decisions = await db.MeetingDecisions.AsNoTracking().Where(d => d.MeetingId == m.Id)
            .OrderBy(d => d.SortOrder).ThenBy(d => d.Id).Select(d => d.Text).ToListAsync();
        var actions = await db.Tasks.AsNoTracking().Where(t => t.MeetingId == m.Id && t.Status != TaskCodes.Cancelled)
            .OrderBy(t => t.Id).ToListAsync();

        var userIds = attendees.Where(a => a.UserId != null).Select(a => a.UserId!.Value)
            .Concat(actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value))
            .Concat(actions.Where(t => t.WithUserId != null).Select(t => t.WithUserId!.Value))
            .Append(m.IssuedById ?? 0).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var withTasks = await features.UsersWithAsync(FeatureKeys.MyTasks, actions.Where(t => t.AssigneeId != null).Select(t => t.AssigneeId!.Value));

        MinutesPerson Person(MeetingAttendee a) =>
            new(a.UserId != null ? names.GetValueOrDefault(a.UserId.Value, "Unknown") : a.ExternalName ?? "", null);

        return new MinutesData(
            projectName, m.Title, m.MeetingDate, m.Location,
            m.Status == MeetingCodes.Issued, m.Revision, m.IssuedAt?.ToLocalTime(),
            m.IssuedById != null ? names.GetValueOrDefault(m.IssuedById.Value) : null,
            attendees.Where(a => a.Attendance == MeetingCodes.Attended).Select(Person).ToList(),
            attendees.Where(a => a.Attendance == MeetingCodes.Apologies).Select(Person).ToList(),
            m.Minutes, decisions,
            actions.Select(t => new MinutesAction(
                t.Title,
                CarryForwardData.WithOwner(
                    t.AssigneeId != null ? names.GetValueOrDefault(t.AssigneeId.Value, "Unknown") : t.ExternalOwnerName ?? "No owner",
                    t.Status, t.WithUserId != null ? names.GetValueOrDefault(t.WithUserId.Value) : t.WithName),
                t.DueDate?.ToString("dd/MM/yyyy", Uk),
                TaskCodes.StatusText(t.Status),
                t.AssigneeId != null && !withTasks.Contains(t.AssigneeId.Value))).ToList(),
            AppLink(config, m.Id),
            (await CarryForwardData.For(db, features, m)).Select(c => new MinutesCarried(
                c.Text, CarryForwardData.WithOwner(c.OwnerName, c.Status, c.WithName), c.DueDate?.ToString("dd/MM/yyyy", Uk), TaskCodes.StatusText(c.Status),
                $"{c.SourceMeetingTitle} ({c.SourceMeetingDate.ToString("dd/MM/yyyy", Uk)})", c.LatestComment)).ToList(),
            m.Background);
    }

    // Attendees (and apologies) with an email address: PD users' own, or the one typed for someone outside PD
    public static async Task<(List<MinutesRecipient> To, List<string> NoEmail)> Recipients(AppDbContext db, int meetingId)
    {
        var rows = await db.MeetingAttendees.AsNoTracking().Where(a => a.MeetingId == meetingId)
            .OrderBy(a => a.SortOrder).ThenBy(a => a.Id)
            .GroupJoin(db.Users, a => a.UserId, u => u.UserId, (a, us) => new { a, us })
            .SelectMany(x => x.us.DefaultIfEmpty(), (x, u) => new
            {
                Name = u != null ? u.FullName : x.a.ExternalName ?? "",
                Email = u != null ? u.Email : x.a.ExternalEmail
            })
            .ToListAsync();
        var to = rows.Where(r => !string.IsNullOrWhiteSpace(r.Email) && r.Email!.Contains('@'))
            .GroupBy(r => r.Email!.Trim().ToLowerInvariant()).Select(g => new MinutesRecipient(g.First().Name, g.First().Email!.Trim()))
            .ToList();
        var noEmail = rows.Where(r => string.IsNullOrWhiteSpace(r.Email) || !r.Email!.Contains('@')).Select(r => r.Name).ToList();
        return (to, noEmail);
    }

    // ── PDF (A4 portrait, the PD report look: navy title, grey sub-line, navy table heads) ──

    const string Navy = "#1e3a5f", Ink = "#1e293b", Grey = "#64748b", Line = "#e2e8f0", Alt = "#f8fafc", Red = "#b91c1c", RedBg = "#fee2e2";

    public static byte[] Pdf(MinutesData d) => Document.Create(doc =>
    {
        doc.Page(page =>
        {
            page.Size(PageSizes.A4);
            page.Margin(32);
            page.DefaultTextStyle(x => x.FontSize(10).FontColor(Ink));

            page.Header().Column(col =>
            {
                if (!d.Issued)
                    col.Item().PaddingBottom(6).Background(RedBg).Padding(5)
                        .Text("DRAFT – these minutes have not been issued yet").Bold().FontColor(Red);
                col.Item().Text(d.Title).FontSize(17).Bold().FontColor(Navy);
                if (d.ProjectName != null) col.Item().Text(d.ProjectName).FontSize(11).SemiBold().FontColor("#334155");
                col.Item().Text($"{d.DateText}{(d.Location != null ? $"  ·  {d.Location}" : "")}  ·  {d.RevisionText}")
                    .FontSize(9).FontColor(Grey);
                col.Item().PaddingTop(6).LineHorizontal(1).LineColor(Line);
            });

            page.Content().PaddingTop(10).Column(col =>
            {
                col.Spacing(4);
                void Heading(string text) => col.Item().PaddingTop(10).Text(text).FontSize(12).Bold().FontColor(Navy);
                string People(List<MinutesPerson> p) => p.Count == 0 ? "None" : string.Join(", ", p.Select(x => x.Name));

                col.Item().Text(t => { t.Span("Attended: ").Bold(); t.Span(People(d.Attended)); });
                col.Item().Text(t => { t.Span("Apologies: ").Bold(); t.Span(People(d.Apologies)); });

                void Markdown(string? md, string empty)
                {
                    var blocks = MiniMarkdown.Parse(md);
                    if (blocks.Count == 0) col.Item().Text(empty).Italic().FontColor(Grey);
                    foreach (var b in blocks)
                    {
                        void Spans(TextDescriptor t)
                        {
                            foreach (var s in b.Spans)
                            {
                                var span = t.Span(s.Text);
                                if (s.Bold || b.Kind == MdKind.Heading) span.Bold();
                                if (s.Italic) span.Italic();
                            }
                        }
                        switch (b.Kind)
                        {
                            case MdKind.Heading:
                                col.Item().PaddingTop(4).DefaultTextStyle(x => x.FontSize(b.Level == 1 ? 11 : 10.5f).FontColor(Navy)).Text(Spans);
                                break;
                            case MdKind.Bullet:
                            case MdKind.Numbered:
                                col.Item().PaddingLeft(8).Row(row =>
                                {
                                    row.ConstantItem(16).Text(b.Kind == MdKind.Bullet ? "•" : $"{b.Level}.");
                                    row.RelativeItem().Text(Spans);
                                });
                                break;
                            default:
                                col.Item().Text(Spans);
                                break;
                        }
                    }
                }

                Heading("Minutes");
                Markdown(d.Minutes, "No minutes recorded.");

                Heading("Decisions");
                if (d.Decisions.Count == 0) col.Item().Text("None recorded.").FontColor(Grey);
                for (var i = 0; i < d.Decisions.Count; i++)
                {
                    var n = i + 1; var text = d.Decisions[i];
                    col.Item().PaddingLeft(8).Row(row => { row.ConstantItem(16).Text($"{n}."); row.RelativeItem().Text(text); });
                }

                Heading("Actions");
                if (d.Actions.Count == 0) col.Item().Text("No actions.").FontColor(Grey);
                else col.Item().Table(table =>
                {
                    table.ColumnsDefinition(c => { c.ConstantColumn(22); c.RelativeColumn(5); c.RelativeColumn(2.4f); c.RelativeColumn(1.4f); c.RelativeColumn(1.4f); });
                    table.Header(h =>
                    {
                        foreach (var head in new[] { "#", "Action", "Owner", "Due", "Status" })
                            h.Cell().Background(Navy).Padding(4).Text(head).FontSize(9).Bold().FontColor("#ffffff");
                    });
                    var i = 0;
                    foreach (var a in d.Actions)
                    {
                        var bg = i++ % 2 == 1 ? Alt : "#ffffff";
                        IContainer Cell() => table.Cell().Background(bg).BorderBottom(0.5f).BorderColor(Line).Padding(4);
                        Cell().Text(i.ToString(CultureInfo.InvariantCulture)).FontSize(9);
                        Cell().Text(a.Text).FontSize(9);
                        Cell().Text(t =>
                        {
                            t.Span(a.Owner).FontSize(9);
                            if (a.ChaseManually) t.Span("\nchase manually").FontSize(7.5f).FontColor(Grey);
                        });
                        Cell().Text(a.Due ?? "–").FontSize(9);
                        Cell().Text(a.Status).FontSize(9);
                    }
                });

                if (d.PreviousActions.Count > 0)
                {
                    Heading(d.PreviousHeading);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c => { c.ConstantColumn(22); c.RelativeColumn(5); c.RelativeColumn(2.4f); c.RelativeColumn(1.4f); c.RelativeColumn(1.4f); });
                        table.Header(h =>
                        {
                            foreach (var head in new[] { "#", "Action", "Owner", "Due", "Status" })
                                h.Cell().Background(Navy).Padding(4).Text(head).FontSize(9).Bold().FontColor("#ffffff");
                        });
                        var i = 0;
                        foreach (var a in d.PreviousActions)
                        {
                            var bg = i++ % 2 == 1 ? Alt : "#ffffff";
                            IContainer Cell() => table.Cell().Background(bg).BorderBottom(0.5f).BorderColor(Line).Padding(4);
                            Cell().Text(i.ToString(CultureInfo.InvariantCulture)).FontSize(9);
                            Cell().Text(t =>
                            {
                                t.Span(a.Text).FontSize(9);
                                t.Span($"\nFrom {a.FromMeeting}").FontSize(7.5f).FontColor(Grey);
                                if (a.LatestComment != null) t.Span($"\nLatest: {a.LatestComment}").FontSize(7.5f).FontColor(Grey);
                            });
                            Cell().Text(a.Owner).FontSize(9);
                            Cell().Text(a.Due ?? "–").FontSize(9);
                            Cell().Text(a.Status).FontSize(9);
                        }
                    });
                }

                // Research and context: its own section after the minutes, never part of them
                if (!string.IsNullOrWhiteSpace(d.Background))
                {
                    Heading(MinutesText.BackgroundHeading);
                    col.Item().Text(MinutesText.BackgroundNote).FontSize(8.5f).Italic().FontColor(Grey);
                    Markdown(d.Background, "");
                }
            });

            page.Footer().Row(row =>
            {
                row.RelativeItem().Text(d.RevisionText).FontSize(7).FontColor(Grey);
                row.RelativeItem().AlignRight().Text(t =>
                {
                    t.Span("Page ").FontSize(7).FontColor(Grey);
                    t.CurrentPageNumber().FontSize(7).FontColor(Grey);
                    t.Span(" / ").FontSize(7).FontColor(Grey);
                    t.TotalPages().FontSize(7).FontColor(Grey);
                });
            });
        });
    }).GeneratePdf();

    // ── Saving the issued PDF ───────────────────────────────────────────────
    // Into the project folder when that's a path PC5 can write to (a drive or \\server share).
    // Project folders here are SharePoint links, which PC5 can't write to, so those go under
    // Meetings:MinutesFolder\{Project}\ for someone to upload.
    public static (string? Path, string? Error) SavePdf(IConfiguration config, string? projectName, string? projectFolder, string fileName, byte[] pdf)
    {
        try
        {
            string folder;
            if (!string.IsNullOrWhiteSpace(projectFolder) && !projectFolder.Contains("://") && Path.IsPathRooted(projectFolder) && Directory.Exists(projectFolder))
                folder = projectFolder;
            else
            {
                var root = config["Meetings:MinutesFolder"] ?? @"C:\PDData\Minutes";
                folder = Path.Combine(root, MinutesNames.SafeFileName(projectName ?? "General meetings"));
            }
            Directory.CreateDirectory(folder);
            var path = Path.Combine(folder, fileName);
            File.WriteAllBytes(path, pdf);
            return (path, null);
        }
        catch (Exception ex)
        {
            return (null, ex.Message);
        }
    }

    // ── Outlook draft ───────────────────────────────────────────────────────
    // X-Unsent: 1 makes classic Outlook open the .eml as an editable draft. No From: Outlook
    // fills in the user's own account.
    public static byte[] Eml(MinutesData d, List<MinutesRecipient> to, byte[] pdf, string pdfName)
    {
        var msg = new MimeMessage();
        msg.Headers.Remove(HeaderId.From);   // an empty From: line, otherwise
        msg.Headers.Add("X-Unsent", "1");
        foreach (var r in to) msg.To.Add(new MailboxAddress(r.Name, r.Email));
        msg.Subject = d.Subject;
        var body = new BodyBuilder
        {
            HtmlBody = $"<html><body>{MinutesText.Html(d)}</body></html>",
            TextBody = MinutesText.Text(d)
        };
        body.Attachments.Add(pdfName, pdf, new ContentType("application", "pdf"));
        msg.Body = body.ToMessageBody();
        using var ms = new MemoryStream();
        msg.WriteTo(ms);
        return ms.ToArray();
    }
}
