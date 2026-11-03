using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — entities for the mnt schema (add_maintenance_planning.sql).
// Dates are DateTime mapped to SQL date; date ranges are inclusive.
// "Mnt" prefix keeps them apart from the PD app's own Department etc.
// ============================================================

public class MntDepartment
{
    public int     DepartmentId { get; set; }
    public string  Name         { get; set; } = "";
    public string? Site         { get; set; }
    public int     SortOrder    { get; set; }
    public bool    Active       { get; set; } = true;
}

public class MntMachineGroup
{
    public int    MachineGroupId { get; set; }
    public int    DepartmentId   { get; set; }
    public string Name           { get; set; } = "";
    public int    SortOrder      { get; set; }
    public bool   Active         { get; set; } = true;
}

public class MntMachineType
{
    public int    MachineTypeId { get; set; }
    public string Name          { get; set; } = "";
    public bool   Active        { get; set; } = true;
}

public class MntMachine
{
    public int     MachineId      { get; set; }
    public string  Code           { get; set; } = "";
    public string  Name           { get; set; } = "";
    public int     MachineTypeId  { get; set; }
    public int     DepartmentId   { get; set; }
    public int?    MachineGroupId { get; set; }
    public string? Site           { get; set; }
    public string  HoursSource    { get; set; } = "None";   // Scada / Manual / None
    public string? ScadaKey       { get; set; }             // column in SCADA_LIVE.dbo.TOTAL_RUN_HOURS
    public bool    Active         { get; set; } = true;
    public bool    HoursResetOnService { get; set; }        // manual meter shows hours since service: back to 0 when a service is done
}

public class MntRule
{
    public int       RuleId     { get; set; }
    public string    Name       { get; set; } = "";
    public string    ScopeType  { get; set; } = "";   // Department / Group / Type / Machine
    public int       ScopeId    { get; set; }
    public string    RuleKind   { get; set; } = "";   // AllowedDays / MaxConcurrentDown / Blackout / MinGapDays
    public int?      DaysMask   { get; set; }         // AllowedDays: Mon=1 … Sun=64
    public int?      IntValue   { get; set; }         // MaxConcurrentDown / MinGapDays
    public DateTime? DateFrom   { get; set; }
    public DateTime? DateTo     { get; set; }
    public bool      Active     { get; set; } = true;
    public string?   CreatedBy  { get; set; }
    public DateTime  CreatedAt  { get; set; } = DateTime.UtcNow;
    public string?   ModifiedBy { get; set; }
    public DateTime? ModifiedAt { get; set; }
}

public class MntRuleAudit
{
    public int      Id         { get; set; }
    public int      RuleId     { get; set; }
    public string?  ChangedBy  { get; set; }
    public DateTime ChangedAt  { get; set; } = DateTime.UtcNow;
    public string?  BeforeJson { get; set; }
    public string?  AfterJson  { get; set; }
}

public class MntTask
{
    public int      TaskId          { get; set; }
    public int      MachineTypeId   { get; set; }
    public string   Name            { get; set; } = "";
    public string?  Description     { get; set; }
    public string   TriggerType     { get; set; } = "Hours";   // Hours / Calendar / HoursOrCalendar
    public decimal? IntervalHours   { get; set; }
    public int?     IntervalDays    { get; set; }
    public int      DueThresholdPct { get; set; } = 90;
    public decimal  MechHours       { get; set; }
    public decimal  ElecHours       { get; set; }
    public int      MechPeople      { get; set; }              // crew needed at once (0 = don't check)
    public int      ElecPeople      { get; set; }
    public string?  DaysJson        { get; set; }              // 2+ days: [{name, mechHours, elecHours, mechPeople, elecPeople}, …]
    public string?  ChecklistJson   { get; set; }              // ["item", "item", …]
    public bool     Active          { get; set; } = true;
}

public class MntMachineTaskState
{
    public int       MachineId     { get; set; }
    public int       TaskId        { get; set; }
    public DateTime? LastDoneDate  { get; set; }
    public decimal?  LastDoneHours { get; set; }
}

public class MntManualHourReading
{
    public int      Id          { get; set; }
    public int      MachineId   { get; set; }
    public DateTime ReadingDate { get; set; }
    public decimal  Hours       { get; set; }
    public string?  EnteredBy   { get; set; }
    public DateTime EnteredAt   { get; set; } = DateTime.UtcNow;
}

public class MntShiftPattern
{
    public int      ShiftPatternId  { get; set; }
    public string   Name            { get; set; } = "";
    public int      CycleLengthDays { get; set; } = 7;
    public DateTime CycleStartDate  { get; set; }
    public string   DaysJson        { get; set; } = "[]";   // [{"shift":"Days","hours":12}, …] one per cycle day
}

