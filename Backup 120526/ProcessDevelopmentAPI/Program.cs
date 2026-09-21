using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection")));

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowLocalFrontend", policy =>
    {
        policy.AllowAnyOrigin()
            .AllowAnyHeader()
            .AllowAnyMethod();
    });
});

var jwtKey = builder.Configuration["Jwt:Key"]!;
var jwtIssuer = builder.Configuration["Jwt:Issuer"]!;
var jwtAudience = builder.Configuration["Jwt:Audience"]!;

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = jwtIssuer,
        ValidAudience = jwtAudience,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey))
    };
});

builder.Services.AddAuthorization();
builder.Services.AddControllers();

var app = builder.Build();

app.UseCors("AllowLocalFrontend");
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.MapGet("/api/health", () =>
{
    return Results.Ok(new
    {
        status = "ok",
        message = "Process Development API is running"
    });
});

// ============================================================
// AUTH
// ============================================================

app.MapPost("/api/auth/login", async (LoginRequest request, AppDbContext db) =>
{
    var user = await db.Users
        .FirstOrDefaultAsync(u => u.Username == request.Username && u.IsActive);

    if (user == null)
    {
        return Results.Unauthorized();
    }

    bool passwordOk;

    if (!string.IsNullOrWhiteSpace(user.PasswordHash) && user.PasswordHash.StartsWith("$2"))
    {
        passwordOk = BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash);
    }
    else
    {
        passwordOk = user.PasswordHash == request.Password;

        if (passwordOk)
        {
            user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password);
            await db.SaveChangesAsync();
        }
    }

    if (!passwordOk)
    {
        return Results.Unauthorized();
    }

    var roles = await db.UserRoles
        .Where(ur => ur.UserId == user.UserId)
        .Join(db.Roles,
            ur => ur.RoleId,
            r => r.RoleId,
            (ur, r) => r.RoleName)
        .ToListAsync();

    var claims = new List<Claim>
    {
        new Claim(ClaimTypes.NameIdentifier, user.UserId.ToString()),
        new Claim(ClaimTypes.Name, user.Username),
        new Claim("fullName", user.FullName)
    };

    foreach (var role in roles)
    {
        claims.Add(new Claim(ClaimTypes.Role, role));
    }

    var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey));
    var credentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

    var token = new JwtSecurityToken(
        issuer: jwtIssuer,
        audience: jwtAudience,
        claims: claims,
        expires: DateTime.UtcNow.AddHours(8),
        signingCredentials: credentials);

    var tokenString = new JwtSecurityTokenHandler().WriteToken(token);

    return Results.Ok(new
    {
        token = tokenString,
        user = new
        {
            user.UserId,
            user.Username,
            user.FullName,
            user.Email,
            user.DepartmentId,
            user.WorkingPatternId,
            roles
        }
    });
});

// ============================================================
// LOOKUPS
// ============================================================

app.MapGet("/api/departments", async (AppDbContext db) =>
{
    var departments = await db.Departments
        .Where(d => d.IsActive)
        .OrderBy(d => d.DepartmentName)
        .ToListAsync();

    return Results.Ok(departments);
});

app.MapGet("/api/users", async (AppDbContext db) =>
{
    var users = await db.Users
        .Where(u => u.IsActive)
        .OrderBy(u => u.FullName)
        .Select(u => new
        {
            u.UserId,
            u.Username,
            u.FullName,
            u.Email,
            u.DepartmentId,
            u.WorkingPatternId,
            u.IsActive,
            u.CreatedAt
        })
        .ToListAsync();

    return Results.Ok(users);
});

app.MapGet("/api/working-patterns", async (AppDbContext db) =>
{
    var patterns = await db.WorkingPatterns
        .Where(w => w.IsActive)
        .OrderBy(w => w.PatternName)
        .ToListAsync();

    return Results.Ok(patterns);
});

app.MapGet("/api/bank-holidays", async (DateTime? from, DateTime? to, AppDbContext db) =>
{
    var dateFrom = (from ?? new DateTime(DateTime.Today.Year, 1, 1)).Date;
    var dateTo = (to ?? new DateTime(DateTime.Today.Year, 12, 31)).Date;

    var bankHolidays = await db.BankHolidays
        .Where(b => b.HolidayDate >= dateFrom && b.HolidayDate <= dateTo)
        .OrderBy(b => b.HolidayDate)
        .ToListAsync();

    return Results.Ok(bankHolidays);
});

// ============================================================
// ADMIN - DEPARTMENT HOLIDAY CAPS
// ============================================================

app.MapGet("/api/admin/department-holiday-caps", async (AppDbContext db) =>
{
    var caps = await db.DepartmentHolidayCaps
        .Where(c => c.IsActive)
        .OrderBy(c => c.HolidayGroupName)
        .ToListAsync();

    return Results.Ok(caps);
});

app.MapPost("/api/admin/department-holiday-caps/save", async (SaveDepartmentHolidayCapsRequest request, AppDbContext db) =>
{
    foreach (var item in request.Caps)
    {
        if (string.IsNullOrWhiteSpace(item.HolidayGroupName))
        {
            continue;
        }

        var cap = await db.DepartmentHolidayCaps
            .FirstOrDefaultAsync(c => c.HolidayGroupName == item.HolidayGroupName);

        if (cap == null)
        {
            db.DepartmentHolidayCaps.Add(new DepartmentHolidayCap
            {
                HolidayGroupName = item.HolidayGroupName,
                MaxPeopleOff = item.MaxPeopleOff,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            });
        }
        else
        {
            cap.MaxPeopleOff = item.MaxPeopleOff;
            cap.IsActive = true;
            cap.UpdatedAt = DateTime.UtcNow;
        }
    }

    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Department holiday caps saved."
    });
});

// ============================================================
// PROJECTS
// ============================================================

app.MapGet("/api/projects", async (AppDbContext db) =>
{
    var projects = await db.Projects
        .OrderBy(p => p.ProjectName)
        .ToListAsync();

    return Results.Ok(projects);
});

app.MapPost("/api/projects/create", async (ProjectSaveRequest request, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.ProjectName))
    {
        return Results.BadRequest(new { success = false, message = "Project name is required." });
    }

    var project = new Project
    {
        ProjectCode = request.ProjectCode,
        ProjectName = request.ProjectName,
        ProjectManagerUserId = request.ProjectManagerUserId,
        BudgetHours = request.BudgetHours,
        BudgetCost = request.BudgetCost,
        InternalOrderNumber = request.InternalOrderNumber,
        StartDate = request.StartDate,
        TargetEndDate = request.TargetEndDate,
        Status = request.Status ?? "Active",
        IsActive = true,
        CreatedAt = DateTime.UtcNow
    };

    db.Projects.Add(project);
    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Project created successfully.",
        project.ProjectId
    });
});

