using Microsoft.EntityFrameworkCore;

// ============================================================
// MEETINGS — tables (see add_phase2_meetings.sql). Actions are TaskItem rows with MeetingId set.
// ============================================================

public class Meeting
{
    public int       Id                      { get; set; }
    public int?      ProjectId               { get; set; }   // null = general / team meeting
    public int?      PhaseId                 { get; set; }
    public string    Title                   { get; set; } = "";
    public DateTime  MeetingDate             { get; set; }
    public string?   Location                { get; set; }
    public string?   Minutes                 { get; set; }   // markdown
    public string?   Background              { get; set; }   // markdown: research and context, never part of the minutes
    public string    Status                  { get; set; } = MeetingCodes.Draft;
    public int       CreatedById             { get; set; }
    public DateTime  CreatedAt               { get; set; } = DateTime.UtcNow;
    public DateTime  UpdatedAt               { get; set; } = DateTime.UtcNow;
    public DateTime? IssuedAt                { get; set; }
    public int?      IssuedById              { get; set; }
    public int       Revision                { get; set; }
    public DateTime? EmailDraftGeneratedAt   { get; set; }
    public int?      EmailDraftGeneratedById { get; set; }
    public string?   PdfFile                 { get; set; }   // where the issued PDF was saved on PC5
}

public class MeetingAttendee
{
    public int     Id            { get; set; }
    public int     MeetingId     { get; set; }
    public int?    UserId        { get; set; }
    public string? ExternalName  { get; set; }
    public string? ExternalEmail { get; set; }
    public string  Attendance    { get; set; } = MeetingCodes.Attended;
    public int     SortOrder     { get; set; }
}

public class MeetingDecision
{
    public int    Id        { get; set; }
    public int    MeetingId { get; set; }
    public string Text      { get; set; } = "";
    public int    SortOrder { get; set; }
}

public class MeetingRevision
{
    public int      Id              { get; set; }
    public int      MeetingId       { get; set; }
    public int      Revision        { get; set; }
    public string   MinutesSnapshot { get; set; } = "";   // JSON of the version replaced
    public int      ChangedById     { get; set; }
    public DateTime ChangedAt       { get; set; } = DateTime.UtcNow;
}

// An earlier action as it stood when this meeting was issued (the minutes' "Previous actions")
public class MeetingCarriedAction
{
    public int       Id                 { get; set; }
    public int       MeetingId          { get; set; }
    public int       TaskId             { get; set; }
    public string    Text               { get; set; } = "";
    public string    OwnerName          { get; set; } = "";
    public DateTime? DueDate            { get; set; }
    public string    Status             { get; set; } = "";
    public int       SourceMeetingId    { get; set; }
    public string    SourceMeetingTitle { get; set; } = "";
    public DateTime  SourceMeetingDate  { get; set; }
    public string?   LatestComment      { get; set; }
    public int       SortOrder          { get; set; }
}

public static class MeetingModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<Meeting>(e =>
        {
            e.ToTable("Meetings", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.MeetingDate).HasColumnType("datetime2(0)");
            e.Property(x => x.Location).HasMaxLength(200);
            e.Property(x => x.Status).HasMaxLength(20).IsRequired();
            e.Property(x => x.PdfFile).HasMaxLength(500);
            e.HasIndex(x => new { x.ProjectId, x.MeetingDate });
        });

        mb.Entity<MeetingAttendee>(e =>
        {
            e.ToTable("MeetingAttendees", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.ExternalName).HasMaxLength(200);
            e.Property(x => x.ExternalEmail).HasMaxLength(250);
            e.Property(x => x.Attendance).HasMaxLength(20).IsRequired();
            e.HasIndex(x => x.MeetingId);
        });

        mb.Entity<MeetingDecision>(e =>
        {
            e.ToTable("MeetingDecisions", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Text).HasMaxLength(1000).IsRequired();
            e.HasIndex(x => x.MeetingId);
        });

        mb.Entity<MeetingRevision>(e =>
        {
            e.ToTable("MeetingRevisions", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.MinutesSnapshot).IsRequired();
            e.HasIndex(x => x.MeetingId);
        });

        mb.Entity<MeetingCarriedAction>(e =>
        {
            e.ToTable("MeetingCarriedActions", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Text).HasMaxLength(200).IsRequired();
            e.Property(x => x.OwnerName).HasMaxLength(200).IsRequired();
            e.Property(x => x.DueDate).HasColumnType("date");
            e.Property(x => x.Status).HasMaxLength(20).IsRequired();
            e.Property(x => x.SourceMeetingTitle).HasMaxLength(200).IsRequired();
            e.Property(x => x.SourceMeetingDate).HasColumnType("datetime2(0)");
            e.Property(x => x.LatestComment).HasMaxLength(2000);
            e.HasIndex(x => x.MeetingId);
        });
    }
}

// ── Requests ─────────────────────────────────────────────────────────────────

public class MeetingCreateRequest
{
    public int?      ProjectId   { get; set; }
    public int?      PhaseId     { get; set; }
    public string?   Title       { get; set; }
    public DateTime? MeetingDate { get; set; }
    public string?   Location    { get; set; }
}

public class MeetingAttendeeRequest
{
    public int?    UserId        { get; set; }
    public string? ExternalName  { get; set; }
    public string? ExternalEmail { get; set; }
    public string? Attendance    { get; set; }
}

public class MeetingSaveRequest
{
    public string?   Title       { get; set; }
    public DateTime? MeetingDate { get; set; }
    public string?   Location    { get; set; }
    public int?      PhaseId     { get; set; }
    public string?   Minutes     { get; set; }
    public string?   Background  { get; set; }   // research / context; null leaves it as it is, "" clears it
    public List<MeetingAttendeeRequest> Attendees { get; set; } = new();
    public List<string> Decisions { get; set; } = new();
}

public class MeetingActionRequest
{
    public string?   Text              { get; set; }
    public int?      OwnerUserId       { get; set; }
    public string?   ExternalOwnerName { get; set; }
    public DateTime? DueDate           { get; set; }
    public decimal?  EstHours          { get; set; }
    public string?   Status            { get; set; }   // edit only: e.g. Cancelled to take an action off
}

// A change to an earlier action from the carried-forward list: close, redate, reassign or comment
// A new action from the Actions page (a project task)
public class ActionAddRequest
{
    public int?      ProjectId   { get; set; }
    public string?   Text        { get; set; }
    public string?   Notes       { get; set; }
    public int?      OwnerUserId { get; set; }   // null: the caller
    public DateTime? DueDate     { get; set; }
    public string?   Priority    { get; set; }   // High / Normal / Low (default Normal)
}

public class CarriedActionRequest
{
    public string?   Do                { get; set; }   // close / status / redate / reassign / comment / handoff / chase / priority
    public int?      WithUserId        { get; set; }   // handoff: who has it, a PD person…
    public string?   WithName          { get; set; }   // …or someone outside PD
    public DateTime? ContactedOn       { get; set; }   // handoff: default today
    public int?      ChaseEveryDays    { get; set; }   // handoff: null = from the priority
    public DateTime? NextChase         { get; set; }   // handoff / chase
    public string?   Outcome           { get; set; }   // chase: still / back / done
    public string?   Priority          { get; set; }   // priority: High / Normal / Low
    public string?   Status            { get; set; }   // for status: ToDo / InProgress / Blocked (Text is the reason) / Done
    public DateTime? DueDate           { get; set; }   // for redate: null clears it
    public int?      OwnerUserId       { get; set; }
    public string?   ExternalOwnerName { get; set; }
    public string?   Text              { get; set; }
}