public class MntLabourPerson
{
    public int       PersonId                 { get; set; }
    public string    Name                     { get; set; } = "";
    public string    Trade                    { get; set; } = "Mech";   // Mech / Elec / Multi
    public string?   Site                     { get; set; }
    public int?      ShiftPatternId           { get; set; }
    public int       MaintenanceAllocationPct { get; set; } = 100;
    public bool      IsApprentice             { get; set; }          // counted each day, but not in the labour pool
    public bool      Active                   { get; set; } = true;
    public DateTime? StartDate                { get; set; }
    public DateTime? EndDate                  { get; set; }
}

public class MntLabourAbsence
{
    public int       AbsenceId          { get; set; }
    public int       PersonId           { get; set; }
    public string    AbsenceType        { get; set; } = "Holiday";   // Holiday / Sickness / Training / OtherWork / Other
    public DateTime  StartDate          { get; set; }
    public DateTime? EndDate            { get; set; }                // null = open-ended sickness
    public DateTime? ExpectedReturnDate { get; set; }                // first day back, while EndDate is null
    public string    Portion            { get; set; } = "Full";      // Full / AM / PM / Hours
    public decimal?  Hours              { get; set; }
    public string    Status             { get; set; } = "Approved";  // Requested / Approved / Cancelled
    public string?   Notes              { get; set; }
    public string?   CreatedBy          { get; set; }
    public DateTime  CreatedAt          { get; set; } = DateTime.UtcNow;
    public string?   ModifiedBy         { get; set; }
    public DateTime? ModifiedAt         { get; set; }
}

public class MntLabourAddition
{
    public int      Id           { get; set; }
    public int?     PersonId     { get; set; }
    public string   Trade        { get; set; } = "Mech";
    public DateTime Date         { get; set; }
    public decimal  Hours        { get; set; }
    public string   AdditionType { get; set; } = "Overtime";   // Overtime / Contractor / Cover
    public string?  Name         { get; set; }
    public string?  Site         { get; set; }
    public string?  CreatedBy    { get; set; }
}

public class MntPlan
{
    public int       PlanId                { get; set; }
    public int       MachineId             { get; set; }
    public int       TaskId                { get; set; }
    public DateTime  PlannedDate           { get; set; }                // the job's first day
    public string?   ExtraDates            { get; set; }                // 2nd, 3rd… days of a multi-day task: "yyyy-MM-dd,yyyy-MM-dd"
    public string    PlannedWeek           { get; set; } = "";   // ISO yyyy-ww of the FIRST planned date
    public DateTime? DueDate               { get; set; }
    public decimal?  HoursAtPlan           { get; set; }
    public string    Status                { get; set; } = "Planned";   // Planned / Done / Missed / Rescheduled / Cancelled
    public bool      AtRisk                { get; set; }
    public bool      LabourShort           { get; set; }
    public string?   BlockedReason         { get; set; }
    public int?      RescheduledFromPlanId { get; set; }
    public string?   RescheduleReason      { get; set; }
    public string?   DelayReasonCode       { get; set; }
    public string?   DelayNotes            { get; set; }
    public string?   CreatedBy             { get; set; }
    public DateTime  CreatedAt             { get; set; } = DateTime.UtcNow;
    public string?   ModifiedBy            { get; set; }
    public DateTime? ModifiedAt            { get; set; }

    public bool IsOpen => Status is "Planned" or "Missed";

    // Open reported issues going with this job (not a column: MntWorld fills it, the planner sets it)
    public List<MntReportedIssue> Issues { get; set; } = new();
}

// A problem reported on a machine that can wait for its next service. It goes with the machine's
// next open planned job (PlanId), adding its days and labour to that job, until it's fixed.
public class MntReportedIssue
{
    public int       IssueId     { get; set; }
    public int       MachineId   { get; set; }
    public string    Note        { get; set; } = "";
    public int       Days        { get; set; } = 1;        // from the job's first day
    public string    Trade       { get; set; } = "Mech";   // Mech / Elec
    public int       People      { get; set; } = 1;        // each a full shift on each of its days
    public string    Status      { get; set; } = "Open";   // Open / Fixed / Cancelled
    public int?      PlanId      { get; set; }             // the job it goes with (open), or was fixed on
    public string?   ReportedBy  { get; set; }
    public DateTime  ReportedAt  { get; set; } = DateTime.UtcNow;
    public string?   ClosedBy    { get; set; }
    public DateTime? ClosedAt    { get; set; }
    public string?   ClosedNotes { get; set; }
    public string?   ModifiedBy  { get; set; }
    public DateTime? ModifiedAt  { get; set; }
}