app.MapPost("/api/projects/update", async (ProjectUpdateRequest request, AppDbContext db) =>
{
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);

    if (project == null)
    {
        return Results.BadRequest(new { success = false, message = "Project not found." });
    }

    if (string.IsNullOrWhiteSpace(request.ProjectName))
    {
        return Results.BadRequest(new { success = false, message = "Project name is required." });
    }

    project.ProjectCode = request.ProjectCode;
    project.ProjectName = request.ProjectName;
    project.ProjectManagerUserId = request.ProjectManagerUserId;
    project.BudgetHours = request.BudgetHours;
    project.BudgetCost = request.BudgetCost;
    project.InternalOrderNumber = request.InternalOrderNumber;
    project.StartDate = request.StartDate;
    project.TargetEndDate = request.TargetEndDate;
    project.Status = request.Status ?? "Active";
    project.IsActive = request.IsActive;

    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Project updated successfully.",
        project.ProjectId
    });
});

app.MapPost("/api/projects/deactivate", async (ProjectStatusRequest request, AppDbContext db) =>
{
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);

    if (project == null)
    {
        return Results.BadRequest(new { success = false, message = "Project not found." });
    }

    project.IsActive = false;
    project.Status = "Inactive";

    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Project deactivated successfully." });
});

app.MapPost("/api/projects/reactivate", async (ProjectStatusRequest request, AppDbContext db) =>
{
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);

    if (project == null)
    {
        return Results.BadRequest(new { success = false, message = "Project not found." });
    }

    project.IsActive = true;
    project.Status = "Active";

    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Project reactivated successfully." });
});

app.MapGet("/api/projects/analytics", async (AppDbContext db) =>
{
    var projects = await db.Projects
        .OrderBy(p => p.ProjectName)
        .ToListAsync();

    var submittedWeekIds = await db.TimesheetWeeks
        .Where(w => w.Submitted)
        .Select(w => w.TimesheetWeekId)
        .ToListAsync();

    var projectEntries = await db.TimesheetEntries
        .Where(e => e.ProjectId != null && submittedWeekIds.Contains(e.TimesheetWeekId))
        .ToListAsync();

    var costs = await db.CostReports.ToListAsync();

    var analytics = projects.Select(project =>
    {
        var actualHours = projectEntries
            .Where(e => e.ProjectId == project.ProjectId)
            .Sum(e => e.Hours);

        var linkedSpend = costs
            .Where(c => c.ProjectId == project.ProjectId)
            .Sum(c => c.Amount);

        var internalOrderSpend = 0m;

        if (!string.IsNullOrWhiteSpace(project.InternalOrderNumber))
        {
            internalOrderSpend = costs
                .Where(c => c.InternalAccountNumber == project.InternalOrderNumber)
                .Sum(c => c.Amount);
        }

        var actualCost = linkedSpend + internalOrderSpend;
        var budgetHours = project.BudgetHours ?? 0;
        var budgetCost = project.BudgetCost ?? 0;
        var remainingHours = budgetHours - actualHours;
        var remainingCost = budgetCost - actualCost;
        var hoursPercent = budgetHours > 0 ? Math.Round((actualHours / budgetHours) * 100, 1) : 0;
        var costPercent = budgetCost > 0 ? Math.Round((actualCost / budgetCost) * 100, 1) : 0;

        var riskLevel =
            (budgetHours > 0 && hoursPercent >= 100) || (budgetCost > 0 && costPercent >= 100) ? "Red" :
            (budgetHours > 0 && hoursPercent >= 75) || (budgetCost > 0 && costPercent >= 75) ? "Amber" :
            "Green";

        return new
        {
            project.ProjectId,
            project.ProjectCode,
            project.ProjectName,
            project.ProjectManagerUserId,
            project.InternalOrderNumber,
            project.BudgetHours,
            project.BudgetCost,
            project.StartDate,
            project.TargetEndDate,
            project.Status,
            project.IsActive,
            ActualHours = decimal.Round(actualHours, 2),
            ActualCost = decimal.Round(actualCost, 2),
            LinkedSpend = decimal.Round(linkedSpend, 2),
            InternalOrderSpend = decimal.Round(internalOrderSpend, 2),
            RemainingHours = decimal.Round(remainingHours, 2),
            RemainingCost = decimal.Round(remainingCost, 2),
            HoursPercentUsed = hoursPercent,
            CostPercentUsed = costPercent,
            PercentUsed = Math.Max(hoursPercent, costPercent),
            RiskLevel = riskLevel
        };
    })
    .OrderByDescending(p => p.PercentUsed)
    .ToList();

    return Results.Ok(analytics);
});

// Alias used by the frontend project finance dashboard.
app.MapGet("/api/projects/control-cards", async (AppDbContext db) =>
{
    var projects = await db.Projects
        .OrderBy(p => p.ProjectName)
        .ToListAsync();

    var submittedWeekIds = await db.TimesheetWeeks
        .Where(w => w.Submitted)
        .Select(w => w.TimesheetWeekId)
        .ToListAsync();

    var projectEntries = await db.TimesheetEntries
        .Where(e => e.ProjectId != null && submittedWeekIds.Contains(e.TimesheetWeekId))
        .ToListAsync();

    var costs = await db.CostReports.ToListAsync();
    var users = await db.Users.ToListAsync();

    var cards = projects.Select(project =>
    {
        var manager = users.FirstOrDefault(u => u.UserId == project.ProjectManagerUserId);

        var actualHours = projectEntries
            .Where(e => e.ProjectId == project.ProjectId)
            .Sum(e => e.Hours);

        var linkedSpend = costs
            .Where(c => c.ProjectId == project.ProjectId)
            .Sum(c => c.Amount);

        var internalOrderSpend = 0m;

        if (!string.IsNullOrWhiteSpace(project.InternalOrderNumber))
        {
            internalOrderSpend = costs
                .Where(c => c.InternalAccountNumber == project.InternalOrderNumber)
                .Sum(c => c.Amount);
        }

        var actualCost = linkedSpend + internalOrderSpend;
        var budgetHours = project.BudgetHours ?? 0;
        var budgetCost = project.BudgetCost ?? 0;

        var hoursPercent = budgetHours > 0 ? Math.Round((actualHours / budgetHours) * 100, 1) : 0;
        var costPercent = budgetCost > 0 ? Math.Round((actualCost / budgetCost) * 100, 1) : 0;

        var riskLevel =
            (budgetHours > 0 && hoursPercent >= 100) || (budgetCost > 0 && costPercent >= 100) ? "Red" :
            (budgetHours > 0 && hoursPercent >= 75) || (budgetCost > 0 && costPercent >= 75) ? "Amber" :
            "Green";

        return new
        {
            project.ProjectId,
            project.ProjectCode,
            project.ProjectName,
            project.ProjectManagerUserId,
            ProjectManagerName = manager?.FullName ?? "Not assigned",
            project.InternalOrderNumber,
            project.BudgetHours,
            project.BudgetCost,
            project.StartDate,
            project.TargetEndDate,
            project.Status,
            project.IsActive,
            ActualHours = decimal.Round(actualHours, 2),
            ActualCost = decimal.Round(actualCost, 2),
            LinkedSpend = decimal.Round(linkedSpend, 2),
            InternalOrderSpend = decimal.Round(internalOrderSpend, 2),
            RemainingHours = decimal.Round(budgetHours - actualHours, 2),
            RemainingCost = decimal.Round(budgetCost - actualCost, 2),
            HoursPercentUsed = hoursPercent,
            CostPercentUsed = costPercent,
            PercentUsed = Math.Max(hoursPercent, costPercent),
            RiskLevel = riskLevel
        };
    })
    .ToList();

    return Results.Ok(cards);
});

