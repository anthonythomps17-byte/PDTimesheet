using System.Globalization;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

// ============================================================
// MEETINGS — the rules and text output with no database behind them: what stops a meeting
// being issued, file names and email subjects, the small markdown the minutes are written in,
// and the email-safe HTML / plain text of the minutes. ProcessDevelopmentAPI.Tests compiles
// this file on its own, so it stays free of EF and ASP.NET.
// ============================================================

public static class MeetingCodes
{
    public const string Draft = "Draft", Issued = "Issued";
    public const string Attended = "Attended", Apologies = "Apologies";
}

public record IssueAction(string Text, bool HasOwner);

public static class IssueCheck
{
    // Empty when the meeting can be issued. A due date is optional: an undated action sits
    // under "No date" on its owner's My Day.
    public static List<string> Problems(int attendeeCount, IEnumerable<IssueAction> actions)
    {
        var problems = new List<string>();
        if (attendeeCount == 0) problems.Add("Add at least one attendee.");
        foreach (var a in actions)
        {
            var name = a.Text.Length > 60 ? a.Text[..57] + "…" : a.Text;
            if (!a.HasOwner) problems.Add($"\"{name}\" needs an owner.");
        }
        return problems;
    }
}

// ── Carry-forward ────────────────────────────────────────────────────────────
// A meeting on a project reviews every open action from that project's earlier meetings.

public record CarryCandidate(int TaskId, int MeetingId, DateTime MeetingDate, string Status, bool IsDraft);

public static class CarryForward
{
    // Earlier = an earlier date and time; two meetings at the same moment go by which was set up first
    public static bool IsEarlier(DateTime date, int id, DateTime thanDate, int thanId) =>
        date < thanDate || (date == thanDate && id < thanId);

    // Open, published actions from earlier meetings, oldest meeting first
    public static List<CarryCandidate> Select(IEnumerable<CarryCandidate> projectActions, DateTime meetingDate, int meetingId) =>
        projectActions
            .Where(a => a.MeetingId != meetingId
                     && IsEarlier(a.MeetingDate, a.MeetingId, meetingDate, meetingId)
                     && !a.IsDraft
                     && TaskCodes.IsOpen(a.Status))
            .OrderBy(a => a.MeetingDate).ThenBy(a => a.MeetingId).ThenBy(a => a.TaskId)
            .ToList();
}

public static class MinutesNames
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    static string Lead(string? project, string title) =>
        string.IsNullOrWhiteSpace(project) ? $"Minutes – {title.Trim()}" : $"Minutes – {project.Trim()} – {title.Trim()}";

    // Minutes – {Project} – {Title} – 28 Oct 2026
    public static string Subject(string? project, string title, DateTime date) =>
        $"{Lead(project, title)} – {date.ToString("dd MMM yyyy", Uk)}";

    // Minutes – {Project} – {Title} – 2026-10-28.pdf, with anything Windows won't allow in a name taken out
    public static string PdfFile(string? project, string title, DateTime date) =>
        SafeFileName($"{Lead(project, title)} – {date:yyyy-MM-dd}") + ".pdf";

    public static string SafeFileName(string name)
    {
        var bad = Path.GetInvalidFileNameChars().Concat(new[] { '/', '\\', ':', '*', '?', '"', '<', '>', '|' }).ToHashSet();
        var clean = new string(name.Select(c => bad.Contains(c) ? ' ' : c).ToArray());
        clean = Regex.Replace(clean, @"\s+", " ").Trim().TrimEnd('.');
        return clean.Length > 150 ? clean[..150].Trim() : clean;
    }
}

// ── Minutes markdown ────────────────────────────────────────────────────────
// Enough for minutes typed in a textarea: # headings, - or * bullets, 1. numbered items,
// **bold**, *italic* / _italic_, and blank lines between paragraphs.

public enum MdKind { Heading, Bullet, Numbered, Paragraph }
public record MdSpan(string Text, bool Bold, bool Italic);
public record MdBlock(MdKind Kind, int Level, List<MdSpan> Spans);

