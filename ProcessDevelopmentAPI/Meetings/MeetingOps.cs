using Microsoft.EntityFrameworkCore;

// ============================================================
// MEETINGS — the operations behind both the REST endpoints (MeetingEndpoints) and the Claude
// tool that drafts a meeting (Mcp/MeetingTools). Each returns the error to show, or null.
// ============================================================

public static class MeetingOps
{
    static string? Clean(string? s, int max) => TaskOps.Clean(s, max);

    // An action's owner: a PD user, or a name for someone outside PD
    public static async Task<(int? UserId, string? External, string? Error)> Owner(AppDbContext db, int? userId, string? externalName)
    {
        if (userId != null)
        {
            if (!await db.Users.AnyAsync(u => u.UserId == userId && u.IsActive)) return (null, null, "That owner wasn't found.");
            return (userId, null, null);
        }
        return (null, Clean(externalName, 200), null);
    }

    // A new draft meeting, with whoever set it up as an attendee
    public static async Task<(Meeting? Meeting, string? Error)> Create(AppDbContext db, int me, int? projectId, int? phaseId,
        string? title, DateTime? date, string? location)
    {
        var t = Clean(title, 200);
        if (t == null) return (null, "Give the meeting a title.");
        if (date == null) return (null, "Enter the meeting date.");
        if (projectId != null && !await db.Projects.AnyAsync(p => p.ProjectId == projectId)) return (null, "That project wasn't found.");
        if (phaseId != null && (projectId == null || !await db.ProjectPhases.AnyAsync(p => p.ProjectPhaseId == phaseId && p.ProjectId == projectId)))
            return (null, "That phase isn't on the chosen project.");

        var m = new Meeting
        {
            ProjectId = projectId, PhaseId = phaseId, Title = t,
            MeetingDate = date.Value, Location = Clean(location, 200),
            CreatedById = me, Status = MeetingCodes.Draft
        };
        db.Meetings.Add(m);
        await db.SaveChangesAsync();
        db.MeetingAttendees.Add(new MeetingAttendee { MeetingId = m.Id, UserId = me, Attendance = MeetingCodes.Attended });
        await db.SaveChangesAsync();
        return (m, null);
    }

    // Attendees as typed: PD users by id (once each), people outside PD by name with an optional email
    public static async Task<(List<MeetingAttendee>? Attendees, string? Error)> CheckAttendees(AppDbContext db, IEnumerable<MeetingAttendeeRequest> input)
    {
        var attendees = new List<MeetingAttendee>();
        var seen = new HashSet<string>();
        foreach (var a in input)
        {
            var attendance = string.Equals(a.Attendance, MeetingCodes.Apologies, StringComparison.OrdinalIgnoreCase) ? MeetingCodes.Apologies : MeetingCodes.Attended;
            if (a.UserId != null)
            {
                if (!seen.Add($"u{a.UserId}")) continue;
                if (!await db.Users.AnyAsync(u => u.UserId == a.UserId)) return (null, "One of the attendees wasn't found.");
                attendees.Add(new MeetingAttendee { UserId = a.UserId, Attendance = attendance });
                continue;
            }
            var name = Clean(a.ExternalName, 200);
            if (name == null) continue;
            var email = Clean(a.ExternalEmail, 250);
            if (email != null && (!email.Contains('@') || email.Contains(' '))) return (null, $"{name}'s email doesn't look right.");
            if (!seen.Add($"x{name.ToLowerInvariant()}")) continue;
            attendees.Add(new MeetingAttendee { ExternalName = name, ExternalEmail = email, Attendance = attendance });
        }
        return (attendees, null);
    }

    public static List<string> CleanDecisions(IEnumerable<string?> input) =>
        input.Select(d => Clean(d, 1000)).Where(d => d != null).Select(d => d!).ToList();

    // Replace the attendees and decisions (checked first with CheckAttendees / CleanDecisions)
    public static void ReplaceContent(AppDbContext db, Meeting m, List<MeetingAttendee> attendees, List<string> decisions)
    {
        db.MeetingAttendees.RemoveRange(db.MeetingAttendees.Where(a => a.MeetingId == m.Id));
        db.MeetingDecisions.RemoveRange(db.MeetingDecisions.Where(d => d.MeetingId == m.Id));
        for (var i = 0; i < attendees.Count; i++) { attendees[i].MeetingId = m.Id; attendees[i].SortOrder = i; }
        db.MeetingAttendees.AddRange(attendees);
        db.MeetingDecisions.AddRange(decisions.Select((d, i) => new MeetingDecision { MeetingId = m.Id, Text = d, SortOrder = i }));
    }

    // An action on the meeting: a draft task until the meeting is issued
    public static async Task<(TaskItem? Task, string? Error)> AddAction(AppDbContext db, Meeting m, int me, string? text,
        int? ownerUserId, string? externalOwnerName, DateTime? due, decimal? est)
    {
        var t = Clean(text, 200);
        if (t == null) return (null, "Describe the action.");
        var (ownerId, external, error) = await Owner(db, ownerUserId, externalOwnerName);
        if (error != null) return (null, error);
        if (est != null && (est <= 0 || est >= 1000)) return (null, "Estimated hours must be more than 0 and under 1000.");

        var task = new TaskItem
        {
            Title = t, ProjectId = m.ProjectId, PhaseId = m.PhaseId,
            AssigneeId = ownerId, ExternalOwnerName = external,
            CreatedById = me, Source = TaskCodes.Meeting, MeetingId = m.Id,
            DueDate = due?.Date, EstHours = est, RemainingHours = est, RemainingUpdatedAt = est != null ? DateTime.UtcNow : null,
            IsDraft = m.Status == MeetingCodes.Draft
        };
        db.Tasks.Add(task);
        await db.SaveChangesAsync();
        return (task, null);
    }
}