// ============================================================
// TIMESHEETS
// ============================================================

app.MapGet("/api/timesheets/allocated-hours/user/{userId:int}/week/{weekStartDate}", async (int userId, DateTime weekStartDate, AppDbContext db) =>
{
    var result = await CalculateAllocatedHours(db, userId, weekStartDate.Date);
    return Results.Ok(result);
});

app.MapGet("/api/timesheets/user/{userId:int}/week/{weekStartDate}", async (int userId, DateTime weekStartDate, AppDbContext db) =>
{
    var weekStart = weekStartDate.Date;
    var allocatedResult = await CalculateAllocatedHours(db, userId, weekStart);

    var week = await db.TimesheetWeeks
        .Where(w => w.UserId == userId && w.WeekStartDate == weekStart)
        .FirstOrDefaultAsync();

    if (week == null)
    {
        return Results.Ok(new
        {
            exists = false,
            userId,
            weekStartDate = weekStart,
            allocatedHours = allocatedResult.AllocatedHours,
            submitted = false,
            approved = false,
            entries = new List<TimesheetEntry>(),
            allocationBreakdown = allocatedResult
        });
    }

    week.AllocatedHours = allocatedResult.AllocatedHours;
    await db.SaveChangesAsync();

    var entries = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == week.TimesheetWeekId)
        .OrderBy(e => e.EntryDate)
        .ThenBy(e => e.TimesheetEntryId)
        .ToListAsync();

    return Results.Ok(new
    {
        exists = true,
        week.TimesheetWeekId,
        week.UserId,
        week.WeekStartDate,
        week.AllocatedHours,
        week.Submitted,
        week.SubmittedAt,
        week.Approved,
        week.ApprovedAt,
        entries,
        allocationBreakdown = allocatedResult
    });
});

app.MapPost("/api/timesheets/save", async (SaveTimesheetRequest request, AppDbContext db) =>
{
    var userExists = await db.Users.AnyAsync(u => u.UserId == request.UserId && u.IsActive);

    if (!userExists)
    {
        return Results.BadRequest(new { success = false, message = "User does not exist or is inactive." });
    }

    var weekStartDate = request.WeekStartDate.Date;
    var allocatedResult = await CalculateAllocatedHours(db, request.UserId, weekStartDate);

    var week = await db.TimesheetWeeks
        .FirstOrDefaultAsync(w => w.UserId == request.UserId && w.WeekStartDate == weekStartDate);

    if (week == null)
    {
        week = new TimesheetWeek
        {
            UserId = request.UserId,
            WeekStartDate = weekStartDate,
            AllocatedHours = allocatedResult.AllocatedHours,
            Submitted = false,
            Approved = false,
            CreatedAt = DateTime.UtcNow
        };

        db.TimesheetWeeks.Add(week);
        await db.SaveChangesAsync();
    }
    else
    {
        if (week.Submitted)
        {
            return Results.BadRequest(new { success = false, message = "This timesheet has already been submitted and cannot be edited." });
        }

        week.AllocatedHours = allocatedResult.AllocatedHours;
    }

    var oldEntries = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == week.TimesheetWeekId)
        .ToListAsync();

    db.TimesheetEntries.RemoveRange(oldEntries);

    foreach (var entry in request.Entries)
    {
        if (entry.Hours <= 0)
        {
            continue;
        }

        if (entry.Hours > 15)
        {
            return Results.BadRequest(new { success = false, message = "One entry is over 15 hours. Please check the timesheet." });
        }

        if (entry.WorkType == "Project" && entry.ProjectId == null)
        {
            return Results.BadRequest(new { success = false, message = "Project work requires a project." });
        }

        if (entry.WorkType == "DepartmentSupport" && entry.DepartmentId == null)
        {
            return Results.BadRequest(new { success = false, message = "Department support requires a department." });
        }

        db.TimesheetEntries.Add(new TimesheetEntry
        {
            TimesheetWeekId = week.TimesheetWeekId,
            EntryDate = entry.EntryDate.Date,
            WorkType = entry.WorkType,
            DepartmentId = entry.DepartmentId,
            ProjectId = entry.ProjectId,
            Hours = entry.Hours,
            Notes = entry.Notes,
            CreatedAt = DateTime.UtcNow
        });
    }

    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Timesheet saved successfully.",
        week.TimesheetWeekId,
        allocatedHours = allocatedResult.AllocatedHours
    });
});