public static partial class MiniMarkdown
{
    [GeneratedRegex(@"^(#{1,3})\s+(.*)$")]          private static partial Regex HeadingLine();
    [GeneratedRegex(@"^\s*[-*•]\s+(.*)$")]          private static partial Regex BulletLine();
    [GeneratedRegex(@"^\s*(\d+)[.)]\s+(.*)$")]      private static partial Regex NumberLine();
    [GeneratedRegex(@"\*\*(.+?)\*\*|(?<![\w*])[*_](?![\s*_])(.+?)(?<![\s*_])[*_](?![\w*])")] private static partial Regex InlinePattern();

    public static List<MdBlock> Parse(string? text)
    {
        var blocks = new List<MdBlock>();
        var para = new List<string>();
        void Flush()
        {
            if (para.Count > 0) blocks.Add(new MdBlock(MdKind.Paragraph, 0, Inline(string.Join(" ", para))));
            para.Clear();
        }

        foreach (var raw in (text ?? "").Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.TrimEnd();
            Match m;
            if (line.Trim().Length == 0) { Flush(); continue; }
            if ((m = HeadingLine().Match(line)).Success)
            {
                Flush();
                blocks.Add(new MdBlock(MdKind.Heading, m.Groups[1].Length, Inline(m.Groups[2].Value.Trim())));
            }
            else if ((m = BulletLine().Match(line)).Success)
            {
                Flush();
                blocks.Add(new MdBlock(MdKind.Bullet, 0, Inline(m.Groups[1].Value.Trim())));
            }
            else if ((m = NumberLine().Match(line)).Success)
            {
                Flush();
                blocks.Add(new MdBlock(MdKind.Numbered, int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), Inline(m.Groups[2].Value.Trim())));
            }
            else para.Add(line.Trim());
        }
        Flush();
        return blocks;
    }

    public static List<MdSpan> Inline(string text)
    {
        var spans = new List<MdSpan>();
        var at = 0;
        foreach (Match m in InlinePattern().Matches(text))
        {
            if (m.Index > at) spans.Add(new MdSpan(text[at..m.Index], false, false));
            spans.Add(m.Groups[1].Success ? new MdSpan(m.Groups[1].Value, true, false) : new MdSpan(m.Groups[2].Value, false, true));
            at = m.Index + m.Length;
        }
        if (at < text.Length) spans.Add(new MdSpan(text[at..], false, false));
        return spans;
    }

    public static string PlainSpans(IEnumerable<MdSpan> spans) => string.Concat(spans.Select(s => s.Text));

    public static string HtmlSpans(IEnumerable<MdSpan> spans) => string.Concat(spans.Select(s =>
        s.Bold ? $"<b>{WebUtility.HtmlEncode(s.Text)}</b>"
        : s.Italic ? $"<i>{WebUtility.HtmlEncode(s.Text)}</i>"
        : WebUtility.HtmlEncode(s.Text)));
}

// ── The minutes as data, and as email HTML / plain text ──────────────────────

public record MinutesPerson(string Name, string? Note);   // Note: e.g. company for someone outside PD
public record MinutesAction(string Text, string Owner, string? Due, string Status, bool ChaseManually);

// An earlier meeting's action: as it stood at issue time once issued, as it is now on a draft
public record MinutesCarried(string Text, string Owner, string? Due, string Status, string FromMeeting, string? LatestComment);

public record MinutesData(
    string? ProjectName, string Title, DateTime MeetingDate, string? Location,
    bool Issued, int Revision, DateTime? IssuedAt, string? IssuedBy,
    List<MinutesPerson> Attended, List<MinutesPerson> Apologies,
    string? Minutes, List<string> Decisions, List<MinutesAction> Actions,
    string? AppLink, List<MinutesCarried>? Previous = null, string? Background = null)
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");
    public List<MinutesCarried> PreviousActions => Previous ?? new List<MinutesCarried>();
    public string PreviousHeading => Issued ? "Previous actions (status when issued)" : "Previous actions (open now)";
    public string Subject => MinutesNames.Subject(ProjectName, Title, MeetingDate);
    public string DateText => MeetingDate.TimeOfDay == TimeSpan.Zero
        ? MeetingDate.ToString("dddd d MMMM yyyy", Uk)
        : MeetingDate.ToString("dddd d MMMM yyyy, HH:mm", Uk);
    public string RevisionText => Issued
        ? $"Issued {IssuedAt?.ToString("dd/MM/yyyy", Uk)}{(IssuedBy != null ? $" by {IssuedBy}" : "")}{(Revision > 0 ? $" · Revision {Revision}" : "")}"
        : "DRAFT – not yet issued";
}