// A repeat job kept on a list (mostly contractor work) to pick from when adding a one-off job
public class MntJobTemplate
{
    public int      TemplateId { get; set; }
    public string   Title      { get; set; } = "";
    public string   Category   { get; set; } = "Planned";   // PM / Planned
    public string?  Contractor { get; set; }
    public int?     MachineId  { get; set; }
    public int      Days       { get; set; } = 1;
    public decimal  MechHours  { get; set; }                // per day
    public decimal  ElecHours  { get; set; }                // per day
    public string?  Notes      { get; set; }
    public bool     Active     { get; set; } = true;
    public string?  CreatedBy  { get; set; }
    public DateTime CreatedAt  { get; set; } = DateTime.UtcNow;
}

// An Engineering week (Saturday–Friday) whose weekly plan has been issued: nothing in it changes automatically
public class MntIssuedWeek
{
    public DateTime WeekStart { get; set; }   // the Saturday
    public string?  IssuedBy  { get; set; }
    public DateTime IssuedAt  { get; set; } = DateTime.UtcNow;
}

// Work added by hand to the plan (not from the task library): PM Maintenance or Planned Work
public class MntOneOffJob
{
    public int       JobId      { get; set; }
    public string    Title      { get; set; } = "";
    public string    Category   { get; set; } = "PM";        // PM / Planned
    public string?   Contractor { get; set; }                // who's doing it, when it's contract work
    public int?      MachineId  { get; set; }                // counts as down on its days when set
    public DateTime  StartDate  { get; set; }
    public DateTime  EndDate    { get; set; }                // inclusive
    public decimal   MechHours  { get; set; }                // per day
    public decimal   ElecHours  { get; set; }                // per day
    public string?   Notes      { get; set; }
    public string    Status     { get; set; } = "Planned";   // Planned / Done / Cancelled
    public string?   CreatedBy  { get; set; }
    public DateTime  CreatedAt  { get; set; } = DateTime.UtcNow;
    public string?   ModifiedBy { get; set; }
    public DateTime? ModifiedAt { get; set; }
}

public class MntCompletion
{
    public int       PlanId              { get; set; }
    public DateTime  CompletedDate       { get; set; }
    public decimal?  HoursAtCompletion   { get; set; }
    public string?   CompletedBy         { get; set; }
    public string?   ChecklistResultJson { get; set; }
    public string?   Notes               { get; set; }
    public string?   SignedOffBy         { get; set; }
    public DateTime? SignedOffAt         { get; set; }
    public DateTime  CreatedAt           { get; set; } = DateTime.UtcNow;
}

public class MntPlanChange
{
    public int       ChangeId   { get; set; }
    public int       PlanId     { get; set; }
    public string    ChangeType { get; set; } = "";   // Created / Moved / ProposedMove / AtRisk
    public DateTime? FromDate   { get; set; }
    public DateTime? ToDate     { get; set; }
    public string?   Reason     { get; set; }
    public string    Status     { get; set; } = "Applied";   // Applied / Pending / Approved / Rejected
    public string    Source     { get; set; } = "Planner";   // Planner / Absence / User
    public string?   CreatedBy  { get; set; }
    public DateTime  CreatedAt  { get; set; } = DateTime.UtcNow;
    public string?   DecidedBy  { get; set; }
    public DateTime? DecidedAt  { get; set; }
}

// Row of mnt.vw_MachineCurrentHours (keyless, read-only)
public class MntCurrentHours
{
    public int       MachineId    { get; set; }
    public string    Code         { get; set; } = "";
    public string    HoursSource  { get; set; } = "";
    public decimal?  CurrentHours { get; set; }
    public DateTime? ReadingAt    { get; set; }
}