app.MapPost("/api/timesheets/submit", async (SubmitTimesheetRequest request, AppDbContext db) =>
{
    var week = await db.TimesheetWeeks
        .FirstOrDefaultAsync(w => w.UserId == request.UserId && w.WeekStartDate == request.WeekStartDate.Date);

    if (week == null)
    {
        return Results.BadRequest(new { success = false, message = "Timesheet week does not exist. Save it before submitting." });
    }

    if (week.Submitted)
    {
        return Results.BadRequest(new { success = false, message = "Timesheet has already been submitted." });
    }

    var totalHours = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == week.TimesheetWeekId)
        .SumAsync(e => e.Hours);

    if (totalHours <= 0)
    {
        return Results.BadRequest(new { success = false, message = "Cannot submit an empty timesheet." });
    }

    var allocatedResult = await CalculateAllocatedHours(db, request.UserId, request.WeekStartDate.Date);

    week.AllocatedHours = allocatedResult.AllocatedHours;
    week.Submitted = true;
    week.SubmittedAt = DateTime.UtcNow;

    await db.SaveChangesAsync();

    var extraHoursWorked = totalHours > week.AllocatedHours ? totalHours - week.AllocatedHours : 0;

    if (extraHoursWorked > 0)
    {
        var reason = $"Extra hours worked from week starting {request.WeekStartDate:yyyy-MM-dd}";

        var existingAccrual = await db.ExtraHoursLedger.AnyAsync(e =>
            e.UserId == request.UserId &&
            e.EntryType == "Accrued" &&
            e.Reason == reason);

        if (!existingAccrual)
        {
            db.ExtraHoursLedger.Add(new ExtraHoursLedger
            {
                UserId = request.UserId,
                EntryDate = request.WeekStartDate.Date,
                Hours = extraHoursWorked,
                EntryType = "Accrued",
                Reason = reason,
                CreatedAt = DateTime.UtcNow
            });

            await db.SaveChangesAsync();
        }
    }

    return Results.Ok(new
    {
        success = true,
        message = "Timesheet submitted successfully.",
        week.TimesheetWeekId,
        totalHours,
        week.AllocatedHours,
        extraHoursWorked,
        week.SubmittedAt
    });
});

app.MapPost("/api/timesheets/reopen", async (ReopenTimesheetRequest request, AppDbContext db) =>
{
    var week = await db.TimesheetWeeks
        .FirstOrDefaultAsync(w => w.UserId == request.UserId && w.WeekStartDate == request.WeekStartDate.Date);

    if (week == null)
    {
        return Results.BadRequest(new { success = false, message = "Timesheet week does not exist." });
    }

    if (!week.Submitted)
    {
        return Results.BadRequest(new { success = false, message = "Timesheet is not currently submitted." });
    }

    week.Submitted = false;
    week.SubmittedAt = null;
    week.Approved = false;
    week.ApprovedAt = null;

    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Timesheet reopened successfully.",
        week.TimesheetWeekId
    });
});

// ============================================================
// HOLIDAYS
// ============================================================

app.MapGet("/api/holidays/user/{userId:int}", async (int userId, AppDbContext db) =>
{
    var holidays = await db.HolidayRequests
        .Where(h => h.UserId == userId)
        .OrderByDescending(h => h.StartDate)
        .ToListAsync();

    return Results.Ok(holidays);
});

app.MapGet("/api/holidays/team", async (AppDbContext db) =>
{
    var holidays = await db.HolidayRequests
        .Join(db.Users,
            h => h.UserId,
            u => u.UserId,
            (h, u) => new
            {
                h.HolidayRequestId,
                h.UserId,
                u.FullName,
                u.DepartmentId,
                h.StartDate,
                h.EndDate,
                h.HoursPerDay,
                h.IsHalfDay,
                h.UsesExtraHoursWorked,
                h.Status,
                h.Notes,
                h.CreatedAt
            })
        .OrderBy(h => h.StartDate)
        .ToListAsync();

    return Results.Ok(holidays);
});

app.MapPost("/api/holidays/book", async (BookHolidayRequest request, AppDbContext db) =>
{
    if (request.EndDate.Date < request.StartDate.Date)
    {
        return Results.BadRequest(new { success = false, message = "End date cannot be before start date." });
    }

    var userExists = await db.Users.AnyAsync(u => u.UserId == request.UserId && u.IsActive);

    if (!userExists)
    {
        return Results.BadRequest(new { success = false, message = "User does not exist or is inactive." });
    }

    var overlappingHoliday = await db.HolidayRequests.AnyAsync(h =>
        h.UserId == request.UserId &&
        h.Status == "Booked" &&
        request.StartDate.Date <= h.EndDate &&
        request.EndDate.Date >= h.StartDate);

    if (overlappingHoliday)
    {
        return Results.BadRequest(new { success = false, message = "Holiday overlaps with an existing booking." });
    }

    var capCheck = await ValidateDepartmentHolidayCap(db, request.UserId, request.StartDate.Date, request.EndDate.Date);

    if (!capCheck.Success)
    {
        return Results.BadRequest(new { success = false, message = capCheck.Message });
    }

    if (request.UsesExtraHoursWorked)
    {
        var balance = await db.ExtraHoursLedger
            .Where(e => e.UserId == request.UserId)
            .SumAsync(e => e.Hours);

        var requiredHours = await CalculateHolidayHours(db, request.UserId, request.StartDate.Date, request.EndDate.Date, request.HoursPerDay, request.IsHalfDay);

        if (balance < requiredHours)
        {
            return Results.BadRequest(new
            {
                success = false,
                message = $"Insufficient extra hours worked balance. Required {requiredHours:0.00} hrs, available {balance:0.00} hrs."
            });
        }
    }

    var holiday = new HolidayRequest
    {
        UserId = request.UserId,
        StartDate = request.StartDate.Date,
        EndDate = request.EndDate.Date,
        HoursPerDay = request.HoursPerDay,
        IsHalfDay = request.IsHalfDay,
        UsesExtraHoursWorked = request.UsesExtraHoursWorked,
        Status = "Booked",
        Notes = request.Notes,
        CreatedAt = DateTime.UtcNow
    };

    db.HolidayRequests.Add(holiday);
    await db.SaveChangesAsync();

    if (request.UsesExtraHoursWorked)
    {
        var requiredHours = await CalculateHolidayHours(db, request.UserId, request.StartDate.Date, request.EndDate.Date, request.HoursPerDay, request.IsHalfDay);

        db.ExtraHoursLedger.Add(new ExtraHoursLedger
        {
            UserId = request.UserId,
            EntryDate = DateTime.UtcNow.Date,
            Hours = -requiredHours,
            EntryType = "HolidayUsed",
            Reason = "Holiday booking using extra hours worked",
            RelatedHolidayRequestId = holiday.HolidayRequestId,
            CreatedAt = DateTime.UtcNow
        });

        await db.SaveChangesAsync();
    }

    return Results.Ok(new
    {
        success = true,
        message = "Holiday booked successfully.",
        holiday.HolidayRequestId
    });
});