public static class MinutesText
{
    public const string BackgroundHeading = "Background / research";
    public const string BackgroundNote = "Context gathered for the meeting. Not part of the minutes: nothing here was said or decided at the meeting.";
    // Inline styles only (Outlook ignores <style> blocks in pasted content), simple tables, Calibri/Arial.
    const string Font = "font-family:Calibri,Arial,sans-serif;";
    const string Ink = "color:#1e293b;";
    const string Th = "style=\"" + Font + "font-size:10pt;font-weight:bold;color:#ffffff;background:#1e3a5f;text-align:left;padding:5px 8px;border:1px solid #1e3a5f;\"";
    const string Td = "style=\"" + Font + "font-size:10pt;color:#1e293b;padding:5px 8px;border:1px solid #cbd5e1;vertical-align:top;\"";
    const string H2 = "style=\"" + Font + "font-size:12pt;font-weight:bold;color:#1e3a5f;margin:14px 0 4px 0;\"";
    const string P = "style=\"" + Font + "font-size:11pt;" + Ink + "margin:0 0 6px 0;\"";

    static string E(string? s) => WebUtility.HtmlEncode(s ?? "");

    static string People(List<MinutesPerson> people) =>
        people.Count == 0 ? "None" : string.Join(", ", people.Select(p => p.Note == null ? p.Name : $"{p.Name} ({p.Note})"));

    static string Owner(MinutesAction a) => a.ChaseManually ? $"{a.Owner} (chase manually)" : a.Owner;

    public static string ActionsHtml(MinutesData m)
    {
        if (m.Actions.Count == 0) return $"<p {P}>No actions.</p>";
        var sb = new StringBuilder();
        sb.Append("<table cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;width:100%;max-width:760px;\">");
        sb.Append($"<tr><th {Th}>#</th><th {Th}>Action</th><th {Th}>Owner</th><th {Th}>Due</th><th {Th}>Status</th></tr>");
        var i = 0;
        foreach (var a in m.Actions)
            sb.Append($"<tr><td {Td}>{++i}</td><td {Td}>{E(a.Text)}</td><td {Td}>{E(Owner(a))}</td><td {Td}>{E(a.Due ?? "–")}</td><td {Td}>{E(a.Status)}</td></tr>");
        sb.Append("</table>");
        return sb.ToString();
    }

    // Earlier meetings' actions: where each came from and its latest comment sit under the text
    public static string PreviousHtml(MinutesData m)
    {
        var sb = new StringBuilder();
        sb.Append("<table cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;width:100%;max-width:760px;\">");
        sb.Append($"<tr><th {Th}>#</th><th {Th}>Action</th><th {Th}>Owner</th><th {Th}>Due</th><th {Th}>Status</th></tr>");
        var i = 0;
        foreach (var a in m.PreviousActions)
        {
            var sub = $"From {E(a.FromMeeting)}" + (a.LatestComment != null ? $" · Latest: {E(a.LatestComment)}" : "");
            sb.Append($"<tr><td {Td}>{++i}</td><td {Td}>{E(a.Text)}<br><span style=\"{Font}font-size:8.5pt;color:#64748b;\">{sub}</span></td>"
                    + $"<td {Td}>{E(a.Owner)}</td><td {Td}>{E(a.Due ?? "–")}</td><td {Td}>{E(a.Status)}</td></tr>");
        }
        sb.Append("</table>");
        return sb.ToString();
    }

