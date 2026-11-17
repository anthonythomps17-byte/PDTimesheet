using Microsoft.EntityFrameworkCore;

// ============================================================
// MY TASKS / FEATURE FLAGS — tables (see add_phase1_feature_flags_and_tasks.sql)
// ============================================================

public class Feature
{
    public string  Key         { get; set; } = "";
    public string  Name        { get; set; } = "";
    public string? Description { get; set; }
    public bool    DefaultOn   { get; set; }
}

public class UserFeature
{
    public int      UserId      { get; set; }
    public string   FeatureKey  { get; set; } = "";
    public bool     Enabled     { get; set; }
    public int?     ChangedById { get; set; }
    public DateTime ChangedAt   { get; set; } = DateTime.UtcNow;
}

// projects.Tasks ("Task" would clash with System.Threading.Tasks.Task)
public class TaskItem
{
    public int       Id            { get; set; }
    public string    Title         { get; set; } = "";
    public string?   Notes         { get; set; }
    public int?      ProjectId     { get; set; }
    public int?      PhaseId       { get; set; }   // projects.ProjectPhases
    public int?      DepartmentId  { get; set; }   // security.Departments: instead of a project; time goes to Department support
    public string?   WorkType      { get; set; }   // Admin / Training / Reporting / Other: instead of a project or department
    public int?      AssigneeId    { get; set; }   // null: an action owned outside PD, or not yet given an owner
    public int       CreatedById   { get; set; }
    public int?      AssignedById  { get; set; }   // Phase 5
    public bool?     Accepted      { get; set; }   // Phase 5: null = not responded
    public string    Source        { get; set; } = TaskCodes.Manual;
    public int?      MeetingId     { get; set; }   // set on meeting actions
    public string?   ExternalOwnerName { get; set; }   // meeting action owned by someone outside PD
    public string    Status        { get; set; } = TaskCodes.ToDo;
    public string?   BlockedReason { get; set; }
    public DateTime? StartDate     { get; set; }   // Plan my week plans nothing before it
    public DateTime? DueDate       { get; set; }
    public decimal?  EstHours      { get; set; }   // original estimate; fixed once time is logged (EstLockedAt)
    public DateTime? EstLockedAt   { get; set; }   // when time was first logged
    public decimal?  RemainingHours { get; set; }  // the latest answer to "how much is left?"
    public DateTime? RemainingUpdatedAt { get; set; }
    public DateTime? CompletedAt   { get; set; }
    public DateTime  CreatedAt     { get; set; } = DateTime.UtcNow;
    public DateTime  UpdatedAt     { get; set; } = DateTime.UtcNow;
    public bool      IsDraft       { get; set; }
    public string?   ProjectHint   { get; set; }   // unmatched quick-add #word: the row asks for a project
    public string?   EmailFrom     { get; set; }   // Phase 5
    public DateTime? EmailDate     { get; set; }   // Phase 5
    public string?   SourceFile    { get; set; }   // Phase 5
    public int?      RepeatId      { get; set; }   // a copy made by projects.TaskRepeats
    public string    Priority      { get; set; } = HandOffRules.Normal;   // High / Normal / Low
    // Handed off (Status WithOthers): you stay accountable, someone else does the work, you chase it
    public int?      WithUserId    { get; set; }   // a PD person doing it
    public string?   WithName      { get; set; }   // or someone outside PD ("Dave (Acme Cranes)")
    public DateTime? HandedOffAt   { get; set; }   // when you contacted them
    public DateTime? NextChaseDate { get; set; }
    public int?      ChaseEveryDays { get; set; }  // null: from the priority (HandOffRules.DefaultChaseDays)
    public int       ChaseCount    { get; set; }
    public DateTime? LastChasedAt  { get; set; }   // UTC
}

// A task that repeats: its details (copied onto each new copy) and its schedule (RepeatRules)
public class TaskRepeat
{
    public int       Id           { get; set; }
    public int       AssigneeId   { get; set; }
    public int       CreatedById  { get; set; }
    public int?      AssignedById { get; set; }
    public string    Title        { get; set; } = "";
    public string?   Notes        { get; set; }
    public int?      ProjectId    { get; set; }
    public int?      PhaseId      { get; set; }
    public int?      DepartmentId { get; set; }
    public string?   WorkType     { get; set; }
    public decimal?  EstHours     { get; set; }
    public string    Unit         { get; set; } = RepeatRules.Week;
    public int       Every        { get; set; } = 1;
    public string?   Days         { get; set; }   // "1,4" = Mon, Thu
    public int?      MonthDay     { get; set; }
    public DateTime  StartDate    { get; set; }
    public DateTime? EndDate      { get; set; }
    public DateTime? NextDate     { get; set; }   // the next copy to make; null once ended
    public bool      IsActive     { get; set; } = true;
    public DateTime  CreatedAt    { get; set; } = DateTime.UtcNow;
    public DateTime  UpdatedAt    { get; set; } = DateTime.UtcNow;

    public RepeatRule Rule() => new(Unit, Every, RepeatRules.ParseDays(Days), MonthDay, StartDate, EndDate);
}

public class TaskComment
{
    public int      Id        { get; set; }
    public int      TaskId    { get; set; }
    public int      UserId    { get; set; }
    public string   Text      { get; set; } = "";
    public bool     IsSystem  { get; set; }        // status / assignment audit entries
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public static class TaskModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<Feature>(e =>
        {
            e.ToTable("Features", "admin");
            e.HasKey(x => x.Key);
            e.Property(x => x.Key).HasMaxLength(50);
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
            e.Property(x => x.Description).HasMaxLength(500);
        });