app.MapPost("/api/holidays/cancel", async (CancelHolidayRequest request, AppDbContext db) =>
{
    var holiday = await db.HolidayRequests
        .FirstOrDefaultAsync(h => h.HolidayRequestId == request.HolidayRequestId);

    if (holiday == null)
    {
        return Results.BadRequest(new { success = false, message = "Holiday request not found." });
    }

    if (holiday.Status == "Cancelled")
    {
        return Results.BadRequest(new { success = false, message = "Holiday already cancelled." });
    }

    holiday.Status = "Cancelled";
    holiday.CancelledAt = DateTime.UtcNow;

    if (holiday.UsesExtraHoursWorked)
    {
        var refundHours = await CalculateHolidayHours(db, holiday.UserId, holiday.StartDate.Date, holiday.EndDate.Date, holiday.HoursPerDay, holiday.IsHalfDay);

        db.ExtraHoursLedger.Add(new ExtraHoursLedger
        {
            UserId = holiday.UserId,
            EntryDate = DateTime.UtcNow.Date,
            Hours = refundHours,
            EntryType = "HolidayRefund",
            Reason = "Refund from cancelled holiday",
            RelatedHolidayRequestId = holiday.HolidayRequestId,
            CreatedAt = DateTime.UtcNow
        });
    }

    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Holiday cancelled successfully." });
});

app.MapGet("/api/extra-hours/user/{userId:int}", async (int userId, AppDbContext db) =>
{
    var ledger = await db.ExtraHoursLedger
        .Where(e => e.UserId == userId)
        .OrderByDescending(e => e.EntryDate)
        .ThenByDescending(e => e.ExtraHoursLedgerId)
        .ToListAsync();

    var balance = ledger.Sum(e => e.Hours);

    return Results.Ok(new
    {
        userId,
        balance,
        ledger
    });
});

// ============================================================
// COST REPORTING
// ============================================================

app.MapGet("/api/costs/reports", async (DateTime? from, DateTime? to, string? costType, AppDbContext db) =>
{
    var dateFrom = (from ?? new DateTime(2000, 1, 1)).Date;
    var dateTo = (to ?? DateTime.UtcNow.Date).Date;

    var query = db.CostReports.AsQueryable();

    query = query.Where(c => c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateTo);

    if (!string.IsNullOrWhiteSpace(costType))
    {
        query = query.Where(c => c.CostType == costType);
    }

    var reports = await query
        .GroupJoin(db.Projects,
            c => c.ProjectId,
            p => p.ProjectId,
            (c, pGroup) => new { Cost = c, Project = pGroup.FirstOrDefault() })
        .GroupJoin(db.Departments,
            cp => cp.Cost.DepartmentId,
            d => d.DepartmentId,
            (cp, dGroup) => new { cp.Cost, cp.Project, Department = dGroup.FirstOrDefault() })
        .GroupJoin(db.Users,
            cpd => cpd.Cost.CreatedByUserId,
            u => u.UserId,
            (cpd, uGroup) => new
            {
                cpd.Cost.CostReportId,
                cpd.Cost.CostType,
                cpd.Cost.RequisitionNumber,
                cpd.Cost.RequisitionDate,
                cpd.Cost.SupplierName,
                cpd.Cost.Amount,
                cpd.Cost.ProjectId,
                ProjectName = cpd.Project != null ? cpd.Project.ProjectName : "",
                cpd.Cost.InternalAccountNumber,
                cpd.Cost.OpexAccountNumber,
                cpd.Cost.CostCentreCode,
                cpd.Cost.DepartmentId,
                DepartmentName = cpd.Department != null ? cpd.Department.DepartmentName : "",
                cpd.Cost.CreatedByUserId,
                CreatedByName = uGroup.FirstOrDefault() != null ? uGroup.FirstOrDefault()!.FullName : "",
                cpd.Cost.Notes,
                cpd.Cost.CreatedAt
            })
        .OrderByDescending(c => c.RequisitionDate)
        .ToListAsync();

    return Results.Ok(reports);
});

app.MapPost("/api/costs/reports/create", async (CostReportSaveRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.CostType))
    {
        return Results.BadRequest(new { success = false, message = "Cost type is required." });
    }

    if (request.Amount <= 0)
    {
        return Results.BadRequest(new { success = false, message = "Amount must be greater than zero." });
    }

    var loggedInUserId = GetCurrentUserId(userClaims) ?? request.CreatedByUserId;

    var report = new CostReport
    {
        CostType = request.CostType,
        RequisitionNumber = request.RequisitionNumber,
        RequisitionDate = request.RequisitionDate.Date,
        SupplierName = request.SupplierName,
        Amount = request.Amount,
        ProjectId = request.ProjectId,
        InternalAccountNumber = request.InternalAccountNumber,
        OpexAccountNumber = request.OpexAccountNumber,
        CostCentreCode = request.CostCentreCode,
        DepartmentId = request.DepartmentId,
        Notes = request.Notes,
        CreatedByUserId = loggedInUserId,
        CreatedAt = DateTime.UtcNow
    };

    db.CostReports.Add(report);
    await db.SaveChangesAsync();

    return Results.Ok(new
    {
        success = true,
        message = "Cost report saved.",
        report.CostReportId
    });
});

app.MapGet("/api/costs/summary", async (DateTime? from, DateTime? to, AppDbContext db) =>
{
    var dateFrom = (from ?? new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1)).Date;
    var dateTo = (to ?? DateTime.UtcNow.Date).Date;

    var reports = await db.CostReports
        .Where(c => c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateTo)
        .ToListAsync();

    var summary = new
    {
        from = dateFrom,
        to = dateTo,
        totalSpend = reports.Sum(r => r.Amount),
        capexSpend = reports.Where(r => r.CostType == "CAPEX").Sum(r => r.Amount),
        opexSpend = reports.Where(r => r.CostType == "OPEX").Sum(r => r.Amount),
        count = reports.Count,
        spendBySupplier = reports
            .GroupBy(r => r.SupplierName ?? "Not specified")
            .Select(g => new { name = g.Key, amount = g.Sum(x => x.Amount) })
            .OrderByDescending(x => x.amount),
        capexByInternalOrder = reports
            .Where(r => r.CostType == "CAPEX")
            .GroupBy(r => r.InternalAccountNumber ?? "Not specified")
            .Select(g => new { name = g.Key, amount = g.Sum(x => x.Amount) })
            .OrderByDescending(x => x.amount),
        opexByAccount = reports
            .Where(r => r.CostType == "OPEX")
            .GroupBy(r => r.OpexAccountNumber ?? "Not specified")
            .Select(g => new { name = g.Key, amount = g.Sum(x => x.Amount) })
            .OrderByDescending(x => x.amount)
    };

    return Results.Ok(summary);
});

app.MapGet("/api/costs/account-codes", () =>
{
    var codes = new[]
    {
        new { accountCode = "13701", description = "OPEX Account 13701" },
        new { accountCode = "14201", description = "OPEX Account 14201" }
    };

    return Results.Ok(codes);
});