    public static string PreviousText(MinutesData m) =>
        Table(new[] { "#", "Action", "Owner", "Due", "Status", "From" },
            m.PreviousActions.Select((a, i) => new[] { (i + 1).ToString(CultureInfo.InvariantCulture), a.Text, a.Owner, a.Due ?? "-", a.Status, a.FromMeeting }).ToList());

    public static string MinutesHtml(string? minutes)
    {
        var blocks = MiniMarkdown.Parse(minutes);
        if (blocks.Count == 0) return $"<p {P}><i>No minutes recorded.</i></p>";
        var sb = new StringBuilder();
        var list = "";   // "ul" / "ol" while a list is open
        foreach (var b in blocks)
        {
            var want = b.Kind == MdKind.Bullet ? "ul" : b.Kind == MdKind.Numbered ? "ol" : "";
            if (want != list)
            {
                if (list != "") sb.Append($"</{list}>");
                if (want != "") sb.Append($"<{want} style=\"{Font}font-size:11pt;{Ink}margin:0 0 6px 0;padding-left:22px;\">");
                list = want;
            }
            var html = MiniMarkdown.HtmlSpans(b.Spans);
            sb.Append(b.Kind switch
            {
                MdKind.Heading => $"<p style=\"{Font}font-size:{(b.Level == 1 ? "12pt" : "11pt")};font-weight:bold;color:#1e3a5f;margin:10px 0 4px 0;\">{html}</p>",
                MdKind.Paragraph => $"<p {P}>{html}</p>",
                _ => $"<li style=\"margin:0 0 3px 0;\">{html}</li>"
            });
        }
        if (list != "") sb.Append($"</{list}>");
        return sb.ToString();
    }

    public static string Html(MinutesData m)
    {
        var sb = new StringBuilder();
        sb.Append($"<div style=\"{Font}{Ink}font-size:11pt;\">");
        if (!m.Issued)
            sb.Append($"<p style=\"{Font}font-size:11pt;font-weight:bold;color:#b91c1c;background:#fee2e2;border:1px solid #fecaca;padding:6px 10px;margin:0 0 10px 0;\">DRAFT – these minutes have not been issued yet</p>");
        sb.Append($"<p style=\"{Font}font-size:16pt;font-weight:bold;color:#1e3a5f;margin:0 0 2px 0;\">{E(m.Title)}</p>");
        if (m.ProjectName != null) sb.Append($"<p style=\"{Font}font-size:11pt;font-weight:bold;color:#334155;margin:0 0 2px 0;\">{E(m.ProjectName)}</p>");
        sb.Append($"<p style=\"{Font}font-size:10pt;color:#64748b;margin:0 0 10px 0;\">{E(m.DateText)}{(m.Location != null ? $" · {E(m.Location)}" : "")} · {E(m.RevisionText)}</p>");

        sb.Append($"<p {P}><b>Attended:</b> {E(People(m.Attended))}</p>");
        sb.Append($"<p {P}><b>Apologies:</b> {E(People(m.Apologies))}</p>");

        sb.Append($"<p {H2}>Minutes</p>").Append(MinutesHtml(m.Minutes));

        sb.Append($"<p {H2}>Decisions</p>");
        if (m.Decisions.Count == 0) sb.Append($"<p {P}>None recorded.</p>");
        else
        {
            sb.Append($"<ol style=\"{Font}font-size:11pt;{Ink}margin:0 0 6px 0;padding-left:22px;\">");
            foreach (var d in m.Decisions) sb.Append($"<li style=\"margin:0 0 3px 0;\">{E(d)}</li>");
            sb.Append("</ol>");
        }

        sb.Append($"<p {H2}>Actions</p>").Append(ActionsHtml(m));

        if (m.PreviousActions.Count > 0)
            sb.Append($"<p {H2}>{E(m.PreviousHeading)}</p>").Append(PreviousHtml(m));

        if (!string.IsNullOrWhiteSpace(m.Background))
            sb.Append($"<p {H2}>{E(BackgroundHeading)}</p>")
              .Append($"<p style=\"{Font}font-size:9pt;font-style:italic;color:#64748b;margin:0 0 6px 0;\">{E(BackgroundNote)}</p>")
              .Append(MinutesHtml(m.Background));

        if (m.AppLink != null)
            sb.Append($"<p style=\"{Font}font-size:9pt;color:#64748b;margin:14px 0 0 0;\">Open this meeting in the PD platform: <a href=\"{E(m.AppLink)}\" style=\"color:#2563eb;\">{E(m.AppLink)}</a></p>");
        sb.Append("</div>");
        return sb.ToString();
    }

