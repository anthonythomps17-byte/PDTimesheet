using System.Globalization;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// PROJECT NOTES — the project's Notes tab (see add_estimates_and_project_notes.sql). Research and
// context, kept apart from meeting minutes so it's never mistaken for what a meeting said or
// decided. Claude adds notes with pd_add_project_note (Source = Research or Mcp). A note linked to
// a meeting also shows under that meeting's Background section.
// ============================================================

public class ProjectNote
{
    public int      Id          { get; set; }
    public int      ProjectId   { get; set; }
    public int?     MeetingId   { get; set; }
    public string   Title       { get; set; } = "";
    public string?  Body        { get; set; }   // markdown
    public string?  Links       { get; set; }   // one URL per line
    public string   Source      { get; set; } = NoteCodes.Manual;
    public int      CreatedById { get; set; }
    public DateTime CreatedAt   { get; set; } = DateTime.UtcNow;

    public static void Configure(ModelBuilder mb) => mb.Entity<ProjectNote>(e =>
    {
        e.ToTable("ProjectNotes", "projects");
        e.HasKey(x => x.Id);
        e.Property(x => x.Title).HasMaxLength(200).IsRequired();
        e.Property(x => x.Source).HasMaxLength(20).IsRequired();
        e.HasIndex(x => new { x.ProjectId, x.CreatedAt });
        e.HasIndex(x => x.MeetingId);
    });
}

public static class NoteCodes
{
    public const string Manual = "Manual", Research = "Research", Mcp = "Mcp";
    public const int MaxBody = 50000, MaxLinks = 30;

    // http(s) links only, one per line, no repeats
    public static List<string> CleanLinks(IEnumerable<string>? links) =>
        (links ?? Enumerable.Empty<string>())
            .SelectMany(l => (l ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            .Where(l => Uri.TryCreate(l, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps))
            .Select(l => l.Length > 1000 ? l[..1000] : l)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(MaxLinks)
            .ToList();
}

public class ProjectNoteRequest
{
    public string?   Title     { get; set; }
    public string?   Body      { get; set; }
    public string[]? Links     { get; set; }
    public int?      MeetingId { get; set; }
}

public static class ProjectNoteOps
{
    // Checks and adds a note; returns (note, null) or (null, why not)
    public static async Task<(ProjectNote? Note, string? Error)> Add(AppDbContext db, int me, int projectId,
        string? title, string? body, IEnumerable<string>? links, int? meetingId, string source)
    {
        var t = TaskOps.Clean(title, 200);
        if (t == null) return (null, "Give the note a title.");
        if (!await db.Projects.AnyAsync(p => p.ProjectId == projectId)) return (null, "That project wasn't found.");
        if (meetingId != null && !await db.Meetings.AnyAsync(m => m.Id == meetingId && m.ProjectId == projectId))
            return (null, "That meeting isn't on this project.");
        var note = new ProjectNote
        {
            ProjectId = projectId, MeetingId = meetingId, Title = t,
            Body = TaskOps.Clean(body, NoteCodes.MaxBody),
            Links = NoteCodes.CleanLinks(links) is { Count: > 0 } l ? string.Join("\n", l) : null,
            Source = source, CreatedById = me, CreatedAt = DateTime.UtcNow
        };
        db.ProjectNotes.Add(note);
        await db.SaveChangesAsync();
        return (note, null);
    }

    // Notes as the app shows them, newest first
    public static async Task<List<object>> Views(AppDbContext db, IQueryable<ProjectNote> q, int me, bool manager)
    {
        var notes = await q.AsNoTracking().OrderByDescending(n => n.CreatedAt).ThenByDescending(n => n.Id).ToListAsync();
        var userIds = notes.Select(n => n.CreatedById).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.FullName);
        var meetingIds = notes.Where(n => n.MeetingId != null).Select(n => n.MeetingId!.Value).Distinct().ToList();
        var meetings = await db.Meetings.AsNoTracking().Where(m => meetingIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.Title);
        return notes.Select(n => (object)new
        {
            n.Id, n.ProjectId, n.MeetingId, meetingTitle = n.MeetingId != null ? meetings.GetValueOrDefault(n.MeetingId.Value) : null,
            n.Title, n.Body, links = (n.Links ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries), n.Source,
            createdByName = names.GetValueOrDefault(n.CreatedById), n.CreatedAt,
            canEdit = manager || n.CreatedById == me
        }).ToList();
    }

    public static void MapProjectNotes(this WebApplication app)
    {
        static IResult Bad(string message) => Results.BadRequest(new { success = false, message });

        app.MapGet("/api/projects/{projectId:int}/notes", async (int projectId, ClaimsPrincipal user, AppDbContext db) =>
            Results.Ok(await Views(db, db.ProjectNotes.Where(n => n.ProjectId == projectId),
                FeatureAuth.UserId(user)!.Value, FeatureAuth.IsManagerOrAdmin(user)))).RequireAuthorization();

        app.MapPost("/api/projects/{projectId:int}/notes", async (int projectId, ProjectNoteRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var me = FeatureAuth.UserId(user)!.Value;
            var (note, error) = await Add(db, me, projectId, r.Title, r.Body, r.Links, r.MeetingId, NoteCodes.Manual);
            if (error != null) return Bad(error);
            return Results.Ok(new { success = true, message = "Note added.", id = note!.Id });
        }).RequireAuthorization();

        // Whoever wrote it, or a manager, can change or remove it
        app.MapPut("/api/projects/{projectId:int}/notes/{id:int}", async (int projectId, int id, ProjectNoteRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            var note = await db.ProjectNotes.FirstOrDefaultAsync(n => n.Id == id && n.ProjectId == projectId);
            if (note == null) return Results.NotFound(new { success = false, message = "Note not found." });
            if (!FeatureAuth.IsManagerOrAdmin(user) && note.CreatedById != FeatureAuth.UserId(user))
                return Results.Json(new { success = false, message = "Only whoever wrote a note, or a manager, can change it." }, statusCode: 403);
            var title = TaskOps.Clean(r.Title, 200);
            if (title == null) return Bad("Give the note a title.");
            if (r.MeetingId != null && !await db.Meetings.AnyAsync(m => m.Id == r.MeetingId && m.ProjectId == projectId))
                return Bad("That meeting isn't on this project.");
            note.Title = title;
            note.Body = TaskOps.Clean(r.Body, NoteCodes.MaxBody);
            note.Links = NoteCodes.CleanLinks(r.Links) is { Count: > 0 } l ? string.Join("\n", l) : null;
            note.MeetingId = r.MeetingId;
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Note saved." });
        }).RequireAuthorization();

        app.MapDelete("/api/projects/{projectId:int}/notes/{id:int}", async (int projectId, int id, ClaimsPrincipal user, AppDbContext db) =>
        {
            var note = await db.ProjectNotes.FirstOrDefaultAsync(n => n.Id == id && n.ProjectId == projectId);
            if (note == null) return Results.NotFound(new { success = false, message = "Note not found." });
            if (!FeatureAuth.IsManagerOrAdmin(user) && note.CreatedById != FeatureAuth.UserId(user))
                return Results.Json(new { success = false, message = "Only whoever wrote a note, or a manager, can remove it." }, statusCode: 403);
            db.ProjectNotes.Remove(note);
            await db.SaveChangesAsync();
            return Results.Ok(new { success = true, message = "Note removed." });
        }).RequireAuthorization();
    }
}