app.MapGet("/api/costs/cost-centres", () =>
{
    var costCentres = new[]
    {
        new { costCentreCode = "1", description = "Process Development" },
        new { costCentreCode = "2", description = "Engineering" },
        new { costCentreCode = "3", description = "Production" },
        new { costCentreCode = "4", description = "Quality" },
        new { costCentreCode = "5", description = "Fibre Forming" },
        new { costCentreCode = "6", description = "H&S" }
    };

    return Results.Ok(costCentres);
});

// ============================================================
// DASHBOARD
// ============================================================

app.MapGet("/api/dashboard/team-report", async (DateTime? from, DateTime? to, string? userIds, AppDbContext db) =>
{
    var dateTo = (to ?? DateTime.UtcNow.Date).Date;
    var dateFrom = (from ?? dateTo.AddMonths(-1)).Date;

    var selectedUserIds = ParseUserIds(userIds);

    if (!selectedUserIds.Any())
    {
        selectedUserIds = await db.Users
            .Where(u => u.IsActive)
            .Select(u => u.UserId)
            .ToListAsync();
    }

    var selectedUsers = await db.Users
        .Where(u => selectedUserIds.Contains(u.UserId))
        .OrderBy(u => u.FullName)
        .ToListAsync();

    var weeks = await db.TimesheetWeeks
        .Where(w => selectedUserIds.Contains(w.UserId) && w.WeekStartDate >= dateFrom && w.WeekStartDate <= dateTo)
        .OrderBy(w => w.WeekStartDate)
        .ToListAsync();

    var weekIds = weeks.Select(w => w.TimesheetWeekId).ToList();

    var entries = await db.TimesheetEntries
        .Where(e => weekIds.Contains(e.TimesheetWeekId))
        .ToListAsync();

    var projects = await db.Projects.ToListAsync();
    var departments = await db.Departments.ToListAsync();

    var totalWorked = entries.Sum(e => e.Hours);
    var totalAllocated = weeks.Sum(w => w.AllocatedHours);
    var projectHours = entries.Where(e => e.WorkType == "Project").Sum(e => e.Hours);
    var supportHours = entries.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours);

    var holidays = await db.HolidayRequests
        .Where(h => selectedUserIds.Contains(h.UserId) && h.Status == "Booked" && h.StartDate <= dateTo && h.EndDate >= dateFrom)
        .Join(db.Users,
            h => h.UserId,
            u => u.UserId,
            (h, u) => new
            {
                h.HolidayRequestId,
                h.UserId,
                u.FullName,
                h.StartDate,
                h.EndDate,
                h.HoursPerDay,
                h.IsHalfDay,
                h.UsesExtraHoursWorked,
                h.Status,
                h.Notes
            })
        .ToListAsync();

    var extraHoursLedger = await db.ExtraHoursLedger
        .Where(e => selectedUserIds.Contains(e.UserId) && e.EntryDate >= dateFrom && e.EntryDate <= dateTo)
        .Join(db.Users,
            e => e.UserId,
            u => u.UserId,
            (e, u) => new
            {
                e.ExtraHoursLedgerId,
                e.UserId,
                u.FullName,
                e.EntryDate,
                e.Hours,
                e.EntryType,
                e.Reason,
                e.RelatedHolidayRequestId,
                e.CreatedAt
            })
        .OrderByDescending(e => e.EntryDate)
        .ToListAsync();

    var projectSplit = entries
        .Where(e => e.ProjectId != null)
        .GroupJoin(projects,
            e => e.ProjectId,
            p => p.ProjectId,
            (e, pGroup) => new
            {
                name = pGroup.FirstOrDefault()?.ProjectName ?? "Unknown project",
                e.Hours
            })
        .GroupBy(x => x.name)
        .Select(g => new { name = g.Key, hours = g.Sum(x => x.Hours) })
        .OrderByDescending(x => x.hours)
        .ToList();

    var departmentSplit = entries
        .Where(e => e.DepartmentId != null)
        .GroupJoin(departments,
            e => e.DepartmentId,
            d => d.DepartmentId,
            (e, dGroup) => new
            {
                name = dGroup.FirstOrDefault()?.DepartmentName ?? "Unknown department",
                e.Hours
            })
        .GroupBy(x => x.name)
        .Select(g => new { name = g.Key, hours = g.Sum(x => x.Hours) })
        .OrderByDescending(x => x.hours)
        .ToList();

    var entryLedger = entries
        .GroupJoin(weeks,
            e => e.TimesheetWeekId,
            w => w.TimesheetWeekId,
            (e, weekGroup) => new { Entry = e, Week = weekGroup.FirstOrDefault() })
        .GroupJoin(selectedUsers,
            ew => ew.Week != null ? ew.Week.UserId : 0,
            u => u.UserId,
            (ew, userGroup) => new
            {
                ew.Entry.TimesheetEntryId,
                ew.Entry.EntryDate,
                UserName = userGroup.FirstOrDefault()?.FullName ?? "",
                ew.Entry.WorkType,
                ew.Entry.ProjectId,
                ProjectName = projects.FirstOrDefault(p => p.ProjectId == ew.Entry.ProjectId)?.ProjectName ?? "",
                ew.Entry.DepartmentId,
                DepartmentName = departments.FirstOrDefault(d => d.DepartmentId == ew.Entry.DepartmentId)?.DepartmentName ?? "",
                ew.Entry.Hours,
                ew.Entry.Notes,
                ew.Entry.CreatedAt
            })
        .OrderBy(x => x.EntryDate)
        .ToList();

    return Results.Ok(new
    {
        from = dateFrom,
        to = dateTo,
        users = selectedUsers.Select(u => new { u.UserId, u.FullName, u.Username, u.DepartmentId }),
        totalWorked,
        totalAllocated,
        utilisationPercent = totalAllocated > 0 ? Math.Round((totalWorked / totalAllocated) * 100, 1) : 0,
        projectHours,
        supportHours,
        projectPercent = totalWorked > 0 ? Math.Round((projectHours / totalWorked) * 100, 1) : 0,
        supportPercent = totalWorked > 0 ? Math.Round((supportHours / totalWorked) * 100, 1) : 0,
        holidayCount = holidays.Count,
        holidays,
        extraHoursBalance = extraHoursLedger.Sum(e => e.Hours),
        extraHoursLedger,
        projectSplit,
        departmentSplit,
        entryLedger
    });
});