        mb.Entity<UserFeature>(e =>
        {
            e.ToTable("UserFeatures", "admin");
            e.HasKey(x => new { x.UserId, x.FeatureKey });
            e.Property(x => x.FeatureKey).HasMaxLength(50);
        });

        mb.Entity<TaskItem>(e =>
        {
            e.ToTable("Tasks", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.Source).HasMaxLength(20).IsRequired();
            e.Property(x => x.Status).HasMaxLength(20).IsRequired();
            e.Property(x => x.BlockedReason).HasMaxLength(500);
            e.Property(x => x.DueDate).HasColumnType("date");
            e.Property(x => x.StartDate).HasColumnType("date");
            e.Property(x => x.EstHours).HasColumnType("decimal(5,2)");
            e.Property(x => x.RemainingHours).HasColumnType("decimal(5,2)");
            e.Property(x => x.ProjectHint).HasMaxLength(100);
            e.Property(x => x.WorkType).HasMaxLength(20);
            e.Property(x => x.ExternalOwnerName).HasMaxLength(200);
            e.Property(x => x.EmailFrom).HasMaxLength(300);
            e.Property(x => x.SourceFile).HasMaxLength(500);
            e.Property(x => x.Priority).HasMaxLength(10).IsRequired();
            e.Property(x => x.WithName).HasMaxLength(200);
            e.Property(x => x.HandedOffAt).HasColumnType("date");
            e.Property(x => x.NextChaseDate).HasColumnType("date");
            e.HasIndex(x => new { x.AssigneeId, x.Status, x.DueDate });
            e.HasIndex(x => x.ProjectId);
            e.HasIndex(x => x.MeetingId);
        });

        mb.Entity<TaskRepeat>(e =>
        {
            e.ToTable("TaskRepeats", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.EstHours).HasColumnType("decimal(5,2)");
            e.Property(x => x.Unit).HasMaxLength(10).IsRequired();
            e.Property(x => x.WorkType).HasMaxLength(20);
            e.Property(x => x.Days).HasMaxLength(20);
            e.Property(x => x.StartDate).HasColumnType("date");
            e.Property(x => x.EndDate).HasColumnType("date");
            e.Property(x => x.NextDate).HasColumnType("date");
            e.HasIndex(x => new { x.IsActive, x.NextDate });
        });

        mb.Entity<TaskComment>(e =>
        {
            e.ToTable("TaskComments", "projects");
            e.HasKey(x => x.Id);
            e.Property(x => x.Text).HasMaxLength(2000).IsRequired();
            e.HasIndex(x => x.TaskId);
        });
    }
}

// ── Requests ─────────────────────────────────────────────────────────────────

public class FeatureUserToggleRequest   { public bool Enabled { get; set; } }
public class FeatureDefaultRequest      { public bool DefaultOn { get; set; } public bool ClearOverrides { get; set; } }

public class TaskCreateRequest
{
    public string?   Title    { get; set; }
    public string?   Notes    { get; set; }
    public int?      ProjectId { get; set; }
    public int?      PhaseId  { get; set; }
    public int?      DepartmentId { get; set; }    // instead of a project
    public string?   WorkType { get; set; }        // Admin / Training / Reporting / Other, instead of a project or department
    public DateTime? StartDate { get; set; }       // planned no earlier than this
    public DateTime? DueDate  { get; set; }
    public decimal?  EstHours { get; set; }
    public int?      AssigneeId { get; set; }      // Phase 5: managers can give it to someone else
    public string?   Priority { get; set; }        // High / Normal / Low (default Normal)
    public TaskRepeatRequest? Repeat { get; set; } // makes it repeat from its due date
}

// A schedule for PUT /api/tasks/{id}/repeat (Unit null or empty stops it repeating)
public class TaskRepeatRequest
{
    public string?   Unit     { get; set; }        // Day / Week / Month
    public int       Every    { get; set; } = 1;
    public int[]?    Days     { get; set; }        // weekly: 1 = Mon … 7 = Sun
    public int?      MonthDay { get; set; }        // monthly: 1-31, 31 = last day
    public DateTime? EndDate  { get; set; }
}

public class TaskQuickRequest   { public string? Text { get; set; } }
public class TaskAnswerRequest  { public string? Comment { get; set; } }
public class TaskStatusRequest  { public string? Status { get; set; } public string? Reason { get; set; } public string? Comment { get; set; } }
public class TaskCommentRequest { public string? Text { get; set; } }

// Hand a task off (or change who has it and when to chase): POST /api/tasks/{id}/hand-off
public class TaskHandOffRequest
{
    public int?      WithUserId     { get; set; }   // a PD person…
    public string?   WithName       { get; set; }   // …or someone outside PD
    public DateTime? ContactedOn    { get; set; }   // default today
    public int?      ChaseEveryDays { get; set; }   // null: from the priority
    public DateTime? NextChase      { get; set; }   // null: contacted + every
    public string?   Note           { get; set; }
}

// A chase: still with them (the next chase moves on), back with me, or done
public class TaskChaseRequest
{
    public string?   Outcome   { get; set; }   // still / back / done
    public string?   Note      { get; set; }
    public DateTime? NextChase { get; set; }   // still: null = today + every
}

public class TaskLogTimeRequest
{
    public decimal   Hours    { get; set; }
    public DateTime? Date     { get; set; }        // default today
    public string?   WorkType { get; set; }        // tasks without a project: Admin / Training / Reporting / Other
    public string?   Notes    { get; set; }        // default the task title
    public decimal?  RemainingHours { get; set; }  // the answer to "how much is left?"; null takes off the hours logged
    public bool      Finished { get; set; }        // "Finished": nothing left, and the task is marked done
}