public static class MntModel
{
    public static void Configure(ModelBuilder mb)
    {
        mb.Entity<MntDepartment>(e =>
        {
            e.ToTable("Departments", "mnt");
            e.HasKey(x => x.DepartmentId);
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
            e.Property(x => x.Site).HasMaxLength(100);
        });

        mb.Entity<MntMachineGroup>(e =>
        {
            e.ToTable("MachineGroups", "mnt");
            e.HasKey(x => x.MachineGroupId);
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
        });

        mb.Entity<MntMachineType>(e =>
        {
            e.ToTable("MachineTypes", "mnt");
            e.HasKey(x => x.MachineTypeId);
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
        });

        mb.Entity<MntMachine>(e =>
        {
            e.ToTable("Machines", "mnt");
            e.HasKey(x => x.MachineId);
            e.Property(x => x.Code).HasMaxLength(50).IsRequired();
            e.Property(x => x.Name).HasMaxLength(150).IsRequired();
            e.Property(x => x.Site).HasMaxLength(100);
            e.Property(x => x.HoursSource).HasMaxLength(10);
            e.Property(x => x.ScadaKey).HasMaxLength(128);
        });

        mb.Entity<MntRule>(e =>
        {
            e.ToTable("MaintenanceRules", "mnt");
            e.HasKey(x => x.RuleId);
            e.Property(x => x.Name).HasMaxLength(150).IsRequired();
            e.Property(x => x.ScopeType).HasMaxLength(20);
            e.Property(x => x.RuleKind).HasMaxLength(30);
            e.Property(x => x.DateFrom).HasColumnType("date");
            e.Property(x => x.DateTo).HasColumnType("date");
            e.Property(x => x.CreatedBy).HasMaxLength(200);
            e.Property(x => x.ModifiedBy).HasMaxLength(200);
        });

        mb.Entity<MntRuleAudit>(e =>
        {
            e.ToTable("MaintenanceRuleAudit", "mnt");
            e.HasKey(x => x.Id);
            e.Property(x => x.ChangedBy).HasMaxLength(200);
        });

        mb.Entity<MntTask>(e =>
        {
            e.ToTable("MaintenanceTasks", "mnt");
            e.HasKey(x => x.TaskId);
            e.Property(x => x.Name).HasMaxLength(150).IsRequired();
            e.Property(x => x.Description).HasMaxLength(1000);
            e.Property(x => x.TriggerType).HasMaxLength(20);
            e.Property(x => x.IntervalHours).HasPrecision(10, 2);
            e.Property(x => x.MechHours).HasPrecision(6, 2);
            e.Property(x => x.ElecHours).HasPrecision(6, 2);
        });

        mb.Entity<MntMachineTaskState>(e =>
        {
            e.ToTable("MachineTaskState", "mnt");
            e.HasKey(x => new { x.MachineId, x.TaskId });
            e.Property(x => x.LastDoneDate).HasColumnType("date");
            e.Property(x => x.LastDoneHours).HasPrecision(12, 2);
        });

        mb.Entity<MntManualHourReading>(e =>
        {
            e.ToTable("ManualHourReadings", "mnt");
            e.HasKey(x => x.Id);
            e.Property(x => x.Hours).HasPrecision(12, 2);
            e.Property(x => x.EnteredBy).HasMaxLength(200);
        });

        mb.Entity<MntShiftPattern>(e =>
        {
            e.ToTable("ShiftPatterns", "mnt");
            e.HasKey(x => x.ShiftPatternId);
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
            e.Property(x => x.CycleStartDate).HasColumnType("date");
        });

        mb.Entity<MntLabourPerson>(e =>
        {
            e.ToTable("LabourPeople", "mnt");
            e.HasKey(x => x.PersonId);
            e.Property(x => x.Name).HasMaxLength(150).IsRequired();
            e.Property(x => x.Trade).HasMaxLength(10);
            e.Property(x => x.Site).HasMaxLength(100);
            e.Property(x => x.StartDate).HasColumnType("date");
            e.Property(x => x.EndDate).HasColumnType("date");
        });

        mb.Entity<MntLabourAbsence>(e =>
        {
            e.ToTable("LabourAbsences", "mnt");
            e.HasKey(x => x.AbsenceId);
            e.Property(x => x.AbsenceType).HasMaxLength(20);
            e.Property(x => x.StartDate).HasColumnType("date");
            e.Property(x => x.EndDate).HasColumnType("date");
            e.Property(x => x.ExpectedReturnDate).HasColumnType("date");
            e.Property(x => x.Portion).HasMaxLength(10);
            e.Property(x => x.Hours).HasPrecision(5, 2);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Notes).HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
            e.Property(x => x.ModifiedBy).HasMaxLength(200);
        });

        mb.Entity<MntLabourAddition>(e =>
        {
            e.ToTable("LabourAdditions", "mnt");
            e.HasKey(x => x.Id);
            e.Property(x => x.Trade).HasMaxLength(10);
            e.Property(x => x.Date).HasColumnType("date");
            e.Property(x => x.Hours).HasPrecision(5, 2);
            e.Property(x => x.AdditionType).HasMaxLength(20);
            e.Property(x => x.Name).HasMaxLength(150);
            e.Property(x => x.Site).HasMaxLength(100);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
        });