app.MapGet("/api/dashboard/department", async (AppDbContext db) =>
{
    var weeks = await db.TimesheetWeeks
        .OrderByDescending(w => w.WeekStartDate)
        .Take(100)
        .ToListAsync();

    var weekIds = weeks.Select(w => w.TimesheetWeekId).ToList();

    var entries = await db.TimesheetEntries
        .Where(e => weekIds.Contains(e.TimesheetWeekId))
        .ToListAsync();

    var totalWorked = entries.Sum(e => e.Hours);
    var totalAllocated = weeks.Sum(w => w.AllocatedHours);
    var projectHours = entries.Where(e => e.WorkType == "Project").Sum(e => e.Hours);
    var supportHours = entries.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours);

    var activeHolidays = await db.HolidayRequests
        .Where(h => h.Status == "Booked")
        .Join(db.Users,
            h => h.UserId,
            u => u.UserId,
            (h, u) => new
            {
                h.HolidayRequestId,
                h.UserId,
                u.FullName,
                h.StartDate,
                h.EndDate,
                h.HoursPerDay,
                h.IsHalfDay,
                h.UsesExtraHoursWorked
            })
        .OrderBy(h => h.StartDate)
        .ToListAsync();

    return Results.Ok(new
    {
        totalWorked,
        totalAllocated,
        utilisationPercent = totalAllocated > 0 ? Math.Round((totalWorked / totalAllocated) * 100, 1) : 0,
        projectHours,
        supportHours,
        projectPercent = totalWorked > 0 ? Math.Round((projectHours / totalWorked) * 100, 1) : 0,
        supportPercent = totalWorked > 0 ? Math.Round((supportHours / totalWorked) * 100, 1) : 0,
        activeHolidayCount = activeHolidays.Count,
        activeHolidays
    });
});

app.Run();

// ============================================================
// HELPER FUNCTIONS
// ============================================================

static int? GetCurrentUserId(ClaimsPrincipal userClaims)
{
    var idValue = userClaims.FindFirstValue(ClaimTypes.NameIdentifier);

    if (int.TryParse(idValue, out var userId))
    {
        return userId;
    }

    return null;
}

static List<int> ParseUserIds(string? userIds)
{
    if (string.IsNullOrWhiteSpace(userIds))
    {
        return new List<int>();
    }

    return userIds
        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(x => int.TryParse(x, out var id) ? id : 0)
        .Where(id => id > 0)
        .Distinct()
        .ToList();
}

static string GetHolidayGroupName(string? departmentName)
{
    var name = (departmentName ?? "").ToLower();

    if (name.Contains("manager"))
    {
        return "Managers";
    }

    if (name.Contains("engineering"))
    {
        return "Engineering";
    }

    if (name.Contains("process development"))
    {
        return "Process Development";
    }

    return departmentName ?? "Unassigned";
}

static List<DateTime> GetWorkingDatesInRange(DateTime start, DateTime end, List<DateTime> bankHolidayDates)
{
    var dates = new List<DateTime>();

    for (var date = start.Date; date <= end.Date; date = date.AddDays(1))
    {
        if (date.DayOfWeek == DayOfWeek.Saturday || date.DayOfWeek == DayOfWeek.Sunday)
        {
            continue;
        }

        if (bankHolidayDates.Contains(date))
        {
            continue;
        }

        dates.Add(date);
    }

    return dates;
}

static async Task<HolidayCapValidationResult> ValidateDepartmentHolidayCap(AppDbContext db, int userId, DateTime startDate, DateTime endDate)
{
    var bookingUser = await db.Users
        .Where(u => u.UserId == userId)
        .Join(db.Departments,
            u => u.DepartmentId,
            d => d.DepartmentId,
            (u, d) => new { u.UserId, d.DepartmentName })
        .FirstOrDefaultAsync();

    if (bookingUser == null)
    {
        return new HolidayCapValidationResult(false, "User department could not be found.");
    }

    var bookingGroup = GetHolidayGroupName(bookingUser.DepartmentName);

    var capRule = await db.DepartmentHolidayCaps
        .FirstOrDefaultAsync(c => c.HolidayGroupName == bookingGroup && c.IsActive);

    if (capRule == null)
    {
        return new HolidayCapValidationResult(true, "No cap rule configured.");
    }

    var bankHolidayDatesForRange = await db.BankHolidays
        .Where(b => b.HolidayDate >= startDate.Date && b.HolidayDate <= endDate.Date)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    var selectedWorkingDates = GetWorkingDatesInRange(
        startDate.Date,
        endDate.Date,
        bankHolidayDatesForRange
    );

    var bookedHolidaysInRange = await db.HolidayRequests
        .Where(h =>
            h.Status == "Booked" &&
            h.StartDate <= endDate.Date &&
            h.EndDate >= startDate.Date)
        .Join(db.Users,
            h => h.UserId,
            u => u.UserId,
            (h, u) => new { Holiday = h, User = u })
        .Join(db.Departments,
            hu => hu.User.DepartmentId,
            d => d.DepartmentId,
            (hu, d) => new
            {
                hu.Holiday.UserId,
                hu.Holiday.StartDate,
                hu.Holiday.EndDate,
                d.DepartmentName
            })
        .ToListAsync();

    foreach (var date in selectedWorkingDates)
    {
        var peopleOff = bookedHolidaysInRange
            .Where(h =>
                GetHolidayGroupName(h.DepartmentName) == bookingGroup &&
                h.StartDate.Date <= date &&
                h.EndDate.Date >= date)
            .Select(h => h.UserId)
            .Distinct()
            .ToList();

        if (!peopleOff.Contains(userId))
        {
            peopleOff.Add(userId);
        }

        if (peopleOff.Count > capRule.MaxPeopleOff)
        {
            return new HolidayCapValidationResult(
                false,
                $"Holiday limit exceeded for {bookingGroup} on {date:dd/MM/yyyy}. Limit is {capRule.MaxPeopleOff}; this booking would make {peopleOff.Count} people off.");
        }
    }

    return new HolidayCapValidationResult(true, "Holiday cap check passed.");
}

static async Task<decimal> CalculateHolidayHours(AppDbContext db, int userId, DateTime startDate, DateTime endDate, decimal hoursPerDay, bool isHalfDay)
{
    var bankHolidayDates = await db.BankHolidays
        .Where(b => b.HolidayDate >= startDate.Date && b.HolidayDate <= endDate.Date)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    var workingDates = GetWorkingDatesInRange(startDate.Date, endDate.Date, bankHolidayDates);

    if (isHalfDay)
    {
        return hoursPerDay / 2;
    }

    return workingDates.Count * hoursPerDay;
}

