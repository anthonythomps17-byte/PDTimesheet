using Microsoft.EntityFrameworkCore;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options)
        : base(options)
    {
    }

    // Booked time changed (any page, My Work, the planner or Claude): re-spread those people's
    // weekly budget hours (BudgetSyncService) once the save has gone through
    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        var weeks = ChangeTracker.Entries<TimesheetEntry>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .Select(e => e.Entity.TimesheetWeekId).Distinct().ToList();
        var saved = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
        if (weeks.Count > 0) BudgetSyncQueue.TimesheetChanged(weeks);
        return saved;
    }

    public DbSet<User> Users { get; set; }
    public DbSet<Role> Roles { get; set; }
    public DbSet<UserRole> UserRoles { get; set; }
    public DbSet<Department> Departments { get; set; }
    public DbSet<WorkingPattern> WorkingPatterns { get; set; }

    public DbSet<Project> Projects { get; set; }
    public DbSet<ProjectAllocation> ProjectAllocations { get; set; }
    public DbSet<ProjectPhase> ProjectPhases { get; set; }
    public DbSet<ProjectPhaseMember> ProjectPhaseMembers { get; set; }
    public DbSet<ProjectEstimate> ProjectEstimates { get; set; }
    public DbSet<TimesheetWeek> TimesheetWeeks { get; set; }
    public DbSet<TimesheetEntry> TimesheetEntries { get; set; }
    public DbSet<ExtraHoursLedger> ExtraHoursLedger { get; set; }

    public DbSet<HolidayRequest> HolidayRequests { get; set; }
    public DbSet<BankHoliday> BankHolidays { get; set; }

    public DbSet<CostReport> CostReports { get; set; }
    public DbSet<OvertimeEntry> OvertimeEntries { get; set; }
    public DbSet<CreditLedgerEntry> CreditLedgerEntries { get; set; }
    public DbSet<DepartmentHolidayCap> DepartmentHolidayCaps { get; set; }
    public DbSet<HolidayGroup> HolidayGroups { get; set; }
    public DbSet<UserHolidayGroup> UserHolidayGroups { get; set; }
    public DbSet<HolidayGroupUser> HolidayGroupUsers { get; set; }
    public DbSet<PresenceEntry> PresenceEntries { get; set; }
    public DbSet<StandingAllocation> StandingAllocations { get; set; }
    public DbSet<ProjectUpdate> ProjectUpdates { get; set; }
    public DbSet<UserPriority> UserPriorities { get; set; }
    public DbSet<UserPriorityUpdate> UserPriorityUpdates { get; set; }
    public DbSet<AuditLog> AuditLog { get; set; }
    public DbSet<AccountCode> AccountCodes { get; set; }
    public DbSet<CostCentre> CostCentres { get; set; }
    public DbSet<AppSetting> AppSettings { get; set; }
    public DbSet<Supplier> Suppliers { get; set; }

    // MAINTENANCE PLANNING (mnt schema; see Maintenance/MntEntities.cs)
    public DbSet<MntDepartment> MntDepartments { get; set; }
    public DbSet<MntMachineGroup> MntMachineGroups { get; set; }
    public DbSet<MntMachineType> MntMachineTypes { get; set; }
    public DbSet<MntMachine> MntMachines { get; set; }
    public DbSet<MntRule> MntRules { get; set; }
    public DbSet<MntRuleAudit> MntRuleAudits { get; set; }
    public DbSet<MntTask> MntTasks { get; set; }
    public DbSet<MntMachineTaskState> MntMachineTaskStates { get; set; }
    public DbSet<MntManualHourReading> MntManualHourReadings { get; set; }
    public DbSet<MntShiftPattern> MntShiftPatterns { get; set; }
    public DbSet<MntLabourPerson> MntLabourPeople { get; set; }
    public DbSet<MntLabourAbsence> MntLabourAbsences { get; set; }
    public DbSet<MntLabourAddition> MntLabourAdditions { get; set; }
    public DbSet<MntPlan> MntPlans { get; set; }
    public DbSet<MntCompletion> MntCompletions { get; set; }
    public DbSet<MntPlanChange> MntPlanChanges { get; set; }
    public DbSet<MntOneOffJob> MntOneOffJobs { get; set; }
    public DbSet<MntIssuedWeek> MntIssuedWeeks { get; set; }
    public DbSet<MntJobTemplate> MntJobTemplates { get; set; }
    public DbSet<MntReportedIssue> MntReportedIssues { get; set; }
    public DbSet<MntCurrentHours> MntCurrentHours { get; set; }

    // FEATURE FLAGS + MY TASKS (see Tasks/TaskEntities.cs)
    public DbSet<Feature> Features { get; set; }
    public DbSet<UserFeature> UserFeatures { get; set; }
    public DbSet<TaskItem> Tasks { get; set; }
    public DbSet<TaskComment> TaskComments { get; set; }
    public DbSet<TaskRepeat> TaskRepeats { get; set; }
    public DbSet<DiaryEntry> DiaryEntries { get; set; }   // see Tasks/WorkBoard.cs
    public DbSet<WorkRisk> WorkRisks { get; set; }

    // MEETINGS (see Meetings/MeetingEntities.cs)
    public DbSet<Meeting> Meetings { get; set; }
    public DbSet<MeetingAttendee> MeetingAttendees { get; set; }
    public DbSet<MeetingDecision> MeetingDecisions { get; set; }
    public DbSet<MeetingRevision> MeetingRevisions { get; set; }
    public DbSet<MeetingCarriedAction> MeetingCarriedActions { get; set; }
    public DbSet<ProjectNote> ProjectNotes { get; set; }
    public DbSet<TaskSchedule> TaskSchedules { get; set; }
    public DbSet<CalendarFeedKey> CalendarFeedKeys { get; set; }
    public DbSet<CalendarBusy> CalendarBusy { get; set; }

    // CLAUDE ACCESS (see Mcp/McpAccess.cs)
    public DbSet<ApiKey> ApiKeys { get; set; }
    public DbSet<McpAuditEntry> McpAuditLog { get; set; }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        
        modelBuilder.Entity<HolidayGroup>(entity =>
        {
            entity.ToTable("HolidayGroups", "admin");
            entity.HasKey(e => e.HolidayGroupId);
            entity.Property(e => e.GroupName).HasMaxLength(100);
        });

        modelBuilder.Entity<UserHolidayGroup>(entity =>
        {
            entity.ToTable("UserHolidayGroups", "admin");
            entity.HasKey(e => e.UserHolidayGroupId);
        });

        base.OnModelCreating(modelBuilder);

        MntModel.Configure(modelBuilder);
        TaskModel.Configure(modelBuilder);
        WorkBoardModel.Configure(modelBuilder);
        MeetingModel.Configure(modelBuilder);
        ProjectNote.Configure(modelBuilder);
        PlannerModel.Configure(modelBuilder);
        McpModel.Configure(modelBuilder);

        // SECURITY
        modelBuilder.Entity<User>(entity =>
        {
            entity.ToTable("Users", "security");
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.Username).HasMaxLength(100).IsRequired();
            entity.Property(e => e.FullName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Email).HasMaxLength(250);
            entity.Property(e => e.PasswordHash).HasMaxLength(500).IsRequired();
            entity.Property(e => e.SalaryNumber).HasMaxLength(50);
            entity.Property(e => e.HourlyRate).HasPrecision(18, 2);
        });

        modelBuilder.Entity<Role>(entity =>
        {
            entity.ToTable("Roles", "security");
            entity.HasKey(e => e.RoleId);
            entity.Property(e => e.RoleName).HasMaxLength(100).IsRequired();
        });

        modelBuilder.Entity<UserRole>(entity =>
        {
            entity.ToTable("UserRoles", "security");
            entity.HasKey(e => e.UserRoleId);
        });

        modelBuilder.Entity<Department>(entity =>
        {
            entity.ToTable("Departments", "security");
            entity.HasKey(e => e.DepartmentId);
            entity.Property(e => e.DepartmentName).HasMaxLength(150).IsRequired();
        });

        modelBuilder.Entity<WorkingPattern>(entity =>
        {
            entity.ToTable("WorkingPatterns", "security");
            entity.HasKey(e => e.WorkingPatternId);
            entity.Property(e => e.PatternName).HasMaxLength(150).IsRequired();
            entity.Property(e => e.WeeklyHours).HasPrecision(6, 2);
        });

        // PROJECTS
        modelBuilder.Entity<Project>(entity =>
        {
            entity.ToTable("Projects", "projects");
            entity.HasKey(e => e.ProjectId);
            entity.Property(e => e.ProjectCode).HasMaxLength(50);
            entity.Property(e => e.ProjectNumber).HasMaxLength(20);
            entity.Property(e => e.ProjectFolderUrl).HasMaxLength(1000);
            entity.Property(e => e.LifecycleStage).HasMaxLength(50);
            entity.Property(e => e.ProjectType).HasMaxLength(100);
            entity.Property(e => e.StartFY).HasMaxLength(7);
            entity.Property(e => e.EndFY).HasMaxLength(7);
            entity.Property(e => e.ProjectName).HasMaxLength(250).IsRequired();
            entity.Property(e => e.InternalOrderNumber).HasMaxLength(100);
            entity.Property(e => e.Status).HasMaxLength(50);
            entity.Property(e => e.BudgetHours).HasPrecision(18, 2);
            entity.Property(e => e.BudgetCost).HasPrecision(18, 2);
            entity.Property(e => e.ForecastEndDate).HasColumnType("date");
        });

        // PROJECT ALLOCATIONS (team members + their allocated hours)
        modelBuilder.Entity<ProjectAllocation>(entity =>
        {
            entity.ToTable("ProjectAllocations", "projects");
            entity.HasKey(e => e.ProjectAllocationId);
            entity.Property(e => e.AllocatedHours).HasPrecision(18, 2);
            entity.HasIndex(e => e.ProjectId);
        });

        // PROJECT PHASES (stages with their own dates and people; EndDate inclusive)
        modelBuilder.Entity<ProjectPhase>(entity =>
        {
            entity.ToTable("ProjectPhases", "projects");
            entity.HasKey(e => e.ProjectPhaseId);
            entity.Property(e => e.PhaseName).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Notes).HasMaxLength(500);
            entity.Property(e => e.StartDate).HasColumnType("date");
            entity.Property(e => e.EndDate).HasColumnType("date");
            entity.HasIndex(e => e.ProjectId);
        });

        modelBuilder.Entity<ProjectPhaseMember>(entity =>
        {
            entity.ToTable("ProjectPhaseMembers", "projects");
            entity.HasKey(e => new { e.ProjectPhaseId, e.UserId });
            entity.Property(e => e.PlannedHours).HasColumnType("decimal(7,2)");
            entity.Property(e => e.StartDate).HasColumnType("date");
            entity.Property(e => e.EndDate).HasColumnType("date");
        });

        modelBuilder.Entity<ProjectEstimate>(entity =>
        {
            entity.ToTable("ProjectEstimates", "projects");
            entity.HasKey(e => e.ProjectEstimateId);
            entity.Property(e => e.HoursToComplete).HasColumnType("decimal(7,2)");
            entity.Property(e => e.AsOfDate).HasColumnType("date");
            entity.Property(e => e.Notes).HasMaxLength(500);
            entity.HasIndex(e => new { e.ProjectId, e.UserId });
        });

        // TIMESHEETS
        modelBuilder.Entity<TimesheetWeek>(entity =>
        {
            entity.ToTable("TimesheetWeeks", "timesheets");
            entity.HasKey(e => e.TimesheetWeekId);
            entity.Property(e => e.AllocatedHours).HasPrecision(18, 2);
        });

        modelBuilder.Entity<TimesheetEntry>(entity =>
        {
            entity.ToTable("TimesheetEntries", "timesheets");
            entity.HasKey(e => e.TimesheetEntryId);
            entity.Property(e => e.WorkType).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Hours).HasPrecision(18, 2);
            entity.Property(e => e.Notes).HasMaxLength(1000);
        });

        modelBuilder.Entity<ExtraHoursLedger>(entity =>
        {
            entity.ToTable("ExtraHoursLedger", "timesheets");
            entity.HasKey(e => e.ExtraHoursLedgerId);
            entity.Property(e => e.Hours).HasPrecision(18, 2);
            entity.Property(e => e.EntryType).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Reason).HasMaxLength(1000);
        });

        // HOLIDAYS
        modelBuilder.Entity<HolidayRequest>(entity =>
        {
            // SQL Server table has enabled triggers.
            // Tell EF Core not to use OUTPUT without INTO for INSERT/UPDATE/DELETE.
            entity.ToTable("HolidayRequests", "holidays", tb =>
            {
                tb.HasTrigger("TR_HolidayRequests_EnforceGroupMaxPeopleOff");
            });

            entity.HasKey(e => e.HolidayRequestId);
            entity.Property(e => e.HoursPerDay).HasPrecision(18, 2);
            entity.Property(e => e.Status).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Notes).HasMaxLength(1000);
        });

        modelBuilder.Entity<BankHoliday>(entity =>
        {
            entity.ToTable("BankHolidays", "holidays");
            entity.HasKey(e => e.BankHolidayId);
            entity.Property(e => e.HolidayName).HasMaxLength(250).IsRequired();
        });

        // COSTS
        modelBuilder.Entity<CostReport>(entity =>
        {
            entity.ToTable("CostReports", "costs");
            entity.HasKey(e => e.CostReportId);
            entity.Property(e => e.CostType).HasMaxLength(20).IsRequired();
            entity.Property(e => e.RequisitionNumber).HasMaxLength(100);
            entity.Property(e => e.SupplierName).HasMaxLength(250);
            entity.Property(e => e.Amount).HasPrecision(18, 2);
            entity.Property(e => e.InternalAccountNumber).HasMaxLength(100);
            entity.Property(e => e.OpexAccountNumber).HasMaxLength(100);
            entity.Property(e => e.CostCentreCode).HasMaxLength(100);
            entity.Property(e => e.Notes).HasMaxLength(1000);
        });

        // OVERTIME
        modelBuilder.Entity<OvertimeEntry>(entity =>
        {
            entity.ToTable("OvertimeEntries", "overtime");
            entity.HasKey(e => e.OvertimeEntryId);
            entity.Property(e => e.Hours).HasPrecision(18, 2);
            entity.Property(e => e.HourlyRate).HasPrecision(18, 2);
            entity.Property(e => e.Pay).HasPrecision(18, 2);
            entity.Property(e => e.Reason).HasMaxLength(1000);
            entity.Property(e => e.Status).HasMaxLength(20);
            entity.Property(e => e.ApprovalType).HasMaxLength(20);
            entity.Property(e => e.RejectionReason).HasMaxLength(1000);
            entity.Property(e => e.AreaName).HasMaxLength(100);
            entity.Property(e => e.ChargeCode).HasMaxLength(50);
            entity.Property(e => e.TimeType).HasMaxLength(50);
            entity.Property(e => e.ActivityName).HasMaxLength(150);
            entity.Property(e => e.ActivityCategory).HasMaxLength(100);
            entity.Property(e => e.Auth).HasMaxLength(100);
            entity.HasIndex(e => e.UserId);
            entity.HasIndex(e => e.Status);
            entity.HasIndex(e => e.WorkDate);
        });

        modelBuilder.Entity<CreditLedgerEntry>(entity =>
        {
            entity.ToTable("CreditLedger", "overtime");
            entity.HasKey(e => e.CreditLedgerEntryId);
            entity.Property(e => e.Hours).HasPrecision(18, 2);
            entity.Property(e => e.EntryType).HasMaxLength(20);
            entity.Property(e => e.Notes).HasMaxLength(1000);
            entity.HasIndex(e => e.UserId);
        });

        // ADMIN
        modelBuilder.Entity<DepartmentHolidayCap>(entity =>
        {
            entity.ToTable("DepartmentHolidayCaps", "admin");
            entity.HasKey(e => e.DepartmentHolidayCapId);
            entity.Property(e => e.HolidayGroupName).HasMaxLength(100).IsRequired();
            entity.HasIndex(e => e.HolidayGroupName).IsUnique();
        });

        modelBuilder.Entity<Supplier>(entity =>
        {
            entity.ToTable("Suppliers", "costs");
            entity.HasKey(e => e.SupplierId);
            entity.Property(e => e.SupplierName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.VendorCode).HasMaxLength(50);
        });

        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.ToTable("AuditLog", "admin");
            entity.HasKey(e => e.AuditLogId);
            entity.Property(e => e.Action).HasMaxLength(50).IsRequired();
            entity.Property(e => e.EntityType).HasMaxLength(100).IsRequired();
            entity.Property(e => e.EntityId).HasMaxLength(50);
            entity.Property(e => e.UserName).HasMaxLength(200);
        });

        modelBuilder.Entity<AccountCode>(entity =>
        {
            entity.ToTable("AccountCodes", "costs");
            entity.HasKey(e => e.Code);
            entity.Property(e => e.Code).HasColumnName("AccountCode").HasMaxLength(50);
            entity.Property(e => e.AccountDescription).HasMaxLength(250);
            entity.Property(e => e.AccountType).HasMaxLength(50);
        });

        modelBuilder.Entity<CostCentre>(entity =>
        {
            entity.ToTable("CostCentres", "costs");
            entity.HasKey(e => e.CostCentreCode);
            entity.Property(e => e.CostCentreCode).HasMaxLength(50);
            entity.Property(e => e.CostCentreDescription).HasMaxLength(250);
        });

        modelBuilder.Entity<AppSetting>(entity =>
        {
            entity.ToTable("AppSettings", "admin");
            entity.HasKey(e => e.AppSettingId);
            entity.Property(e => e.SettingKey).HasMaxLength(100).IsRequired();
            entity.Property(e => e.SettingValue).HasMaxLength(1000);
        });

        modelBuilder.Entity<Supplier>(entity =>
        {
            entity.ToTable("Suppliers", "costs");
            entity.HasKey(e => e.SupplierId);
            entity.Property(e => e.SupplierName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.VendorCode).HasMaxLength(50);
        });

        modelBuilder.Entity<PresenceEntry>(entity =>
        {
            entity.ToTable("PresenceEntries", "holidays");
            entity.HasKey(e => e.PresenceEntryId);
            entity.Property(e => e.PresenceType).HasMaxLength(50).IsRequired();
            entity.Property(e => e.Notes).HasMaxLength(500);
        });

        modelBuilder.Entity<StandingAllocation>(entity =>
        {
            entity.ToTable("StandingAllocations", "projects");
            entity.HasKey(e => e.StandingAllocationId);
            entity.Property(e => e.Label).HasMaxLength(100).IsRequired();
            entity.Property(e => e.Percentage).HasColumnType("decimal(5,2)");
        });

        modelBuilder.Entity<ProjectUpdate>(entity =>
        {
            entity.ToTable("ProjectUpdates", "projects");
            entity.HasKey(e => e.ProjectUpdateId);
            entity.Property(e => e.MonthYear).HasMaxLength(7).IsRequired();   // 'YYYY-MM'
            entity.Property(e => e.UpdateText).HasMaxLength(4000);
            entity.Property(e => e.PlannedText).HasMaxLength(4000);
        });

        modelBuilder.Entity<UserPriority>(entity =>
        {
            entity.ToTable("UserPriorities", "projects");
            entity.HasKey(e => e.UserPriorityId);
            entity.Property(e => e.MonthYear).HasMaxLength(7).IsRequired();   // 'YYYY-MM'
            entity.Property(e => e.Title).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Status).HasMaxLength(20).IsRequired();
            entity.Property(e => e.ClosingNote).HasMaxLength(2000);
        });

        modelBuilder.Entity<UserPriorityUpdate>(entity =>
        {
            entity.ToTable("UserPriorityUpdates", "projects");
            entity.HasKey(e => e.UserPriorityUpdateId);
            entity.Property(e => e.RagStatus).HasMaxLength(10).IsRequired();
            entity.Property(e => e.UpdateText).HasMaxLength(2000).IsRequired();
        });

        modelBuilder.Entity<HolidayGroupUser>(entity =>
        {
            entity.ToTable("HolidayGroupUsers", "admin");
            entity.HasKey(e => e.HolidayGroupUserId);
            entity.HasIndex(e => new { e.DepartmentHolidayCapId, e.UserId }).IsUnique();
        });
    }
}

