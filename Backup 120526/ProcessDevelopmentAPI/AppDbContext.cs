using Microsoft.EntityFrameworkCore;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options)
        : base(options)
    {
    }

    public DbSet<User> Users { get; set; }
    public DbSet<Role> Roles { get; set; }
    public DbSet<UserRole> UserRoles { get; set; }
    public DbSet<Department> Departments { get; set; }
    public DbSet<WorkingPattern> WorkingPatterns { get; set; }

    public DbSet<Project> Projects { get; set; }

    public DbSet<TimesheetWeek> TimesheetWeeks { get; set; }
    public DbSet<TimesheetEntry> TimesheetEntries { get; set; }
    public DbSet<ExtraHoursLedger> ExtraHoursLedger { get; set; }

    public DbSet<HolidayRequest> HolidayRequests { get; set; }
    public DbSet<BankHoliday> BankHolidays { get; set; }

    public DbSet<CostReport> CostReports { get; set; }
    public DbSet<DepartmentHolidayCap> DepartmentHolidayCaps { get; set; }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // SECURITY
        modelBuilder.Entity<User>(entity =>
        {
            entity.ToTable("Users", "security");
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.Username).HasMaxLength(100).IsRequired();
            entity.Property(e => e.FullName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Email).HasMaxLength(250);
            entity.Property(e => e.PasswordHash).HasMaxLength(500).IsRequired();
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
            entity.Property(e => e.ProjectName).HasMaxLength(250).IsRequired();
            entity.Property(e => e.InternalOrderNumber).HasMaxLength(100);
            entity.Property(e => e.Status).HasMaxLength(50);
            entity.Property(e => e.BudgetHours).HasPrecision(18, 2);
            entity.Property(e => e.BudgetCost).HasPrecision(18, 2);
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
            entity.ToTable("HolidayRequests", "holidays");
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

        // ADMIN
        modelBuilder.Entity<DepartmentHolidayCap>(entity =>
        {
            entity.ToTable("DepartmentHolidayCaps", "admin");
            entity.HasKey(e => e.DepartmentHolidayCapId);
            entity.Property(e => e.HolidayGroupName).HasMaxLength(100).IsRequired();
            entity.HasIndex(e => e.HolidayGroupName).IsUnique();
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
    public string PasswordHash { get; set; } = "";
    public int? DepartmentId { get; set; }
    public int? WorkingPatternId { get; set; }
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
    public string ProjectName { get; set; } = "";
    public int? ProjectManagerUserId { get; set; }
    public decimal? BudgetHours { get; set; }
    public decimal? BudgetCost { get; set; }
    public string? InternalOrderNumber { get; set; }
    public DateTime? StartDate { get; set; }
    public DateTime? TargetEndDate { get; set; }
    public string? Status { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; }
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
    public int TimesheetEntryId { get; set; }
    public int TimesheetWeekId { get; set; }
    public DateTime EntryDate { get; set; }
    public string WorkType { get; set; } = "";
    public int? DepartmentId { get; set; }
    public int? ProjectId { get; set; }
    public decimal Hours { get; set; }
    public string? Notes { get; set; }
    public DateTime CreatedAt { get; set; }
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
    public string? InternalAccountNumber { get; set; }
    public string? OpexAccountNumber { get; set; }
    public string? CostCentreCode { get; set; }
    public int? DepartmentId { get; set; }
    public int? CreatedByUserId { get; set; }
    public string? Notes { get; set; }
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
