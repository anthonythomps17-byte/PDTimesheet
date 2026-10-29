using System.Text.Json;
using System.Text.RegularExpressions;
using MimeKit;
using OutlookStorage = MsgReader.Outlook.Storage;

// ============================================================
// EMAIL CAPTURE (Phase 5, EmailCapture flag) — an Outlook email dropped on My Day becomes a
// task. Reading the file only fills in a card: the email and its attachments wait in a pending
// folder until the person saves the card, then move to {AttachmentsFolder}\{taskId}\.
// Pending folders older than a day are cleared on the next drop.
// ============================================================

public record EmailAttachment(string Name, byte[] Data);
public record ParsedEmail(string Subject, string? From, DateTime? Date, string? Notes, List<EmailAttachment> Attachments);

// What's kept beside a pending email until its card is saved
public record PendingEmail(int UserId, string Title, string? From, DateTime? Date, string? Notes, string OriginalFile, List<string> Attachments);

public static class EmailCapture
{
    const string PendingDir = "_pending";
    static readonly Regex TokenShape = new("^[0-9a-f]{32}$");

    public static string Root(IConfiguration config) =>
        config["Tasks:AttachmentsFolder"] is { Length: > 0 } f ? f : @"C:\PDData\TaskAttachments";

    public static string TaskFolder(IConfiguration config, int taskId) => Path.Combine(Root(config), taskId.ToString());

    static string? PendingFolder(IConfiguration config, string token) =>
        TokenShape.IsMatch(token) ? Path.Combine(Root(config), PendingDir, token) : null;

    // ── Reading ──────────────────────────────────────────────────────────────

    public static ParsedEmail Parse(byte[] data, string fileName) =>
        Path.GetExtension(fileName).Equals(".msg", StringComparison.OrdinalIgnoreCase) ? ParseMsg(data) : ParseEml(data);

    static DateTime? Local(object? when) => when switch
    {
        DateTimeOffset o => o.LocalDateTime,
        DateTime d => d.Kind == DateTimeKind.Utc ? d.ToLocalTime() : d,
        _ => null
    };

    static ParsedEmail ParseMsg(byte[] data)
    {
        using var stream = new MemoryStream(data);
        using var msg = new OutlookStorage.Message(stream, FileAccess.Read, false);
        var files = new List<EmailAttachment>();
        foreach (var a in msg.Attachments)
        {
            if (a is OutlookStorage.Attachment att && !att.Hidden && att.Data is { Length: > 0 })
            {
                if (att.IsInline && IsImage(att.FileName)) continue;   // signature logos and the like
                files.Add(new EmailAttachment(att.FileName ?? "attachment", att.Data));
            }
            else if (a is OutlookStorage.Message inner)
            {
                using var ms = new MemoryStream();
                inner.Save(ms);
                files.Add(new EmailAttachment($"{(string.IsNullOrWhiteSpace(inner.Subject) ? "email" : inner.Subject)}.msg", ms.ToArray()));
            }
        }
        return new ParsedEmail(
            msg.Subject ?? "",
            EmailText.From(msg.Sender?.DisplayName, msg.Sender?.Email),
            Local(msg.ReceivedOn) ?? Local(msg.SentOn),
            EmailText.Notes(msg.BodyText, msg.BodyHtml),
            files);
    }

    static ParsedEmail ParseEml(byte[] data)
    {
        using var stream = new MemoryStream(data);
        var msg = MimeMessage.Load(stream);
        var files = new List<EmailAttachment>();
        foreach (var a in msg.Attachments)
        {
            using var ms = new MemoryStream();
            if (a is MessagePart mp)
            {
                mp.Message.WriteTo(ms);
                files.Add(new EmailAttachment($"{(string.IsNullOrWhiteSpace(mp.Message.Subject) ? "email" : mp.Message.Subject)}.eml", ms.ToArray()));
            }
            else if (a is MimePart part)
            {
                part.Content?.DecodeTo(ms);
                files.Add(new EmailAttachment(part.FileName ?? "attachment", ms.ToArray()));
            }
        }
        var from = msg.From.Mailboxes.FirstOrDefault();
        return new ParsedEmail(
            msg.Subject ?? "",
            EmailText.From(from?.Name, from?.Address),
            msg.Date == DateTimeOffset.MinValue ? null : msg.Date.LocalDateTime,
            EmailText.Notes(msg.TextBody, msg.HtmlBody),
            files);
    }