static async Task<AllocatedHoursResult> CalculateAllocatedHours(AppDbContext db, int userId, DateTime weekStartDate)
{
    var weekStart = weekStartDate.Date;
    var weekEnd = weekStart.AddDays(6);

    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);

    if (user == null)
    {
        return new AllocatedHoursResult
        {
            UserId = userId,
            WeekStartDate = weekStart,
            BaseWeeklyHours = 37.5m,
            BankHolidayDeduction = 0,
            HolidayDeduction = 0,
            AllocatedHours = 37.5m
        };
    }

    WorkingPattern? pattern = null;

    if (user.WorkingPatternId.HasValue)
    {
        pattern = await db.WorkingPatterns
            .FirstOrDefaultAsync(w => w.WorkingPatternId == user.WorkingPatternId.Value && w.IsActive);
    }

    pattern ??= await db.WorkingPatterns.FirstOrDefaultAsync(w => w.IsDefault && w.IsActive);

    var baseWeeklyHours = pattern?.WeeklyHours ?? 37.5m;
    var workingDays = GetWorkingDatesForWeek(pattern, weekStart);
    var dailyHours = workingDays.Count == 0 ? 0 : baseWeeklyHours / workingDays.Count;

    var bankHolidayDates = await db.BankHolidays
        .Where(b => b.HolidayDate >= weekStart && b.HolidayDate <= weekEnd)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    var bankHolidayDeduction = workingDays
        .Where(d => bankHolidayDates.Contains(d))
        .Sum(_ => dailyHours);

    var bookedHolidays = await db.HolidayRequests
        .Where(h =>
            h.UserId == userId &&
            h.Status == "Booked" &&
            !h.UsesExtraHoursWorked &&
            h.StartDate <= weekEnd &&
            h.EndDate >= weekStart)
        .ToListAsync();

    decimal holidayDeduction = 0;

    foreach (var holiday in bookedHolidays)
    {
        foreach (var day in workingDays)
        {
            if (day < holiday.StartDate.Date || day > holiday.EndDate.Date)
            {
                continue;
            }

            if (bankHolidayDates.Contains(day))
            {
                continue;
            }

            holidayDeduction += holiday.IsHalfDay ? dailyHours / 2 : holiday.HoursPerDay;
        }
    }

    var allocated = baseWeeklyHours - bankHolidayDeduction - holidayDeduction;

    if (allocated < 0)
    {
        allocated = 0;
    }

    return new AllocatedHoursResult
    {
        UserId = userId,
        WeekStartDate = weekStart,
        BaseWeeklyHours = decimal.Round(baseWeeklyHours, 2),
        BankHolidayDeduction = decimal.Round(bankHolidayDeduction, 2),
        HolidayDeduction = decimal.Round(holidayDeduction, 2),
        AllocatedHours = decimal.Round(allocated, 2)
    };
}

static List<DateTime> GetWorkingDatesForWeek(WorkingPattern? pattern, DateTime weekStart)
{
    var dates = new List<DateTime>();

    for (var i = 0; i < 7; i++)
    {
        var date = weekStart.Date.AddDays(i);

        var isWorkingDay = date.DayOfWeek switch
        {
            DayOfWeek.Monday => pattern?.Monday ?? true,
            DayOfWeek.Tuesday => pattern?.Tuesday ?? true,
            DayOfWeek.Wednesday => pattern?.Wednesday ?? true,
            DayOfWeek.Thursday => pattern?.Thursday ?? true,
            DayOfWeek.Friday => pattern?.Friday ?? true,
            DayOfWeek.Saturday => pattern?.Saturday ?? false,
            DayOfWeek.Sunday => pattern?.Sunday ?? false,
            _ => false
        };

        if (isWorkingDay)
        {
            dates.Add(date);
        }
    }

    return dates;
}

// ============================================================
// REQUEST / RESPONSE TYPES
// ============================================================

public record HolidayCapValidationResult(bool Success, string Message);

public class AllocatedHoursResult
{
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
    public decimal BaseWeeklyHours { get; set; }
    public decimal BankHolidayDeduction { get; set; }
    public decimal HolidayDeduction { get; set; }
    public decimal AllocatedHours { get; set; }
}

public class LoginRequest
{
    public string Username { get; set; } = "";
    public string Password { get; set; } = "";
}

public class ProjectSaveRequest
{
    public string? ProjectCode { get; set; }
    public string ProjectName { get; set; } = "";
    public int? ProjectManagerUserId { get; set; }
    public decimal? BudgetHours { get; set; }
    public decimal? BudgetCost { get; set; }
    public string? InternalOrderNumber { get; set; }
    public DateTime? StartDate { get; set; }
    public DateTime? TargetEndDate { get; set; }
    public string? Status { get; set; }
}

public class ProjectUpdateRequest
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
    public bool IsActive { get; set; }
}

public class ProjectStatusRequest
{
    public int ProjectId { get; set; }
}

public class SaveTimesheetRequest
{
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
    public decimal AllocatedHours { get; set; }
    public List<SaveTimesheetEntryRequest> Entries { get; set; } = new();
}

public class SaveTimesheetEntryRequest
{
    public DateTime EntryDate { get; set; }
    public string WorkType { get; set; } = "";
    public int? DepartmentId { get; set; }
    public int? ProjectId { get; set; }
    public decimal Hours { get; set; }
    public string? Notes { get; set; }
}

public class SubmitTimesheetRequest
{
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
}

public class ReopenTimesheetRequest
{
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
}

public class BookHolidayRequest
{
    public int UserId { get; set; }
    public DateTime StartDate { get; set; }
    public DateTime EndDate { get; set; }
    public decimal HoursPerDay { get; set; } = 7.5m;
    public bool IsHalfDay { get; set; }
    public bool UsesExtraHoursWorked { get; set; }
    public string? Notes { get; set; }
}

public class CancelHolidayRequest
{
    public int HolidayRequestId { get; set; }
}

public class CostReportSaveRequest
{
    public string CostType { get; set; } = "";
    public string? RequisitionNumber { get; set; }
    public DateTime RequisitionDate { get; set; } = DateTime.UtcNow.Date;
    public string? SupplierName { get; set; }
    public decimal Amount { get; set; }
    public int? ProjectId { get; set; }
    public string? InternalAccountNumber { get; set; }
    public string? OpexAccountNumber { get; set; }
    public string? CostCentreCode { get; set; }
    public int? DepartmentId { get; set; }
    public string? Notes { get; set; }
    public int? CreatedByUserId { get; set; }
}

public class SaveDepartmentHolidayCapsRequest
{
    public List<DepartmentHolidayCapRequest> Caps { get; set; } = new();
}

public class DepartmentHolidayCapRequest
{
    public string HolidayGroupName { get; set; } = "";
    public int MaxPeopleOff { get; set; }
}