// ============================================================
// ENTITY CLASSES
// ============================================================

public class User
{
    public int UserId { get; set; }
    public string Username { get; set; } = "";
    public string FullName { get; set; } = "";
    public string? Email { get; set; }
    [System.Text.Json.Serialization.JsonIgnore] public string PasswordHash { get; set; } = "";   // never leaves the server
    public int? DepartmentId { get; set; }
    public int? WorkingPatternId { get; set; }
    public string? SalaryNumber { get; set; }
    public decimal? HourlyRate { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
}

public class Role
{
    public int RoleId { get; set; }
    public string RoleName { get; set; } = "";
}

public class UserRole
{
    public int UserRoleId { get; set; }
    public int UserId { get; set; }
    public int RoleId { get; set; }
}

public class Department
{
    public int DepartmentId { get; set; }
    public string DepartmentName { get; set; } = "";
    public bool IsActive { get; set; } = true;
}

public class WorkingPattern
{
    public int WorkingPatternId { get; set; }
    public string PatternName { get; set; } = "";
    public decimal WeeklyHours { get; set; }
    public bool Monday { get; set; } = true;
    public bool Tuesday { get; set; } = true;
    public bool Wednesday { get; set; } = true;
    public bool Thursday { get; set; } = true;
    public bool Friday { get; set; } = true;
    public bool Saturday { get; set; } = false;
    public bool Sunday { get; set; } = false;
    public bool IsDefault { get; set; }
    public bool IsActive { get; set; } = true;
}

public class Project
{
    public int ProjectId { get; set; }
    public string? ProjectCode { get; set; }
    public string? ProjectNumber { get; set; }   // display id e.g. PD-001-26
    public int? ProjectSeq { get; set; }          // the continuous sequence number (1,2,3…)
    public string ProjectName { get; set; } = "";
    public int? ProjectManagerUserId { get; set; }
    public decimal? BudgetHours { get; set; }
    public decimal? BudgetCost { get; set; }
    public string? InternalOrderNumber { get; set; }
    public DateTime? StartDate { get; set; }
    public DateTime? TargetEndDate { get; set; }
    // When an overrunning project is now expected to finish (set with an estimate to complete).
    // TargetEndDate stays as the plan; null = no forecast (add_project_forecast_end.sql)
    public DateTime? ForecastEndDate { get; set; }
    public string? Status { get; set; }
    public string? ProjectFolderUrl { get; set; }
    public string? LifecycleStage { get; set; }   // Concept / Development / Delivery
    public string? ProjectType { get; set; }       // benefit category (10 options)
    public string? StartFY { get; set; }            // e.g. "2026/27" — derived from StartDate
    public string? EndFY { get; set; }              // e.g. "2027/28" — derived from TargetEndDate
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
}

public class ProjectAllocation
{
    public int ProjectAllocationId { get; set; }
    public int ProjectId { get; set; }
    public int UserId { get; set; }
    public decimal AllocatedHours { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class ProjectPhase
{
    public int       ProjectPhaseId  { get; set; }
    public int       ProjectId       { get; set; }
    public string    PhaseName       { get; set; } = "";
    public DateTime  StartDate       { get; set; }
    public DateTime  EndDate         { get; set; }   // inclusive, like Projects.TargetEndDate
    public int       SortOrder       { get; set; }
    public string?   Notes           { get; set; }
    public int?      CreatedByUserId { get; set; }
    public DateTime  CreatedAt       { get; set; } = DateTime.UtcNow;
    public int?      UpdatedByUserId { get; set; }
    public DateTime? UpdatedAt       { get; set; }
}

public class ProjectPhaseMember
{
    public int ProjectPhaseId { get; set; }
    public int UserId         { get; set; }
    // Hours set for this person on this phase (e.g. an overrun phase): a budget of its own on top
    // of their planned hours on the project (add_phase_member_hours.sql)
    public decimal? PlannedHours { get; set; }
    // This person's own dates within the phase (both null = the whole phase). Inclusive, like the
    // phase's; they move with the phase (add_phase_member_dates.sql)
    public DateTime? StartDate { get; set; }
    public DateTime? EndDate   { get; set; }
}

// Estimate to complete: the hours a person still needs on a project from AsOfDate on. Each save
// adds a row (history); the latest row per project × person is the current one, and a row with
// HoursToComplete NULL clears it (back to planned hours less booked). See add_project_estimates.sql.
public class ProjectEstimate
{
    public int      ProjectEstimateId { get; set; }
    public int      ProjectId         { get; set; }
    public int      UserId            { get; set; }
    public decimal? HoursToComplete   { get; set; }
    public DateTime AsOfDate          { get; set; }   // time booked from this date on counts against it
    public string?  Notes             { get; set; }
    public int?     SetByUserId       { get; set; }
    public DateTime SetAt             { get; set; } = DateTime.UtcNow;
}

public class TimesheetWeek
{
    public int TimesheetWeekId { get; set; }
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
    public decimal AllocatedHours { get; set; }
    public bool Submitted { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public bool Approved { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class TimesheetEntry
{
    public int      TimesheetEntryId { get; set; }
    public int      TimesheetWeekId  { get; set; }
    public DateTime EntryDate        { get; set; }
    public string   WorkType         { get; set; } = "";
    public int?     DepartmentId     { get; set; }
    public int?     ProjectId        { get; set; }
    public decimal  Hours            { get; set; }
    public string?  Notes            { get; set; }
    public string?  SubCategory      { get; set; }
    public int?     TaskId           { get; set; }   // projects.Tasks, when logged from My Day
    public DateTime CreatedAt        { get; set; }
}

public class ExtraHoursLedger
{
    public int ExtraHoursLedgerId { get; set; }
    public int UserId { get; set; }
    public DateTime EntryDate { get; set; }
    public decimal Hours { get; set; }
    public string EntryType { get; set; } = "";
    public string? Reason { get; set; }
    public int? RelatedHolidayRequestId { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class HolidayRequest
{
    public int HolidayRequestId { get; set; }
    public int UserId { get; set; }
    public DateTime StartDate { get; set; }
    public DateTime EndDate { get; set; }
    public decimal HoursPerDay { get; set; }
    public bool IsHalfDay { get; set; }
    public bool UsesExtraHoursWorked { get; set; }
    public string Status { get; set; } = "";
    public string? Notes { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? CancelledAt { get; set; }
}

public class BankHoliday
{
    public int BankHolidayId { get; set; }
    public DateTime HolidayDate { get; set; }
    public string HolidayName { get; set; } = "";
}

public class CostReport
{
    public int CostReportId { get; set; }
    public string CostType { get; set; } = "";
    public string? RequisitionNumber { get; set; }
    public DateTime RequisitionDate { get; set; }
    public string? SupplierName { get; set; }
    public decimal Amount { get; set; }
    public int? ProjectId { get; set; }
    public string? AccountCode { get; set; }
    public string? InternalAccountNumber { get; set; }
    public string? OpexAccountNumber { get; set; }
    public string? CostCentreCode { get; set; }
    public int? DepartmentId { get; set; }
    public int? CreatedByUserId { get; set; }
    public string? Notes { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class OvertimeEntry
{
    public int OvertimeEntryId { get; set; }
    public int UserId { get; set; }
    public DateTime WorkDate { get; set; }
    public DateTime? StartDateTime { get; set; }
    public DateTime? EndDateTime { get; set; }
    public decimal Hours { get; set; }
    public string? TimeType { get; set; }
    public string? AreaName { get; set; }
    public string? ChargeCode { get; set; }            // charge / cost code (from spreadsheet)
    public string? ActivityName { get; set; }
    public string? ActivityCategory { get; set; }
    public string Reason { get; set; } = "";           // "Notes" in the spreadsheet
    public decimal? HourlyRate { get; set; }           // rate snapshot at time of logging
    public decimal? Pay { get; set; }                  // Hours * HourlyRate (snapshot)
    public string? Auth { get; set; }                  // authoriser (set to approver on approval)
    public string Status { get; set; } = "Pending";   // Pending / Approved / Rejected
    public string? ApprovalType { get; set; }          // Paid / Credit (null until approved)
    public int? ApprovedByUserId { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? RejectionReason { get; set; }
    public int? CreatedByUserId { get; set; }          // audit: who logged it
    public DateTime CreatedAt { get; set; }
    public int? LastUpdatedByUserId { get; set; }      // audit: who last changed it
    public DateTime? LastUpdatedAt { get; set; }
}

public class CreditLedgerEntry
{
    public int CreditLedgerEntryId { get; set; }
    public int UserId { get; set; }
    public string EntryType { get; set; } = "";        // Earned / Taken / Adjustment
    public decimal Hours { get; set; }                 // + earned, - taken
    public int? SourceOvertimeEntryId { get; set; }
    public string? Notes { get; set; }
    public int? CreatedByUserId { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class DepartmentHolidayCap
{
    public int DepartmentHolidayCapId { get; set; }
    public string HolidayGroupName { get; set; } = "";
    public int MaxPeopleOff { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
    public DateTime? UpdatedAt { get; set; }
}


public class HolidayGroupUser
{
    public int HolidayGroupUserId { get; set; }
    public int DepartmentHolidayCapId { get; set; }
    public int UserId { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
}

public class HolidayGroup
{
    public int      HolidayGroupId { get; set; }
    public string   GroupName      { get; set; } = "";
    public int      MaxPeopleOff   { get; set; }
    public bool     IsActive       { get; set; } = true;
    public DateTime CreatedAt      { get; set; } = DateTime.UtcNow;
}

public class UserHolidayGroup
{
    public int      UserHolidayGroupId { get; set; }
    public int      HolidayGroupId     { get; set; }
    public int      UserId             { get; set; }
    public bool     IsActive           { get; set; } = true;
    public DateTime CreatedAt          { get; set; } = DateTime.UtcNow;
}
public class AuditLog
{
    public int      AuditLogId { get; set; }
    public int?     UserId     { get; set; }
    public string?  UserName   { get; set; }
    public string   Action     { get; set; } = "";
    public string   EntityType { get; set; } = "";
    public string?  EntityId   { get; set; }
    public string?  OldValues  { get; set; }
    public string?  NewValues  { get; set; }
    public string?  IpAddress  { get; set; }
    public DateTime CreatedAt  { get; set; } = DateTime.UtcNow;
}

public class AccountCode
{
    public string  Code                    { get; set; } = "";
    public string  AccountDescription      { get; set; } = "";
    public string? AccountType             { get; set; }
    public string? AccountGroup            { get; set; }
    public string? AccountGroupDescription { get; set; }
    public bool    IsActive                { get; set; } = true;
}

public class CostCentre
{
    public string CostCentreCode        { get; set; } = "";
    public string CostCentreDescription { get; set; } = "";
    public bool   IsActive              { get; set; } = true;
}

public class AppSetting
{
    public int    AppSettingId { get; set; }
    public string SettingKey   { get; set; } = "";
    public string SettingValue { get; set; } = "";
}

public class Supplier
{
    public int      SupplierId   { get; set; }
    public string   SupplierName { get; set; } = "";
    public string?  VendorCode   { get; set; }
    public bool     IsActive     { get; set; } = true;
    public DateTime CreatedAt    { get; set; } = DateTime.UtcNow;
}

public class PresenceEntry
{
    public int      PresenceEntryId { get; set; }
    public int      UserId          { get; set; }
    public DateTime StartDate       { get; set; }
    public DateTime EndDate         { get; set; }
    public string   PresenceType    { get; set; } = "";
    public string?  Notes           { get; set; }
    public DateTime CreatedAt       { get; set; } = DateTime.UtcNow;
}

public class StandingAllocation
{
    public int      StandingAllocationId { get; set; }
    public int      UserId               { get; set; }
    public string   Label                { get; set; } = "";
    public decimal  Percentage           { get; set; }
    public bool     IsActive             { get; set; } = true;
    public DateTime CreatedAt            { get; set; } = DateTime.UtcNow;
}

public class ProjectUpdate
{
    public int      ProjectUpdateId { get; set; }
    public int      ProjectId       { get; set; }
    public string   MonthYear       { get; set; } = "";   // 'YYYY-MM'
    public string   UpdateText      { get; set; } = "";   // progress this month
    public string?  PlannedText     { get; set; }         // planned for next month
    public bool     IsSubmitted     { get; set; } = false; // draft until submitted
    public int      CreatedByUserId { get; set; }
    public DateTime CreatedAt       { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt       { get; set; } = DateTime.UtcNow;
}

public class UserPriority
{
    public int       UserPriorityId { get; set; }
    public int       UserId         { get; set; }
    public string    MonthYear      { get; set; } = "";       // 'YYYY-MM' the priority was set for
    public string    Title          { get; set; } = "";
    public string    Status         { get; set; } = "Open";   // Open / Closed
    public string?   ClosingNote    { get; set; }
    public DateTime  CreatedAt      { get; set; } = DateTime.UtcNow;
    public DateTime? ClosedAt       { get; set; }
}

public class UserPriorityUpdate
{
    public int      UserPriorityUpdateId { get; set; }
    public int      UserPriorityId       { get; set; }
    public string   RagStatus            { get; set; } = "Green";   // Green / Amber / Red
    public string   UpdateText           { get; set; } = "";
    public DateTime CreatedAt            { get; set; } = DateTime.UtcNow;
}