    static bool IsImage(string? name) =>
        Path.GetExtension(name ?? "").ToLowerInvariant() is ".png" or ".jpg" or ".jpeg" or ".gif" or ".bmp";

    // ── Pending → task ───────────────────────────────────────────────────────

    // Keeps the email and its attachments until the card is saved; returns the token and what was kept
    public static (string Token, PendingEmail Pending) Hold(IConfiguration config, int userId, byte[] original, string originalName, ParsedEmail email)
    {
        ClearOld(config);
        var token = Guid.NewGuid().ToString("N");
        var dir = PendingFolder(config, token)!;
        Directory.CreateDirectory(dir);

        var taken = new List<string> { "pending.json" };
        var originalFile = EmailText.Unique(EmailText.SafeFileName(originalName, "email" + Path.GetExtension(originalName)), taken);
        File.WriteAllBytes(Path.Combine(dir, originalFile), original);
        var names = new List<string>();
        foreach (var a in email.Attachments)
        {
            var name = EmailText.Unique(EmailText.SafeFileName(a.Name, "attachment"), taken);
            File.WriteAllBytes(Path.Combine(dir, name), a.Data);
            names.Add(name);
        }

        var title = EmailText.CleanSubject(email.Subject);
        if (title.Length == 0) title = $"Email from {email.From ?? "unknown sender"}";
        if (title.Length > 200) title = title[..200];
        var pending = new PendingEmail(userId, title, email.From, email.Date, email.Notes, originalFile, names);
        File.WriteAllText(Path.Combine(dir, "pending.json"), JsonSerializer.Serialize(pending));
        return (token, pending);
    }

    public static PendingEmail? Read(IConfiguration config, string token, int userId)
    {
        var dir = PendingFolder(config, token);
        var file = dir == null ? null : Path.Combine(dir, "pending.json");
        if (file == null || !File.Exists(file)) return null;
        var pending = JsonSerializer.Deserialize<PendingEmail>(File.ReadAllText(file));
        return pending?.UserId == userId ? pending : null;
    }

    // The saved task takes the files; returns the path to the original email for Tasks.SourceFile
    public static string Attach(IConfiguration config, string token, int taskId, PendingEmail pending)
    {
        var from = PendingFolder(config, token)!;
        var to = TaskFolder(config, taskId);
        File.Delete(Path.Combine(from, "pending.json"));
        if (Directory.Exists(to))
        {
            foreach (var f in Directory.GetFiles(from)) File.Move(f, Path.Combine(to, Path.GetFileName(f)), overwrite: true);
            Directory.Delete(from, true);
        }
        else
        {
            Directory.CreateDirectory(Path.GetDirectoryName(to)!);
            Directory.Move(from, to);
        }
        return Path.Combine(to, pending.OriginalFile);
    }

    public static void Discard(IConfiguration config, string token)
    {
        var dir = PendingFolder(config, token);
        if (dir != null && Directory.Exists(dir)) Directory.Delete(dir, true);
    }

    static void ClearOld(IConfiguration config)
    {
        var root = Path.Combine(Root(config), PendingDir);
        if (!Directory.Exists(root)) return;
        foreach (var dir in Directory.GetDirectories(root).Where(d => Directory.GetCreationTimeUtc(d) < DateTime.UtcNow.AddDays(-1)))
        {
            try { Directory.Delete(dir, true); } catch (IOException) { /* in use: next time */ }
        }
    }

    // ── Files on a task ──────────────────────────────────────────────────────

    public static List<(string Name, long Size, bool Original)> Files(IConfiguration config, TaskItem task)
    {
        var dir = TaskFolder(config, task.Id);
        if (!Directory.Exists(dir)) return new();
        var original = task.SourceFile == null ? null : Path.GetFileName(task.SourceFile);
        return Directory.GetFiles(dir).Select(f => new FileInfo(f))
            .OrderBy(f => f.Name == original ? 0 : 1).ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
            .Select(f => (f.Name, f.Length, f.Name == original)).ToList();
    }

    // Only a file that's really in the task's folder: never a path someone typed
    public static string? FilePath(IConfiguration config, int taskId, string name)
    {
        var dir = TaskFolder(config, taskId);
        if (!Directory.Exists(dir)) return null;
        return Directory.GetFiles(dir).FirstOrDefault(f => Path.GetFileName(f).Equals(name, StringComparison.OrdinalIgnoreCase));
    }
}