        mb.Entity<MntPlan>(e =>
        {
            e.ToTable("MaintenancePlan", "mnt");
            e.HasKey(x => x.PlanId);
            e.Property(x => x.PlannedDate).HasColumnType("date");
            e.Property(x => x.ExtraDates).HasMaxLength(200);
            e.Property(x => x.PlannedWeek).HasMaxLength(7).IsFixedLength();
            e.Property(x => x.DueDate).HasColumnType("date");
            e.Property(x => x.HoursAtPlan).HasPrecision(12, 2);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.BlockedReason).HasMaxLength(500);
            e.Property(x => x.RescheduleReason).HasMaxLength(500);
            e.Property(x => x.DelayReasonCode).HasMaxLength(40);
            e.Property(x => x.DelayNotes).HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
            e.Property(x => x.ModifiedBy).HasMaxLength(200);
            e.Ignore(x => x.IsOpen);
            e.Ignore(x => x.Issues);
        });

        mb.Entity<MntReportedIssue>(e =>
        {
            e.ToTable("ReportedIssues", "mnt");
            e.HasKey(x => x.IssueId);
            e.Property(x => x.Note).HasMaxLength(1000).IsRequired();
            e.Property(x => x.Trade).HasMaxLength(10);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.ReportedBy).HasMaxLength(200);
            e.Property(x => x.ClosedBy).HasMaxLength(200);
            e.Property(x => x.ClosedNotes).HasMaxLength(500);
            e.Property(x => x.ModifiedBy).HasMaxLength(200);
        });

        mb.Entity<MntCompletion>(e =>
        {
            e.ToTable("MaintenanceCompletion", "mnt");
            e.HasKey(x => x.PlanId);
            e.Property(x => x.PlanId).ValueGeneratedNever();
            e.Property(x => x.CompletedDate).HasColumnType("date");
            e.Property(x => x.HoursAtCompletion).HasPrecision(12, 2);
            e.Property(x => x.CompletedBy).HasMaxLength(200);
            e.Property(x => x.Notes).HasMaxLength(1000);
            e.Property(x => x.SignedOffBy).HasMaxLength(200);
        });

        mb.Entity<MntPlanChange>(e =>
        {
            e.ToTable("PlanChanges", "mnt");
            e.HasKey(x => x.ChangeId);
            e.Property(x => x.ChangeType).HasMaxLength(20);
            e.Property(x => x.FromDate).HasColumnType("date");
            e.Property(x => x.ToDate).HasColumnType("date");
            e.Property(x => x.Reason).HasMaxLength(500);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Source).HasMaxLength(20);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
            e.Property(x => x.DecidedBy).HasMaxLength(200);
        });

        mb.Entity<MntJobTemplate>(e =>
        {
            e.ToTable("JobTemplates", "mnt");
            e.HasKey(x => x.TemplateId);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.Category).HasMaxLength(20);
            e.Property(x => x.Contractor).HasMaxLength(150);
            e.Property(x => x.MechHours).HasPrecision(6, 2);
            e.Property(x => x.ElecHours).HasPrecision(6, 2);
            e.Property(x => x.Notes).HasMaxLength(500);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
        });

        mb.Entity<MntIssuedWeek>(e =>
        {
            e.ToTable("IssuedWeeks", "mnt");
            e.HasKey(x => x.WeekStart);
            e.Property(x => x.WeekStart).HasColumnType("date").ValueGeneratedNever();
            e.Property(x => x.IssuedBy).HasMaxLength(200);
        });

        mb.Entity<MntOneOffJob>(e =>
        {
            e.ToTable("OneOffJobs", "mnt");
            e.HasKey(x => x.JobId);
            e.Property(x => x.Title).HasMaxLength(200).IsRequired();
            e.Property(x => x.Category).HasMaxLength(20);
            e.Property(x => x.Contractor).HasMaxLength(150);
            e.Property(x => x.StartDate).HasColumnType("date");
            e.Property(x => x.EndDate).HasColumnType("date");
            e.Property(x => x.MechHours).HasPrecision(6, 2);
            e.Property(x => x.ElecHours).HasPrecision(6, 2);
            e.Property(x => x.Notes).HasMaxLength(500);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.CreatedBy).HasMaxLength(200);
            e.Property(x => x.ModifiedBy).HasMaxLength(200);
        });

        mb.Entity<MntCurrentHours>(e =>
        {
            e.HasNoKey();
            e.ToView("vw_MachineCurrentHours", "mnt");
            e.Property(x => x.CurrentHours).HasPrecision(12, 2);
        });
    }
}