    // Columns padded to the widest cell; long text wraps onto its own line under the row
    public static string Table(string[] headers, List<string[]> rows, int maxCol = 48)
    {
        var widths = headers.Select((h, i) => Math.Min(maxCol, Math.Max(h.Length, rows.Count == 0 ? 0 : rows.Max(r => r[i].Length)))).ToArray();
        string Cell(string s, int w) => s.Length > w ? s[..(w - 1)] + "…" : s.PadRight(w);
        string Line(string[] cells) => string.Join("  ", cells.Select((c, i) => Cell(c, widths[i]))).TrimEnd();
        var sb = new StringBuilder();
        sb.AppendLine(Line(headers));
        sb.AppendLine(string.Join("  ", widths.Select(w => new string('-', w))));
        foreach (var r in rows) sb.AppendLine(Line(r));
        return sb.ToString().TrimEnd();
    }

    public static string ActionsText(MinutesData m) => m.Actions.Count == 0 ? "No actions." :
        Table(new[] { "#", "Action", "Owner", "Due", "Status" },
            m.Actions.Select((a, i) => new[] { (i + 1).ToString(CultureInfo.InvariantCulture), a.Text, Owner(a), a.Due ?? "-", a.Status }).ToList());

    // One markdown block as plain text
    static string BlockText(MdBlock b)
    {
        var t = MiniMarkdown.PlainSpans(b.Spans);
        return b.Kind switch
        {
            MdKind.Heading  => $"\n{t.ToUpperInvariant()}",
            MdKind.Bullet   => $"  - {t}",
            MdKind.Numbered => $"  {b.Level}. {t}",
            _               => t
        };
    }

    public static string Text(MinutesData m)
    {
        var sb = new StringBuilder();
        if (!m.Issued) sb.AppendLine("*** DRAFT - these minutes have not been issued yet ***").AppendLine();
        sb.AppendLine(m.Title);
        if (m.ProjectName != null) sb.AppendLine(m.ProjectName);
        sb.AppendLine($"{m.DateText}{(m.Location != null ? $" · {m.Location}" : "")} · {m.RevisionText}").AppendLine();
        sb.AppendLine($"Attended:  {People(m.Attended)}");
        sb.AppendLine($"Apologies: {People(m.Apologies)}").AppendLine();

        sb.AppendLine("MINUTES");
        var blocks = MiniMarkdown.Parse(m.Minutes);
        if (blocks.Count == 0) sb.AppendLine("No minutes recorded.");
        foreach (var b in blocks) sb.AppendLine(BlockText(b));
        sb.AppendLine().AppendLine("DECISIONS");
        if (m.Decisions.Count == 0) sb.AppendLine("None recorded.");
        for (var i = 0; i < m.Decisions.Count; i++) sb.AppendLine($"  {i + 1}. {m.Decisions[i]}");

        sb.AppendLine().AppendLine("ACTIONS").AppendLine(ActionsText(m));
        if (m.PreviousActions.Count > 0)
            sb.AppendLine().AppendLine(m.PreviousHeading.ToUpperInvariant()).AppendLine(PreviousText(m));
        if (!string.IsNullOrWhiteSpace(m.Background))
        {
            sb.AppendLine().AppendLine(BackgroundHeading.ToUpperInvariant()).AppendLine($"({BackgroundNote})");
            foreach (var b in MiniMarkdown.Parse(m.Background)) sb.AppendLine(BlockText(b));
        }
        if (m.AppLink != null) sb.AppendLine().AppendLine($"Open this meeting in the PD platform: {m.AppLink}");
        return sb.ToString().TrimEnd();
    }
}
