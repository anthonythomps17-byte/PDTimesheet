using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

// QuestPDF Community licence (free for small orgs / <$1M revenue)
QuestPDF.Settings.License = LicenseType.Community;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection"),
        sql => sql.CommandTimeout(120)));

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowLocalFrontend", policy =>
    {
        policy.AllowAnyOrigin()
            .AllowAnyHeader()
            .AllowAnyMethod()
            .WithExposedHeaders("Content-Disposition");  // let the frontend read export filenames
    });
});

var jwtKey = builder.Configuration["Jwt:Key"]!;
var jwtIssuer = builder.Configuration["Jwt:Issuer"]!;
var jwtAudience = builder.Configuration["Jwt:Audience"]!;
// How long a sign-in lasts before the user has to sign in again (appsettings "Jwt:ExpiryDays")
var jwtExpiryDays = builder.Configuration.GetValue("Jwt:ExpiryDays", 30.0);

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

// Maintenance planning: nightly planner run (Maintenance:NightlyHour / Maintenance:NightlyEnabled)
builder.Services.AddHostedService<MntNightlyService>();
builder.Services.AddHostedService<TaskRepeatService>();   // copies of repeating tasks as their dates arrive
builder.Services.AddHostedService<BudgetSyncService>();   // weekly budget tasks, re-spread as time is booked (Tasks/BudgetTasks.cs)

// Per-user feature flags (cached 5 minutes per user; see Tasks/FeatureService.cs)
builder.Services.AddMemoryCache();
builder.Services.AddScoped<FeatureService>();
// The timesheet's allocated hours for a week, for logging time from My Tasks and Claude
builder.Services.AddSingleton<AllocatedHoursForWeek>(async (db, userId, weekStart) => (await CalculateAllocatedHours(db, userId, weekStart)).AllocatedHours);

// Claude access: an MCP server at /mcp (Mcp/). Stateless, so every tool call is an ordinary request
// whose X-PD-Key decides the user (McpAccess.UsePdKeyForMcp).
builder.Services.AddHttpContextAccessor();
builder.Services.AddMcpServer().WithHttpTransport(o => o.Stateless = true)
    .WithTools((IEnumerable<Type>)[typeof(TaskTools), typeof(MeetingTools), typeof(ReportTools), typeof(ProjectTools), typeof(PlannerTools)])   // named, so a type elsewhere that fails to load can't stop the server
    .WithPrompts((IEnumerable<Type>)[typeof(PdPrompts)])
    .WithRequestFilters(f => f.AddListPromptsFilter(PdPrompts.ListFilter));

var app = builder.Build();

app.UseCors("AllowLocalFrontend");
app.UseAuthentication();
app.UseAccessRules();   // who may call what: AccessRules.cs
app.UseAuthorization();
app.UsePdKeyForMcp("/mcp");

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
    // Same message whether the username or the password is wrong, so we don't
    // reveal which usernames exist.
    var badCreds = Results.Json(new { success = false, message = "Incorrect username or password." }, statusCode: 401);

    var user = await db.Users
        .FirstOrDefaultAsync(u => u.Username == request.Username && u.IsActive);

    if (user == null)
    {
        return badCreds;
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
        return badCreds;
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
        expires: DateTime.UtcNow.AddDays(jwtExpiryDays),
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

// The signed-in user as the database has them now, so role changes made in Admin
// apply on the user's next page load instead of only at their next sign-in.
app.MapGet("/api/auth/me", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var userId = GetCurrentUserId(userClaims);
    if (userId == null) return Results.Unauthorized();

    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);
    if (user == null) return Results.Unauthorized();

    var roles = await db.UserRoles
        .Where(ur => ur.UserId == user.UserId)
        .Join(db.Roles, ur => ur.RoleId, r => r.RoleId, (ur, r) => r.RoleName)
        .ToListAsync();

    return Results.Ok(new
    {
        user.UserId,
        user.Username,
        user.FullName,
        user.Email,
        user.DepartmentId,
        user.WorkingPatternId,
        roles
    });
});

// ============================================================

// Managers and admins: everything. Anyone else: no costs, the full hours only on projects they lead,
// and on the rest just their own hours.
app.MapGet("/api/projects/financial-dashboard", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var projects = await db.Projects.OrderBy(p => p.IsActive ? 0 : 1).ThenBy(p => p.ProjectName).ToListAsync();
    var users = await db.Users.ToListAsync();
    // All entries regardless of submission so card matches detail panel
    var timeEntries = await db.TimesheetEntries.Where(e => e.ProjectId != null).ToListAsync();
    // Only load costs relevant to projects (linked by ProjectId or by internal order).
    // Pure OPEX rows (thousands) are excluded here so this doesn't scan the whole table.
    var costs = await db.CostReports
        .Where(c => c.ProjectId != null || c.InternalAccountNumber != null)
        .ToListAsync();

    // Which projects have a SUBMITTED update for the current month (for "needs update" flag)
    var curMonth = DateTime.Today.ToString("yyyy-MM");
    var submittedThisMonth = (await db.ProjectUpdates
        .Where(u => u.MonthYear == curMonth && u.IsSubmitted)
        .Select(u => u.ProjectId).ToListAsync()).ToHashSet();

    // Hours still to do on each project's open tasks (each task's "how much is left?"), so the forecast
    // shows an overrun before the project ends
    var openTasks = await db.Tasks.AsNoTracking()
        .Where(t => t.ProjectId != null && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
        .Select(t => new { t.Id, ProjectId = t.ProjectId!.Value, t.EstHours, t.RemainingHours, t.AssigneeId }).ToListAsync();
    var loggedByTask = timeEntries.Where(e => e.TaskId != null).GroupBy(e => e.TaskId!.Value).ToDictionary(g => g.Key, g => g.Sum(e => e.Hours));
    var taskHoursLeft = openTasks.GroupBy(t => t.ProjectId).ToDictionary(g => g.Key,
        g => g.Sum(t => t.RemainingHours ?? EstimateRules.DefaultRemaining(t.EstHours, loggedByTask.GetValueOrDefault(t.Id)) ?? 0));

    var cards = projects.Select(p =>
    {
        var actualHours = timeEntries.Where(e => e.ProjectId == p.ProjectId).Sum(e => e.Hours);
        var linkedCost = ProjectSpend.Linked(p, costs).Sum(c => c.Amount);
        // Only count internal order costs that are NOT already linked by ProjectId
        // to avoid double-counting when both ProjectId and InternalAccountNumber are set
        var orderCost = ProjectSpend.ViaOrder(p, costs).Sum(c => c.Amount);
        var actualCost = linkedCost + orderCost;
        var budgetHours = p.BudgetHours ?? 0;
        var budgetCost = p.BudgetCost ?? 0;
        var hoursPercent = budgetHours > 0 ? Math.Round((actualHours / budgetHours) * 100, 1) : 0;
        var costPercent = budgetCost > 0 ? Math.Round((actualCost / budgetCost) * 100, 1) : 0;
        var worst = Math.Max(hoursPercent, costPercent);
        var colour = worst >= 100 ? "red" : worst >= 75 ? "amber" : "green";
        var risk = colour == "red" ? "At risk" : colour == "amber" ? "Potential risk" : "No risk";
        var manager = p.ProjectManagerUserId.HasValue ? users.FirstOrDefault(u => u.UserId == p.ProjectManagerUserId.Value) : null;
        return new
        {
            p.ProjectId,
            p.ProjectCode,
            p.ProjectNumber,
            p.ProjectName,
            p.InternalOrderNumber,
            p.StartDate,
            p.TargetEndDate,
            p.Status,
            p.ProjectFolderUrl,
            p.LifecycleStage,
            p.ProjectType,
            p.StartFY,
            p.EndFY,
            p.IsActive,
            ProjectManagerUserId = p.ProjectManagerUserId,
            ProjectManagerName = manager?.FullName ?? "",
            BudgetHours = budgetHours,
            ActualHours = decimal.Round(actualHours, 2),
            RemainingHours = decimal.Round(budgetHours - actualHours, 2),
            TaskHoursLeft = decimal.Round(taskHoursLeft.GetValueOrDefault(p.ProjectId), 2),
            ForecastHours = decimal.Round(actualHours + taskHoursLeft.GetValueOrDefault(p.ProjectId), 2),
            HoursPercentUsed = hoursPercent,
            BudgetCost = budgetCost,
            ActualCost = decimal.Round(actualCost, 2),
            LinkedCost = decimal.Round(linkedCost, 2),
            InternalOrderCost = decimal.Round(orderCost, 2),
            RemainingCost = decimal.Round(budgetCost - actualCost, 2),
            CostPercentUsed = costPercent,
            RiskLevel = risk,
            RiskColour = colour,
            CurrentMonthUpdated = submittedThisMonth.Contains(p.ProjectId)
        };
    }).ToList();

    if (!IsLeadOrAdmin(userClaims))
    {
        var me = GetCurrentUserId(userClaims);
        var myWeeks = (await db.TimesheetWeeks.Where(w => w.UserId == me).Select(w => w.TimesheetWeekId).ToListAsync()).ToHashSet();
        var myPlan = (await db.ProjectAllocations.Where(a => a.UserId == me).ToListAsync()).GroupBy(a => a.ProjectId).ToDictionary(g => g.Key, g => g.Sum(a => a.AllocatedHours));
        var own = cards.Select(c =>
        {
            var lead = c.ProjectManagerUserId == me;
            var budget = lead ? c.BudgetHours : myPlan.GetValueOrDefault(c.ProjectId);
            var actual = lead ? c.ActualHours : decimal.Round(timeEntries.Where(e => e.ProjectId == c.ProjectId && myWeeks.Contains(e.TimesheetWeekId)).Sum(e => e.Hours), 2);
            var left = lead ? c.TaskHoursLeft : decimal.Round(openTasks.Where(t => t.ProjectId == c.ProjectId && t.AssigneeId == me)
                .Sum(t => t.RemainingHours ?? EstimateRules.DefaultRemaining(t.EstHours, loggedByTask.GetValueOrDefault(t.Id)) ?? 0), 2);
            var used = budget > 0 ? Math.Round(actual / budget * 100, 1) : 0;
            return new
            {
                c.ProjectId, c.ProjectCode, c.ProjectNumber, c.ProjectName, c.InternalOrderNumber, c.StartDate, c.TargetEndDate, c.Status, c.ProjectFolderUrl,
                c.LifecycleStage, c.ProjectType, c.StartFY, c.EndFY, c.IsActive, c.ProjectManagerUserId, c.ProjectManagerName,
                BudgetHours = budget, ActualHours = actual, RemainingHours = budget - actual, TaskHoursLeft = left, ForecastHours = actual + left, HoursPercentUsed = used,
                OwnHoursOnly = !lead,
                RiskLevel = used >= 100 ? "At risk" : used >= 75 ? "Potential risk" : "No risk", RiskColour = used >= 100 ? "red" : used >= 75 ? "amber" : "green",
                c.CurrentMonthUpdated
            };
        }).ToList();
        return Results.Ok(new
        {
            totalProjects = own.Count, totalBudgetHours = own.Sum(c => c.BudgetHours), totalActualHours = own.Sum(c => c.ActualHours),
            atRiskCount = own.Count(c => c.RiskColour == "red"), potentialRiskCount = own.Count(c => c.RiskColour == "amber"), projects = own, userLoading = Array.Empty<object>()
        });
    }

    // ── Resource loading per person ───────────────────────────────────────────
    // Available hours = 52w × 37.5h − 26 days AL × 7.5h − 8 bank holidays × 7.5h = 1,695h
    const decimal NET_AVAILABLE = 1695m;

    // Per-person allocations across all active projects (replaces manager-gets-all).
    var activeProjectIds = cards.Where(p => p.IsActive).Select(p => p.ProjectId).ToHashSet();
    var allAllocations = await db.ProjectAllocations.ToListAsync();
    var loadByUser = allAllocations
        .Where(a => activeProjectIds.Contains(a.ProjectId))
        .GroupBy(a => a.UserId)
        .ToDictionary(g => g.Key, g => g.Sum(a => a.AllocatedHours));

    var userLoading = users
        .Where(u => u.IsActive && loadByUser.ContainsKey(u.UserId))
        .Select(u =>
        {
            var allocated = loadByUser[u.UserId];
            var pct       = Math.Round((allocated / NET_AVAILABLE) * 100, 1);
            return new
            {
                u.UserId,
                FullName        = u.FullName,
                AvailableHours  = NET_AVAILABLE,
                AllocatedHours  = allocated,
                LoadingPercent  = pct,
                UnallocatedHours = Math.Max(0, NET_AVAILABLE - allocated)
            };
        })
        .OrderByDescending(u => u.LoadingPercent)
        .ToList();

    return Results.Ok(new
    {
        totalProjects = cards.Count,
        totalBudgetHours = cards.Sum(c => c.BudgetHours),
        totalActualHours = cards.Sum(c => c.ActualHours),
        totalBudgetCost = cards.Sum(c => c.BudgetCost),
        totalActualCost = cards.Sum(c => c.ActualCost),
        atRiskCount = cards.Count(c => c.RiskColour == "red"),
        potentialRiskCount = cards.Count(c => c.RiskColour == "amber"),
        projects = cards,
        userLoading
    });
});

// LOOKUPS
// ============================================================


app.MapGet("/api/admin/overview", async (AppDbContext db) =>
{
    var users = await db.Users.Where(u => u.IsActive).OrderBy(u => u.FullName).ToListAsync();
    var caps = await db.DepartmentHolidayCaps.Where(c => c.IsActive).OrderBy(c => c.HolidayGroupName).ToListAsync();
    var groupUsers = await db.HolidayGroupUsers.Where(g => g.IsActive).ToListAsync();

    var groups = caps.Select(c =>
    {
        var assignedIds = groupUsers
            .Where(gu => gu.DepartmentHolidayCapId == c.DepartmentHolidayCapId)
            .Select(gu => gu.UserId)
            .ToList();

        var members = users
            .Where(u => assignedIds.Contains(u.UserId))
            .Select(u => new { u.UserId, u.FullName, u.Username, u.Email })
            .ToList();

        return new
        {
            c.DepartmentHolidayCapId,
            c.HolidayGroupName,
            c.MaxPeopleOff,
            c.IsActive,
            Members = members,
            UserIds = assignedIds
        };
    }).ToList();

    var unassignedUsers = users
        .Where(u => !groupUsers.Any(gu => gu.UserId == u.UserId && gu.IsActive))
        .Select(u => new { u.UserId, u.FullName, u.Username, u.Email })
        .ToList();

    var apiInfo = new
    {
        status = "ok",
        api = "Process Development API",
        environment = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? "Unknown",
        serverTimeUtc = DateTime.UtcNow,
        extraHoursLogic = "Extra hours are calculated per day: daily worked hours above that day allocation. Bank holidays/annual leave days have zero allocation, so any permitted worked hours on those days accrue as extra hours.",
        endpoints = new[]
        {
            "/api/health",
            "/api/auth/login",
            "/api/admin/overview",
            "/api/admin/holiday-groups/save",
            "/api/timesheets/replace-week",
            "/api/projects/financial-dashboard",
            "/api/costs/reports"
        }
    };

    // Never the whole row: it holds the password hash, salary number and hourly rate
    return Results.Ok(new { apiInfo, users = users.Select(u => new { u.UserId, u.Username, u.FullName, u.Email, u.DepartmentId, u.WorkingPatternId, u.IsActive, u.CreatedAt }), groups, unassignedUsers });
});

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

// The pattern that applies to one person (their own, else the default), with
// working days as JS day numbers (0 = Sun … 6 = Sat) and hours per working day.
app.MapGet("/api/working-patterns/for-user/{userId:int}", async (int userId, AppDbContext db) =>
{
    var pattern = await GetUserWorkingPattern(db, userId);
    return Results.Ok(new
    {
        workingPatternId = pattern?.WorkingPatternId,
        patternName = pattern?.PatternName ?? "Standard (Mon–Fri)",
        weeklyHours = pattern?.WeeklyHours ?? 37.5m,
        dailyHours = decimal.Round(PatternDailyHours(pattern), 3),
        workDays = PatternWorkDays(pattern)
    });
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

app.MapGet("/api/projects", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var projects = await db.Projects.AsNoTracking()
        .OrderBy(p => p.ProjectName)
        .ToListAsync();
    if (!IsLeadOrAdmin(userClaims))
        foreach (var p in projects)
        {
            p.BudgetCost = null;
            if (p.ProjectManagerUserId != GetCurrentUserId(userClaims)) p.BudgetHours = null;
        }

    return Results.Ok(projects);
});

app.MapPost("/api/projects/create", async (ProjectSaveRequest request, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.ProjectName))
    {
        return Results.BadRequest(new { success = false, message = "Project name is required." });
    }

    var (orders, orderError) = await ProjectOps.CheckOrders(db, request.InternalOrderNumber);
    if (orderError != null) return Results.BadRequest(new { success = false, message = orderError });
    request.InternalOrderNumber = orders;

    var project = await ProjectOps.Create(db, request);

    return Results.Ok(new
    {
        success = true,
        message = "Project created successfully.",
        project.ProjectId
    });
});

// Per-person planned (allocations) vs actual (booked project time) across ALL active projects.
// Feeds the resource-loading and time-spent charts as a planned-vs-actual pair.
app.MapGet("/api/resource-loading", async (AppDbContext db) =>
{
    const decimal NET_AVAILABLE = 1695m;   // yearly capacity per person (planned scale)

    // Financial year start (1 April) and elapsed working-day window
    var today = DateTime.Today;
    var fyStart = new DateTime(today.Month >= 4 ? today.Year : today.Year - 1, 4, 1);

    var projectsAll = await db.Projects.ToListAsync();
    var activeSet = projectsAll.Where(p => p.IsActive).Select(p => p.ProjectId).ToHashSet();
    // On-hold projects stay active (their booked time still counts as actual),
    // but they drop out of PLANNED capacity so people are freed up for other work.
    var onHoldSet = projectsAll.Where(p => p.IsActive && p.Status == "On Hold")
        .Select(p => p.ProjectId).ToHashSet();
    var plannedSet = activeSet.Where(id => !onHoldSet.Contains(id)).ToHashSet();
    var projName = projectsAll.ToDictionary(p => p.ProjectId, p => p.ProjectName);

    // Planned allocations exclude on-hold projects
    var allocations = await db.ProjectAllocations
        .Where(a => plannedSet.Contains(a.ProjectId)).ToListAsync();
    var standing = await db.StandingAllocations.Where(s => s.IsActive).ToListAsync();

    var weekUser = await db.TimesheetWeeks
        .ToDictionaryAsync(w => w.TimesheetWeekId, w => w.UserId);
    var allEntries = await db.TimesheetEntries.ToListAsync();

    var users = await db.Users.Where(u => u.IsActive).ToListAsync();
    var patterns = await db.WorkingPatterns.ToListAsync();
    var defaultPattern = patterns.FirstOrDefault(p => p.IsDefault && p.IsActive);

    // Holidays booked since 1 April (to deduct from expected capacity), and bank holidays.
    var fyHolidays = await db.HolidayRequests
        .Where(h => h.Status == "Booked" && !h.UsesExtraHoursWorked && h.EndDate >= fyStart)
        .ToListAsync();
    var bankHolidayDates = (await db.BankHolidays
        .Where(b => b.HolidayDate >= fyStart && b.HolidayDate <= today)
        .Select(b => b.HolidayDate)
        .ToListAsync())
        .Select(d => d.Date).ToHashSet();

    // Helper: a user's working pattern (their own, else default)
    WorkingPattern? PatternFor(int? wpId) =>
        (wpId.HasValue ? patterns.FirstOrDefault(p => p.WorkingPatternId == wpId && p.IsActive) : null)
        ?? defaultPattern;

    bool WorksOn(WorkingPattern? p, DayOfWeek d) => p == null ? (d >= DayOfWeek.Monday && d <= DayOfWeek.Friday) : d switch
    {
        DayOfWeek.Monday => p.Monday, DayOfWeek.Tuesday => p.Tuesday, DayOfWeek.Wednesday => p.Wednesday,
        DayOfWeek.Thursday => p.Thursday, DayOfWeek.Friday => p.Friday,
        DayOfWeek.Saturday => p.Saturday, DayOfWeek.Sunday => p.Sunday, _ => false
    };
    int WorkingDaysInPattern(WorkingPattern? p) =>
        new[]{DayOfWeek.Monday,DayOfWeek.Tuesday,DayOfWeek.Wednesday,DayOfWeek.Thursday,DayOfWeek.Friday,DayOfWeek.Saturday,DayOfWeek.Sunday}
        .Count(d => WorksOn(p, d));
    decimal DailyRate(WorkingPattern? p)
    {
        var wd = WorkingDaysInPattern(p);
        var weekly = p?.WeeklyHours ?? 37.5m;
        return wd > 0 ? weekly / wd : 7.5m;
    }
    // Elapsed working days on this pattern between fyStart and today (inclusive)
    int ElapsedWorkingDays(WorkingPattern? p)
    {
        int n = 0;
        for (var d = fyStart; d <= today; d = d.AddDays(1))
            if (WorksOn(p, d.DayOfWeek)) n++;
        return n;
    }

    string WorkTypeLabel(string? wt) => wt switch
    {
        "DepartmentSupport" => "Department Support",
        "Admin" => "Admin", "Training" => "Training",
        "Reporting" => "Reporting", "Other" => "Other",
        _ => wt ?? "Other"
    };

    // Actual project hours: user -> projectId -> hours ; non-project: user -> worktype -> hours
    // Actual counts time booked to ANY project (active, on-hold, or completed) —
    // completing a project doesn't un-spend the hours people put into it.
    // Counted from 1 April, like the capacity it's set against. everProj keeps the whole life of each project,
    // which is what its planned hours cover.
    var everProj   = new Dictionary<(int user, int project), decimal>();
    var actualProj = new Dictionary<int, Dictionary<int, decimal>>();
    var actualType = new Dictionary<int, Dictionary<string, decimal>>();
    foreach (var e in allEntries)
    {
        if (!weekUser.TryGetValue(e.TimesheetWeekId, out var uid)) continue;
        if (e.ProjectId != null) everProj[(uid, e.ProjectId.Value)] = everProj.GetValueOrDefault((uid, e.ProjectId.Value)) + e.Hours;
        if (e.EntryDate < fyStart) continue;
        if (e.ProjectId != null)
        {
            if (!actualProj.TryGetValue(uid, out var bp)) { bp = new(); actualProj[uid] = bp; }
            var pid = e.ProjectId.Value;
            bp[pid] = (bp.TryGetValue(pid, out var h) ? h : 0) + e.Hours;
        }
        else
        {
            var wt = WorkTypeLabel(e.WorkType);
            if (!actualType.TryGetValue(uid, out var bt)) { bt = new(); actualType[uid] = bt; }
            bt[wt] = (bt.TryGetValue(wt, out var h) ? h : 0) + e.Hours;
        }
    }

    // (Annual leave is accounted for in each person's available-hours figure,
    //  so it is not added into actual booked time here.)

    var plannedProj = allocations.GroupBy(a => a.UserId)
        .ToDictionary(g => g.Key, g => g.GroupBy(a => a.ProjectId)
            .ToDictionary(pg => pg.Key, pg => pg.Sum(a => a.AllocatedHours)));
    var plannedStanding = standing.GroupBy(s => s.UserId)
        .ToDictionary(g => g.Key, g => g.Select(s => new {
            s.Label, Hours = decimal.Round(NET_AVAILABLE * (s.Percentage / 100m), 2)
        }).ToList());

    var userIds = new HashSet<int>();
    foreach (var k in plannedProj.Keys) userIds.Add(k);
    foreach (var k in plannedStanding.Keys) userIds.Add(k);
    foreach (var k in actualProj.Keys) userIds.Add(k);
    foreach (var k in actualType.Keys) userIds.Add(k);

    var rows = users.Where(u => userIds.Contains(u.UserId)).Select(u =>
    {
        var pat = PatternFor(u.WorkingPatternId);
        // Actual-bar scale = expected capacity over the elapsed year to date,
        // independent of how many timesheets they've completed:
        //   working days 1 Apr→today (their pattern, excluding bank holidays)
        //   × daily rate, minus holiday they've booked.
        var rate = DailyRate(pat);
        int workedDays = 0;
        for (var d = fyStart; d <= today; d = d.AddDays(1))
            if (WorksOn(pat, d.DayOfWeek) && !bankHolidayDates.Contains(d.Date)) workedDays++;
        var grossCapacity = workedDays * rate;
        // Subtract this user's booked holiday hours in the elapsed window
        decimal holidayHrs = 0;
        foreach (var h in fyHolidays.Where(h => h.UserId == u.UserId))
        {
            var start = h.StartDate < fyStart ? fyStart : h.StartDate;
            var end   = h.EndDate > today ? today : h.EndDate;
            for (var d = start; d <= end; d = d.AddDays(1))
                if (WorksOn(pat, d.DayOfWeek) && !bankHolidayDates.Contains(d.Date))
                    holidayHrs += h.IsHalfDay ? rate / 2 : rate;
        }
        var elapsedCapacity = decimal.Round(Math.Max(0, grossCapacity - holidayHrs), 2);

        var pProj = plannedProj.TryGetValue(u.UserId, out var pp) ? pp : new Dictionary<int, decimal>();
        var aProj = actualProj.TryGetValue(u.UserId, out var ap) ? ap : new Dictionary<int, decimal>();
        var pStand = plannedStanding.TryGetValue(u.UserId, out var ps) ? ps : null;
        var aType = actualType.TryGetValue(u.UserId, out var at) ? at : new Dictionary<string, decimal>();

        var lines = new List<object>();
        var projIds = pProj.Keys.Union(aProj.Keys).ToHashSet();
        foreach (var pid in projIds)
            lines.Add(new {
                Kind = "project",
                Label = projName.TryGetValue(pid, out var n) ? n : $"Project {pid}",
                Planned = pProj.TryGetValue(pid, out var pl) ? decimal.Round(pl, 2) : 0m,
                Actual  = aProj.TryGetValue(pid, out var ac) ? decimal.Round(ac, 2) : 0m,
                ActualEver = decimal.Round(everProj.GetValueOrDefault((u.UserId, pid)), 2)
            });
        if (pStand != null)
            foreach (var s in pStand)
                lines.Add(new { Kind = "standing", Label = s.Label, Planned = s.Hours, Actual = 0m });
        foreach (var kv in aType)
            lines.Add(new { Kind = "worktype", Label = kv.Key, Planned = 0m, Actual = decimal.Round(kv.Value, 2) });
        var totalPlanned = pProj.Values.Sum() + (pStand?.Sum(s => s.Hours) ?? 0);
        var totalActual  = aProj.Values.Sum() + aType.Values.Sum();

        return new
        {
            u.UserId,
            UserName = u.FullName,
            AvailableHours = NET_AVAILABLE,   // full-year (planned scale)
            ElapsedCapacity = elapsedCapacity, // 1 Apr → today (actual scale)
            Planned = decimal.Round(totalPlanned, 2),
            Actual  = decimal.Round(totalActual, 2),
            Lines = lines
        };
    })
    .OrderByDescending(r => r.Actual)
    .ToList();

    return Results.Ok(rows);
});

app.MapGet("/api/projects/{projectId:int}/allocations", async (int projectId, AppDbContext db) =>
{    var allocs = await db.ProjectAllocations
        .Where(a => a.ProjectId == projectId)
        .Join(db.Users, a => a.UserId, u => u.UserId,
              (a, u) => new { a.UserId, UserName = u.FullName, a.AllocatedHours })
        .ToListAsync();
    return Results.Ok(allocs);
});

// Per-person time spent vs allocation for a project, plus the project total
// (which includes time booked by people who aren't allocated).
app.MapGet("/api/projects/{projectId:int}/spent-breakdown", async (int projectId, AppDbContext db) =>
{
    var submittedWeekIds = await db.TimesheetWeeks
        .Where(w => w.Submitted).Select(w => w.TimesheetWeekId).ToListAsync();
    var weekUser = await db.TimesheetWeeks
        .ToDictionaryAsync(w => w.TimesheetWeekId, w => w.UserId);
    var entries = await db.TimesheetEntries
        .Where(e => e.ProjectId == projectId && submittedWeekIds.Contains(e.TimesheetWeekId))
        .ToListAsync();
    var users = await db.Users.ToListAsync();
    var allocs = await db.ProjectAllocations.Where(a => a.ProjectId == projectId).ToListAsync();

    // Hours booked per user on this project
    var spentByUser = entries
        .GroupBy(e => weekUser.TryGetValue(e.TimesheetWeekId, out var uid) ? uid : 0)
        .ToDictionary(g => g.Key, g => g.Sum(e => e.Hours));

    // One row per allocated person: their allocation and their own booked time
    var rows = allocs.Select(a =>
    {
        var u = users.FirstOrDefault(x => x.UserId == a.UserId);
        var spent = spentByUser.TryGetValue(a.UserId, out var s) ? s : 0m;
        return new
        {
            a.UserId,
            UserName = u?.FullName ?? $"User {a.UserId}",
            AllocatedHours = a.AllocatedHours,
            SpentHours = decimal.Round(spent, 2),
            PercentUsed = a.AllocatedHours > 0 ? Math.Round((spent / a.AllocatedHours) * 100, 1) : 0
        };
    }).OrderByDescending(r => r.SpentHours).ToList();

    var projectTotalSpent = entries.Sum(e => e.Hours);
    var allocatedUserIds = allocs.Select(a => a.UserId).ToHashSet();
    var unallocatedSpent = spentByUser.Where(kv => !allocatedUserIds.Contains(kv.Key)).Sum(kv => kv.Value);

    return Results.Ok(new
    {
        people = rows,
        projectTotalSpent = decimal.Round(projectTotalSpent, 2),
        allocatedTotalSpent = decimal.Round(rows.Sum(r => r.SpentHours), 2),
        unallocatedSpent = decimal.Round(unallocatedSpent, 2),
        totalAllocated = decimal.Round(allocs.Sum(a => a.AllocatedHours), 2)
    });
});

app.MapPost("/api/projects/update", async (ProjectUpdateRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);

    if (project == null)
    {
        return Results.BadRequest(new { success = false, message = "Project not found." });
    }

    if (string.IsNullOrWhiteSpace(request.ProjectName))
    {
        return Results.BadRequest(new { success = false, message = "Project name is required." });
    }

    if (!CanEditProject(userClaims, project))
        return Results.Json(new { success = false, message = "Only managers, admins and the project's own manager can change it." }, statusCode: 403);

    project.ProjectCode = request.ProjectCode;
    project.ProjectName = request.ProjectName;
    project.ProjectManagerUserId = request.ProjectManagerUserId;
    // Budget hours = sum of allocations when provided
    var updAlloc = request.Allocations ?? new List<ProjectAllocationInput>();
    project.BudgetHours = updAlloc.Any() ? updAlloc.Sum(a => a.AllocatedHours) : request.BudgetHours;
    if (IsLeadOrAdmin(userClaims)) project.BudgetCost = request.BudgetCost;   // others can't see it, so their form can't set it
    var others = await db.Projects.AsNoTracking().Where(p => p.ProjectId != project.ProjectId && p.InternalOrderNumber != null)
        .Select(p => new { p.ProjectName, p.InternalOrderNumber }).ToListAsync();
    var (orders, orderError) = ProjectOrders.Check(request.InternalOrderNumber,
        others.Select(p => (p.ProjectName, p.InternalOrderNumber)), keep: project.InternalOrderNumber);
    if (orderError != null) return Results.BadRequest(new { success = false, message = orderError });
    project.InternalOrderNumber = orders;
    project.Status = request.Status ?? "Active";
    project.ProjectFolderUrl = request.ProjectFolderUrl;
    project.LifecycleStage = request.LifecycleStage;
    project.ProjectType = request.ProjectType;
    project.IsActive = request.IsActive;
    // A project with phases takes its dates from them; otherwise they're edited directly
    if (!await DeriveProjectDatesFromPhases(db, project))
    {
        project.StartDate = request.StartDate;
        project.TargetEndDate = request.TargetEndDate;
        project.StartFY = DeriveFY(request.StartDate);
        project.EndFY = DeriveFY(request.TargetEndDate ?? request.StartDate);
    }

    // Replace allocations: remove existing, add the submitted set
    if (request.Allocations != null)
    {
        var existing = await db.ProjectAllocations.Where(a => a.ProjectId == project.ProjectId).ToListAsync();
        db.ProjectAllocations.RemoveRange(existing);
        foreach (var a in updAlloc.Where(a => a.UserId > 0))
        {
            db.ProjectAllocations.Add(new ProjectAllocation
            {
                ProjectId = project.ProjectId,
                UserId = a.UserId,
                AllocatedHours = a.AllocatedHours,
                CreatedAt = DateTime.UtcNow
            });
        }

        // Someone taken off the project team comes off all of its phases too
        var keepIds = updAlloc.Where(a => a.UserId > 0).Select(a => a.UserId).ToList();
        var phaseIds = await db.ProjectPhases.Where(ph => ph.ProjectId == project.ProjectId).Select(ph => ph.ProjectPhaseId).ToListAsync();
        db.ProjectPhaseMembers.RemoveRange(await db.ProjectPhaseMembers
            .Where(m => phaseIds.Contains(m.ProjectPhaseId) && !keepIds.Contains(m.UserId)).ToListAsync());
    }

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

    // Only load costs relevant to projects (linked by ProjectId or by internal order).
    // Pure OPEX rows (thousands) are excluded here so this doesn't scan the whole table.
    var costs = await db.CostReports
        .Where(c => c.ProjectId != null || c.InternalAccountNumber != null)
        .ToListAsync();

    var analytics = projects.Select(project =>
    {
        var actualHours = projectEntries
            .Where(e => e.ProjectId == project.ProjectId)
            .Sum(e => e.Hours);

        var linkedSpend = costs
            .Where(c => c.ProjectId == project.ProjectId)
            .Sum(c => c.Amount);

        // Lines on any of its internal orders that aren't already linked to it
        var internalOrderSpend = ProjectSpend.ViaOrder(project, costs).Sum(c => c.Amount);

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

    // Only load costs relevant to projects (linked by ProjectId or by internal order).
    // Pure OPEX rows (thousands) are excluded here so this doesn't scan the whole table.
    var costs = await db.CostReports
        .Where(c => c.ProjectId != null || c.InternalAccountNumber != null)
        .ToListAsync();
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

        // Lines on any of its internal orders that aren't already linked to it (a line with
        // both used to be counted twice here)
        var internalOrderSpend = ProjectSpend.ViaOrder(project, costs).Sum(c => c.Amount);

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

app.MapPost("/api/timesheets/save", async (SaveTimesheetRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

    var userExists = await db.Users.AnyAsync(u => u.UserId == request.UserId && u.IsActive);

    if (!userExists)
    {
        return Results.BadRequest(new { success = false, message = "User does not exist or is inactive." });
    }

    // Checked before anything is changed, so a refused save leaves the week as it was
    if (TimesheetRules.CheckWeek(request.WeekStartDate, request.Entries.Select(e => new WeekEntry(e.EntryDate, e.Hours, e.WorkType, e.ProjectId, e.DepartmentId))) is { } problem)
        return Results.BadRequest(new { success = false, message = problem });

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

    // Hours logged from My Work or Claude, or in another window, since the page read this week: don't write over them
    if (request.KnownEntryIds != null && !request.KnownEntryIds.ToHashSet().SetEquals(oldEntries.Select(e => e.TimesheetEntryId)))
        return Results.Json(new { success = false, changedElsewhere = true, message = "This week was changed somewhere else since you opened it. Load the week again before saving." }, statusCode: 409);

    db.TimesheetEntries.RemoveRange(oldEntries);

    foreach (var entry in request.Entries)
    {
        if (entry.Hours <= 0)
        {
            continue;
        }

        if (entry.WorkType == "Training" || entry.WorkType == "Other"
            || entry.WorkType == "Admin" || entry.WorkType == "Reporting")
        {
            entry.ProjectId    = null;
            entry.DepartmentId = null;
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
            TaskId = entry.TaskId,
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


app.MapPost("/api/timesheets/entry/delete", async (DeleteTimesheetEntryRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var entry = await db.TimesheetEntries
        .FirstOrDefaultAsync(e => e.TimesheetEntryId == request.TimesheetEntryId);

    if (entry == null)
    {
        return Results.Ok(new { success = true, message = "Entry already deleted." });
    }

    var week = await db.TimesheetWeeks
        .FirstOrDefaultAsync(w => w.TimesheetWeekId == entry.TimesheetWeekId);

    if (NotYours(userClaims, week?.UserId ?? 0) is { } refused) return refused;

    if (week != null && week.Submitted)
    {
        return Results.BadRequest(new { success = false, message = "Reopen the timesheet before deleting entries." });
    }

    db.TimesheetEntries.Remove(entry);
    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Timesheet entry deleted." });
});


app.MapPost("/api/timesheets/replace-week", async (ReplaceTimesheetWeekRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

    var userExists = await db.Users.AnyAsync(u => u.UserId == request.UserId && u.IsActive);
    if (!userExists)
    {
        return Results.BadRequest(new { success = false, message = "User does not exist or is inactive." });
    }

    // Checked before anything is changed, so a refused save leaves the week as it was
    if (TimesheetRules.CheckWeek(request.WeekStartDate, request.Entries.Select(e => new WeekEntry(e.EntryDate, e.Hours, e.WorkType, e.ProjectId, e.DepartmentId))) is { } problem)
        return Results.BadRequest(new { success = false, message = problem });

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

    if (week.Submitted)
    {
        return Results.BadRequest(new { success = false, message = "This timesheet is submitted. Reopen it before editing." });
    }

    week.AllocatedHours = allocatedResult.AllocatedHours;
    week.Approved = false;
    week.ApprovedAt = null;

    var oldEntries = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == week.TimesheetWeekId)
        .ToListAsync();
    db.TimesheetEntries.RemoveRange(oldEntries);

    foreach (var entry in request.Entries)
    {
        if (entry.Hours <= 0) continue;
        db.TimesheetEntries.Add(new TimesheetEntry
        {
            TimesheetWeekId = week.TimesheetWeekId,
            EntryDate = entry.EntryDate.Date,
            WorkType = entry.WorkType,
            DepartmentId = entry.DepartmentId,
            ProjectId = entry.ProjectId,
            Hours = entry.Hours,
            Notes = entry.Notes,
            TaskId = entry.TaskId,
            CreatedAt = DateTime.UtcNow
        });
    }

    await db.SaveChangesAsync();

    var totalHours = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == week.TimesheetWeekId)
        .SumAsync(e => e.Hours);

    var extraHoursWorked = await CalculateDailyExtraHoursWorked(db, request.UserId, weekStartDate, week.TimesheetWeekId);

    await SetWeekExtraHours(db, request.UserId, weekStartDate, extraHoursWorked);

    var newBalance = await db.ExtraHoursLedger
        .Where(e => e.UserId == request.UserId)
        .SumAsync(e => e.Hours);

    return Results.Ok(new
    {
        success = true,
        message = "Timesheet updated successfully.",
        week.TimesheetWeekId,
        allocatedHours = allocatedResult.AllocatedHours,
        totalHours,
        extraHoursWorked,
        extraHoursBalance = newBalance,
        entryCount = request.Entries.Count
    });
});

app.MapPost("/api/timesheets/submit", async (SubmitTimesheetRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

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
        // An empty week is fine if the person was off all week (annual leave
        // and/or bank holidays) — there's genuinely nothing to book. Only block
        // a week that's empty AND had working capacity available.
        var weekEnd = request.WeekStartDate.Date.AddDays(6);
        var hasLeave = await db.HolidayRequests.AnyAsync(h =>
            h.UserId == request.UserId && h.Status == "Booked" &&
            h.StartDate <= weekEnd && h.EndDate >= request.WeekStartDate.Date);
        var bankHolidayInWeek = await db.BankHolidays.AnyAsync(b =>
            b.HolidayDate >= request.WeekStartDate.Date && b.HolidayDate <= weekEnd);

        if (!hasLeave && !bankHolidayInWeek)
            return Results.BadRequest(new { success = false, message = "Cannot submit an empty timesheet." });
        // else: fall through and allow submission of the all-leave / all-bank-holiday week
    }

    var allocatedResult = await CalculateAllocatedHours(db, request.UserId, request.WeekStartDate.Date);

    week.AllocatedHours = allocatedResult.AllocatedHours;
    week.Submitted = true;
    week.SubmittedAt = DateTime.UtcNow;

    await db.SaveChangesAsync();

    var extraHoursWorked = await CalculateDailyExtraHoursWorked(db, request.UserId, request.WeekStartDate.Date, week.TimesheetWeekId);

    await SetWeekExtraHours(db, request.UserId, request.WeekStartDate.Date, extraHoursWorked);   // replaces what an earlier submit put in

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

app.MapPost("/api/timesheets/reopen", async (ReopenTimesheetRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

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
    await SetWeekExtraHours(db, request.UserId, week.WeekStartDate, 0);   // worked out again when it's submitted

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

app.MapGet("/api/holidays/team", async (ClaimsPrincipal userClaims, AppDbContext db) =>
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
                u.WorkingPatternId,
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

    // Attach each person's working days so the calendar only shows them as off
    // on days they'd normally work.
    var activePatterns = await db.WorkingPatterns.Where(w => w.IsActive).ToListAsync();
    var defaultPattern = activePatterns.FirstOrDefault(w => w.IsDefault);
    var me = GetCurrentUserId(userClaims);
    var manager = IsLeadOrAdmin(userClaims);
    var result = holidays.Select(h =>
    {
        var pattern = (h.WorkingPatternId.HasValue
            ? activePatterns.FirstOrDefault(w => w.WorkingPatternId == h.WorkingPatternId.Value)
            : null) ?? defaultPattern;
        return new
        {
            h.HolidayRequestId, h.UserId, h.FullName, h.DepartmentId,
            h.StartDate, h.EndDate, h.HoursPerDay, h.IsHalfDay, h.UsesExtraHoursWorked,
            h.Status, Notes = manager || h.UserId == me ? h.Notes : null, h.CreatedAt,   // dates are for everyone, the note isn't
            WorkDays = PatternWorkDays(pattern)
        };
    });

    return Results.Ok(result);
});

app.MapPost("/api/holidays/book", async (BookHolidayRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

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

    // The booking must include at least one of this person's working days
    var bookerPattern = await GetUserWorkingPattern(db, request.UserId);
    var bookingBankHolidays = await db.BankHolidays
        .Where(b => b.HolidayDate >= request.StartDate.Date && b.HolidayDate <= request.EndDate.Date)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();
    if (GetWorkingDatesInRange(bookerPattern, request.StartDate.Date, request.EndDate.Date, bookingBankHolidays).Count == 0)
    {
        return Results.BadRequest(new
        {
            success = false,
            message = $"No working days in this booking. The selected dates aren't working days on the {(bookerPattern?.PatternName ?? "standard")} pattern."
        });
    }

    var capCheck = await ValidateDepartmentHolidayCap(db, request.UserId, request.StartDate.Date, request.EndDate.Date);

    if (!capCheck.Success)
    {
        return Results.BadRequest(new { success = false, message = capCheck.Message });
    }

    // Managers and admins can go past it, for carried-over or extra days that have been agreed
    if (!request.UsesExtraHoursWorked && !IsLeadOrAdmin(userClaims)
        && await CheckLeaveAllowance(db, request.UserId, request.StartDate.Date, request.EndDate.Date, request.IsHalfDay) is { } over)
        return Results.BadRequest(new { success = false, message = over });

    if (request.UsesExtraHoursWorked)
    {
        var balance = await db.ExtraHoursLedger
            .Where(e => e.UserId == request.UserId)
            .SumAsync(e => e.Hours);

        var requiredHours = await CalculateHolidayHours(db, request.UserId, request.StartDate.Date, request.EndDate.Date, request.IsHalfDay);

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
        HoursPerDay = decimal.Round(PatternDailyHours(bookerPattern), 2),   // the person's real daily rate
        IsHalfDay = request.IsHalfDay,
        UsesExtraHoursWorked = request.UsesExtraHoursWorked,
        Status = "Booked",
        Notes = request.Notes,
        CreatedAt = DateTime.UtcNow
    };

    db.HolidayRequests.Add(holiday);

    try
    {
        await db.SaveChangesAsync();
    }
    catch (DbUpdateException)
    {
        return Results.BadRequest(new
        {
            success = false,
            message = "Duplicate holiday booking blocked. This date range is already booked for this user."
        });
    }

    if (request.UsesExtraHoursWorked)
    {
        var requiredHours = await CalculateHolidayHours(db, request.UserId, request.StartDate.Date, request.EndDate.Date, request.IsHalfDay);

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

app.MapPost("/api/holidays/cancel", async (CancelHolidayRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var holiday = await db.HolidayRequests
        .FirstOrDefaultAsync(h => h.HolidayRequestId == request.HolidayRequestId);

    if (holiday == null)
    {
        return Results.BadRequest(new { success = false, message = "Holiday request not found." });
    }

    if (NotYours(userClaims, holiday.UserId) is { } refused) return refused;

    if (holiday.Status == "Cancelled")
    {
        return Results.BadRequest(new { success = false, message = "Holiday already cancelled." });
    }

    holiday.Status = "Cancelled";
    holiday.CancelledAt = DateTime.UtcNow;

    if (holiday.UsesExtraHoursWorked)
    {
        // Refund exactly what this booking was charged, so bookings made under an
        // older calculation (or before a pattern change) refund the right amount.
        var charged = await db.ExtraHoursLedger
            .Where(e => e.RelatedHolidayRequestId == holiday.HolidayRequestId && e.EntryType == "HolidayUsed")
            .SumAsync(e => (decimal?)e.Hours) ?? 0m;
        var refundHours = charged != 0m
            ? -charged
            : await CalculateHolidayHours(db, holiday.UserId, holiday.StartDate.Date, holiday.EndDate.Date, holiday.IsHalfDay);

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

    var costsQuery = db.CostReports
        .Where(c => c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateTo);

    if (!string.IsNullOrWhiteSpace(costType))
    {
        costsQuery = costsQuery.Where(c => c.CostType == costType);
    }

    // Load simple tables first, then join in memory.
    // This avoids the EF Core GroupJoin / FirstOrDefault translation failure.
    var costs = await costsQuery
        .OrderByDescending(c => c.RequisitionDate)
        .ToListAsync();

    var projects = await db.Projects.ToListAsync();
    var departments = await db.Departments.ToListAsync();
    var users = await db.Users.ToListAsync();

    var reports = costs.Select(c =>
    {
        var project = c.ProjectId.HasValue
            ? projects.FirstOrDefault(p => p.ProjectId == c.ProjectId.Value)
            : null;

        var department = c.DepartmentId.HasValue
            ? departments.FirstOrDefault(d => d.DepartmentId == c.DepartmentId.Value)
            : null;

        var createdBy = c.CreatedByUserId.HasValue
            ? users.FirstOrDefault(u => u.UserId == c.CreatedByUserId.Value)
            : null;

        return new
        {
            c.CostReportId,
            c.CostType,
            c.RequisitionNumber,
            c.RequisitionDate,
            c.SupplierName,
            c.Amount,
            c.ProjectId,
            ProjectCode = project?.ProjectCode ?? "",
            ProjectName = project?.ProjectName ?? "",
            c.AccountCode,
            c.InternalAccountNumber,
            c.OpexAccountNumber,
            c.CostCentreCode,
            c.DepartmentId,
            DepartmentName = department?.DepartmentName ?? "",
            c.CreatedByUserId,
            CreatedByName = createdBy?.FullName ?? "",
            c.Notes,
            c.CreatedAt
        };
    }).ToList();

    return Results.Ok(reports);
});

app.MapPost("/api/costs/reports/create", async (CostReportSaveRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.CostType))
        return Results.BadRequest(new { success = false, message = "Cost type is required." });

    if (request.Amount <= 0)
        return Results.BadRequest(new { success = false, message = "Amount must be greater than zero." });

    var loggedInUserId = GetCurrentUserId(userClaims) ?? request.CreatedByUserId;

    // Enforce CK_CostReports_CAPEX_OPEX_Logic
    string? internalAcct, opexAcct, costCentre;
    if (request.CostType == "CAPEX")
    {
        internalAcct = request.InternalAccountNumber;
        opexAcct     = null;
        costCentre   = null;
    }
    else
    {
        internalAcct = null;
        opexAcct     = !string.IsNullOrWhiteSpace(request.OpexAccountNumber)
            ? request.OpexAccountNumber
            : request.AccountCode;
        costCentre   = !string.IsNullOrWhiteSpace(request.CostCentreCode)
            ? request.CostCentreCode
            : "78";
    }

    var report = new CostReport
    {
        CostType              = request.CostType,
        RequisitionNumber     = request.RequisitionNumber ?? "N/A",
        RequisitionDate       = request.RequisitionDate.Date,
        SupplierName          = request.SupplierName,
        Amount                = request.Amount,
        ProjectId             = request.ProjectId,
        AccountCode           = request.AccountCode,
        InternalAccountNumber = internalAcct,
        OpexAccountNumber     = opexAcct,
        CostCentreCode        = costCentre,
        DepartmentId          = request.DepartmentId,
        Notes                 = request.Notes,
        CreatedByUserId       = loggedInUserId,
        CreatedAt             = DateTime.UtcNow
    };

    db.CostReports.Add(report);
    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Cost report saved.", report.CostReportId });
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

app.MapGet("/api/costs/account-codes", async (string? search, AppDbContext db) =>
{
    var query = db.AccountCodes.Where(a => a.IsActive);
    if (!string.IsNullOrWhiteSpace(search))
    {
        var s = search.Trim().ToLower();
        query = query.Where(a =>
            a.Code.ToLower().Contains(s) ||
            a.AccountDescription.ToLower().Contains(s) ||
            (a.AccountGroupDescription != null && a.AccountGroupDescription.ToLower().Contains(s)));
    }
    var codes = await query
        .OrderBy(a => a.Code)
        .Take(20)
        .Select(a => new {
            accountCode              = a.Code,
            accountDescription       = a.AccountDescription,
            accountType              = a.AccountType,
            accountGroup             = a.AccountGroup,
            accountGroupDescription  = a.AccountGroupDescription
        })
        .ToListAsync();
    return Results.Ok(codes);
});

app.MapGet("/api/costs/cost-centres", async (string? search, AppDbContext db) =>
{
    var query = db.CostCentres.Where(c => c.IsActive);
    if (!string.IsNullOrWhiteSpace(search))
    {
        var s = search.Trim().ToLower();
        query = query.Where(c =>
            c.CostCentreCode.ToLower().Contains(s) ||
            c.CostCentreDescription.ToLower().Contains(s));
    }
    var centres = await query
        .OrderBy(c => c.CostCentreCode)
        .Take(20)
        .Select(c => new {
            costCentreCode        = c.CostCentreCode,
            costCentreDescription = c.CostCentreDescription
        })
        .ToListAsync();
    return Results.Ok(centres);
});

// ============================================================
// DASHBOARD
// ============================================================


// ============================================================
// DASHBOARD OVERVIEW  (single call returns everything)
// ============================================================

app.MapGet("/api/dashboard/overview", async (DateTime? from, DateTime? to, int? userId, int? groupId, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var showCosts = IsLeadOrAdmin(userClaims);
    (userId, groupId) = OwnOnly(userClaims, userId, groupId);
    var dateTo   = (to   ?? DateTime.UtcNow.Date).Date;
    var dateFrom = (from ?? dateTo.AddDays(-27)).Date;   // default: rolling 4 weeks

    // ── Determine which user IDs to include ────────────────────────────────
    // Priority: specific userId > groupId (holiday group) > all active users
    List<int>? filteredUserIds = null;

    if (userId.HasValue && userId.Value > 0)
    {
        // Single user
        filteredUserIds = new List<int> { userId.Value };
    }
    else if (groupId.HasValue && groupId.Value > 0)
    {
        // Filter to members of this holiday group (DepartmentHolidayCap)
        filteredUserIds = await db.HolidayGroupUsers
            .Where(g => g.DepartmentHolidayCapId == groupId.Value && g.IsActive)
            .Select(g => g.UserId)
            .ToListAsync();
    }

    // ── Timesheet data ─────────────────────────────────────────────────────
    // Weeks with any day in the range; then only the hours worked on days in it
    var firstWeek = dateFrom.AddDays(-6);
    var weekQuery = db.TimesheetWeeks
        .Where(w => w.WeekStartDate >= firstWeek && w.WeekStartDate <= dateTo);
    if (filteredUserIds != null)
        weekQuery = weekQuery.Where(w => filteredUserIds.Contains(w.UserId));

    var allWeeks = await weekQuery.ToListAsync();

    var weekIds = allWeeks.Select(w => w.TimesheetWeekId).ToList();

    var allEntries = await db.TimesheetEntries
        .Where(e => weekIds.Contains(e.TimesheetWeekId) && e.EntryDate >= dateFrom && e.EntryDate <= dateTo)
        .ToListAsync();
    var allocatedFor = await AllocatedInRange(db, allWeeks, dateFrom, dateTo);

    var projects    = await db.Projects.ToListAsync();
    var departments = await db.Departments.ToListAsync();
    var users       = await db.Users.Where(u => u.IsActive).ToListAsync();

    var totalWorked    = allEntries.Sum(e => e.Hours);
    var totalAllocated = allocatedFor.Values.Sum();
    var projectHours   = allEntries.Where(e => e.WorkType == "Project").Sum(e => e.Hours);
    var supportHours   = allEntries.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours);
    var trainingHours  = allEntries.Where(e => e.WorkType == "Training").Sum(e => e.Hours);
    var otherHours     = allEntries.Where(e => e.WorkType == "Other").Sum(e => e.Hours);
    var adminHours     = allEntries.Where(e => e.WorkType == "Admin").Sum(e => e.Hours);
    var reportingHours = allEntries.Where(e => e.WorkType == "Reporting").Sum(e => e.Hours);

    // Project split (outer ring detail)
    var projectSplit = allEntries
        .Where(e => e.WorkType == "Project" && e.ProjectId != null)
        .GroupBy(e => e.ProjectId)
        .Select(g =>
        {
            var p = projects.FirstOrDefault(x => x.ProjectId == g.Key);
            return new { name = p?.ProjectName ?? "Unknown", hours = g.Sum(e => e.Hours) };
        })
        .OrderByDescending(x => x.hours)
        .ToList();

    // Department support split (outer ring detail)
    var trainingSplit = trainingHours > 0
        ? new[] { new { name = "Training 📚", hours = trainingHours } }.ToList()
        : new List<object>().Select(x => new { name = "", hours = 0m }).ToList();

    var departmentSplit = allEntries
        .Where(e => e.WorkType == "DepartmentSupport" && e.DepartmentId != null)
        .GroupBy(e => e.DepartmentId)
        .Select(g =>
        {
            var d = departments.FirstOrDefault(x => x.DepartmentId == g.Key);
            return new { name = d?.DepartmentName ?? "Unknown", hours = g.Sum(e => e.Hours) };
        })
        .OrderByDescending(x => x.hours)
        .ToList();

    // Weekly trend (hours worked per week start date)
    var weeklyTrend = allWeeks
        .GroupBy(w => w.WeekStartDate.ToString("yyyy-MM-dd"))
        .Select(g =>
        {
            var wIds   = g.Select(w => w.TimesheetWeekId).ToList();
            var wHours = allEntries.Where(e => wIds.Contains(e.TimesheetWeekId)).Sum(e => e.Hours);
            var wAlloc = g.Sum(w => allocatedFor[w.TimesheetWeekId]);
            return new { weekStart = g.Key, worked = wHours, allocated = wAlloc };
        })
        .OrderBy(x => x.weekStart)
        .ToList();

    // Per-person summary
    var perPerson = users.Select(u =>
    {
        var uWeekIds = allWeeks.Where(w => w.UserId == u.UserId).Select(w => w.TimesheetWeekId).ToList();
        var uEntries = allEntries.Where(e => uWeekIds.Contains(e.TimesheetWeekId)).ToList();
        return new
        {
            u.UserId,
            u.FullName,
            worked  = uEntries.Sum(e => e.Hours),
            project = uEntries.Where(e => e.WorkType == "Project").Sum(e => e.Hours),
            support = uEntries.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours)
        };
    })
    .Where(x => x.worked > 0)
    .OrderByDescending(x => x.worked)
    .ToList();

    // ── Cost data ──────────────────────────────────────────────────────────
    var costQuery = db.CostReports
        .Where(c => c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateTo);
    if (filteredUserIds != null && filteredUserIds.Count == 1)
        costQuery = costQuery.Where(c => c.CreatedByUserId == filteredUserIds[0]);
    else if (filteredUserIds != null && filteredUserIds.Count > 1)
        costQuery = costQuery.Where(c => c.CreatedByUserId != null && filteredUserIds.Contains(c.CreatedByUserId!.Value));
    var costs = showCosts ? await costQuery.ToListAsync() : [];

    var totalCost  = costs.Sum(c => c.Amount);
    var capexTotal = costs.Where(c => c.CostType == "CAPEX").Sum(c => c.Amount);
    var opexTotal  = costs.Where(c => c.CostType == "OPEX").Sum(c => c.Amount);

    // Account 13701 spend — check all three account fields since the column
    // used depends on cost type: OPEX uses OpexAccountNumber, CAPEX uses
    // InternalAccountNumber, and AccountCode is the general field.
    var acct13701 = costs
        .Where(c => c.AccountCode         == "13701" ||
                    c.InternalAccountNumber == "13701" ||
                    c.OpexAccountNumber     == "13701")
        .Sum(c => c.Amount);

    // Spend by supplier (top 10)
    var bySupplier = costs
        .Where(c => !string.IsNullOrWhiteSpace(c.SupplierName))
        .GroupBy(c => c.SupplierName!)
        .Select(g => new { name = g.Key, amount = g.Sum(c => c.Amount) })
        .OrderByDescending(x => x.amount)
        .Take(10)
        .ToList();

    // Spend by project
    var byProject = costs
        .Where(c => c.ProjectId != null)
        .GroupBy(c => c.ProjectId)
        .Select(g =>
        {
            var p = projects.FirstOrDefault(x => x.ProjectId == g.Key);
            return new { name = p?.ProjectName ?? "Unknown", amount = g.Sum(c => c.Amount) };
        })
        .OrderByDescending(x => x.amount)
        .ToList();

    // Spend by account code — combine all three account fields so OPEX account
    // codes (OpexAccountNumber) and CAPEX order codes (InternalAccountNumber)
    // all appear in the chart alongside the general AccountCode field.
    var byAccount = costs
        .SelectMany(c =>
        {
            var entries = new List<(string code, decimal amount)>();
            var code = c.AccountCode         ?? c.OpexAccountNumber ?? c.InternalAccountNumber;
            if (!string.IsNullOrWhiteSpace(code))
                entries.Add((code, c.Amount));
            return entries;
        })
        .GroupBy(x => x.code)
        .Select(g => new { code = g.Key, amount = g.Sum(x => x.amount) })
        .OrderByDescending(x => x.amount)
        .Take(10)
        .ToList();

    // Monthly cost trend
    var costTrend = costs
        .GroupBy(c => c.RequisitionDate.ToString("yyyy-MM"))
        .Select(g => new { month = g.Key, amount = g.Sum(c => c.Amount) })
        .OrderBy(x => x.month)
        .ToList();

    // ── Insights ───────────────────────────────────────────────────────────
    var mostSupportDept  = departmentSplit.FirstOrDefault();
    var mostProjectHours = projectSplit.FirstOrDefault();
    var topSupplier      = bySupplier.FirstOrDefault();
    var utilisationPct   = totalAllocated > 0
        ? Math.Round((totalWorked / totalAllocated) * 100, 1) : 0;
    var projectPct       = totalWorked > 0
        ? Math.Round((projectHours / totalWorked) * 100, 1) : 0;
    var supportPct       = totalWorked > 0
        ? Math.Round((supportHours / totalWorked) * 100, 1) : 0;

    // Who worked the most hours
    var topWorker = perPerson.FirstOrDefault();

    // ── Holidays (filtered by userId if supplied) ─────────────────────────────
    var holidayQuery = db.HolidayRequests
        .Where(h => h.Status == "Booked" && h.StartDate <= dateTo && h.EndDate >= dateFrom);
    if (filteredUserIds != null)
        holidayQuery = holidayQuery.Where(h => filteredUserIds.Contains(h.UserId));

    var holidays = await holidayQuery
        .Join(db.Users, h => h.UserId, u => u.UserId,
            (h, u) => new
            {
                h.HolidayRequestId,
                h.UserId,
                FullName = u.FullName,
                h.StartDate,
                h.EndDate,
                h.HoursPerDay,
                h.IsHalfDay,
                h.UsesExtraHoursWorked,
                h.Notes
            })
        .OrderBy(h => h.StartDate)
        .ToListAsync();

    var holidayCount = holidays.Count;

    // ── Extra hours ledger (filtered by userId if supplied) ────────────────────
    var extraQuery = db.ExtraHoursLedger.AsQueryable();
    if (filteredUserIds != null)
        extraQuery = extraQuery.Where(e => filteredUserIds.Contains(e.UserId));

    var extraHours = await extraQuery
        .Join(db.Users, e => e.UserId, u => u.UserId,
            (e, u) => new
            {
                e.ExtraHoursLedgerId,
                e.UserId,
                FullName = u.FullName,
                e.EntryDate,
                e.Hours,
                e.EntryType,
                e.Reason
            })
        .OrderByDescending(e => e.EntryDate)
        .ToListAsync();

    var extraHoursBalance = extraHours.Sum(e => e.Hours);

    return Results.Ok(new
    {
        from = dateFrom,
        to   = dateTo,

        // Time summary
        totalWorked,
        totalAllocated,
        utilisationPct,
        projectHours,
        supportHours,
        trainingHours,
        otherHours,
        adminHours,
        reportingHours,
        projectPct,
        supportPct,

        // Splits for donut chart
        projectSplit,
        departmentSplit,

        // Trend
        weeklyTrend,
        perPerson,

        // Cost summary
        totalCost,
        capexTotal,
        opexTotal,
        acct13701,
        bySupplier,
        byProject,
        byAccount,
        costTrend,
        costCount = costs.Count,

        // Holidays and extra hours (scoped by userId or all)
        holidayCount,
        holidays,
        extraHoursBalance,
        extraHours,

        // Insights strings
        insights = new
        {
            utilisation  = $"Team utilisation is {utilisationPct}% for the selected period.",
            projectSplit = projectHours > 0 && supportHours > 0
                ? $"{projectPct}% of hours on projects, {supportPct}% on department support."
                : "No timesheet hours recorded yet.",
            topProject   = mostProjectHours != null
                ? $"Most project hours: {mostProjectHours.name} ({mostProjectHours.hours:F1}h)."
                : "No project hours recorded.",
            topSupport   = mostSupportDept != null
                ? $"Largest department support: {mostSupportDept.name} ({mostSupportDept.hours:F1}h)."
                : "No department support hours recorded.",
            topSupplier  = topSupplier != null
                ? $"Largest supplier spend: {topSupplier.name} (£{topSupplier.amount:N2})."
                : "No supplier spend recorded.",
            acct13701Msg = $"Account 13701 spend: £{acct13701:N2}.",
            capexVsOpex  = totalCost > 0
                ? $"CAPEX £{capexTotal:N2} ({(capexTotal/totalCost*100):F0}%) / OPEX £{opexTotal:N2} ({(opexTotal/totalCost*100):F0}%)."
                : "No cost data for period.",
            holidayMsg   = $"{holidayCount} holiday booking(s) in the period.",
            extraMsg     = $"Extra hours balance: {extraHoursBalance:F2}h."
        }
    });
});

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
        entryLedger,
        timesheetEntryLedger = entryLedger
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


// ============================================================
// COST UPDATE
// ============================================================

app.MapPost("/api/costs/reports/update", async (CostReportUpdateRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var report = await db.CostReports.FirstOrDefaultAsync(c => c.CostReportId == request.CostReportId);
    if (report == null)
        return Results.BadRequest(new { success = false, message = "Cost report not found." });

    report.CostType          = request.CostType;
    report.RequisitionNumber = request.RequisitionNumber ?? "N/A";
    report.RequisitionDate   = request.RequisitionDate;
    report.SupplierName      = request.SupplierName;
    report.Amount            = request.Amount;
    report.ProjectId         = request.ProjectId;
    report.AccountCode       = request.AccountCode;
    report.DepartmentId      = request.DepartmentId;
    report.Notes             = CostImportRules.KeepTags(report.Notes, request.Notes);   // keeps the import's [req:] tag

    // Enforce CK_CostReports_CAPEX_OPEX_Logic constraint:
    // CAPEX: InternalAccountNumber NOT NULL, OpexAccountNumber NULL, CostCentreCode NULL
    // OPEX:  OpexAccountNumber NOT NULL, CostCentreCode NOT NULL, InternalAccountNumber NULL
    if (request.CostType == "CAPEX")
    {
        report.InternalAccountNumber = request.InternalAccountNumber;
        report.OpexAccountNumber     = null;
        report.CostCentreCode        = null;
    }
    else
    {
        report.InternalAccountNumber = null;
        report.OpexAccountNumber     = !string.IsNullOrWhiteSpace(request.OpexAccountNumber)
            ? request.OpexAccountNumber
            : request.AccountCode;   // fall back to AccountCode if OpexAccountNumber blank
        report.CostCentreCode        = !string.IsNullOrWhiteSpace(request.CostCentreCode)
            ? request.CostCentreCode
            : "78";                  // fallback cost centre to avoid NULL violation
    }

    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Cost report updated." });
});

// ============================================================
// MANAGER MESSAGE
// ============================================================

app.MapGet("/api/admin/manager-message", async (AppDbContext db) =>
{
    var setting = await db.AppSettings.FirstOrDefaultAsync(s => s.SettingKey == "ManagerMessage");
    return Results.Ok(new { message = setting?.SettingValue ?? "Never Waste a Journey" });
});

app.MapPost("/api/admin/manager-message/save", async (ManagerMessageRequest request, AppDbContext db) =>
{
    var setting = await db.AppSettings.FirstOrDefaultAsync(s => s.SettingKey == "ManagerMessage");
    if (setting == null)
    {
        db.AppSettings.Add(new AppSetting { SettingKey = "ManagerMessage", SettingValue = request.Message ?? "" });
    }
    else
    {
        setting.SettingValue = request.Message ?? "";
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Manager message saved." });
});

// ============================================================
// USER MANAGEMENT (Admin)
// ============================================================

app.MapGet("/api/admin/users", async (AppDbContext db) =>
{
    var users     = await db.Users.OrderBy(u => u.FullName).ToListAsync();
    var userRoles = await db.UserRoles.ToListAsync();
    var roles     = await db.Roles.ToListAsync();

    var result = users.Select(u =>
    {
        var roleNames = userRoles
            .Where(ur => ur.UserId == u.UserId)
            .Join(roles, ur => ur.RoleId, r => r.RoleId, (ur, r) => r.RoleName)
            .ToList();
        return new { u.UserId, u.Username, u.FullName, u.Email, u.DepartmentId, u.WorkingPatternId, u.IsActive, u.CreatedAt, Roles = roleNames };
    }).ToList();

    return Results.Ok(result);
});

app.MapGet("/api/admin/roles", async (AppDbContext db) =>
{
    return Results.Ok(await db.Roles.OrderBy(r => r.RoleName).ToListAsync());
});

app.MapPost("/api/admin/users/create", async (CreateUserRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.Username)) return Results.BadRequest(new { success = false, message = "Username is required." });
    if (string.IsNullOrWhiteSpace(request.FullName)) return Results.BadRequest(new { success = false, message = "Full name is required." });
    if (string.IsNullOrWhiteSpace(request.Password)) return Results.BadRequest(new { success = false, message = "Password is required." });
    if (await db.Users.AnyAsync(u => u.Username == request.Username))
        return Results.BadRequest(new { success = false, message = $"Username '{request.Username}' is already taken." });

    if (await AdminAccountCheck(db, userClaims, 0, (request.Roles ?? []).Contains("Admin", StringComparer.OrdinalIgnoreCase), true) is { } refused) return refused;

    var user = new User
    {
        Username = request.Username.Trim(), FullName = request.FullName.Trim(),
        Email = request.Email?.Trim(), PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
        DepartmentId = request.DepartmentId, WorkingPatternId = request.WorkingPatternId,
        SalaryNumber = request.SalaryNumber?.Trim(), HourlyRate = request.HourlyRate,
        IsActive = true, CreatedAt = DateTime.UtcNow
    };
    db.Users.Add(user);
    await db.SaveChangesAsync();

    var allRoles = await db.Roles.ToListAsync();
    foreach (var roleName in request.Roles ?? new List<string>())
    {
        var role = allRoles.FirstOrDefault(r => string.Equals(r.RoleName, roleName, StringComparison.OrdinalIgnoreCase));
        if (role != null) db.UserRoles.Add(new UserRole { UserId = user.UserId, RoleId = role.RoleId });
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "User created.", user.UserId });
});

app.MapGet("/api/admin/users/{userId:int}", async (int userId, AppDbContext db) =>
{
    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == userId);
    if (user == null) return Results.NotFound(new { success = false, message = "User not found." });
    var roleNames = await db.UserRoles.Where(ur => ur.UserId == userId)
        .Join(db.Roles, ur => ur.RoleId, r => r.RoleId, (ur, r) => r.RoleName)
        .ToListAsync();
    return Results.Ok(new {
        user.UserId, user.Username, user.FullName, user.Email,
        user.DepartmentId, user.WorkingPatternId, user.SalaryNumber, user.HourlyRate,
        user.IsActive, roles = roleNames
    });
});

app.MapPost("/api/admin/users/update", async (UpdateUserRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == request.UserId);
    if (user == null) return Results.BadRequest(new { success = false, message = "User not found." });
    if (string.IsNullOrWhiteSpace(request.FullName)) return Results.BadRequest(new { success = false, message = "Full name is required." });

    if (await AdminAccountCheck(db, userClaims, user.UserId, (request.Roles ?? []).Contains("Admin", StringComparer.OrdinalIgnoreCase), request.IsActive) is { } refused) return refused;

    if (!string.IsNullOrWhiteSpace(request.Username))
    {
        if (await db.Users.AnyAsync(u => u.Username == request.Username && u.UserId != request.UserId))
            return Results.BadRequest(new { success = false, message = $"Username '{request.Username}' is already taken." });
        user.Username = request.Username.Trim();
    }
    user.FullName = request.FullName.Trim(); user.Email = request.Email?.Trim();
    user.DepartmentId = request.DepartmentId; user.WorkingPatternId = request.WorkingPatternId; user.IsActive = request.IsActive;
    user.SalaryNumber = request.SalaryNumber?.Trim(); user.HourlyRate = request.HourlyRate;
    if (!string.IsNullOrWhiteSpace(request.Password)) user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password);

    var existing = await db.UserRoles.Where(ur => ur.UserId == user.UserId).ToListAsync();
    db.UserRoles.RemoveRange(existing);
    var allRoles = await db.Roles.ToListAsync();
    foreach (var roleName in request.Roles ?? new List<string>())
    {
        var role = allRoles.FirstOrDefault(r => string.Equals(r.RoleName, roleName, StringComparison.OrdinalIgnoreCase));
        if (role != null) db.UserRoles.Add(new UserRole { UserId = user.UserId, RoleId = role.RoleId });
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "User updated." });
});

app.MapPost("/api/admin/users/deactivate", async (UserIdRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == request.UserId);
    if (user == null) return Results.BadRequest(new { success = false, message = "User not found." });
    if (await AdminAccountCheck(db, userClaims, user.UserId, await IsAdminAccount(db, user.UserId), false) is { } refused) return refused;
    user.IsActive = false; await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "User deactivated." });
});

app.MapPost("/api/admin/users/reactivate", async (UserIdRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == request.UserId);
    if (user == null) return Results.BadRequest(new { success = false, message = "User not found." });
    if (await AdminAccountCheck(db, userClaims, user.UserId, await IsAdminAccount(db, user.UserId), true) is { } refused) return refused;
    user.IsActive = true; await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "User reactivated." });
});

app.MapPost("/api/admin/users/reset-password", async (ResetPasswordRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.NewPassword)) return Results.BadRequest(new { success = false, message = "Password required." });
    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == request.UserId);
    if (user == null) return Results.BadRequest(new { success = false, message = "User not found." });
    if (await AdminAccountCheck(db, userClaims, user.UserId, await IsAdminAccount(db, user.UserId), true) is { } refused) return refused;
    user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Password reset." });
});


// ============================================================
// COST REPORT — DELETE
// ============================================================

app.MapPost("/api/costs/reports/delete", async (DeleteCostReportRequest request, AppDbContext db) =>
{
    var report = await db.CostReports.FirstOrDefaultAsync(c => c.CostReportId == request.CostReportId);
    if (report == null)
        return Results.BadRequest(new { success = false, message = "Cost report not found." });

    db.CostReports.Remove(report);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Cost report deleted." });
});

// ============================================================
// MISSING ENDPOINTS
// ============================================================

// Names, limits and active or not. Who is in each group is saved by /user-holiday-groups/save below.
app.MapPost("/api/admin/holiday-groups/save", async (SaveHolidayGroupsRequest request, AppDbContext db) =>
{
    IResult Bad(string message) => Results.BadRequest(new { success = false, message });
    var caps = await db.DepartmentHolidayCaps.ToListAsync();
    var changes = new List<(DepartmentHolidayCap? Cap, string Name, HolidayGroupSaveRequest Item)>();

    foreach (var item in request.Groups ?? [])
    {
        var name = (item.HolidayGroupName ?? "").Trim();
        var isNew = (item.DepartmentHolidayCapId ?? 0) <= 0;
        if (isNew && !item.IsActive) continue;   // added on the page, then removed before saving
        if (name == "") return Bad("Every holiday group needs a name.");
        if (name.Length > 100) return Bad("A holiday group's name can be 100 characters at most.");
        if (item.MaxPeopleOff < 0) return Bad($"The limit for '{name}' can't be below 0.");

        var sameName = caps.FirstOrDefault(c => string.Equals(c.HolidayGroupName, name, StringComparison.OrdinalIgnoreCase));
        // A new group with a removed one's name brings the removed one back: names are unique in the database
        var cap = isNew ? sameName : caps.FirstOrDefault(c => c.DepartmentHolidayCapId == item.DepartmentHolidayCapId);
        if (!isNew && cap == null) return Bad($"'{name}' no longer exists. Refresh the page and try again.");
        if (sameName != null && (isNew ? sameName.IsActive : sameName != cap)
            || changes.Any(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase)))
            return Bad($"There is already a holiday group called '{name}'.");
        changes.Add((cap, name, item));
    }
    if (changes.Count == 0) return Bad("No holiday groups provided.");

    foreach (var (existing, name, item) in changes)
    {
        var cap = existing;
        if (cap == null) db.DepartmentHolidayCaps.Add(cap = new DepartmentHolidayCap { CreatedAt = DateTime.UtcNow });
        else cap.UpdatedAt = DateTime.UtcNow;
        cap.HolidayGroupName = name;
        cap.MaxPeopleOff = item.MaxPeopleOff;
        cap.IsActive = item.IsActive;
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Holiday groups saved." });
});

app.MapPost("/api/admin/user-holiday-groups/save", async (SaveUserHolidayGroupAssignmentsRequest request, AppDbContext db) =>
{
    if (request.Assignments == null || !request.Assignments.Any())
        return Results.BadRequest(new { success = false, message = "No assignments provided." });
    var valid    = request.Assignments.Where(a => a.UserId > 0).ToList();
    if (!valid.Any()) return Results.BadRequest(new { success = false, message = "No valid user IDs." });
    var userIds  = valid.Select(a => a.UserId).Distinct().ToList();
    var existing = await db.HolidayGroupUsers.Where(g => userIds.Contains(g.UserId)).ToListAsync();
    db.HolidayGroupUsers.RemoveRange(existing);
    await db.SaveChangesAsync();
    foreach (var a in valid.Where(a => a.HolidayGroupId > 0))
    {
        if (!await db.DepartmentHolidayCaps.AnyAsync(c => c.DepartmentHolidayCapId == a.HolidayGroupId && c.IsActive)) continue;
        db.HolidayGroupUsers.Add(new HolidayGroupUser { DepartmentHolidayCapId = a.HolidayGroupId, UserId = a.UserId, IsActive = true, CreatedAt = DateTime.UtcNow });
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Assignments saved." });
});

app.MapGet("/api/admin/audit-log", async (AppDbContext db, string? entityType, string? action, int? userId, int take = 100, int skip = 0) =>
{
    var query = db.AuditLog.AsQueryable();
    if (!string.IsNullOrWhiteSpace(entityType)) query = query.Where(a => a.EntityType == entityType);
    if (!string.IsNullOrWhiteSpace(action))     query = query.Where(a => a.Action     == action);
    if (userId.HasValue)                         query = query.Where(a => a.UserId     == userId.Value);
    var total = await query.CountAsync();
    var rows  = await query.OrderByDescending(a => a.CreatedAt).Skip(skip).Take(Math.Min(take,500)).ToListAsync();
    return Results.Ok(new { total, rows });
});

app.MapGet("/api/settings/target-utilisation", async (AppDbContext db) =>
{
    var s = await db.AppSettings.FirstOrDefaultAsync(x => x.SettingKey == "TargetUtilisation");
    var v = s != null && decimal.TryParse(s.SettingValue, out var d) ? d : 75m;
    return Results.Ok(new { targetUtilisation = v });
});

app.MapPost("/api/settings/target-utilisation", async (TargetUtilisationRequest request, AppDbContext db) =>
{
    if (request.Value < 1 || request.Value > 100)
        return Results.BadRequest(new { success = false, message = "Value must be between 1 and 100." });
    var s = await db.AppSettings.FirstOrDefaultAsync(x => x.SettingKey == "TargetUtilisation");
    if (s == null) db.AppSettings.Add(new AppSetting { SettingKey = "TargetUtilisation", SettingValue = request.Value.ToString() });
    else           s.SettingValue = request.Value.ToString();
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, targetUtilisation = request.Value });
});


// ============================================================
// SUPPLIERS — search endpoint for typeahead
// ============================================================

app.MapGet("/api/costs/suppliers", async (AppDbContext db, string? search) =>
{
    var query = db.Suppliers.Where(s => s.IsActive);

    if (!string.IsNullOrWhiteSpace(search))
    {
        var term = search.Trim().ToLower();
        query = query.Where(s => s.SupplierName.ToLower().Contains(term));
    }

    var results = await query
        .OrderBy(s => s.SupplierName)
        .Take(20)
        .Select(s => new { s.SupplierId, s.SupplierName, s.VendorCode })
        .ToListAsync();

    return Results.Ok(results);
});

app.MapPost("/api/costs/suppliers/save", async (SupplierSaveRequest request, AppDbContext db) =>
{
    var name = (request.SupplierName ?? "").Trim();
    if (string.IsNullOrWhiteSpace(name))
        return Results.BadRequest(new { success = false, message = "Supplier name is required." });

    // Case-insensitive duplicate check
    var existing = await db.Suppliers
        .FirstOrDefaultAsync(s => s.SupplierName.ToLower() == name.ToLower());
    if (existing != null)
    {
        // Reactivate if it was soft-deleted; optionally fill a missing vendor code
        bool changed = false;
        if (!existing.IsActive) { existing.IsActive = true; changed = true; }
        if (string.IsNullOrWhiteSpace(existing.VendorCode) && !string.IsNullOrWhiteSpace(request.VendorCode))
        {
            existing.VendorCode = request.VendorCode!.Trim();
            changed = true;
        }
        if (changed) await db.SaveChangesAsync();
        return Results.Ok(new { success = true, supplierId = existing.SupplierId, message = "Supplier already existed.", alreadyExisted = true });
    }

    var supplier = new Supplier
    {
        SupplierName = name,
        VendorCode   = string.IsNullOrWhiteSpace(request.VendorCode) ? null : request.VendorCode!.Trim(),
        IsActive     = true,
        CreatedAt    = DateTime.UtcNow
    };
    db.Suppliers.Add(supplier);
    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, supplierId = supplier.SupplierId, message = "Supplier added.", alreadyExisted = false });
});

// ============================================================
// MONTHLY COST IMPORT — drag & drop the two SAP export sheets
//   basicFile: has Purchase Requisition, Total Value, Supplier, Release Date, PO, Currency, Short Text
//   accFile:   has Purchase Requisition + Item, Order (internal order), G/L, Cost Center
//   Join on Purchase Req + Item; match Order to one of a project's internal orders (ProjectOrders);
//   skip lines already in the ledger (CostImportRules); insert the rest as CAPEX.
// ============================================================
app.MapPost("/api/costs/import", async (HttpRequest httpReq, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (!httpReq.HasFormContentType)
        return Results.BadRequest(new { success = false, message = "Expected a multipart form with two files." });

    var form = await httpReq.ReadFormAsync();
    var basicFile = form.Files["basicFile"];
    var accFile   = form.Files["accFile"];
    if (basicFile == null || accFile == null)
        return Results.BadRequest(new { success = false, message = "Both the value sheet and the accounts sheet are required." });

    var loggedInUserId = GetCurrentUserId(userClaims) ?? 1;

    // FX rates (per £1) — non-GBP converted to GBP
    var fx = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase)
    { ["GBP"] = 1m, ["EUR"] = 1.1719m, ["USD"] = 1.3431m, ["JPY"] = 216.628m };

    // ---- helpers to read a sheet into header-indexed rows ----
    static List<Dictionary<string, string>> ReadSheet(Stream s)
    {
        using var wb = new ClosedXML.Excel.XLWorkbook(s);
        var ws = wb.Worksheets.First();
        var rows = ws.RangeUsed()?.RowsUsed().ToList() ?? new();
        var result = new List<Dictionary<string, string>>();
        if (rows.Count == 0) return result;
        var headers = rows[0].Cells().Select(c => c.GetString().Trim()).ToList();
        for (int i = 1; i < rows.Count; i++)
        {
            var cells = rows[i].Cells(1, headers.Count).ToList();
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int c = 0; c < headers.Count; c++)
                dict[headers[c]] = c >= cells.Count ? ""
                    : cells[c].DataType == ClosedXML.Excel.XLDataType.DateTime ? cells[c].GetDateTime().ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)   // the same whatever this PC's date style
                    : cells[c].GetString().Trim();
            result.Add(dict);
        }
        return result;
    }

    List<Dictionary<string, string>> basicRows, accRows;
    try
    {
        using var bs = basicFile.OpenReadStream(); basicRows = ReadSheet(bs);
        using var acs = accFile.OpenReadStream();  accRows   = ReadSheet(acs);
    }
    catch (Exception ex)
    {
        return Results.BadRequest(new { success = false, message = "Could not read the spreadsheets: " + ex.Message });
    }

    // Detect which uploaded file is which (accounts sheet has an 'Order' and 'G/L Account' column)
    bool BasicLooksLikeAcc(List<Dictionary<string,string>> r) =>
        r.Count > 0 && (r[0].ContainsKey("Order") || r[0].ContainsKey("G/L Account"));
    if (BasicLooksLikeAcc(basicRows) && !BasicLooksLikeAcc(accRows))
        (basicRows, accRows) = (accRows, basicRows);   // user dropped them in the other order

    // ---- accounts lookup: (req,item) -> (order, gl, costcentre) ----
    var acc = new Dictionary<(string, string), (string order, string gl, string cc)>();
    foreach (var r in accRows)
    {
        var req = r.GetValueOrDefault("Purchase Requisition", "").Trim();
        var item = r.GetValueOrDefault("Item of requisition", "").Trim();
        if (req == "") continue;
        acc[(req, item)] = (
            r.GetValueOrDefault("Order", "").Trim(),
            r.GetValueOrDefault("G/L Account", "").Trim(),
            r.GetValueOrDefault("Cost Center", "").Trim()
        );
    }

    // ---- projects by internal order (every number of every project: a large one has several) ----
    var projects = await db.Projects.ToListAsync();
    var projectByOrder = ProjectOrders.Index(projects, p => p.InternalOrderNumber);

    // ---- what's already in the ledger (see CostImportRules: matched line by line) ----
    var existing = await db.CostReports.AsNoTracking()
        .Select(c => new CostImportExisting(c.CostReportId, c.RequisitionNumber, c.Amount, c.Notes))
        .ToListAsync();

    var suppliers = await db.Suppliers.ToListAsync();
    var supplierNames = suppliers.Select(s => s.SupplierName.ToLower()).ToHashSet();

    int imported = 0, skippedDup = 0, skippedNoProject = 0, skippedNoValue = 0, converted = 0, suppliersAdded = 0;
    decimal importedTotal = 0;
    var perProject = new Dictionary<string, (int count, decimal total)>();
    var valueChanged = new List<object>();

    var notImported = new List<object>();   // new lines that need sorting out in the sheet first
    int undated = 0;

    // Lines that have a value and a project, before checking the ledger
    var candidates = new List<(Dictionary<string, string> b, string req, string item, string po, decimal amount, string cur, decimal rate, decimal gbp, string order, Project project, DateTime? date, string? problem)>();
    foreach (var b in basicRows)
    {
        var req = b.GetValueOrDefault("Purchase Requisition", "").Trim();
        var item = b.GetValueOrDefault("Item of requisition", "").Trim();
        if (req == "") continue;

        // value
        var rawVal = b.GetValueOrDefault("Total Value", "").Replace(",", "").Trim();
        if (!decimal.TryParse(rawVal, out var amount) || amount == 0) { skippedNoValue++; continue; }

        // must join to accounts sheet for the order
        if (!acc.TryGetValue((req, item), out var a)) { skippedNoProject++; continue; }
        var order = a.order;
        if (string.IsNullOrWhiteSpace(order) || !projectByOrder.TryGetValue(order, out var project))
        { skippedNoProject++; continue; }

        // currency
        var cur = b.GetValueOrDefault("Currency", "GBP").Trim().ToUpper();
        if (cur == "") cur = "GBP";
        string? problem = null;
        if (!fx.TryGetValue(cur, out var rate)) { rate = 1m; problem = $"No exchange rate for {cur}. Put the value in pounds, or add the cost by hand."; }
        var rawDate = b.GetValueOrDefault("Release Date", "").Trim();
        var date = CostImportRules.ReadDate(rawDate);
        if (date == null && rawDate != "") problem ??= $"Couldn't read the release date \"{rawDate}\". Use dd/mm/yyyy.";
        var gbp = Math.Round(amount / rate, 2);
        var po = b.GetValueOrDefault("Purchase order", "").Trim();
        candidates.Add((b, req, item, po, amount, cur, rate, gbp, order, project, date, problem));
    }

    // Already recorded: the same requisition line, or an older row with the same PO and text
    var matches = CostImportRules.Classify(existing,
        candidates.Select(c => new CostImportLine(c.req, c.item, c.po, c.gbp, c.b.GetValueOrDefault("Short Text", ""))).ToList());

    for (int ci = 0; ci < candidates.Count; ci++)
    {
        var (b, req, item, po, amount, cur, rate, gbp, order, project, date, problem) = candidates[ci];
        var match = matches[ci];
        if (match.Match == CostLineMatch.ValueChanged && problem == null)
            valueChanged.Add(new { po, text = b.GetValueOrDefault("Short Text", ""), ledgerAmount = match.ExistingAmount, sapAmount = gbp, costReportId = match.ExistingId });
        if (match.Match != CostLineMatch.New) { skippedDup++; continue; }
        if (problem != null)
        {
            notImported.Add(new { po = po != "" ? po : req, text = b.GetValueOrDefault("Short Text", ""), reason = problem });
            continue;
        }
        if (date == null) undated++;

        var note = b.GetValueOrDefault("Short Text", "");
        if (cur != "GBP") { note = $"{note} [{cur} {amount:N2} @ {rate}]"; converted++; }
        note = $"{note} {CostImportRules.Tag(req, item)}";   // dedup tag — do not remove

        var supplier = b.GetValueOrDefault("Name of Supplier", "").Trim();
        var reference = !string.IsNullOrWhiteSpace(po) ? po : req;

        // add supplier if new
        if (!string.IsNullOrWhiteSpace(supplier) && !supplierNames.Contains(supplier.ToLower()))
        {
            db.Suppliers.Add(new Supplier { SupplierName = supplier, IsActive = true, CreatedAt = DateTime.UtcNow });
            supplierNames.Add(supplier.ToLower());
            suppliersAdded++;
        }

        db.CostReports.Add(new CostReport
        {
            CostType              = "CAPEX",
            InternalAccountNumber = order,
            OpexAccountNumber     = null,
            CostCentreCode        = null,
            RequisitionNumber     = reference,
            RequisitionDate       = date ?? DateTime.Today,
            SupplierName          = string.IsNullOrWhiteSpace(supplier) ? null : supplier,
            Amount                = gbp,
            Notes                 = note,
            ProjectId             = project.ProjectId,
            CreatedByUserId       = loggedInUserId,
            CreatedAt             = DateTime.UtcNow
        });

        imported++; importedTotal += gbp;
        var key = $"{project.ProjectName} ({order})";
        var cur2 = perProject.TryGetValue(key, out var pv) ? pv : (0, 0m);
        perProject[key] = (cur2.Item1 + 1, cur2.Item2 + gbp);
    }

    await db.SaveChangesAsync();

    var breakdown = perProject
        .OrderByDescending(kv => kv.Value.total)
        .Select(kv => new { project = kv.Key, count = kv.Value.count, total = Math.Round(kv.Value.total, 2) })
        .ToList();

    return Results.Ok(new
    {
        success = true,
        imported,
        importedTotal = Math.Round(importedTotal, 2),
        skippedDuplicate = skippedDup,
        skippedNoProject,
        skippedNoValue,
        currencyConverted = converted,
        suppliersAdded,
        breakdown,
        valueChanged,
        notImported,
        undated,
        message = $"Imported {imported} cost line(s) totalling £{importedTotal:N2}. " +
                  $"Skipped {skippedDup} already-recorded, {skippedNoProject} with no matching project." +
                  (notImported.Count > 0 ? $" {notImported.Count} not imported: see why below." : "") +
                  (undated > 0 ? $" {undated} had no release date, so they're dated today." : "") +
                  (valueChanged.Count > 0 ? $" {valueChanged.Count} recorded line(s) have a different value in SAP now: check them below." : "")
    });
});

// CHANGE PASSWORD — user can change their own password
// ============================================================

app.MapPost("/api/auth/change-password", async (ChangePasswordRequest request, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(request.Username))
        return Results.BadRequest(new { success = false, message = "Username is required." });
    if (string.IsNullOrWhiteSpace(request.CurrentPassword))
        return Results.BadRequest(new { success = false, message = "Current password is required." });
    if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 6)
        return Results.BadRequest(new { success = false, message = "New password must be at least 6 characters." });

    var user = await db.Users.FirstOrDefaultAsync(u => u.Username == request.Username && u.IsActive);
    if (user == null)
        return Results.BadRequest(new { success = false, message = "User not found." });

    if (!PasswordMatches(request.CurrentPassword, user.PasswordHash))
        return Results.BadRequest(new { success = false, message = "Current password is incorrect." });

    user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.NewPassword);
    await db.SaveChangesAsync();

    return Results.Ok(new { success = true, message = "Password changed successfully." });
});


// ============================================================
// TIMESHEET ENTRIES BY PROJECT — for project detail panel
// ============================================================

// Everyone's for managers, admins and the project's lead; anyone else gets their own
app.MapGet("/api/timesheets/project/{projectId:int}", async (int projectId, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var me = GetCurrentUserId(userClaims);
    var all = IsLeadOrAdmin(userClaims) || await db.Projects.AnyAsync(p => p.ProjectId == projectId && p.ProjectManagerUserId == me);
    // Return ALL entries for this project — submitted and unsubmitted
    // so the detail panel shows current work in progress too
    var entries = await db.TimesheetEntries
        .Where(e => e.ProjectId == projectId)
        .Join(db.TimesheetWeeks.Where(w => all || w.UserId == me), e => e.TimesheetWeekId, w => w.TimesheetWeekId,
            (e, w) => new { e, w })
        .Join(db.Users, x => x.w.UserId, u => u.UserId,
            (x, u) => new
            {
                x.e.TimesheetEntryId,
                x.e.EntryDate,
                x.e.Hours,
                x.e.Notes,
                x.w.UserId,
                FullName  = u.FullName,
                Submitted = x.w.Submitted
            })
        .OrderByDescending(e => e.EntryDate)
        .ToListAsync();

    return Results.Ok(entries);
});


// ============================================================
// PRESENCE / AVAILABILITY
// ============================================================

app.MapGet("/api/presence/types", () => Results.Ok(new[]
{
    new { key = "WFH",      label = "Working from home", emoji = "🏠", colour = "#2563eb" },
    new { key = "Business", label = "Away on business",  emoji = "✈️", colour = "#f59e0b" },
    new { key = "Sick",     label = "Sick",              emoji = "🤒", colour = "#dc2626" },
    new { key = "Training", label = "Training",          emoji = "📚", colour = "#7c3aed" },
    new { key = "OnSite",   label = "On site",           emoji = "🔧", colour = "#0891b2" }
}));

app.MapGet("/api/presence/team", async (ClaimsPrincipal userClaims, AppDbContext db, DateTime? from, DateTime? to) =>
{
    var me = GetCurrentUserId(userClaims);
    var manager = IsLeadOrAdmin(userClaims);   // others see who and where, not the note
    var dateFrom = (from ?? DateTime.UtcNow.Date).Date;
    var dateTo   = (to   ?? DateTime.UtcNow.Date).Date;
    var entries  = await db.PresenceEntries
        .Where(p => p.StartDate <= dateTo && p.EndDate >= dateFrom)
        .Join(db.Users, p => p.UserId, u => u.UserId,
            (p, u) => new { p.PresenceEntryId, p.UserId, FullName = u.FullName,
                            p.StartDate, p.EndDate, p.PresenceType, Notes = manager || p.UserId == me ? p.Notes : null, p.CreatedAt })
        .OrderBy(p => p.FullName).ThenBy(p => p.StartDate)
        .ToListAsync();
    return Results.Ok(entries);
});

app.MapGet("/api/presence/team/today", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var me = GetCurrentUserId(userClaims);
    var manager = IsLeadOrAdmin(userClaims);   // others see who and where, not the note
    var today   = DateTime.UtcNow.Date;
    var entries = await db.PresenceEntries
        .Where(p => p.StartDate <= today && p.EndDate >= today)
        .Join(db.Users, p => p.UserId, u => u.UserId,
            (p, u) => new { p.PresenceEntryId, p.UserId, FullName = u.FullName,
                            p.PresenceType, Notes = manager || p.UserId == me ? p.Notes : null, p.StartDate, p.EndDate })
        .OrderBy(p => p.FullName).ToListAsync();
    return Results.Ok(entries);
});

app.MapGet("/api/presence/user/{userId:int}", async (int userId, AppDbContext db, DateTime? from, DateTime? to) =>
{
    var dateFrom = (from ?? DateTime.UtcNow.Date.AddDays(-30)).Date;
    var dateTo   = (to   ?? DateTime.UtcNow.Date.AddDays(60)).Date;
    var entries  = await db.PresenceEntries
        .Where(p => p.UserId == userId && p.StartDate <= dateTo && p.EndDate >= dateFrom)
        .OrderByDescending(p => p.StartDate).ToListAsync();
    return Results.Ok(entries);
});

app.MapPost("/api/presence/save", async (SavePresenceRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (NotYours(userClaims, request.UserId) is { } refused) return refused;

    if (request.UserId <= 0)
        return Results.BadRequest(new { success = false, message = "UserId is required." });
    if (string.IsNullOrWhiteSpace(request.PresenceType))
        return Results.BadRequest(new { success = false, message = "PresenceType is required." });
    if (request.StartDate == default || request.EndDate == default)
        return Results.BadRequest(new { success = false, message = "Start and end dates are required." });
    if (request.EndDate < request.StartDate)
        return Results.BadRequest(new { success = false, message = "End date must be on or after start date." });

    var entry = new PresenceEntry
    {
        UserId       = request.UserId,
        StartDate    = request.StartDate.Date,
        EndDate      = request.EndDate.Date,
        PresenceType = request.PresenceType.Trim(),
        Notes        = request.Notes?.Trim(),
        CreatedAt    = DateTime.UtcNow
    };
    db.PresenceEntries.Add(entry);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Presence entry saved.", entry.PresenceEntryId });
});

app.MapPost("/api/presence/delete", async (DeletePresenceRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var entry = await db.PresenceEntries.FirstOrDefaultAsync(p => p.PresenceEntryId == request.PresenceEntryId);
    if (entry == null)
        return Results.BadRequest(new { success = false, message = "Entry not found." });
    if (NotYours(userClaims, entry.UserId) is { } refused) return refused;
    db.PresenceEntries.Remove(entry);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Presence entry deleted." });
});

// ============================================================
// NOTIFICATIONS
// ============================================================

app.MapGet("/api/notifications/timesheet/{userId:int}", async (int userId, AppDbContext db) =>
{
    var today         = DateTime.UtcNow.Date;
    var notifications = new List<object>();
    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);
    if (user == null) return Results.Ok(new { notifications });

    WorkingPattern? pattern = null;
    if (user.WorkingPatternId.HasValue)
        pattern = await db.WorkingPatterns.FirstOrDefaultAsync(w => w.WorkingPatternId == user.WorkingPatternId && w.IsActive);
    pattern ??= await db.WorkingPatterns.FirstOrDefaultAsync(w => w.IsDefault && w.IsActive);

    var bankHolidays = await db.BankHolidays
        .Where(b => b.HolidayDate >= today.AddDays(-7) && b.HolidayDate <= today)
        .Select(b => b.HolidayDate.Date).ToListAsync();
    var holidays = await db.HolidayRequests
        .Where(h => h.UserId == userId && h.Status == "Booked" && h.StartDate <= today && h.EndDate >= today.AddDays(-7))
        .ToListAsync();

    var yesterday = today.AddDays(-1);
    bool isWorkingDay = yesterday.DayOfWeek switch
    {
        DayOfWeek.Monday    => pattern?.Monday    ?? true,
        DayOfWeek.Tuesday   => pattern?.Tuesday   ?? true,
        DayOfWeek.Wednesday => pattern?.Wednesday ?? true,
        DayOfWeek.Thursday  => pattern?.Thursday  ?? true,
        DayOfWeek.Friday    => pattern?.Friday    ?? true,
        _                   => false
    };

    if (isWorkingDay && !bankHolidays.Contains(yesterday) &&
        !holidays.Any(h => yesterday >= h.StartDate.Date && yesterday <= h.EndDate.Date))
    {
        var weekStart = yesterday.AddDays(-((int)yesterday.DayOfWeek + 6) % 7);
        var week      = await db.TimesheetWeeks.FirstOrDefaultAsync(w => w.UserId == userId && w.WeekStartDate == weekStart);
        var dayHours  = week == null ? 0 :
            await db.TimesheetEntries.Where(e => e.TimesheetWeekId == week.TimesheetWeekId && e.EntryDate.Date == yesterday)
                .SumAsync(e => (decimal?)e.Hours) ?? 0;
        if (dayHours == 0)
            notifications.Add(new { type = "missing_entries", level = "warning",
                message = $"No timesheet entries for {yesterday:dddd dd MMM yyyy}." });
    }

    var cutoff    = today.AddDays(-7);
    var oldMonday = cutoff.AddDays(-((int)cutoff.DayOfWeek + 6) % 7);
    var unsubmitted = await db.TimesheetWeeks
        .Where(w => w.UserId == userId && !w.Submitted && w.WeekStartDate < oldMonday)
        .OrderByDescending(w => w.WeekStartDate).Take(3).ToListAsync();
    foreach (var week in unsubmitted)
        notifications.Add(new { type = "unsubmitted", level = "error",
            message = $"Timesheet week of {week.WeekStartDate:dd MMM yyyy} has not been submitted." });

    return Results.Ok(new { notifications });
});

// ============================================================
// SUPPORT BREAKDOWN
// ============================================================

app.MapGet("/api/timesheets/support-breakdown", async (ClaimsPrincipal userClaims, AppDbContext db, DateTime? from, DateTime? to, int? userId) =>
{
    (userId, _) = OwnOnly(userClaims, userId, null);
    var dateTo   = (to   ?? DateTime.UtcNow.Date).Date;
    var dateFrom = (from ?? dateTo.AddDays(-27)).Date;
    var firstWeek = dateFrom.AddDays(-6);
    var weekQuery = db.TimesheetWeeks.Where(w => w.WeekStartDate >= firstWeek && w.WeekStartDate <= dateTo);
    if (userId.HasValue && userId.Value > 0)
        weekQuery = weekQuery.Where(w => w.UserId == userId.Value);
    var weekIds = await weekQuery.Select(w => w.TimesheetWeekId).ToListAsync();
    var entries = await db.TimesheetEntries
        .Where(e => weekIds.Contains(e.TimesheetWeekId) && e.WorkType == "DepartmentSupport" && e.EntryDate >= dateFrom && e.EntryDate <= dateTo)
        .ToListAsync();
    var departments = await db.Departments.ToListAsync();
    var bySubCategory = entries.GroupBy(e => e.SubCategory ?? "Unspecified")
        .Select(g => new { subCategory = g.Key, hours = g.Sum(e => e.Hours) })
        .OrderByDescending(x => x.hours).ToList();
    var byDeptAndCategory = entries.Where(e => e.DepartmentId != null)
        .GroupBy(e => new { e.DepartmentId, sub = e.SubCategory ?? "Unspecified" })
        .Select(g => {
            var dept = departments.FirstOrDefault(d => d.DepartmentId == g.Key.DepartmentId);
            return new { department = dept?.DepartmentName ?? "Unknown", subCategory = g.Key.sub, hours = g.Sum(e => e.Hours) };
        }).OrderByDescending(x => x.hours).ToList();
    return Results.Ok(new { totalSupportHours = entries.Sum(e => e.Hours), bySubCategory, byDeptAndCategory });
});


// ============================================================
// STANDING ALLOCATIONS (non-project loading, per person)
// ============================================================

app.MapGet("/api/standing-allocations", async (ClaimsPrincipal userClaims, AppDbContext db, int? userId) =>
{
    (userId, _) = OwnOnly(userClaims, userId, null);
    var query = db.StandingAllocations.Where(a => a.IsActive);
    if (userId.HasValue && userId.Value > 0)
        query = query.Where(a => a.UserId == userId.Value);
    var allocations = await query
        .Join(db.Users, a => a.UserId, u => u.UserId,
            (a, u) => new { a.StandingAllocationId, a.UserId, UserName = u.FullName, a.Label, a.Percentage })
        .OrderBy(a => a.UserName).ThenBy(a => a.Label)
        .ToListAsync();
    return Results.Ok(allocations);
});

app.MapPost("/api/standing-allocations/save", async (SaveStandingAllocationRequest request, AppDbContext db) =>
{
    if (request.UserId <= 0)
        return Results.BadRequest(new { success = false, message = "UserId is required." });
    if (string.IsNullOrWhiteSpace(request.Label))
        return Results.BadRequest(new { success = false, message = "Label is required." });
    if (request.Percentage <= 0 || request.Percentage > 100)
        return Results.BadRequest(new { success = false, message = "Percentage must be between 1 and 100." });

    if (request.StandingAllocationId > 0)
    {
        var existing = await db.StandingAllocations.FirstOrDefaultAsync(a => a.StandingAllocationId == request.StandingAllocationId);
        if (existing == null) return Results.BadRequest(new { success = false, message = "Allocation not found." });
        existing.Label = request.Label.Trim();
        existing.Percentage = request.Percentage;
        existing.UserId = request.UserId;
    }
    else
    {
        db.StandingAllocations.Add(new StandingAllocation
        {
            UserId = request.UserId, Label = request.Label.Trim(),
            Percentage = request.Percentage, IsActive = true, CreatedAt = DateTime.UtcNow
        });
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Standing allocation saved." });
});

app.MapPost("/api/standing-allocations/delete", async (DeleteStandingAllocationRequest request, AppDbContext db) =>
{
    var entry = await db.StandingAllocations.FirstOrDefaultAsync(a => a.StandingAllocationId == request.StandingAllocationId);
    if (entry == null) return Results.BadRequest(new { success = false, message = "Allocation not found." });
    entry.IsActive = false;
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Standing allocation removed." });
});


// ============================================================
// PROJECT MONTHLY UPDATES
// ============================================================

app.MapGet("/api/projects/{projectId:int}/updates", async (int projectId, AppDbContext db) =>
{
    var updates = await db.ProjectUpdates
        .Where(u => u.ProjectId == projectId)
        .Join(db.Users, u => u.CreatedByUserId, usr => usr.UserId,
            (u, usr) => new { u.ProjectUpdateId, u.ProjectId, u.MonthYear, u.UpdateText, u.PlannedText, u.IsSubmitted,
                              u.CreatedByUserId, AuthorName = usr.FullName, u.CreatedAt, u.UpdatedAt })
        .OrderByDescending(u => u.MonthYear)
        .ToListAsync();
    return Results.Ok(updates);
});

app.MapPost("/api/projects/updates/save", async (SaveProjectUpdateRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (request.ProjectId <= 0)
        return Results.BadRequest(new { success = false, message = "ProjectId is required." });
    if (string.IsNullOrWhiteSpace(request.MonthYear))
        return Results.BadRequest(new { success = false, message = "Month is required." });
    if (string.IsNullOrWhiteSpace(request.UpdateText) && string.IsNullOrWhiteSpace(request.PlannedText))
        return Results.BadRequest(new { success = false, message = "Enter progress and/or plans." });

    // Permission: the same people who may edit the project
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);
    if (project == null)
        return Results.BadRequest(new { success = false, message = "Project not found." });

    var me = GetCurrentUserId(userClaims) ?? 0;   // the person signed in, whoever the request says it is
    if (!CanEditProject(userClaims, project))
        return Results.Json(new { success = false, message = "Only the project's lead, a manager or an admin can write updates." }, statusCode: 403);

    // One update per project per month — upsert
    var existing = await db.ProjectUpdates
        .FirstOrDefaultAsync(u => u.ProjectId == request.ProjectId && u.MonthYear == request.MonthYear);

    if (existing != null)
    {
        existing.UpdateText      = request.UpdateText?.Trim() ?? "";
        existing.PlannedText     = request.PlannedText?.Trim();
        existing.IsSubmitted     = request.IsSubmitted;
        existing.CreatedByUserId = me;
        existing.UpdatedAt       = DateTime.UtcNow;
    }
    else
    {
        db.ProjectUpdates.Add(new ProjectUpdate
        {
            ProjectId       = request.ProjectId,
            MonthYear       = request.MonthYear,
            UpdateText      = request.UpdateText?.Trim() ?? "",
            PlannedText     = request.PlannedText?.Trim(),
            IsSubmitted     = request.IsSubmitted,
            CreatedByUserId = me,
            CreatedAt       = DateTime.UtcNow,
            UpdatedAt       = DateTime.UtcNow
        });
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = request.IsSubmitted ? "Update submitted." : "Draft saved." });
});

// ============================================================
// MY PRIORITIES (personal monthly priorities + status updates)
// ============================================================

// Signed-in user's priorities (all months) with their updates, newest update first.
// The dashboard filters by month client-side so month navigation needs no round trip.
app.MapGet("/api/priorities/mine", async (ClaimsPrincipal userClaims, AppDbContext db, int? userId) =>
{
    var uid = GetCurrentUserId(userClaims) ?? userId ?? 0;
    if (uid <= 0) return Results.BadRequest(new { success = false, message = "No user." });

    var priorities = await db.UserPriorities
        .Where(p => p.UserId == uid)
        .OrderBy(p => p.CreatedAt)
        .ToListAsync();
    var updates = await db.UserPriorityUpdates
        .Join(db.UserPriorities.Where(p => p.UserId == uid),
            u => u.UserPriorityId, p => p.UserPriorityId, (u, p) => u)
        .OrderByDescending(u => u.CreatedAt).ThenByDescending(u => u.UserPriorityUpdateId)
        .ToListAsync();

    return Results.Ok(priorities.Select(p => new
    {
        p.UserPriorityId, p.MonthYear, p.Title, p.Status, p.ClosingNote, p.CreatedAt, p.ClosedAt,
        updates = updates.Where(u => u.UserPriorityId == p.UserPriorityId)
            .Select(u => new { u.UserPriorityUpdateId, u.RagStatus, u.UpdateText, u.CreatedAt })
    }));
});

// Create (UserPriorityId = 0) or rename a priority
app.MapPost("/api/priorities/save", async (SavePriorityRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    if (uid <= 0) return Results.BadRequest(new { success = false, message = "No user." });

    var title = request.Title?.Trim() ?? "";
    if (title.Length == 0)  return Results.BadRequest(new { success = false, message = "Enter a priority." });
    if (title.Length > 200) return Results.BadRequest(new { success = false, message = "Keep the priority under 200 characters." });

    if (request.UserPriorityId > 0)
    {
        var existing = await db.UserPriorities
            .FirstOrDefaultAsync(p => p.UserPriorityId == request.UserPriorityId && p.UserId == uid);
        if (existing == null) return Results.NotFound(new { success = false, message = "Priority not found." });
        existing.Title = title;
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Priority updated.", existing.UserPriorityId });
    }

    if (!System.Text.RegularExpressions.Regex.IsMatch(request.MonthYear ?? "", @"^\d{4}-(0[1-9]|1[0-2])$"))
        return Results.BadRequest(new { success = false, message = "Month must be YYYY-MM." });

    var priority = new UserPriority
    {
        UserId    = uid,
        MonthYear = request.MonthYear!,
        Title     = title,
        Status    = "Open",
        CreatedAt = DateTime.UtcNow
    };
    db.UserPriorities.Add(priority);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Priority added.", priority.UserPriorityId });
});

// Add a status update to an open priority
app.MapPost("/api/priorities/updates/add", async (AddPriorityUpdateRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    var priority = await db.UserPriorities
        .FirstOrDefaultAsync(p => p.UserPriorityId == request.UserPriorityId && p.UserId == uid);
    if (priority == null) return Results.NotFound(new { success = false, message = "Priority not found." });
    if (priority.Status == "Closed")
        return Results.BadRequest(new { success = false, message = "Reopen this priority before adding an update." });

    var rag = new[] { "Green", "Amber", "Red" }.FirstOrDefault(r => r.Equals(request.RagStatus?.Trim(), StringComparison.OrdinalIgnoreCase));
    if (rag == null) return Results.BadRequest(new { success = false, message = "Status must be Green, Amber or Red." });

    var text = request.UpdateText?.Trim() ?? "";
    if (text.Length == 0)    return Results.BadRequest(new { success = false, message = "Enter an update." });
    if (text.Length > 2000) return Results.BadRequest(new { success = false, message = "Keep the update under 2000 characters." });

    db.UserPriorityUpdates.Add(new UserPriorityUpdate
    {
        UserPriorityId = priority.UserPriorityId,
        RagStatus      = rag,
        UpdateText     = text,
        CreatedAt      = DateTime.UtcNow
    });
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Update added." });
});

app.MapPost("/api/priorities/close", async (PriorityActionRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    var priority = await db.UserPriorities
        .FirstOrDefaultAsync(p => p.UserPriorityId == request.UserPriorityId && p.UserId == uid);
    if (priority == null) return Results.NotFound(new { success = false, message = "Priority not found." });

    var note = request.Note?.Trim();
    if (note?.Length > 2000) return Results.BadRequest(new { success = false, message = "Keep the closing note under 2000 characters." });

    priority.Status      = "Closed";
    priority.ClosedAt    = DateTime.UtcNow;
    priority.ClosingNote = string.IsNullOrEmpty(note) ? null : note;
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Priority closed." });
});

app.MapPost("/api/priorities/reopen", async (PriorityActionRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    var priority = await db.UserPriorities
        .FirstOrDefaultAsync(p => p.UserPriorityId == request.UserPriorityId && p.UserId == uid);
    if (priority == null) return Results.NotFound(new { success = false, message = "Priority not found." });

    priority.Status      = "Open";
    priority.ClosedAt    = null;
    priority.ClosingNote = null;
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Priority reopened." });
});

app.MapPost("/api/priorities/delete", async (PriorityActionRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    var priority = await db.UserPriorities
        .FirstOrDefaultAsync(p => p.UserPriorityId == request.UserPriorityId && p.UserId == uid);
    if (priority == null) return Results.NotFound(new { success = false, message = "Priority not found." });

    db.UserPriorityUpdates.RemoveRange(
        await db.UserPriorityUpdates.Where(u => u.UserPriorityId == priority.UserPriorityId).ToListAsync());
    db.UserPriorities.Remove(priority);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Priority deleted." });
});

// ============================================================
// PDF PERIOD REPORT
// ============================================================

// onHold: false leaves On Hold projects out of every project section (unless that one project is chosen)
app.MapGet("/api/reports/pdf", async (AppDbContext db, DateTime? from, DateTime? to, int? projectId, int? userId, int? groupId, string? stage, string? type, string? fy, bool? onHold) =>
{
    bool hideOnHold = onHold == false;
    bool IsOnHold(Project p) => string.Equals(p.Status, "On Hold", StringComparison.OrdinalIgnoreCase);
    var dateFrom = (from ?? new DateTime(DateTime.Today.Year, 4, 1)).Date;
    var dateTo   = (to   ?? DateTime.Today).Date;
    var dateToInc = dateTo.AddDays(1).AddTicks(-1);

    // ── Gather data ───────────────────────────────────────────────────────────
    var users    = await db.Users.ToListAsync();
    var projects = await db.Projects.OrderBy(p => p.ProjectName).ToListAsync();

    // Resolve holiday group → member user IDs (if a group filter is set)
    List<int>? groupUserIds = null;
    string? groupName = null;
    if (groupId.HasValue && groupId.Value > 0)
    {
        groupUserIds = await db.HolidayGroupUsers
            .Where(g => g.DepartmentHolidayCapId == groupId.Value && g.IsActive)
            .Select(g => g.UserId).ToListAsync();
        groupName = (await db.DepartmentHolidayCaps
            .FirstOrDefaultAsync(c => c.DepartmentHolidayCapId == groupId.Value))?.HolidayGroupName;
    }

    // Timesheet weeks in range → entries
    var weeks = await db.TimesheetWeeks
        .Where(w => w.WeekStartDate >= dateFrom.AddDays(-7) && w.WeekStartDate <= dateTo)
        .ToListAsync();
    var weekIds = weeks.Select(w => w.TimesheetWeekId).ToList();
    var entriesQuery = db.TimesheetEntries.Where(e => weekIds.Contains(e.TimesheetWeekId)
                                                   && e.EntryDate >= dateFrom && e.EntryDate <= dateToInc);
    if (userId.HasValue && userId.Value > 0)
    {
        var userWeekIds = weeks.Where(w => w.UserId == userId.Value).Select(w => w.TimesheetWeekId).ToList();
        entriesQuery = entriesQuery.Where(e => userWeekIds.Contains(e.TimesheetWeekId));
    }
    else if (groupUserIds != null)
    {
        var grpWeekIds = weeks.Where(w => groupUserIds.Contains(w.UserId)).Select(w => w.TimesheetWeekId).ToList();
        entriesQuery = entriesQuery.Where(e => grpWeekIds.Contains(e.TimesheetWeekId));
    }
    if (projectId.HasValue && projectId.Value > 0)
        entriesQuery = entriesQuery.Where(e => e.ProjectId == projectId.Value);
    var entries = await entriesQuery.ToListAsync();

    // Map entry → userId via week
    var weekUser = weeks.ToDictionary(w => w.TimesheetWeekId, w => w.UserId);

    // Resolve the set of "scope users" — who the report is about.
    // Individual → just them; group → members; whole department → all users.
    List<int> scopeUserIds;
    if (userId.HasValue && userId.Value > 0)        scopeUserIds = new List<int> { userId.Value };
    else if (groupUserIds != null)                   scopeUserIds = groupUserIds;
    else                                             scopeUserIds = users.Select(u => u.UserId).ToList();

    // ── Capacity & holiday hours for the period (for the summary balance) ──────
    // Available hours = for each scope user, count only the days in the period that
    // fall on THEIR working days (per their pattern), times their per-working-day rate
    // (weekly hours ÷ number of working days in their pattern). This correctly handles
    // 5-day/37.5h, 4-day/32h, and any other pattern.
    var workingPatterns = await db.WorkingPatterns.ToListAsync();

    decimal AvailableForUser(int uid)
    {
        var u = users.FirstOrDefault(x => x.UserId == uid);
        WorkingPattern? pat = null;
        if (u?.WorkingPatternId != null)
            pat = workingPatterns.FirstOrDefault(w => w.WorkingPatternId == u.WorkingPatternId.Value && w.IsActive);
        pat ??= workingPatterns.FirstOrDefault(w => w.IsDefault && w.IsActive);

        var weekly = pat?.WeeklyHours ?? 37.5m;
        // Which weekdays does this person work?
        bool[] works = {
            false, // index 0 unused
            pat?.Monday    ?? true,
            pat?.Tuesday   ?? true,
            pat?.Wednesday ?? true,
            pat?.Thursday  ?? true,
            pat?.Friday    ?? true,
            pat?.Saturday  ?? false,
            pat?.Sunday    ?? false
        };
        int patternWorkDays = 0;
        for (int i = 1; i <= 7; i++) if (works[i]) patternWorkDays++;
        if (patternWorkDays == 0) patternWorkDays = 5;
        var dailyRate = weekly / patternWorkDays;

        // Count days in the period that fall on this person's working days
        int daysWorkedInPeriod = 0;
        for (var d = dateFrom.Date; d <= dateTo.Date; d = d.AddDays(1))
        {
            int idx = d.DayOfWeek switch {
                DayOfWeek.Monday => 1, DayOfWeek.Tuesday => 2, DayOfWeek.Wednesday => 3,
                DayOfWeek.Thursday => 4, DayOfWeek.Friday => 5, DayOfWeek.Saturday => 6, _ => 7
            };
            if (works[idx]) daysWorkedInPeriod++;
        }
        return dailyRate * daysWorkedInPeriod;
    }
    decimal availableHours = scopeUserIds.Sum(uid => AvailableForUser(uid));

    // Holiday hours booked within the period — genuine annual leave only.
    // Excludes holidays taken against extra/TOIL hours (UsesExtraHoursWorked),
    // matching the annual-leave logic used by the holiday planner.
    var holidayReqs = await db.HolidayRequests
        .Where(h => scopeUserIds.Contains(h.UserId) && h.Status == "Booked"
                 && !h.UsesExtraHoursWorked
                 && h.StartDate <= dateTo && h.EndDate >= dateFrom)
        .ToListAsync();
    decimal holidayHours = 0m;
    foreach (var h in holidayReqs)
    {
        // This person's working-day pattern
        var hu = users.FirstOrDefault(x => x.UserId == h.UserId);
        WorkingPattern? hpat = null;
        if (hu?.WorkingPatternId != null)
            hpat = workingPatterns.FirstOrDefault(w => w.WorkingPatternId == hu.WorkingPatternId.Value && w.IsActive);
        hpat ??= workingPatterns.FirstOrDefault(w => w.IsDefault && w.IsActive);
        bool[] hworks = {
            false,
            hpat?.Monday ?? true, hpat?.Tuesday ?? true, hpat?.Wednesday ?? true,
            hpat?.Thursday ?? true, hpat?.Friday ?? true, hpat?.Saturday ?? false, hpat?.Sunday ?? false
        };
        bool WorksOn(DateTime d)
        {
            int idx = d.DayOfWeek switch {
                DayOfWeek.Monday => 1, DayOfWeek.Tuesday => 2, DayOfWeek.Wednesday => 3,
                DayOfWeek.Thursday => 4, DayOfWeek.Friday => 5, DayOfWeek.Saturday => 6, _ => 7
            };
            return hworks[idx];
        }

        // Daily rate from the person's pattern: weekly hours ÷ their number of working
        // days (e.g. 32h / 4 days = 8h/day), NOT the holiday record's HoursPerDay,
        // which can carry the 7.5h default and under-value part-time leave.
        int hPatternDays = 0;
        for (int i = 1; i <= 7; i++) if (hworks[i]) hPatternDays++;
        if (hPatternDays == 0) hPatternDays = 5;
        var hWeekly = hpat?.WeeklyHours ?? 37.5m;
        var perDay  = hWeekly / hPatternDays;

        if (h.IsHalfDay)
        {
            if (h.StartDate.Date >= dateFrom && h.StartDate.Date <= dateTo && WorksOn(h.StartDate.Date))
                holidayHours += perDay * 0.5m;
            continue;
        }
        var s = h.StartDate < dateFrom ? dateFrom : h.StartDate;
        var e = h.EndDate   > dateTo   ? dateTo   : h.EndDate;
        int workDays = 0;
        for (var d = s.Date; d <= e.Date; d = d.AddDays(1))
            if (WorksOn(d)) workDays++;
        holidayHours += perDay * workDays;
    }

    // Projects where a scope user is the assigned manager (for updates + insights)
    var scopeManagedProjectIds = projects
        .Where(p => p.ProjectManagerUserId.HasValue && scopeUserIds.Contains(p.ProjectManagerUserId.Value))
        .Where(p => string.IsNullOrEmpty(stage) || p.LifecycleStage == stage)
        .Where(p => string.IsNullOrEmpty(type)  || p.ProjectType == type)
        .Where(p => string.IsNullOrEmpty(fy)    || FyInSpan(fy, p.StartFY, p.EndFY))
        .Where(p => !hideOnHold || !IsOnHold(p))
        .Select(p => p.ProjectId).ToHashSet();

    // Monthly updates in range (submitted only), restricted to projects the scope
    // user(s) manage — unless a single project is explicitly chosen.
    var fromMonth = dateFrom.ToString("yyyy-MM");
    var toMonth   = dateTo.ToString("yyyy-MM");
    var updatesQuery = db.ProjectUpdates.Where(u => u.IsSubmitted
                                                 && string.Compare(u.MonthYear, fromMonth) >= 0
                                                 && string.Compare(u.MonthYear, toMonth) <= 0);
    if (projectId.HasValue && projectId.Value > 0)
        updatesQuery = updatesQuery.Where(u => u.ProjectId == projectId.Value);
    var updatesRaw = await updatesQuery.OrderBy(u => u.MonthYear).ToListAsync();
    // Apply manager filter in memory (unless a specific project was requested)
    var updates = (projectId.HasValue && projectId.Value > 0)
        ? updatesRaw
        : updatesRaw.Where(u => scopeManagedProjectIds.Contains(u.ProjectId)).ToList();

    // Current phase(s) of each reported project: the phases covering today
    var updateProjectIds = updates.Select(u => u.ProjectId).Distinct().ToList();
    var reportPhases = await db.ProjectPhases.Where(ph => updateProjectIds.Contains(ph.ProjectId))
        .OrderBy(ph => ph.SortOrder).ThenBy(ph => ph.StartDate).ToListAsync();
    string? CurrentPhase(int pid)
    {
        var mine = reportPhases.Where(ph => ph.ProjectId == pid).ToList();
        if (mine.Count == 0) return null;
        var now = mine.Where(ph => ph.StartDate.Date <= DateTime.Today && ph.EndDate.Date >= DateTime.Today).Select(ph => ph.PhaseName).ToList();
        return now.Count > 0 ? string.Join(", ", now) : "Between phases";
    }

    // ── Aggregations ──────────────────────────────────────────────────────────
    decimal projectHrs  = entries.Where(e => e.WorkType == "Project").Sum(e => e.Hours);
    decimal supportHrs  = entries.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours);
    decimal trainingHrs = entries.Where(e => e.WorkType == "Training").Sum(e => e.Hours);
    decimal otherHrs    = entries.Where(e => e.WorkType == "Other").Sum(e => e.Hours);
    decimal adminHrs    = entries.Where(e => e.WorkType == "Admin").Sum(e => e.Hours);
    decimal reportingHrs= entries.Where(e => e.WorkType == "Reporting").Sum(e => e.Hours);
    decimal totalHrs    = projectHrs + supportHrs + trainingHrs + otherHrs + adminHrs + reportingHrs;

    // Hours by project (in range) — pareto sorted largest first.
    // Restricted to projects the scope user(s) manage, unless a specific project is chosen.
    // Users for names (lead engineer + per-person lines)
    var allUsers = await db.Users.ToListAsync();
    var userNameById = allUsers.ToDictionary(u => u.UserId, u => u.FullName);
    string userName(int uid) => userNameById.TryGetValue(uid, out var n) ? n : $"User {uid}";
    var weekUserReport = weeks.ToDictionary(w => w.TimesheetWeekId, w => w.UserId);

    // "This month" = the latest calendar month within the reporting period.
    var monthAnchor = new DateTime(dateToInc.Year, dateToInc.Month, 1);

    // Per project -> per user -> hours booked in that latest month.
    // Deliberately UNSCOPED: shows everyone who booked time to the project that
    // month, regardless of group or manager filter. If you put hours on it, you
    // appear on its line.
    var monthWeeks = await db.TimesheetWeeks
        .Where(w => w.WeekStartDate >= monthAnchor.AddDays(-7) && w.WeekStartDate <= dateToInc)
        .ToListAsync();
    var monthWeekUser = monthWeeks.ToDictionary(w => w.TimesheetWeekId, w => w.UserId);
    var monthWeekIds = monthWeeks.Select(w => w.TimesheetWeekId).ToList();
    var monthEntries = await db.TimesheetEntries
        .Where(e => e.ProjectId != null
                 && monthWeekIds.Contains(e.TimesheetWeekId)
                 && e.EntryDate >= monthAnchor && e.EntryDate <= dateToInc)
        .ToListAsync();
    var monthHoursByProjectUser = monthEntries
        .Where(e => monthWeekUser.ContainsKey(e.TimesheetWeekId))
        .GroupBy(e => e.ProjectId!.Value)
        .ToDictionary(
            g => g.Key,
            g => g.GroupBy(e => monthWeekUser[e.TimesheetWeekId])
                  .ToDictionary(ug => ug.Key, ug => ug.Sum(e => e.Hours))
        );

    var hoursByProject = entries.Where(e => e.ProjectId != null)        .Where(e => (projectId.HasValue && projectId.Value > 0) || scopeManagedProjectIds.Contains(e.ProjectId!.Value))
        .GroupBy(e => e.ProjectId!.Value)
        .Select(g => {
            var proj = projects.FirstOrDefault(p => p.ProjectId == g.Key);
            var pnum = proj != null && !string.IsNullOrWhiteSpace(proj.ProjectNumber) ? $"{proj.ProjectNumber}  " : "";
            return new {
                ProjectId = g.Key,
                Name = proj != null ? $"{pnum}{proj.ProjectName}" : $"Project {g.Key}",
                Budget = proj?.BudgetHours ?? 0,
                InPeriod = g.Sum(e => e.Hours)
            };
        }).OrderByDescending(x => x.InPeriod).ToList();

    // Extra hours accrued per person (in range)
    var extraInRange = await db.ExtraHoursLedger
        .Where(e => e.EntryType == "Accrued" && e.EntryDate >= dateFrom && e.EntryDate <= dateToInc)
        .ToListAsync();
    if (userId.HasValue && userId.Value > 0)
        extraInRange = extraInRange.Where(e => e.UserId == userId.Value).ToList();
    else if (groupUserIds != null)
        extraInRange = extraInRange.Where(e => groupUserIds.Contains(e.UserId)).ToList();
    var extraByPerson = extraInRange
        .GroupBy(e => e.UserId)
        .Select(g => {
            var u = users.FirstOrDefault(x => x.UserId == g.Key);
            return new { Name = u?.FullName ?? $"User {g.Key}", Hours = g.Sum(e => e.Hours) };
        })
        .Where(x => x.Hours != 0)
        .OrderByDescending(x => x.Hours).ToList();
    decimal extraTotal = extraByPerson.Sum(x => x.Hours);

    // Lifetime hours & cost per project (all time, for the updates footer)
    var allProjEntries = await db.TimesheetEntries.Where(e => e.ProjectId != null).ToListAsync();
    var lifetimeHoursByProject = allProjEntries
        .GroupBy(e => e.ProjectId!.Value)
        .ToDictionary(g => g.Key, g => g.Sum(e => e.Hours));
    var allProjCosts = await db.CostReports.Where(c => c.ProjectId != null).ToListAsync();
    var lifetimeCostByProject = allProjCosts
        .GroupBy(c => c.ProjectId!.Value)
        .ToDictionary(g => g.Key, g => g.Sum(c => c.Amount));

    // ── Cost summary data ─────────────────────────────────────────────────────
    // The projects this report covers (managed by scope users, passing stage/type/fy filters)
    var scopeProjects = projects.Where(p => scopeManagedProjectIds.Contains(p.ProjectId)).ToList();
    var ioProjects = scopeProjects.Where(p => !string.IsNullOrWhiteSpace(p.InternalOrderNumber)).ToList();

    decimal SumBudget(IEnumerable<Project> ps) => ps.Sum(p => p.BudgetCost ?? 0);
    decimal SumSpentAllTime(IEnumerable<Project> ps) =>
        ps.Sum(p => lifetimeCostByProject.TryGetValue(p.ProjectId, out var c) ? c : 0);
    decimal SumSpentPeriod(IEnumerable<Project> ps)
    {
        var ids = ps.Select(p => p.ProjectId).ToHashSet();
        return allProjCosts.Where(c => ids.Contains(c.ProjectId!.Value)
                                    && c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateToInc)
                           .Sum(c => c.Amount);
    }

    // io = with internal order number, all = all scope projects
    var ioBudget = SumBudget(ioProjects);
    var ioSpentAll = SumSpentAllTime(ioProjects);
    var ioSpentPeriod = SumSpentPeriod(ioProjects);
    var allBudget = SumBudget(scopeProjects);
    var allSpentAll = SumSpentAllTime(scopeProjects);
    var allSpentPeriod = SumSpentPeriod(scopeProjects);

    // ── Department-wide portfolio summary ─────────────────────────────────────
    // Every active project managed by someone in scope, IGNORING the stage/type/FY
    // filters — a filtered overview ("Delivery: 12, rest: 0") would tell you nothing.
    var deptProjects = projects
        .Where(p => p.IsActive
                 && p.ProjectManagerUserId.HasValue
                 && scopeUserIds.Contains(p.ProjectManagerUserId.Value)
                 && (!hideOnHold || !IsOnHold(p)))
        .ToList();
    var deptStageCounts = new[] { "Concept", "Development", "Delivery" }
        .Select(s => new { Label = StageLabel(s), Count = deptProjects.Count(p => p.LifecycleStage == s) }).ToList();
    var deptUnstaged = deptProjects.Count(p => string.IsNullOrWhiteSpace(p.LifecycleStage));
    var typeOrder = new[] {
        "Capital Investment","Process Improvement","Operational Support","Asset Reliability",
        "Digital / Automation","Safety & Compliance","R&D / Innovation","Cost Reduction",
        "Capacity Increase","Quality Improvement"
    };
    var deptTypeCounts = typeOrder
        .Select(t => new { Label = t, Count = deptProjects.Count(p => p.ProjectType == t) })
        .Where(x => x.Count > 0).ToList();
    var deptUntyped = deptProjects.Count(p => string.IsNullOrWhiteSpace(p.ProjectType));

    // Hours by person (in range)
    var hoursByPerson = entries
        .GroupBy(e => weekUser.TryGetValue(e.TimesheetWeekId, out var uid) ? uid : 0)
        .Select(g => {
            var u = users.FirstOrDefault(x => x.UserId == g.Key);
            return new {
                Name = u?.FullName ?? $"User {g.Key}",
                Total = g.Sum(e => e.Hours),
                Proj = g.Where(e => e.WorkType == "Project").Sum(e => e.Hours),
                Supp = g.Where(e => e.WorkType == "DepartmentSupport").Sum(e => e.Hours),
                Train = g.Where(e => e.WorkType == "Training").Sum(e => e.Hours),
                Admin = g.Where(e => e.WorkType == "Admin").Sum(e => e.Hours),
                Reporting = g.Where(e => e.WorkType == "Reporting").Sum(e => e.Hours),
                Other = g.Where(e => e.WorkType == "Other").Sum(e => e.Hours)
            };
        }).OrderByDescending(x => x.Total).ToList();

    // Department support breakdown (in range) — for "most support" insight
    var departments = await db.Departments.ToListAsync();
    var supportByDept = entries.Where(e => e.WorkType == "DepartmentSupport" && e.DepartmentId != null)
        .GroupBy(e => e.DepartmentId!.Value)
        .Select(g => {
            var d = departments.FirstOrDefault(x => x.DepartmentId == g.Key);
            return new { Name = d?.DepartmentName ?? $"Dept {g.Key}", Hours = g.Sum(e => e.Hours) };
        }).OrderByDescending(x => x.Hours).ToList();

    // Costs in the period (for insights) — scoped to a project if chosen
    var costsInRange = await db.CostReports
        .Where(c => c.RequisitionDate >= dateFrom && c.RequisitionDate <= dateToInc)
        .ToListAsync();
    if (projectId.HasValue && projectId.Value > 0)
        costsInRange = costsInRange.Where(c => c.ProjectId == projectId.Value).ToList();
    else if (hideOnHold)
    {
        var onHoldIds = projects.Where(IsOnHold).Select(p => p.ProjectId).ToHashSet();
        costsInRange = costsInRange.Where(c => c.ProjectId == null || !onHoldIds.Contains(c.ProjectId.Value)).ToList();
    }
    decimal totalCostPeriod = costsInRange.Sum(c => c.Amount);
    var largestCost = costsInRange.OrderByDescending(c => c.Amount).FirstOrDefault();

    // Department roster (only meaningful for whole-department view)
    var roster = users
        .Where(u => scopeUserIds.Contains(u.UserId))
        .Select(u => u.FullName)
        .Where(n => !string.IsNullOrWhiteSpace(n))
        .OrderBy(n => n).ToList();

    // Insight strings
    var topProject  = hoursByProject.FirstOrDefault();
    var topSupport  = supportByDept.FirstOrDefault();

    string scopeLabel = "Whole department";
    if (projectId.HasValue && projectId.Value > 0)
    {
        var p = projects.FirstOrDefault(x => x.ProjectId == projectId.Value);
        scopeLabel = p != null ? $"Project: {p.ProjectName}" : "Project";
    }
    else if (userId.HasValue && userId.Value > 0)
    {
        var u = users.FirstOrDefault(x => x.UserId == userId.Value);
        scopeLabel = u != null ? $"Person: {u.FullName}" : "Person";
    }
    else if (groupUserIds != null)
    {
        var gName = groupName ?? "Department";
        scopeLabel = $"{gName} ({groupUserIds.Count} people)";
    }

    string MonthLabel(string ym) {
        if (DateTime.TryParse(ym + "-01", out var d)) return d.ToString("MMMM yyyy");
        return ym;
    }
    string ProjName(int pid) {
        var p = projects.FirstOrDefault(x => x.ProjectId == pid);
        if (p == null) return $"Project {pid}";
        var num = string.IsNullOrWhiteSpace(p.ProjectNumber) ? "" : $"{p.ProjectNumber}  ";
        return $"{num}{p.ProjectName}";
    }

    // ── Build PDF ─────────────────────────────────────────────────────────────
    var navy = "#1e3a5f"; var teal = "#2a9d8f"; var grey = "#64748b";

    var pdfBytes = Document.Create(container =>
    {
        container.Page(page =>
        {
            page.Size(PageSizes.A4);
            page.Margin(36);
            page.DefaultTextStyle(x => x.FontSize(10).FontColor("#1e293b"));

            // Header
            page.Header().Column(col =>
            {
                col.Item().Text("Process Development and Reliability").FontSize(18).Bold().FontColor(navy);
                col.Item().Text($"{dateTo:MMMM yyyy} Report").FontSize(13).FontColor(teal).Bold();
                col.Item().PaddingTop(4).Text($"Period: {dateFrom:dd MMM yyyy} – {dateTo:dd MMM yyyy}").FontColor(grey);
                col.Item().Text($"Scope: {scopeLabel}").FontColor(grey);
                if (hideOnHold && !(projectId.HasValue && projectId.Value > 0))
                    col.Item().Text("On Hold projects not included").FontColor(grey).Italic();
                // Roster — who's included (whole-department or group views)
                if (!(userId.HasValue && userId.Value > 0) && !(projectId.HasValue && projectId.Value > 0) && roster.Any())
                {
                    col.Item().PaddingTop(2).Text(t => {
                        t.Span($"People included ({roster.Count}): ").Bold().FontColor("#1e3a5f").FontSize(9);
                        t.Span(string.Join(", ", roster)).FontColor("#334155").FontSize(9);
                    });
                }
                col.Item().PaddingTop(2).Text($"Generated: {DateTime.Now:dd MMM yyyy HH:mm}").FontColor(grey).FontSize(8);
                col.Item().PaddingTop(6).LineHorizontal(1).LineColor(navy);
            });

            page.Content().PaddingVertical(10).Column(col =>
            {
                col.Spacing(14);

                // Summary — visual time split (segmented proportion bar = the "ring" split)
                col.Item().Text("Summary").FontSize(13).Bold().FontColor(navy);

                var splitParts = new[] {
                    ("Project",   projectHrs,  "#1e3a5f"),
                    ("Support",   supportHrs,  "#2a9d8f"),
                    ("Training",  trainingHrs, "#7c3aed"),
                    ("Admin",     adminHrs,    "#0891b2"),
                    ("Reporting", reportingHrs,"#d97706"),
                    ("Other",     otherHrs,    "#64748b")
                }.Where(p => p.Item2 > 0).ToArray();
                var splitTotal = splitParts.Sum(p => p.Item2);
                if (splitTotal <= 0) splitTotal = 1;

                col.Item().PaddingTop(2).Text($"Total hours worked: {totalHrs:0.##} h").Bold();

                // Hours balance — worked + holiday against available capacity
                var accountedHours = totalHrs + holidayHours;
                var balanceHours   = availableHours - accountedHours;
                col.Item().PaddingTop(4).Row(r =>
                {
                    r.RelativeItem().Text($"Hours worked: {totalHrs:0.##} h").FontSize(9);
                    r.RelativeItem().Text($"Holiday taken: {holidayHours:0.##} h").FontSize(9);
                    r.RelativeItem().Text($"Available: {availableHours:0.##} h").FontSize(9);
                });
                col.Item().PaddingTop(1).Text(t => {
                    t.Span("Worked + holiday: ").FontSize(9).Bold();
                    t.Span($"{accountedHours:0.##} h of {availableHours:0.##} h available").FontSize(9);
                    if (balanceHours >= 0)
                        t.Span($"  ·  {balanceHours:0.##} h unaccounted").FontSize(9).FontColor("#64748b");
                    else
                        t.Span($"  ·  {Math.Abs(balanceHours):0.##} h Extra hours worked").FontSize(9).FontColor("#c0392b");
                });

                // The proportion bar
                col.Item().PaddingTop(4).Height(18).Row(r =>
                {
                    foreach (var part in splitParts)
                    {
                        var frac = (float)(part.Item2 / splitTotal);
                        if (frac > 0.0001f)
                            r.RelativeItem(frac).Background(part.Item3).Height(18);
                    }
                });
                // Legend with hours + %
                col.Item().PaddingTop(6).Row(r =>
                {
                    foreach (var part in splitParts)
                    {
                        var pct = splitTotal > 0 ? (part.Item2 / splitTotal) * 100 : 0;
                        r.RelativeItem().Row(lr =>
                        {
                            lr.ConstantItem(10).Height(10).Background(part.Item3);
                            lr.RelativeItem().PaddingLeft(3).Text($"{part.Item1}: {part.Item2:0.##}h ({pct:0}%)").FontSize(8);
                        });
                    }
                });

                // ── Department Project Portfolio ──────────────────────────────
                // Whole-portfolio view for the people in scope, independent of the
                // stage/type/FY report filters.
                col.Item().PaddingTop(10).Text("Department Project Portfolio").FontSize(13).Bold().FontColor(navy);
                col.Item().Text($"Active projects: {deptProjects.Count}").FontSize(9).FontColor(grey);

                if (deptProjects.Any())
                {
                    col.Item().PaddingTop(4).Row(mainRow =>
                    {
                        // Left column — lifecycle stage
                        mainRow.RelativeItem().Column(sc =>
                        {
                            sc.Item().Text("By lifecycle stage").Bold().FontSize(10).FontColor(teal);
                            var maxDS = Math.Max(1, deptStageCounts.Max(x => x.Count));
                            foreach (var s in deptStageCounts)
                            {
                                var frac = (float)s.Count / maxDS;
                                var col2 = s.Label == "Concept" ? "#1d4ed8"
                                         : s.Label == "Development" ? "#b45309" : "#047857";
                                sc.Item().PaddingVertical(1).Row(r =>
                                {
                                    r.ConstantItem(78).Text(s.Label).FontSize(9);
                                    r.RelativeItem().Height(11).Row(br =>
                                    {
                                        if (frac > 0.001f) br.RelativeItem(frac).Background(col2).Height(11);
                                        if (1f - frac > 0.001f) br.RelativeItem(1f - frac).Background("#f1f5f9").Height(11);
                                    });
                                    r.ConstantItem(26).AlignRight().Text($"{s.Count}").FontSize(9).Bold();
                                });
                            }
                            if (deptUnstaged > 0)
                                sc.Item().PaddingTop(2).Text($"Unclassified: {deptUnstaged}").FontSize(8).FontColor("#c0392b");
                        });

                        // Right column — project type
                        mainRow.RelativeItem().PaddingLeft(14).Column(tc =>
                        {
                            tc.Item().Text("By project type").Bold().FontSize(10).FontColor(teal);
                            if (deptTypeCounts.Any())
                            {
                                var maxDT = Math.Max(1, deptTypeCounts.Max(x => x.Count));
                                foreach (var t in deptTypeCounts)
                                {
                                    var frac = (float)t.Count / maxDT;
                                    tc.Item().PaddingVertical(1).Row(r =>
                                    {
                                        r.ConstantItem(110).Text(t.Label).FontSize(8);
                                        r.RelativeItem().Height(11).Row(br =>
                                        {
                                            if (frac > 0.001f) br.RelativeItem(frac).Background("#457b9d").Height(11);
                                            if (1f - frac > 0.001f) br.RelativeItem(1f - frac).Background("#f1f5f9").Height(11);
                                        });
                                        r.ConstantItem(26).AlignRight().Text($"{t.Count}").FontSize(9).Bold();
                                    });
                                }
                            }
                            else tc.Item().Text("No types assigned.").FontSize(8).FontColor(grey).Italic();
                            if (deptUntyped > 0)
                                tc.Item().PaddingTop(2).Text($"Unclassified: {deptUntyped}").FontSize(8).FontColor("#c0392b");
                        });
                    });
                }
                else col.Item().Text("No active projects for this scope.").FontSize(9).FontColor(grey).Italic();

                // Key insights — compact two-per-row layout to save vertical space
                col.Item().PaddingTop(8).Text("Key Insights").Bold().FontColor(teal);

                var topProjStr = topProject != null ? $"{topProject.Name} ({topProject.InPeriod:0.##} h)" : "none logged";
                var topSuppStr = topSupport != null ? $"{topSupport.Name} ({topSupport.Hours:0.##} h)" : "none logged";
                var largeCostStr = "none in period";
                if (largestCost != null)
                {
                    var sup = largestCost.SupplierName ?? "—";
                    largeCostStr = $"{sup} (£{largestCost.Amount:N2})";
                }
                var totalCostStr = $"£{totalCostPeriod:N2}";

                void InsightCell(IContainer cell, string label, string value)
                {
                    cell.Text(t => {
                        t.Span($"{label}: ").Bold().FontSize(9);
                        t.Span(value).FontSize(9);
                    });
                }
                col.Item().PaddingTop(2).Row(r => {
                    InsightCell(r.RelativeItem(), "Most project time", topProjStr);
                    InsightCell(r.RelativeItem().PaddingLeft(10), "Most dept support", topSuppStr);
                });
                col.Item().PaddingTop(2).Row(r => {
                    InsightCell(r.RelativeItem(), "Largest cost", largeCostStr);
                    InsightCell(r.RelativeItem().PaddingLeft(10), "Total cost in period", totalCostStr);
                });

                // ── Cost Summary ──────────────────────────────────────────────
                col.Item().PaddingTop(10).Text("Cost Summary").FontSize(13).Bold().FontColor(navy);
                col.Item().Table(table =>
                {
                    table.ColumnsDefinition(c => { c.RelativeColumn(3); c.RelativeColumn(2); c.RelativeColumn(2); c.RelativeColumn(2); });
                    table.Header(h => {
                        h.Cell().Background(navy).Padding(4).Text("Scope").FontColor("#ffffff").Bold().FontSize(9);
                        h.Cell().Background(navy).Padding(4).AlignRight().Text("Budget").FontColor("#ffffff").Bold().FontSize(9);
                        h.Cell().Background(navy).Padding(4).AlignRight().Text("Spent (total)").FontColor("#ffffff").Bold().FontSize(9);
                        h.Cell().Background(navy).Padding(4).AlignRight().Text("Spent (period)").FontColor("#ffffff").Bold().FontSize(9);
                    });
                    void CostRow(string scope, decimal budget, decimal spentAll, decimal spentPeriod, string bg)
                    {
                        table.Cell().Background(bg).Padding(4).Text(scope).FontSize(9);
                        table.Cell().Background(bg).Padding(4).AlignRight().Text($"£{budget:N2}").FontSize(9);
                        table.Cell().Background(bg).Padding(4).AlignRight().Text($"£{spentAll:N2}").FontSize(9);
                        table.Cell().Background(bg).Padding(4).AlignRight().Text($"£{spentPeriod:N2}").FontSize(9);
                    }
                    CostRow($"Projects with internal order ({ioProjects.Count})", ioBudget, ioSpentAll, ioSpentPeriod, "#ffffff");
                    CostRow($"All projects in scope ({scopeProjects.Count})", allBudget, allSpentAll, allSpentPeriod, "#f1f5f9");
                });

                // Hours by person (table) — shown before the project chart
                col.Item().PaddingTop(8).Text("Time by Person").FontSize(13).Bold().FontColor(navy);
                if (hoursByPerson.Any())
                {
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c => {
                            c.RelativeColumn(2.6f);  // Person
                            c.RelativeColumn(1.1f);  // Total
                            c.RelativeColumn(1.1f);  // Project
                            c.RelativeColumn(1.1f);  // Support
                            c.RelativeColumn(1.1f);  // Training
                            c.RelativeColumn(1.1f);  // Admin
                            c.RelativeColumn(1.1f);  // Reporting
                            c.RelativeColumn(1.1f);  // Other
                        });
                        table.Header(h => {
                            string[] heads = { "Person", "Total", "Project", "Support", "Training", "Admin", "Reporting", "Other" };
                            foreach (var (txt, i) in heads.Select((t, i) => (t, i)))
                            {
                                var cell = h.Cell().Background(navy).Padding(3);
                                if (i > 0) cell.AlignRight().Text(txt).FontColor("#ffffff").Bold().FontSize(8);
                                else       cell.Text(txt).FontColor("#ffffff").Bold().FontSize(8);
                            }
                        });
                        bool alt = false;
                        foreach (var p in hoursByPerson)
                        {
                            var bg = alt ? "#f1f5f9" : "#ffffff"; alt = !alt;
                            table.Cell().Background(bg).Padding(3).Text(p.Name).FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Total:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Proj:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Supp:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Train:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Admin:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Reporting:0.##}").FontSize(8);
                            table.Cell().Background(bg).Padding(3).AlignRight().Text($"{p.Other:0.##}").FontSize(8);
                        }
                    });
                }
                else col.Item().Text("No time booked in this period.").FontColor(grey).Italic();

                // Hours by project (pareto bar chart)
                col.Item().PaddingTop(8).Text("Time Spent by Project").FontSize(13).Bold().FontColor(navy);
                if (hoursByProject.Any())
                {
                    var maxHrs = hoursByProject.Max(x => x.InPeriod);
                    if (maxHrs <= 0) maxHrs = 1;
                    foreach (var (p, idx) in hoursByProject.Select((p, i) => (p, i)))
                    {
                        var barFrac = (float)(p.InPeriod / maxHrs);
                        col.Item().PaddingVertical(2).Row(r =>
                        {
                            r.ConstantItem(170).Text(p.Name).FontSize(9);
                            r.RelativeItem().Column(bc =>
                            {
                                bc.Item().Height(12).Row(br =>
                                {
                                    if (barFrac > 0.001f)
                                        br.RelativeItem(barFrac).Background(navy).Height(12);
                                    var rest = 1f - barFrac;
                                    if (rest > 0.001f)
                                        br.RelativeItem(rest).Background("#f1f5f9").Height(12);
                                });
                            });
                            r.ConstantItem(55).AlignRight().Text($"{p.InPeriod:0.##} h").FontSize(9).Bold();
                        });
                    }
                }
                else col.Item().Text("No project time booked in this period.").FontColor(grey).Italic();

                // Monthly updates narrative — each project with a lifetime spend footer
                if (updates.Any())
                {
                    // Order project groups by hours spent in the period (highest first).
                    var periodHoursLookup = hoursByProject.ToDictionary(x => x.ProjectId, x => x.InPeriod);
                    var orderedGroups = updates.GroupBy(u => u.ProjectId)
                        .OrderByDescending(g => periodHoursLookup.TryGetValue(g.Key, out var hrs) ? hrs : 0m)
                        .ThenBy(g => ProjName(g.Key));
                    foreach (var grp in orderedGroups)
                    {
                        var pMeta = projects.FirstOrDefault(p => p.ProjectId == grp.Key);
                        // Bigger, standout title: PD number + name (ProjName already includes the number)
                        col.Item().PaddingTop(8).Text(t => {
                            t.Span(ProjName(grp.Key)).Bold().FontSize(15).FontColor(teal);
                            if (pMeta != null && string.Equals(pMeta.Status, "On Hold", StringComparison.OrdinalIgnoreCase))
                                t.Span("   ⏸ ON HOLD").Bold().FontSize(10).FontColor("#c0392b");
                        });
                        // Lead engineer = assigned manager
                        if (pMeta?.ProjectManagerUserId != null)
                        {
                            var mgr = allUsers.FirstOrDefault(u => u.UserId == pMeta.ProjectManagerUserId.Value);
                            if (mgr != null)
                                col.Item().PaddingLeft(8).Text($"Lead engineer: {mgr.FullName}").FontSize(9).FontColor(navy).Bold();
                        }
                        var currentPhase = CurrentPhase(grp.Key);
                        if (currentPhase != null)
                            col.Item().PaddingLeft(8).Text(t => {
                                t.Span("Current phase: ").Bold().FontColor(navy).FontSize(9);
                                t.Span(currentPhase).FontSize(9);
                            });
                        if (pMeta != null && (!string.IsNullOrWhiteSpace(pMeta.LifecycleStage) || !string.IsNullOrWhiteSpace(pMeta.ProjectType)))
                        {
                            var bits = new List<string>();
                            if (!string.IsNullOrWhiteSpace(pMeta.LifecycleStage)) bits.Add($"Stage: {StageLabel(pMeta.LifecycleStage)}");
                            if (!string.IsNullOrWhiteSpace(pMeta.ProjectType))    bits.Add($"Type: {pMeta.ProjectType}");
                            col.Item().PaddingLeft(8).Text(string.Join("  ·  ", bits)).FontSize(8).FontColor(grey);
                        }
                        // This month's time by person (text line, no extra bars)
                        var monthPeople = monthHoursByProjectUser.TryGetValue(grp.Key, out var mp) ? mp : null;
                        if (monthPeople != null && monthPeople.Any())
                        {
                            var parts = monthPeople.OrderByDescending(kv => kv.Value)
                                .Select(kv => $"{userName(kv.Key)} {kv.Value:0.##}h");
                            col.Item().PaddingLeft(8).PaddingTop(1).Text(t => {
                                t.Span("This month: ").Bold().FontColor("#6a4c93").FontSize(9);
                                t.Span(string.Join("  ·  ", parts)).FontSize(9);
                            });
                        }
                        var multiMonth = grp.Select(x => x.MonthYear).Distinct().Count() > 1;
                        foreach (var u in grp.OrderBy(x => x.MonthYear))
                        {
                            // Month label only needed when a project has updates spanning
                            // several months; for a single-month report the title already says it.
                            if (multiMonth)
                                col.Item().PaddingLeft(8).PaddingTop(3).Text(MonthLabel(u.MonthYear)).Bold().FontSize(10);
                            if (!string.IsNullOrWhiteSpace(u.UpdateText))
                            {
                                col.Item().PaddingLeft(14).Text(t => {
                                    t.Span("Progress: ").Bold().FontColor(teal);
                                    t.Span(u.UpdateText);
                                });
                            }
                            if (!string.IsNullOrWhiteSpace(u.PlannedText))
                            {
                                col.Item().PaddingLeft(14).Text(t => {
                                    t.Span("Planned next: ").Bold().FontColor("#6a4c93");
                                    t.Span(u.PlannedText);
                                });
                            }
                        }
                        // Footer: mini progress bars — time vs budget and spend vs budget
                        var lifeHrs   = lifetimeHoursByProject.TryGetValue(grp.Key, out var h) ? h : 0;
                        var lifeCost  = lifetimeCostByProject.TryGetValue(grp.Key, out var cst) ? cst : 0;
                        var projObj   = projects.FirstOrDefault(p => p.ProjectId == grp.Key);
                        var budgetHrs = projObj?.BudgetHours ?? 0;
                        var budgetCst = projObj?.BudgetCost ?? 0;

                        void MiniBar(string label, decimal used, decimal budget, string valueText)
                        {
                            var pct = budget > 0 ? (double)(used / budget) : 0;
                            var barColour = pct > 1.0 ? "#c0392b" : pct >= 0.9 ? "#e67e22" : "#2a9d8f";
                            var fillFrac = (float)Math.Min(pct, 1.0);
                            col.Item().PaddingLeft(8).PaddingTop(3).Row(r =>
                            {
                                r.ConstantItem(70).Text(label).FontSize(8).FontColor(grey).Bold();
                                r.RelativeItem().Column(bc =>
                                {
                                    bc.Item().Height(9).Background("#eef2f6").Row(br =>
                                    {
                                        if (fillFrac > 0.001f) br.RelativeItem(fillFrac).Background(barColour).Height(9);
                                        var rest = 1f - fillFrac;
                                        if (rest > 0.001f) br.RelativeItem(rest).Background("#eef2f6").Height(9);
                                    });
                                });
                                r.ConstantItem(140).AlignRight().Text($"{valueText} ({pct*100:0}%)").FontSize(8).FontColor(grey);
                            });
                        }

                        if (budgetHrs > 0)
                            MiniBar("Time", lifeHrs, budgetHrs, $"{lifeHrs:0.##} / {budgetHrs:0.##} h");
                        else
                            col.Item().PaddingLeft(8).PaddingTop(3).Text($"Time: {lifeHrs:0.##} h spent (no budget set)").FontSize(8).FontColor(grey);

                        if (budgetCst > 0)
                            MiniBar("Spend", lifeCost, budgetCst, $"£{lifeCost:N0} / £{budgetCst:N0}");
                        else
                            col.Item().PaddingLeft(8).PaddingTop(3).Text($"Spend: £{lifeCost:N2} (no budget set)").FontSize(8).FontColor(grey);
                    }
                }
                else col.Item().Text("No monthly updates logged in this period.").FontColor(grey).Italic();
            });

            page.Footer().AlignCenter().Text(t => {
                t.Span("Process Development Department Platform — ").FontSize(8).FontColor(grey);
                t.CurrentPageNumber().FontSize(8).FontColor(grey);
                t.Span(" / ").FontSize(8).FontColor(grey);
                t.TotalPages().FontSize(8).FontColor(grey);
            });
        });
    }).GeneratePdf();

    var fileName = $"PD-Report-{dateFrom:yyyyMMdd}-{dateTo:yyyyMMdd}.pdf";
    return Results.File(pdfBytes, "application/pdf", fileName);
});

// ============================================================
// OVERTIME MANAGEMENT
// ============================================================

// Engineer: log a new overtime entry (goes Pending)
app.MapPost("/api/overtime/log", async (OvertimeLogRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? request.UserId;
    if (uid <= 0) return Results.BadRequest(new { success = false, message = "No user." });

    // Hours from start/end if provided, else the explicit hours value
    decimal hours = request.Hours;
    if (request.StartDateTime.HasValue && request.EndDateTime.HasValue)
    {
        var mins = (request.EndDateTime.Value - request.StartDateTime.Value).TotalMinutes;
        if (mins <= 0) return Results.BadRequest(new { success = false, message = "Finish must be after start." });
        hours = Math.Round((decimal)(mins / 60.0), 2);
    }
    if (hours <= 0) return Results.BadRequest(new { success = false, message = "Hours must be greater than zero." });
    if (string.IsNullOrWhiteSpace(request.Reason)) return Results.BadRequest(new { success = false, message = "A reason is required." });

    // Snapshot the person's rate at time of logging so historical Pay stays correct if rates change later
    var rate = await db.Users.Where(u => u.UserId == uid).Select(u => u.HourlyRate).FirstOrDefaultAsync();
    var now = DateTime.UtcNow;

    var entry = new OvertimeEntry
    {
        UserId = uid,
        WorkDate = (request.StartDateTime ?? request.WorkDate).Date,
        StartDateTime = request.StartDateTime,
        EndDateTime = request.EndDateTime,
        Hours = hours,
        TimeType = request.TimeType,
        AreaName = request.AreaName,
        ChargeCode = string.IsNullOrWhiteSpace(request.ChargeCode) ? null : request.ChargeCode.Trim(),
        ActivityName = request.ActivityName,
        ActivityCategory = request.ActivityCategory,
        Reason = request.Reason.Trim(),
        HourlyRate = rate,
        Pay = rate.HasValue ? decimal.Round(hours * rate.Value, 2) : (decimal?)null,
        Status = "Pending",
        CreatedByUserId = uid,
        CreatedAt = now,
        LastUpdatedByUserId = uid,
        LastUpdatedAt = now
    };
    db.OvertimeEntries.Add(entry);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, overtimeEntryId = entry.OvertimeEntryId, message = "Overtime submitted for approval." });
});

// Engineer: my overtime entries
app.MapGet("/api/overtime/mine", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? 0;
    var list = await db.OvertimeEntries.Where(o => o.UserId == uid)
        .OrderByDescending(o => o.WorkDate).ThenByDescending(o => o.OvertimeEntryId)
        .Select(o => new {
            o.OvertimeEntryId, o.WorkDate, o.Hours, o.Reason,
            o.TimeType, o.StartDateTime, o.EndDateTime,
            o.AreaName, o.ChargeCode, o.ActivityName, o.ActivityCategory,
            o.HourlyRate, o.Pay,
            o.Status, o.ApprovalType, o.Auth, o.RejectionReason, o.ApprovedAt
        }).ToListAsync();
    return Results.Ok(list);
});

// Engineer: my credit balance + ledger
app.MapGet("/api/overtime/my-balance", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? 0;
    var ledger = await db.CreditLedgerEntries.Where(c => c.UserId == uid)
        .OrderByDescending(c => c.CreatedAt)
        .Select(c => new { c.EntryType, c.Hours, c.Notes, c.CreatedAt })
        .ToListAsync();
    var balance = ledger.Sum(l => l.Hours);
    return Results.Ok(new { balance = decimal.Round(balance, 2), ledger });
});

// Manager: pending approvals queue
app.MapGet("/api/overtime/pending", async (AppDbContext db) =>
{
    var list = await db.OvertimeEntries.Where(o => o.Status == "Pending")
        .Join(db.Users, o => o.UserId, u => u.UserId, (o, u) => new {
            o.OvertimeEntryId, o.UserId, UserName = u.FullName, SalaryNo = u.SalaryNumber,
            o.WorkDate, o.Hours, o.Reason,
            o.TimeType, o.StartDateTime, o.EndDateTime,
            o.AreaName, o.ChargeCode, o.ActivityName, o.ActivityCategory,
            o.HourlyRate, o.Pay, o.CreatedAt
        })
        .OrderBy(o => o.WorkDate).ToListAsync();
    return Results.Ok(list);
});

// Manager: all overtime (filterable by from/to/status)
app.MapGet("/api/overtime/all", async (DateTime? from, DateTime? to, string? status, AppDbContext db) =>
{
    var q = db.OvertimeEntries.AsQueryable();
    if (from.HasValue) q = q.Where(o => o.WorkDate >= from.Value.Date);
    if (to.HasValue)   q = q.Where(o => o.WorkDate <= to.Value.Date);
    if (!string.IsNullOrWhiteSpace(status)) q = q.Where(o => o.Status == status);
    var list = await q
        .Join(db.Users, o => o.UserId, u => u.UserId, (o, u) => new {
            o.OvertimeEntryId, o.UserId, UserName = u.FullName, SalaryNo = u.SalaryNumber,
            o.WorkDate, o.Hours, o.Reason,
            o.TimeType, o.StartDateTime, o.EndDateTime,
            o.AreaName, o.ChargeCode, o.ActivityName, o.ActivityCategory,
            o.HourlyRate, o.Pay,
            o.Status, o.ApprovalType, o.Auth, o.RejectionReason, o.ApprovedAt, o.CreatedAt
        })
        .OrderByDescending(o => o.WorkDate).ThenByDescending(o => o.OvertimeEntryId)
        .ToListAsync();
    return Results.Ok(list);
});

// Manager: approve (as Paid or Credit) or reject
app.MapPost("/api/overtime/decide", async (OvertimeDecisionRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var approverId = GetCurrentUserId(userClaims) ?? 0;
    var entry = await db.OvertimeEntries.FirstOrDefaultAsync(o => o.OvertimeEntryId == request.OvertimeEntryId);
    if (entry == null) return Results.NotFound(new { success = false, message = "Overtime entry not found." });
    if (entry.Status != "Pending") return Results.BadRequest(new { success = false, message = "This entry has already been decided." });

    if (entry.UserId == approverId)
        return Results.Json(new { success = false, message = "You can't decide your own overtime. Ask another manager." }, statusCode: 403);
    var decision = (request.Decision ?? "").Trim().ToLowerInvariant();
    if (decision is not ("approve" or "reject"))
        return Results.BadRequest(new { success = false, message = "Choose approve or reject." });

    var approverName = await db.Users.Where(u => u.UserId == approverId).Select(u => u.FullName).FirstOrDefaultAsync();
    var nowUtc = DateTime.UtcNow;

    if (decision == "reject")
    {
        entry.Status = "Rejected";
        entry.RejectionReason = request.RejectionReason?.Trim();
        entry.ApprovedByUserId = approverId;
        entry.ApprovedAt = nowUtc;
        entry.Auth = approverName;
        entry.LastUpdatedByUserId = approverId;
        entry.LastUpdatedAt = nowUtc;
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = "Overtime rejected." });
    }

    // Approve. The TIME TYPE decides the ledger effect:
    //   Credit Hours               → add to the credit bank (Earned)
    //   Loss Hours                 → subtract from the credit bank (Taken)
    //   Pay Hours                  → to HR for payment (ApprovalType = Paid, no ledger)
    //   Cover Shift / eot / other  → recorded only, no ledger (matches the legacy spreadsheet)
    entry.Status = "Approved";
    entry.ApprovedByUserId = approverId;
    entry.ApprovedAt = nowUtc;
    entry.Auth = approverName;
    entry.LastUpdatedByUserId = approverId;
    entry.LastUpdatedAt = nowUtc;

    var tt = (entry.TimeType ?? "").Trim();
    if (tt == "Credit Hours")
    {
        entry.ApprovalType = "Credit";
        db.CreditLedgerEntries.Add(new CreditLedgerEntry
        {
            UserId = entry.UserId, EntryType = "Earned", Hours = entry.Hours,
            SourceOvertimeEntryId = entry.OvertimeEntryId,
            Notes = $"{tt} {entry.WorkDate:dd MMM yyyy}",
            CreatedByUserId = approverId, CreatedAt = DateTime.UtcNow
        });
    }
    else if (tt == "Loss Hours")
    {
        entry.ApprovalType = "Credit";
        db.CreditLedgerEntries.Add(new CreditLedgerEntry
        {
            UserId = entry.UserId, EntryType = "Taken", Hours = -Math.Abs(entry.Hours),
            SourceOvertimeEntryId = entry.OvertimeEntryId,
            Notes = $"Loss Hours {entry.WorkDate:dd MMM yyyy}",
            CreatedByUserId = approverId, CreatedAt = DateTime.UtcNow
        });
    }
    else if (tt == "Pay Hours")
    {
        entry.ApprovalType = "Paid";
    }
    else
    {
        entry.ApprovalType = "Recorded";
    }
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Overtime approved." });
});

// Manager: headline stats for a period (total hours, top person, cost, biggest area)
app.MapGet("/api/overtime/stats", async (DateTime? from, DateTime? to, AppDbContext db) =>
{
    var q = db.OvertimeEntries.Where(o => o.Status == "Approved");
    if (from.HasValue) q = q.Where(o => o.WorkDate >= from.Value.Date);
    if (to.HasValue)   q = q.Where(o => o.WorkDate <= to.Value.Date);
    var entries = await q.ToListAsync();
    var users = await db.Users.ToListAsync();
    var rateById = users.ToDictionary(u => u.UserId, u => u.HourlyRate ?? 0m);
    var nameById = users.ToDictionary(u => u.UserId, u => u.FullName);

    // "Worked" hours exclude Loss Hours — those are time taken back against
    // the credit bank, not overtime worked, so they must not inflate the totals.
    var worked = entries.Where(e => (e.TimeType ?? "").Trim() != "Loss Hours").ToList();

    var totalHours = worked.Sum(e => e.Hours);

    var topPerson = worked.GroupBy(e => e.UserId)
        .Select(g => new { UserId = g.Key, Hours = g.Sum(e => e.Hours) })
        .OrderByDescending(x => x.Hours).FirstOrDefault();

    // Cost = Pay Hours only, at the pay stored when it was logged (as the pay summary), else × the person's current rate
    var totalCost = worked.Where(e => (e.TimeType ?? "").Trim() == "Pay Hours")
        .Sum(e => e.Pay ?? decimal.Round(e.Hours * (rateById.TryGetValue(e.UserId, out var r) ? r : 0m), 2));

    var biggestArea = worked.Where(e => !string.IsNullOrWhiteSpace(e.AreaName))
        .GroupBy(e => e.AreaName!)
        .Select(g => new { Area = g.Key, Hours = g.Sum(e => e.Hours) })
        .OrderByDescending(x => x.Hours).FirstOrDefault();

    // Breakdown by time type — keep every type (incl. Loss Hours) for visibility
    var byType = entries.GroupBy(e => e.TimeType ?? "—")
        .Select(g => new { TimeType = g.Key, Hours = decimal.Round(g.Sum(e => e.Hours), 2) })
        .OrderByDescending(x => x.Hours).ToList();

    return Results.Ok(new {
        totalHours = decimal.Round(totalHours, 2),
        entryCount = worked.Count,
        topPerson = topPerson == null ? null : new { name = nameById.TryGetValue(topPerson.UserId, out var n) ? n : "—", hours = decimal.Round(topPerson.Hours, 2) },
        totalCost = decimal.Round(totalCost, 2),
        biggestArea = biggestArea == null ? null : new { area = biggestArea.Area, hours = decimal.Round(biggestArea.Hours, 2) },
        byType
    });
});

// Manager: team credit balances
app.MapGet("/api/overtime/balances", async (AppDbContext db) =>
{
    var ledger = await db.CreditLedgerEntries.ToListAsync();
    var byUser = ledger.GroupBy(l => l.UserId)
        .ToDictionary(g => g.Key, g => g.Sum(l => l.Hours));
    var users = await db.Users.Where(u => u.IsActive).ToListAsync();
    var rows = users.Where(u => byUser.ContainsKey(u.UserId))
        .Select(u => new { u.UserId, UserName = u.FullName, Balance = decimal.Round(byUser[u.UserId], 2) })
        .OrderByDescending(r => r.Balance).ToList();
    return Results.Ok(rows);
});

// Manager: manually adjust a person's credit (e.g. record time taken, or a correction)
app.MapPost("/api/overtime/adjust-credit", async (CreditAdjustRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var byId = GetCurrentUserId(userClaims) ?? 0;
    if (request.UserId <= 0 || request.Hours == 0)
        return Results.BadRequest(new { success = false, message = "User and non-zero hours required." });
    var type = (request.EntryType ?? "").Trim();
    if (type != "Taken" && type != "Adjustment")
        return Results.BadRequest(new { success = false, message = "Entry type must be Taken or Adjustment." });
    // Taken reduces the balance, so store as negative
    var hrs = type == "Taken" ? -Math.Abs(request.Hours) : request.Hours;
    db.CreditLedgerEntries.Add(new CreditLedgerEntry
    {
        UserId = request.UserId,
        EntryType = type,
        Hours = hrs,
        Notes = request.Notes?.Trim(),
        CreatedByUserId = byId,
        CreatedAt = DateTime.UtcNow
    });
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Credit adjusted." });
});

// Manager: export overtime as an Excel workbook (columns mirror the legacy spreadsheet)
app.MapGet("/api/overtime/report/excel", async (DateTime? from, DateTime? to, string? status, string? person, string? type, string? area, AppDbContext db) =>
{
    var rows = await OvertimeReporting.GetRowsAsync(db, from, to, status, null, person, type, area);

    using var wb = new ClosedXML.Excel.XLWorkbook();
    var ws = wb.Worksheets.Add("Overtime");

    string[] headers = {
        "Start Date","Start DateTime","End DateTime","Hours","Hourly Rate","Pay",
        "Time Type","Area","Charge Code","Activity","Activity Category","Notes",
        "Auth","Full Name","Salary No","Status","YearMonth"
    };
    for (int c = 0; c < headers.Length; c++)
    {
        var cell = ws.Cell(1, c + 1);
        cell.Value = headers[c];
        cell.Style.Font.Bold = true;
        cell.Style.Fill.BackgroundColor = ClosedXML.Excel.XLColor.FromHtml("#1e3a5f");
        cell.Style.Font.FontColor = ClosedXML.Excel.XLColor.White;
    }

    int r = 2;
    foreach (var o in rows)
    {
        ws.Cell(r, 1).Value = o.WorkDate;                 ws.Cell(r, 1).Style.DateFormat.Format = "dd/mm/yyyy";
        if (o.StartDateTime.HasValue) { ws.Cell(r, 2).Value = o.StartDateTime.Value; ws.Cell(r, 2).Style.DateFormat.Format = "dd/mm/yyyy hh:mm"; }
        if (o.EndDateTime.HasValue)   { ws.Cell(r, 3).Value = o.EndDateTime.Value;   ws.Cell(r, 3).Style.DateFormat.Format = "dd/mm/yyyy hh:mm"; }
        ws.Cell(r, 4).Value = o.Hours;
        if (o.HourlyRate.HasValue) ws.Cell(r, 5).Value = o.HourlyRate.Value;
        if (o.Pay.HasValue)        ws.Cell(r, 6).Value = o.Pay.Value;
        ws.Cell(r, 7).Value = o.TimeType ?? "";
        ws.Cell(r, 8).Value = o.AreaName ?? "";
        ws.Cell(r, 9).Value = o.ChargeCode ?? "";
        ws.Cell(r, 10).Value = o.ActivityName ?? "";
        ws.Cell(r, 11).Value = o.ActivityCategory ?? "";
        ws.Cell(r, 12).Value = o.Reason ?? "";
        ws.Cell(r, 13).Value = o.Auth ?? "";
        ws.Cell(r, 14).Value = o.FullName ?? "";
        ws.Cell(r, 15).Value = o.SalaryNo ?? "";
        ws.Cell(r, 16).Value = o.Status ?? "";
        ws.Cell(r, 17).Value = o.WorkDate.ToString("yyyy-MM");
        r++;
    }

    ws.Cell(1, 5).WorksheetColumn().Style.NumberFormat.Format = "0.00";
    ws.Cell(1, 6).WorksheetColumn().Style.NumberFormat.Format = "0.00";
    ws.Range(1, 1, 1, headers.Length).SetAutoFilter();
    ws.SheetView.FreezeRows(1);
    ws.Columns().AdjustToContents();

    using var ms = new MemoryStream();
    wb.SaveAs(ms);
    var fileName = $"Overtime_{from:yyyyMMdd}_{to:yyyyMMdd}.xlsx".Replace("00010101", "all");
    return Results.File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
});

// Manager: export overtime as a PDF report (summary + detail table)
app.MapGet("/api/overtime/report/pdf", async (DateTime? from, DateTime? to, string? status, string? person, string? type, string? area, AppDbContext db) =>
{
    var rows = await OvertimeReporting.GetRowsAsync(db, from, to, status, null, person, type, area);

    var navy = "#1e3a5f"; var teal = "#2a9d8f"; var grey = "#64748b";
    decimal totalHours = rows.Sum(o => o.Hours);
    decimal totalPay = rows.Where(o => o.Pay.HasValue).Sum(o => o.Pay!.Value);
    string periodLabel = (from.HasValue || to.HasValue)
        ? $"{(from.HasValue ? from.Value.ToString("dd MMM yyyy") : "start")} – {(to.HasValue ? to.Value.ToString("dd MMM yyyy") : "today")}"
        : "All dates";

    var pdfBytes = Document.Create(container =>
    {
        container.Page(page =>
        {
            page.Size(PageSizes.A4.Landscape());
            page.Margin(28);
            page.DefaultTextStyle(x => x.FontSize(8).FontColor("#1e293b"));

            page.Header().Column(col =>
            {
                col.Item().Text("Overtime Report").FontSize(16).Bold().FontColor(navy);
                col.Item().Text($"Period: {periodLabel}{(string.IsNullOrWhiteSpace(status) ? "" : $"  ·  Status: {status}")}").FontColor(grey).FontSize(9);
                col.Item().PaddingTop(2).Text($"{rows.Count} entries  ·  {totalHours:0.##} hours  ·  £{totalPay:#,##0.00} pay").FontColor(teal).Bold().FontSize(9);
            });

            page.Content().PaddingTop(8).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.ConstantColumn(52);  // date
                    c.RelativeColumn(1.4f); // name
                    c.ConstantColumn(30);  // hours
                    c.ConstantColumn(40);  // pay
                    c.RelativeColumn(1);   // time type
                    c.RelativeColumn(1);   // area
                    c.RelativeColumn(1.2f);// activity
                    c.RelativeColumn(1.6f);// notes
                    c.RelativeColumn(0.8f);// auth
                    c.ConstantColumn(46);  // status
                });

                void H(string t) => table.Cell().Background(navy).Padding(3).Text(t).FontColor("#ffffff").Bold().FontSize(7.5f);
                H("Date"); H("Name"); H("Hrs"); H("Pay £"); H("Type"); H("Area"); H("Activity"); H("Notes"); H("Auth"); H("Status");

                bool alt = false;
                foreach (var o in rows)
                {
                    var bg = alt ? "#f8fafc" : "#ffffff"; alt = !alt;
                    void C(string? t) => table.Cell().Background(bg).Padding(3).Text(t ?? "").FontSize(7.5f);
                    C(o.WorkDate.ToString("dd/MM/yy"));
                    C(o.FullName);
                    C(o.Hours.ToString("0.##"));
                    C(o.Pay.HasValue ? o.Pay.Value.ToString("0.00") : "");
                    C(o.TimeType);
                    C(o.AreaName);
                    C(o.ActivityName);
                    C(o.Reason);
                    C(o.Auth);
                    C(o.Status);
                }
            });

            page.Footer().AlignRight().Text(t => {
                t.Span("Generated ").FontSize(7).FontColor(grey);
                t.Span($"{DateTime.Now:dd MMM yyyy HH:mm}").FontSize(7).FontColor(grey);
                t.Span("   ·   Page ").FontSize(7).FontColor(grey);
                t.CurrentPageNumber().FontSize(7).FontColor(grey);
                t.Span(" / ").FontSize(7).FontColor(grey);
                t.TotalPages().FontSize(7).FontColor(grey);
            });
        });
    }).GeneratePdf();

    var fileName = $"Overtime_{from:yyyyMMdd}_{to:yyyyMMdd}.pdf".Replace("00010101", "all");
    return Results.File(pdfBytes, "application/pdf", fileName);
});

// Engineer: PDF of MY OWN overtime activity over a period (for the individual to print)
app.MapGet("/api/overtime/my-report/pdf", async (DateTime? from, DateTime? to, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims) ?? 0;
    if (uid <= 0) return Results.BadRequest(new { success = false, message = "No user." });

    var rows = await OvertimeReporting.GetRowsAsync(db, from, to, null, uid);
    var me = await db.Users.Where(u => u.UserId == uid).Select(u => new { u.FullName, u.SalaryNumber }).FirstOrDefaultAsync();

    var navy = "#1e3a5f"; var teal = "#2a9d8f"; var grey = "#64748b";
    decimal totalHours = rows.Sum(o => o.Hours);
    string periodLabel = (from.HasValue || to.HasValue)
        ? $"{(from.HasValue ? from.Value.ToString("dd MMM yyyy") : "start")} – {(to.HasValue ? to.Value.ToString("dd MMM yyyy") : "today")}"
        : "All dates";

    var pdfBytes = Document.Create(container =>
    {
        container.Page(page =>
        {
            page.Size(PageSizes.A4);
            page.Margin(32);
            page.DefaultTextStyle(x => x.FontSize(9).FontColor("#1e293b"));

            page.Header().Column(col =>
            {
                col.Item().Text("My Overtime Activity").FontSize(16).Bold().FontColor(navy);
                col.Item().Text($"{me?.FullName}{(string.IsNullOrWhiteSpace(me?.SalaryNumber) ? "" : $"  ·  #{me!.SalaryNumber}")}").FontColor(grey).FontSize(10);
                col.Item().Text($"Period: {periodLabel}").FontColor(grey).FontSize(9);
                col.Item().PaddingTop(2).Text($"{rows.Count} entries  ·  {totalHours:0.##} hours").FontColor(teal).Bold().FontSize(9);
            });

            page.Content().PaddingTop(8).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.ConstantColumn(58);   // date
                    c.ConstantColumn(34);   // hours
                    c.RelativeColumn(1);    // type
                    c.RelativeColumn(1);    // area
                    c.RelativeColumn(1.2f); // activity
                    c.RelativeColumn(1.8f); // notes
                    c.ConstantColumn(50);   // status
                });
                void H(string t) => table.Cell().Background(navy).Padding(3).Text(t).FontColor("#ffffff").Bold().FontSize(8);
                H("Date"); H("Hrs"); H("Type"); H("Area"); H("Activity"); H("Notes"); H("Status");
                bool alt = false;
                foreach (var o in rows)
                {
                    var bg = alt ? "#f8fafc" : "#ffffff"; alt = !alt;
                    void C(string? t) => table.Cell().Background(bg).Padding(3).Text(t ?? "").FontSize(8);
                    C(o.WorkDate.ToString("dd/MM/yy"));
                    C(o.Hours.ToString("0.##"));
                    C(o.TimeType);
                    C(o.AreaName);
                    C(o.ActivityName);
                    C(o.Reason);
                    C(o.Status);
                }
            });

            page.Footer().AlignRight().Text(t => {
                t.Span($"Generated {DateTime.Now:dd MMM yyyy HH:mm}   ·   Page ").FontSize(7).FontColor(grey);
                t.CurrentPageNumber().FontSize(7).FontColor(grey);
                t.Span(" / ").FontSize(7).FontColor(grey);
                t.TotalPages().FontSize(7).FontColor(grey);
            });
        });
    }).GeneratePdf();

    return Results.File(pdfBytes, "application/pdf", $"My_Overtime_{from:yyyyMMdd}_{to:yyyyMMdd}.pdf".Replace("00010101", "all"));
});

// Manager/HR: Pay Hours accrued per person + pay-hours splits by area and activity category
app.MapGet("/api/overtime/pay-summary", async (DateTime? from, DateTime? to, AppDbContext db) =>
{
    var q = db.OvertimeEntries.Where(o => o.Status == "Approved" && o.TimeType == "Pay Hours");
    if (from.HasValue) q = q.Where(o => o.WorkDate >= from.Value.Date);
    if (to.HasValue)   q = q.Where(o => o.WorkDate <= to.Value.Date);
    var entries = await q.ToListAsync();

    var users = await db.Users.ToListAsync();
    var rateById = users.ToDictionary(u => u.UserId, u => u.HourlyRate ?? 0m);
    var nameById = users.ToDictionary(u => u.UserId, u => u.FullName);
    var salaryById = users.ToDictionary(u => u.UserId, u => u.SalaryNumber);

    // Pay for a row: use the stored snapshot, else fall back to hours × current rate
    decimal PayOf(OvertimeEntry e) => e.Pay ?? decimal.Round(e.Hours * (rateById.TryGetValue(e.UserId, out var r) ? r : 0m), 2);

    var byPerson = entries.GroupBy(e => e.UserId)
        .Select(g => new {
            userId = g.Key,
            name = nameById.TryGetValue(g.Key, out var n) ? n : "—",
            salaryNo = salaryById.TryGetValue(g.Key, out var s) ? s : null,
            hours = decimal.Round(g.Sum(e => e.Hours), 2),
            pay = decimal.Round(g.Sum(PayOf), 2)
        })
        .OrderByDescending(x => x.pay).ToList();

    var byArea = entries.Where(e => !string.IsNullOrWhiteSpace(e.AreaName))
        .GroupBy(e => e.AreaName!)
        .Select(g => new { label = g.Key, pay = decimal.Round(g.Sum(PayOf), 2) })
        .OrderByDescending(x => x.pay).ToList();

    var byCategory = entries.Where(e => !string.IsNullOrWhiteSpace(e.ActivityCategory))
        .GroupBy(e => e.ActivityCategory!)
        .Select(g => new { label = g.Key, pay = decimal.Round(g.Sum(PayOf), 2) })
        .OrderByDescending(x => x.pay).ToList();

    return Results.Ok(new {
        totalPay = decimal.Round(byPerson.Sum(x => x.pay), 2),
        totalHours = decimal.Round(byPerson.Sum(x => x.hours), 2),
        byPerson, byArea, byCategory
    });
});

// Manager/HR: Pay Hours summary as an Excel workbook (per-person, by-area, by-category sheets)
app.MapGet("/api/overtime/pay-summary/excel", async (DateTime? from, DateTime? to, AppDbContext db) =>
{
    var q = db.OvertimeEntries.Where(o => o.Status == "Approved" && o.TimeType == "Pay Hours");
    if (from.HasValue) q = q.Where(o => o.WorkDate >= from.Value.Date);
    if (to.HasValue)   q = q.Where(o => o.WorkDate <= to.Value.Date);
    var entries = await q.ToListAsync();

    var users = await db.Users.ToListAsync();
    var rateById = users.ToDictionary(u => u.UserId, u => u.HourlyRate ?? 0m);
    var nameById = users.ToDictionary(u => u.UserId, u => u.FullName);
    var salaryById = users.ToDictionary(u => u.UserId, u => u.SalaryNumber);
    decimal PayOf(OvertimeEntry e) => e.Pay ?? decimal.Round(e.Hours * (rateById.TryGetValue(e.UserId, out var r) ? r : 0m), 2);

    using var wb = new ClosedXML.Excel.XLWorkbook();
    var navy = ClosedXML.Excel.XLColor.FromHtml("#1e3a5f");

    void HeaderRow(ClosedXML.Excel.IXLWorksheet ws, params string[] headers)
    {
        for (int c = 0; c < headers.Length; c++)
        {
            var cell = ws.Cell(1, c + 1);
            cell.Value = headers[c];
            cell.Style.Font.Bold = true;
            cell.Style.Fill.BackgroundColor = navy;
            cell.Style.Font.FontColor = ClosedXML.Excel.XLColor.White;
        }
    }

    // Sheet 1: per person
    var wsP = wb.Worksheets.Add("Pay Hours by Person");
    HeaderRow(wsP, "Name", "Salary No", "Pay Hours", "Pay £");
    int r1 = 2;
    foreach (var g in entries.GroupBy(e => e.UserId).OrderByDescending(g => g.Sum(PayOf)))
    {
        wsP.Cell(r1, 1).Value = nameById.TryGetValue(g.Key, out var n) ? n : "—";
        wsP.Cell(r1, 2).Value = salaryById.TryGetValue(g.Key, out var s) ? (s ?? "") : "";
        wsP.Cell(r1, 3).Value = decimal.Round(g.Sum(e => e.Hours), 2);
        wsP.Cell(r1, 4).Value = decimal.Round(g.Sum(PayOf), 2);
        r1++;
    }
    if (r1 > 2)
    {
        wsP.Cell(r1, 1).Value = "Total"; wsP.Cell(r1, 1).Style.Font.Bold = true;
        wsP.Cell(r1, 3).FormulaA1 = $"SUM(C2:C{r1 - 1})";
        wsP.Cell(r1, 4).FormulaA1 = $"SUM(D2:D{r1 - 1})";
        wsP.Row(r1).Style.Font.Bold = true;
    }
    wsP.Column(3).Style.NumberFormat.Format = "0.00";
    wsP.Column(4).Style.NumberFormat.Format = "#,##0.00";

    // Sheet 2: by area
    var wsA = wb.Worksheets.Add("Pay by Area");
    HeaderRow(wsA, "Area", "Pay £");
    int r2 = 2;
    foreach (var g in entries.Where(e => !string.IsNullOrWhiteSpace(e.AreaName)).GroupBy(e => e.AreaName!).OrderByDescending(g => g.Sum(PayOf)))
    { wsA.Cell(r2, 1).Value = g.Key; wsA.Cell(r2, 2).Value = decimal.Round(g.Sum(PayOf), 2); r2++; }
    wsA.Column(2).Style.NumberFormat.Format = "#,##0.00";

    // Sheet 3: by activity category
    var wsC = wb.Worksheets.Add("Pay by Category");
    HeaderRow(wsC, "Activity Category", "Pay £");
    int r3 = 2;
    foreach (var g in entries.Where(e => !string.IsNullOrWhiteSpace(e.ActivityCategory)).GroupBy(e => e.ActivityCategory!).OrderByDescending(g => g.Sum(PayOf)))
    { wsC.Cell(r3, 1).Value = g.Key; wsC.Cell(r3, 2).Value = decimal.Round(g.Sum(PayOf), 2); r3++; }
    wsC.Column(2).Style.NumberFormat.Format = "#,##0.00";

    foreach (var ws in wb.Worksheets) { ws.Range(1, 1, 1, ws.LastColumnUsed()?.ColumnNumber() ?? 1).SetAutoFilter(); ws.Columns().AdjustToContents(); }

    using var ms = new MemoryStream();
    wb.SaveAs(ms);
    var fileName = $"Overtime_PayHours_{from:yyyyMMdd}_{to:yyyyMMdd}.xlsx".Replace("00010101", "all");
    return Results.File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
});

// ============================================================
// TEAM OVERVIEW (swimlane: who is on which project, week by week)
// ============================================================

// Everything the Team overview page needs in one call: lanes (people), bars (projects on their
// own Start/TargetEnd dates, plus their phases), hours logged per person × project × week, and
// booked holidays. Dates are "yyyy-MM-dd"; ends are inclusive (same as the DB).
app.MapGet("/api/team-overview", async (DateTime? from, DateTime? to, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var today    = DateTime.Today;
    var monday   = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
    var dateFrom = (from ?? monday.AddDays(-7 * 26)).Date;   // default: 6 months back…
    var dateTo   = (to   ?? monday.AddDays(7 * 52)).Date;    // …to a year ahead (page opens on -6/+12 weeks)
    if (dateTo < dateFrom)
        return Results.BadRequest(new { success = false, message = "'to' must be on or after 'from'." });
    return Results.Ok(await BuildTeamOverview(db, userClaims, dateFrom, dateTo));
});

// Weekly budget hours and capacity for the swimlane: each person's planned project hours spread
// over the weeks left (less what's booked), plus their other planned work and meetings, against
// the hours they have. weeks: person × week rows with demand; budgets: person × project.
app.MapGet("/api/team-overview/capacity", async (DateTime? from, int? weeks, AppDbContext db, IConfiguration config) =>
{
    var today  = DateTime.Today;
    var monday = BudgetRules.Monday(from ?? today);
    var count  = Math.Clamp(weeks ?? 26, 1, 80);
    var lines  = await BudgetOps.Lines(db, today, null, config);
    var people = (await PdTeamUserIds(db)).Concat(lines.Select(l => l.UserId)).Distinct().ToList();
    var rows   = await BudgetOps.Capacity(db, config, people, monday, count, today);
    var thisMonday = BudgetRules.Monday(today);
    var maxWeekly  = BudgetOps.MaxWeeklyHours(config);
    return Results.Ok(new
    {
        today = Ymd(today),
        maxWeeklyHours = maxWeekly,
        weeks = rows,
        budgets = lines.Select(l => new
        {
            personId = l.UserId, projectId = l.ProjectId, phaseId = l.PotPhaseId, phaseName = l.PotName, budget = l.Plan.Budget, booked = l.Plan.Booked,
            remaining = l.Plan.Remaining, overrun = l.Plan.Overrun, thisWeek = l.Plan.ThisWeek, thisWeekLeft = l.Plan.ThisWeekLeft,
            weeksLeft = l.Plan.WeeksLeft, pastEnd = l.Plan.PastEnd,
            estimateAsOf = l.EstimateAsOf.HasValue ? Ymd(l.EstimateAsOf.Value) : null,
            perWeekAfter = l.Plan.Weekly.Where(w => w.Key > thisMonday).Select(w => w.Value).FirstOrDefault(),
            weekly = l.Plan.Weekly.ToDictionary(w => Ymd(w.Key), w => w.Value)
        }),
        risks = BudgetOps.Risks(lines, rows, maxWeekly, today)
    });
}).RequireAuthorization();

// Estimate to complete: per person on a project, the hours they still need from today. Replaces
// planned hours less booked in the weekly spread and the weekly tasks (BudgetOps.Lines).
app.MapGet("/api/projects/{projectId:int}/estimate", async (int projectId, ClaimsPrincipal userClaims, AppDbContext db, IConfiguration config) =>
{
    var project = await db.Projects.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId);
    if (project == null) return Results.NotFound(new { success = false, message = "Project not found." });
    return Results.Ok(await BudgetOps.EstimateView(db, config, project, CanEditProject(userClaims, project) && IsProjectOpen(project), DateTime.Today));
}).RequireAuthorization();

// Save estimates: people = [{ userId, hours }] (hours null = clear it, back to planned hours less
// booked). Only changed ones are saved, as new rows dated today.
app.MapPost("/api/projects/{projectId:int}/estimate", async (int projectId, SaveEstimateRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db, IConfiguration config) =>
{
    var uid = GetCurrentUserId(userClaims);
    if (uid == null) return Results.Json(new { success = false, message = "Sign in to set an estimate." }, statusCode: 401);
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == projectId);
    if (project == null) return Results.NotFound(new { success = false, message = "Project not found." });
    if (!CanEditProject(userClaims, project))
        return Results.Json(new { success = false, message = "Only managers, admins or this project's manager can set its estimate." }, statusCode: 403);
    if (!IsProjectOpen(project))
        return Results.BadRequest(new { success = false, message = "This project is closed." });
    var notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();
    if (notes?.Length > 500) return Results.BadRequest(new { success = false, message = "Keep the note under 500 characters." });

    var wanted = (request.People ?? new List<EstimateHours>()).GroupBy(p => p.UserId).Select(g => g.Last()).ToList();
    if (wanted.Any(p => p.Hours < 0 || p.Hours > 99999))
        return Results.BadRequest(new { success = false, message = "Hours must be between 0 and 99,999." });
    var ids = wanted.Select(p => p.UserId).ToList();
    if (await db.Users.CountAsync(u => ids.Contains(u.UserId)) != ids.Count)
        return Results.BadRequest(new { success = false, message = "One of the people wasn't found." });

    // Forecast finish: when the work is now expected to end, past the target end date (kept as the plan)
    var forecast = request.SetForecast ? request.ForecastEnd?.Date : project.ForecastEndDate?.Date;
    if (request.SetForecast && forecast != null)
    {
        if (project.TargetEndDate == null)
            return Results.BadRequest(new { success = false, message = "Give the project an end date first." });
        if (forecast <= project.TargetEndDate.Value.Date)
            return Results.BadRequest(new { success = false, message = $"The forecast finish must be after the target end date ({project.TargetEndDate.Value:d MMM yyyy}). To finish earlier, change the end date." });
        if (forecast < DateTime.Today)
            return Results.BadRequest(new { success = false, message = "The forecast finish can't be in the past." });
        if (forecast > DateTime.Today.AddYears(3))
            return Results.BadRequest(new { success = false, message = "Choose a forecast finish within three years." });
    }
    var forecastChanged = request.SetForecast && project.ForecastEndDate?.Date != forecast;
    var oldForecast = project.ForecastEndDate;
    if (forecastChanged) project.ForecastEndDate = forecast;

    var current = (await db.ProjectEstimates.Where(e => e.ProjectId == projectId && ids.Contains(e.UserId)).ToListAsync())
        .GroupBy(e => e.UserId).ToDictionary(g => g.Key, g => g.OrderByDescending(e => e.SetAt).ThenByDescending(e => e.ProjectEstimateId).First().HoursToComplete);
    var changed = new List<int>();
    foreach (var p in wanted)
    {
        var hours = p.Hours.HasValue ? Math.Round(p.Hours.Value, 2) : (decimal?)null;
        if (current.GetValueOrDefault(p.UserId) == hours) continue;
        db.ProjectEstimates.Add(new ProjectEstimate
        {
            ProjectId = projectId, UserId = p.UserId, HoursToComplete = hours, AsOfDate = DateTime.Today,
            Notes = notes, SetByUserId = uid, SetAt = DateTime.UtcNow
        });
        changed.Add(p.UserId);
    }
    await db.SaveChangesAsync();
    if (changed.Count > 0)
    {
        await TryAudit(db, app.Logger, userClaims, http, "SetEstimate", "Project", projectId.ToString(), null,
            new { People = wanted.Where(p => changed.Contains(p.UserId)).Select(p => new { p.UserId, p.Hours }), Notes = notes });
        BudgetSyncQueue.PeopleChanged(changed);
    }
    if (forecastChanged)
    {
        await TryAudit(db, app.Logger, userClaims, http, "SetForecastEnd", "Project", projectId.ToString(),
            new { ForecastEndDate = oldForecast }, new { ForecastEndDate = forecast });
        await BudgetSyncQueue.ProjectChanged(db, projectId);   // re-spread everyone's estimate over the new weeks
    }
    var saved = new List<string>();
    if (changed.Count > 0) saved.Add($"estimate for {changed.Count} {(changed.Count == 1 ? "person" : "people")}");
    if (forecastChanged) saved.Add(forecast == null ? "forecast finish cleared" : $"forecast finish {forecast:d MMM yyyy}");
    return Results.Ok(new
    {
        success = true,
        message = saved.Count == 0 ? "Nothing changed." : $"Saved {string.Join(" and ", saved)}.",
        view = await BudgetOps.EstimateView(db, config, project, true, DateTime.Today)
    });
}).RequireAuthorization();

// The swimlane as a PDF (A4 landscape) for a date range and a set of people: one lane per person,
// one row per project (or per phase), weekly hour strips, amber blocks, holidays and today.
// people = comma-separated user ids (empty = everyone); phases=false draws whole-project bars.
// complete / onHold: false leaves those projects out, as when they're switched off on the page
app.MapGet("/api/team-overview/report/pdf", async (DateTime? from, DateTime? to, string? people, bool? phases, bool? complete, bool? onHold, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (from == null || to == null)
        return Results.BadRequest(new { success = false, message = "Choose a from and a to date." });
    var dateFrom = from.Value.Date;
    var dateTo   = to.Value.Date;
    if (dateTo < dateFrom)
        return Results.BadRequest(new { success = false, message = "The to date must be on or after the from date." });
    if ((dateTo - dateFrom).TotalDays > 731)
        return Results.BadRequest(new { success = false, message = "Choose a range of two years or less." });

    var data = await BuildTeamOverview(db, userClaims, dateFrom, dateTo);
    if (complete == false || onHold == false)
        data = data with { Projects = data.Projects.Where(p =>
            !(complete == false && p.Status == "Complete") && !(onHold == false && p.Status == "On Hold")).ToList() };
    var pick = ParseUserIds(people);
    var pdf  = TeamOverviewPdf.Render(data, pick.Count > 0 ? pick : null, phases ?? true, dateFrom, dateTo);
    return Results.File(pdf, "application/pdf", $"Team_Overview_{dateFrom:yyyyMMdd}_{dateTo:yyyyMMdd}.pdf");
});

// Move a project's start/end dates (drag on the Team overview). Managers/admins can move any
// project; a project's own manager can move theirs. Undo is just a second call with the old dates.
app.MapPost("/api/projects/update-dates", async (UpdateProjectDatesRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db) =>
{
    var uid = GetCurrentUserId(userClaims);
    if (uid == null)
        return Results.Json(new { success = false, message = "Sign in to change project dates." }, statusCode: 401);

    if (request.StartDate == null || request.TargetEndDate == null)
        return Results.BadRequest(new { success = false, message = "Start and end dates are both required." });
    var start = request.StartDate.Value.Date;
    var end   = request.TargetEndDate.Value.Date;
    if (end < start)
        return Results.BadRequest(new { success = false, message = "The end date must be on or after the start date." });

    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == request.ProjectId);
    if (project == null)
        return Results.NotFound(new { success = false, message = "Project not found." });

    if (!IsLeadOrAdmin(userClaims) && project.ProjectManagerUserId != uid)
        return Results.Json(new { success = false, message = "Only managers, admins or this project's manager can change its dates." }, statusCode: 403);

    if (await db.ProjectPhases.AnyAsync(ph => ph.ProjectId == project.ProjectId))
        return Results.BadRequest(new { success = false, message = "This project's dates are set by its phases. Move the phases instead." });

    var oldStart = project.StartDate;
    var oldEnd   = project.TargetEndDate;
    project.StartDate     = start;
    project.TargetEndDate = end;
    project.StartFY       = DeriveFY(start);
    project.EndFY         = DeriveFY(end);
    await db.SaveChangesAsync();
    await BudgetSyncQueue.ProjectChanged(db, project.ProjectId);   // re-spread its people's weekly hours

    // Best effort: a failed audit write must not undo the date change
    try
    {
        db.AuditLog.Add(new AuditLog
        {
            UserId     = uid,
            UserName   = userClaims.FindFirstValue("fullName") ?? userClaims.Identity?.Name,
            Action     = "UpdateDates",
            EntityType = "Project",
            EntityId   = project.ProjectId.ToString(),
            OldValues  = System.Text.Json.JsonSerializer.Serialize(new { StartDate = oldStart.HasValue ? Ymd(oldStart.Value) : null, TargetEndDate = oldEnd.HasValue ? Ymd(oldEnd.Value) : null }),
            NewValues  = System.Text.Json.JsonSerializer.Serialize(new { StartDate = Ymd(start), TargetEndDate = Ymd(end) }),
            IpAddress  = http.Connection.RemoteIpAddress?.ToString(),
            CreatedAt  = DateTime.UtcNow
        });
        await db.SaveChangesAsync();
    }
    catch (Exception ex)
    {
        db.ChangeTracker.Clear();
        app.Logger.LogWarning(ex, "Audit log write failed for project {ProjectId} date change", project.ProjectId);
    }

    // Hours already booked (by anyone) that now fall outside the project's dates
    var nonProjectTypes = new[] { "Admin", "Training", "DepartmentSupport" };
    var loggedOutside = await db.TimesheetEntries
        .Where(e => e.ProjectId == project.ProjectId && !nonProjectTypes.Contains(e.WorkType)
                 && (e.EntryDate < start || e.EntryDate >= end.AddDays(1)))
        .SumAsync(e => (decimal?)e.Hours) ?? 0m;

    return Results.Ok(new
    {
        success = true,
        message = "Project dates updated.",
        project = new
        {
            id    = project.ProjectId,
            code  = project.ProjectNumber ?? project.ProjectCode ?? $"#{project.ProjectId}",
            name  = project.ProjectName,
            start = Ymd(start),
            end   = Ymd(end),
            project.StartFY,
            project.EndFY
        },
        loggedOutsideHours = decimal.Round(loggedOutside, 2)
    });
});

// ============================================================
// PROJECT PHASES (stages with their own dates and people)
// ============================================================
// While a project has phases its Start/TargetEnd dates are derived from them (earliest start,
// latest end). Phase membership says WHEN someone is on the project; ProjectAllocations still
// say HOW MUCH. Writes are for managers/admins or the project's own manager.

app.MapGet("/api/projects/{projectId:int}/phases", async (int projectId, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == projectId);
    if (project == null) return Results.NotFound(new { success = false, message = "Project not found." });
    return Results.Ok(await PhaseView(db, project, userClaims));
});

// Add (ProjectPhaseId = 0) or edit a phase: name, dates, notes and its members
app.MapPost("/api/projects/phases/save", async (SavePhaseRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db) =>
{
    var (project, error) = await PhaseWriteGuard(db, userClaims, request.ProjectId);
    if (error != null) return error;

    var name = request.PhaseName?.Trim() ?? "";
    if (name.Length == 0)   return Results.BadRequest(new { success = false, message = "Give the phase a name." });
    if (name.Length > 100)  return Results.BadRequest(new { success = false, message = "Keep the phase name under 100 characters." });
    if (request.StartDate == null || request.EndDate == null)
        return Results.BadRequest(new { success = false, message = "Start and end dates are both required." });
    var start = request.StartDate.Value.Date;
    var end   = request.EndDate.Value.Date;
    if (end < start) return Results.BadRequest(new { success = false, message = "The end date must be on or after the start date." });
    var notes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();
    if (notes?.Length > 500) return Results.BadRequest(new { success = false, message = "Keep notes under 500 characters." });

    var memberIds = (request.MemberIds ?? new List<int>()).Distinct().ToList();
    var activeMemberIds = await db.Users.Where(u => u.IsActive && memberIds.Contains(u.UserId)).Select(u => u.UserId).ToListAsync();
    if (activeMemberIds.Count != memberIds.Count)
        return Results.BadRequest(new { success = false, message = "One of the chosen people isn't an active user." });
    // Hours per member on this phase (their own budget, e.g. for an overrun phase); blank or 0 = none
    // and their own dates inside the phase (blank = the whole phase)
    var hoursFor = new Dictionary<int, decimal>();
    var datesFor = new Dictionary<int, (DateTime Start, DateTime End)>();
    foreach (var mh in request.MemberHours ?? new List<PhaseMemberHours>())
    {
        if (!memberIds.Contains(mh.UserId)) continue;
        if (mh.Hours < 0 || mh.Hours > 9999)
            return Results.BadRequest(new { success = false, message = "Phase hours must be between 0 and 9,999." });
        if (mh.Hours > 0) hoursFor[mh.UserId] = Math.Round(mh.Hours.Value, 2);
        if (mh.Start == null && mh.End == null) continue;
        var ms = (mh.Start ?? start).Date;
        var me = (mh.End ?? end).Date;
        if (ms < start || me > end || me < ms)
            return Results.BadRequest(new { success = false, message = "A person's dates must be inside the phase's dates, with the end on or after the start." });
        if (ms != start || me != end) datesFor[mh.UserId] = (ms, me);
    }

    var uid = GetCurrentUserId(userClaims);
    ProjectPhase? phase;
    object? oldValues = null;
    await using var tx = await db.Database.BeginTransactionAsync();
    if (request.ProjectPhaseId > 0)
    {
        phase = await db.ProjectPhases.FirstOrDefaultAsync(ph => ph.ProjectPhaseId == request.ProjectPhaseId && ph.ProjectId == project!.ProjectId);
        if (phase == null) return Results.NotFound(new { success = false, message = "Phase not found." });
        var oldMembers = await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == phase.ProjectPhaseId).Select(m => new { m.UserId, m.PlannedHours, m.StartDate, m.EndDate }).ToListAsync();
        oldValues = new { phase.PhaseName, StartDate = Ymd(phase.StartDate), EndDate = Ymd(phase.EndDate), phase.Notes, Members = oldMembers };
        phase.PhaseName = name; phase.StartDate = start; phase.EndDate = end; phase.Notes = notes;
        phase.UpdatedByUserId = uid; phase.UpdatedAt = DateTime.UtcNow;
    }
    else
    {
        var maxOrder = await db.ProjectPhases.Where(ph => ph.ProjectId == project!.ProjectId).MaxAsync(ph => (int?)ph.SortOrder) ?? -1;
        phase = new ProjectPhase
        {
            ProjectId = project!.ProjectId, PhaseName = name, StartDate = start, EndDate = end, Notes = notes,
            SortOrder = maxOrder + 1, CreatedByUserId = uid, CreatedAt = DateTime.UtcNow
        };
        db.ProjectPhases.Add(phase);
    }
    await db.SaveChangesAsync();

    // Replace the member list
    db.ProjectPhaseMembers.RemoveRange(await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == phase.ProjectPhaseId).ToListAsync());
    foreach (var id in memberIds) db.ProjectPhaseMembers.Add(new ProjectPhaseMember
    {
        ProjectPhaseId = phase.ProjectPhaseId, UserId = id, PlannedHours = hoursFor.TryGetValue(id, out var h) ? h : null,
        StartDate = datesFor.TryGetValue(id, out var d) ? d.Start : null, EndDate = datesFor.TryGetValue(id, out var d2) ? d2.End : null
    });

    // Phase members should be on the project: add anyone missing with 0 planned hours
    var allocated = await db.ProjectAllocations.Where(a => a.ProjectId == project.ProjectId).Select(a => a.UserId).ToListAsync();
    var addedToTeam = memberIds.Where(id => !allocated.Contains(id)).ToList();
    foreach (var id in addedToTeam)
        db.ProjectAllocations.Add(new ProjectAllocation { ProjectId = project.ProjectId, UserId = id, AllocatedHours = 0, CreatedAt = DateTime.UtcNow });

    await db.SaveChangesAsync();
    await DeriveProjectDatesFromPhases(db, project);
    await db.SaveChangesAsync();
    await tx.CommitAsync();
    await BudgetSyncQueue.ProjectChanged(db, project!.ProjectId);   // re-spread its people's weekly hours

    await TryAudit(db, app.Logger, userClaims, http, request.ProjectPhaseId > 0 ? "UpdatePhase" : "AddPhase", "ProjectPhase",
        phase.ProjectPhaseId.ToString(), oldValues,
        new { ProjectId = project.ProjectId, phase.PhaseName, StartDate = Ymd(start), EndDate = Ymd(end), phase.Notes, Members = memberIds, Hours = hoursFor, Dates = datesFor.ToDictionary(x => x.Key, x => $"{Ymd(x.Value.Start)} to {Ymd(x.Value.End)}"), AddedToTeam = addedToTeam });

    var addedNames = await db.Users.Where(u => addedToTeam.Contains(u.UserId)).Select(u => u.FullName).ToListAsync();
    return Results.Ok(new
    {
        success = true,
        message = request.ProjectPhaseId > 0 ? "Phase updated." : "Phase added.",
        phaseId = phase.ProjectPhaseId,
        addedToTeam = addedNames,
        view = await PhaseView(db, project, userClaims)
    });
});

// Change one phase's dates (Team Overview drag). Also returns the hours its members have logged
// on the project in weeks none of their phases now cover, for the confirm prompt.
app.MapPost("/api/projects/phases/update-dates", async (UpdatePhaseDatesRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db) =>
{
    var phase = await db.ProjectPhases.FirstOrDefaultAsync(ph => ph.ProjectPhaseId == request.ProjectPhaseId);
    if (phase == null) return Results.NotFound(new { success = false, message = "Phase not found." });
    var (project, error) = await PhaseWriteGuard(db, userClaims, phase.ProjectId);
    if (error != null) return error;

    if (request.StartDate == null || request.EndDate == null)
        return Results.BadRequest(new { success = false, message = "Start and end dates are both required." });
    var start = request.StartDate.Value.Date;
    var end   = request.EndDate.Value.Date;
    if (end < start) return Results.BadRequest(new { success = false, message = "The end date must be on or after the start date." });

    var oldValues = new { StartDate = Ymd(phase.StartDate), EndDate = Ymd(phase.EndDate) };
    await using var tx = await db.Database.BeginTransactionAsync();
    var shiftBy = (start - phase.StartDate.Date).Days;
    phase.StartDate = start; phase.EndDate = end;
    MoveMemberDates(await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == phase.ProjectPhaseId).ToListAsync(), shiftBy, start, end);
    phase.UpdatedByUserId = GetCurrentUserId(userClaims); phase.UpdatedAt = DateTime.UtcNow;
    await db.SaveChangesAsync();
    await DeriveProjectDatesFromPhases(db, project!);
    await db.SaveChangesAsync();
    await tx.CommitAsync();
    await BudgetSyncQueue.ProjectChanged(db, project!.ProjectId);   // re-spread its people's weekly hours

    await TryAudit(db, app.Logger, userClaims, http, "UpdatePhaseDates", "ProjectPhase", phase.ProjectPhaseId.ToString(),
        oldValues, new { StartDate = Ymd(start), EndDate = Ymd(end) });

    var memberIds = await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == phase.ProjectPhaseId).Select(m => m.UserId).ToListAsync();
    return Results.Ok(new
    {
        success = true,
        message = "Phase dates updated.",
        view = await PhaseView(db, project!, userClaims),
        loggedOutsideHours = await HoursOffPhase(db, project!.ProjectId, memberIds)
    });
});

// Move every phase of a project by the same number of days (whole-project shift on the swimlane)
app.MapPost("/api/projects/phases/shift", async (ShiftPhasesRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db) =>
{
    var (project, error) = await PhaseWriteGuard(db, userClaims, request.ProjectId);
    if (error != null) return error;
    if (request.Days == 0 || Math.Abs(request.Days) > 3650)
        return Results.BadRequest(new { success = false, message = "Shift by between 1 day and 10 years." });

    var phases = await db.ProjectPhases.Where(ph => ph.ProjectId == project!.ProjectId).ToListAsync();
    if (phases.Count == 0) return Results.BadRequest(new { success = false, message = "This project has no phases to move." });

    var uid = GetCurrentUserId(userClaims);
    await using var tx = await db.Database.BeginTransactionAsync();
    foreach (var ph in phases)
    {
        ph.StartDate = ph.StartDate.AddDays(request.Days);
        ph.EndDate   = ph.EndDate.AddDays(request.Days);
        MoveMemberDates(await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == ph.ProjectPhaseId).ToListAsync(), request.Days, ph.StartDate, ph.EndDate);
        ph.UpdatedByUserId = uid; ph.UpdatedAt = DateTime.UtcNow;
    }
    await db.SaveChangesAsync();
    await DeriveProjectDatesFromPhases(db, project!);
    await db.SaveChangesAsync();
    await tx.CommitAsync();
    await BudgetSyncQueue.ProjectChanged(db, project!.ProjectId);   // re-spread its people's weekly hours

    await TryAudit(db, app.Logger, userClaims, http, "ShiftPhases", "Project", project!.ProjectId.ToString(),
        null, new { Days = request.Days, Phases = phases.Count });

    var memberIds = await db.ProjectPhaseMembers
        .Where(m => db.ProjectPhases.Any(ph => ph.ProjectPhaseId == m.ProjectPhaseId && ph.ProjectId == project.ProjectId))
        .Select(m => m.UserId).Distinct().ToListAsync();
    return Results.Ok(new
    {
        success = true,
        message = "Project phases moved.",
        view = await PhaseView(db, project, userClaims),
        loggedOutsideHours = await HoursOffPhase(db, project.ProjectId, memberIds)
    });
});

// Delete a phase (its members go with it). Project dates re-derive from the phases left; if
// none are left they stay as they were and become editable again.
app.MapPost("/api/projects/phases/delete", async (PhaseIdRequest request, ClaimsPrincipal userClaims, HttpContext http, AppDbContext db) =>
{
    var phase = await db.ProjectPhases.FirstOrDefaultAsync(ph => ph.ProjectPhaseId == request.ProjectPhaseId);
    if (phase == null) return Results.NotFound(new { success = false, message = "Phase not found." });
    var (project, error) = await PhaseWriteGuard(db, userClaims, phase.ProjectId);
    if (error != null) return error;

    var members = await db.ProjectPhaseMembers.Where(m => m.ProjectPhaseId == phase.ProjectPhaseId).ToListAsync();
    var oldValues = new { phase.ProjectId, phase.PhaseName, StartDate = Ymd(phase.StartDate), EndDate = Ymd(phase.EndDate), Members = members.Select(m => m.UserId) };
    await using var tx = await db.Database.BeginTransactionAsync();
    db.ProjectPhaseMembers.RemoveRange(members);
    db.ProjectPhases.Remove(phase);
    await db.SaveChangesAsync();
    await DeriveProjectDatesFromPhases(db, project!);
    await db.SaveChangesAsync();
    await tx.CommitAsync();
    await BudgetSyncQueue.ProjectChanged(db, project!.ProjectId);   // re-spread its people's weekly hours

    await TryAudit(db, app.Logger, userClaims, http, "DeletePhase", "ProjectPhase", request.ProjectPhaseId.ToString(), oldValues, null);
    return Results.Ok(new { success = true, message = "Phase deleted.", view = await PhaseView(db, project!, userClaims) });
});

// Set the display order of a project's phases (the full list, first to last)
app.MapPost("/api/projects/phases/reorder", async (ReorderPhasesRequest request, ClaimsPrincipal userClaims, AppDbContext db) =>
{
    var (project, error) = await PhaseWriteGuard(db, userClaims, request.ProjectId);
    if (error != null) return error;

    var phases = await db.ProjectPhases.Where(ph => ph.ProjectId == project!.ProjectId).ToListAsync();
    var order  = request.PhaseIds ?? new List<int>();
    if (order.Count != phases.Count || !phases.All(ph => order.Contains(ph.ProjectPhaseId)))
        return Results.BadRequest(new { success = false, message = "Send every phase of the project, in the new order." });
    foreach (var ph in phases) ph.SortOrder = order.IndexOf(ph.ProjectPhaseId);
    await db.SaveChangesAsync();
    return Results.Ok(new { success = true, message = "Phase order saved.", view = await PhaseView(db, project!, userClaims) });
});

// ============================================================
// MAINTENANCE: RUN HOURS (read-only, from SCADA)
// ============================================================

// SCADA logs one row an hour to SCADA_LIVE.dbo.TOTAL_RUN_HOURS (same SQL Server as this DB):
// one column per machine (H12, P4, CR2, …) holding that machine's running total of hours.
// We only ever SELECT from it. Machine columns are read as found, so a machine SCADA adds
// later shows up without a code change.
app.MapGet("/api/maintenance/run-hours/latest", async (ClaimsPrincipal userClaims, AppDbContext db) =>
{
    if (GetCurrentUserId(userClaims) == null)
        return Results.Unauthorized();

    // The last ~8 days of hourly rows, newest first: enough for each machine's latest total and
    // the hours it ran over the last 24 hours and 7 days. NOLOCK so we never hold up SCADA's writes.
    var rows = new List<(DateTime At, Dictionary<string, decimal?> Values)>();
    await db.Database.OpenConnectionAsync();
    try
    {
        await using var cmd = db.Database.GetDbConnection().CreateCommand();
        cmd.CommandText = "SELECT TOP (200) * FROM SCADA_LIVE.dbo.TOTAL_RUN_HOURS WITH (NOLOCK) ORDER BY DATA_ID DESC";
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            if (reader["DATE"] is not DateTime at) continue;
            var values = new Dictionary<string, decimal?>();
            for (var i = 0; i < reader.FieldCount; i++)
            {
                if (reader.GetFieldType(i) != typeof(decimal)) continue;   // machine columns only (skips DATA_ID, DATE, vv_*)
                values[reader.GetName(i)] = reader.IsDBNull(i) ? null : reader.GetDecimal(i);
            }
            rows.Add((at, values));
        }
    }
    finally
    {
        await db.Database.CloseConnectionAsync();
    }

    if (rows.Count == 0)
        return Results.Ok(new { readingAt = (DateTime?)null, machines = Array.Empty<object>() });

    var latest = rows[0];

    // Hours a machine ran since a cut-off: latest total minus the newest reading at or before it.
    // Null when there's no reading that far back or the counter went down (reset).
    decimal? RunSince(string machine, DateTime cutoff)
    {
        var now  = latest.Values[machine];
        var then = rows.FirstOrDefault(r => r.At <= cutoff).Values?.GetValueOrDefault(machine);
        return now.HasValue && then.HasValue && now >= then ? now - then : null;
    }

    // Service interval for columns set up as machines in maintenance planning (closest-to-due run-hours task).
    // Run hours still show if that part fails.
    Dictionary<string, MntServiceSummary> service;
    try
    {
        service = await MntRunHoursService.ForScadaColumns(db);
    }
    catch (Exception ex)
    {
        app.Logger.LogWarning(ex, "Run hours: service intervals could not be loaded");
        service = new Dictionary<string, MntServiceSummary>();
    }

    var machines = latest.Values.Keys
        .Select(m => new
        {
            machine     = m,
            runHours    = latest.Values[m],
            last24Hours = RunSince(m, latest.At.AddHours(-24)),
            last7Days   = RunSince(m, latest.At.AddDays(-7)),
            service     = service.GetValueOrDefault(m)
        })
        .ToList();

    return Results.Ok(new { readingAt = latest.At, machines });
});

// ============================================================
// MAINTENANCE PLANNING (/api/mnt/...) — see Maintenance/ and add_maintenance_planning.sql
// ============================================================

app.MapMaintenance();

// ============================================================
// FEATURE FLAGS (/api/me/features, /api/admin/features), MY TASKS (/api/tasks/...) and
// MEETINGS (/api/meetings/...)
// — see Tasks/, Meetings/, add_phase1_feature_flags_and_tasks.sql and add_phase2_meetings.sql
// ============================================================

app.MapFeatures();
app.MapTasks();
app.MapWorkBoard();
app.MapMeetings();
app.MapProjectNotes();
app.MapPlanner();
app.MapPlannerSchedule();
app.MapPlannerReflow();
app.MapApiKeys();
app.MapMcp("/mcp");

app.Run();

// Derive UK financial year (April–March) label from a date, e.g. 2026/27
static string StageLabel(string? stage) =>
    string.Equals(stage, "Delivery", StringComparison.OrdinalIgnoreCase) ? "Live" : (stage ?? "");

static string? DeriveFY(DateTime? date) => ProjectOps.DeriveFY(date);

// True if targetFy falls within [startFy, endFy] inclusive. FYs compared by start year.
static bool FyInSpan(string targetFy, string? startFy, string? endFy)
{
    int? Y(string? fy) {
        if (string.IsNullOrWhiteSpace(fy)) return null;
        var part = fy.Split('/')[0];
        return int.TryParse(part, out var y) ? y : (int?)null;
    }
    var t = Y(targetFy); if (t == null) return false;
    var s = Y(startFy); var e = Y(endFy);
    if (s == null && e == null) return false;
    s ??= e; e ??= s;
    return t >= s && t <= e;
}

// ============================================================
// HELPER FUNCTIONS
// ============================================================

static string Ymd(DateTime d) => d.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

// Manager or Admin role on the signed-in user's token
static bool IsLeadOrAdmin(ClaimsPrincipal userClaims) =>
    userClaims.Claims
        .Where(c => c.Type == ClaimTypes.Role || c.Type == "role" || c.Type == "roles")
        .Any(c => string.Equals(c.Value, "Admin", StringComparison.OrdinalIgnoreCase)
               || string.Equals(c.Value, "Manager", StringComparison.OrdinalIgnoreCase));

// A person changes their own timesheet, leave and whereabouts; managers and admins can change anyone's. Null = allowed
static IResult? NotYours(ClaimsPrincipal userClaims, int userId) =>
    GetCurrentUserId(userClaims) == userId || IsLeadOrAdmin(userClaims) ? null
        : Results.Json(new { success = false, message = "You can only change your own. Ask a manager to change someone else's." }, statusCode: 403);

// Making someone an admin, or changing an admin's account, takes an admin; and there's always one left.
// With no active admin at all a manager may do it, so nobody is locked out. Null = allowed
static async Task<IResult?> AdminAccountCheck(AppDbContext db, ClaimsPrincipal userClaims, int userId, bool staysAdmin, bool staysActive)
{
    var admins = await db.UserRoles.Join(db.Roles.Where(r => r.RoleName == "Admin"), ur => ur.RoleId, r => r.RoleId, (ur, r) => ur.UserId)
        .Join(db.Users, id => id, u => u.UserId, (id, u) => new { u.UserId, u.IsActive }).Distinct().ToListAsync();
    var wasAdmin = admins.Any(a => a.UserId == userId);
    if (!wasAdmin && !staysAdmin) return null;
    if (!FeatureAuth.IsAdmin(userClaims) && admins.Any(a => a.IsActive))
        return Results.Json(new { success = false, message = wasAdmin ? "Only an admin can change an admin's account." : "Only an admin can make someone an admin." }, statusCode: 403);
    if (admins.Any(a => a.UserId == userId && a.IsActive) && !(staysAdmin && staysActive) && !admins.Any(a => a.IsActive && a.UserId != userId))
        return Results.BadRequest(new { success = false, message = "This is the only admin. Make someone else an admin first." });
    return null;
}

static Task<bool> IsAdminAccount(AppDbContext db, int userId) =>
    db.UserRoles.Where(ur => ur.UserId == userId).Join(db.Roles, ur => ur.RoleId, x => x.RoleId, (ur, x) => x.RoleName).AnyAsync(n => n == "Admin");

static bool PasswordMatches(string typed, string? stored) =>
    !string.IsNullOrWhiteSpace(stored) && stored.StartsWith("$2") ? BCrypt.Net.BCrypt.Verify(typed, stored)
        : !string.IsNullOrWhiteSpace(stored) && stored == typed;   // an account from before passwords were scrambled

// The extra hours a week earned, in place of whatever was recorded for that week before (0 = none)
static async Task SetWeekExtraHours(AppDbContext db, int userId, DateTime weekStart, decimal hours)
{
    var reason = $"Extra hours worked from week starting {weekStart:yyyy-MM-dd}";
    db.ExtraHoursLedger.RemoveRange(await db.ExtraHoursLedger.Where(e => e.UserId == userId && e.EntryType == "Accrued" && e.Reason == reason).ToListAsync());
    if (hours > 0)
        db.ExtraHoursLedger.Add(new ExtraHoursLedger
        {
            UserId = userId, EntryDate = weekStart, Hours = hours, EntryType = "Accrued", Reason = reason, CreatedAt = DateTime.UtcNow
        });
    await db.SaveChangesAsync();
}

// Annual leave a year, 1 April to 31 March. The Holidays page and My Dashboard show the same figure
static async Task<string?> CheckLeaveAllowance(AppDbContext db, int userId, DateTime start, DateTime end, bool halfDay)
{
    const decimal allowance = 26m;
    var pattern = await GetUserWorkingPattern(db, userId);
    var booked = await db.HolidayRequests.Where(h => h.UserId == userId && h.Status == "Booked" && !h.UsesExtraHoursWorked).ToListAsync();
    var bank = await db.BankHolidays.Select(b => b.HolidayDate.Date).ToListAsync();
    for (var y = start.Month >= 4 ? start.Year : start.Year - 1; new DateTime(y, 4, 1) <= end; y++)
    {
        var (from, to) = (new DateTime(y, 4, 1), new DateTime(y + 1, 3, 31));
        decimal Days(DateTime s, DateTime e, bool half) =>
            GetWorkingDatesInRange(pattern, s < from ? from : s, e > to ? to : e, bank).Count * (half ? 0.5m : 1m);
        var taken = booked.Sum(h => Days(h.StartDate.Date, h.EndDate.Date, h.IsHalfDay));
        var asked = Days(start, end, halfDay);
        if (asked > 0 && taken + asked > allowance)
            return $"That's {asked:0.#} days and there are {Math.Max(0, allowance - taken):0.#} of {allowance:0} left for {y}/{(y + 1) % 100:00}. A manager can book it if it's been agreed.";
    }
    return null;
}

// Each week's allocated hours that fall in the range. A week only partly in it counts by its working days there,
// after bank holidays and booked leave
static async Task<Dictionary<int, decimal>> AllocatedInRange(AppDbContext db, List<TimesheetWeek> weeks, DateTime from, DateTime to)
{
    var result = weeks.ToDictionary(w => w.TimesheetWeekId, w => w.AllocatedHours);
    var partial = weeks.Where(w => w.WeekStartDate.Date < from || w.WeekStartDate.Date.AddDays(6) > to).ToList();
    if (partial.Count == 0) return result;
    var ids = partial.Select(w => w.UserId).Distinct().ToList();
    var (first, last) = (partial.Min(w => w.WeekStartDate).Date, partial.Max(w => w.WeekStartDate).Date.AddDays(6));
    var patterns = await db.WorkingPatterns.Where(p => p.IsActive).ToListAsync();
    var patternIds = await db.Users.Where(u => ids.Contains(u.UserId)).ToDictionaryAsync(u => u.UserId, u => u.WorkingPatternId);
    var bank = await db.BankHolidays.Where(b => b.HolidayDate >= first && b.HolidayDate <= last).Select(b => b.HolidayDate.Date).ToListAsync();
    var leave = await db.HolidayRequests.Where(h => ids.Contains(h.UserId) && h.Status == "Booked" && !h.UsesExtraHoursWorked && h.StartDate <= last && h.EndDate >= first).ToListAsync();
    foreach (var w in partial)
    {
        var pattern = patterns.FirstOrDefault(p => p.WorkingPatternId == patternIds.GetValueOrDefault(w.UserId)) ?? patterns.FirstOrDefault(p => p.IsDefault);
        decimal inside = 0, all = 0;
        foreach (var d in GetWorkingDatesInRange(pattern, w.WeekStartDate.Date, w.WeekStartDate.Date.AddDays(6), bank))
        {
            var off = leave.Where(h => h.UserId == w.UserId && h.StartDate.Date <= d && h.EndDate.Date >= d).Sum(h => h.IsHalfDay ? 0.5m : 1m);
            var share = Math.Max(0, 1 - off);
            all += share;
            if (d >= from && d <= to) inside += share;
        }
        result[w.TimesheetWeekId] = all == 0 ? 0 : decimal.Round(w.AllocatedHours * inside / all, 2);
    }
    return result;
}

// Whose figures to show: whoever a manager or admin asked for; anyone else gets their own, whatever they asked
static (int? userId, int? groupId) OwnOnly(ClaimsPrincipal userClaims, int? userId, int? groupId) =>
    IsLeadOrAdmin(userClaims) ? (userId, groupId) : (GetCurrentUserId(userClaims) ?? int.MaxValue, null);

// Managers/admins can change any project's dates and phases; a project's own manager can change theirs
static bool CanEditProject(ClaimsPrincipal userClaims, Project project)
{
    var uid = GetCurrentUserId(userClaims);
    return IsLeadOrAdmin(userClaims) || (uid.HasValue && project.ProjectManagerUserId == uid);
}

static bool IsProjectOpen(Project p) => p.IsActive && p.Status != "Complete" && p.Status != "Inactive";

// Team overview data for [dateFrom, dateTo]: lanes, projects overlapping the range (with phases),
// weekly hours and holidays. Shared by the page (JSON) and the PDF report.
static async Task<TeamOverviewData> BuildTeamOverview(AppDbContext db, ClaimsPrincipal userClaims, DateTime dateFrom, DateTime dateTo)
{
    var uid    = GetCurrentUserId(userClaims);
    var isLead = IsLeadOrAdmin(userClaims);

    var users       = await db.Users.Where(u => u.IsActive).ToListAsync();
    var activeIds   = users.Select(u => u.UserId).ToHashSet();
    var allocations = await db.ProjectAllocations.ToListAsync();
    var teamOf = allocations
        .Where(a => activeIds.Contains(a.UserId))
        .GroupBy(a => a.ProjectId)
        .ToDictionary(g => g.Key, g => g.Select(a => a.UserId).Distinct().OrderBy(id => id).ToList());

    // Active projects (open or complete, not deactivated) that have someone allocated. Complete
    // ones still show who worked on what, but read-only.
    var listed = (await db.Projects.Where(p => p.IsActive).ToListAsync())
        .Where(p => p.Status != "Inactive" && teamOf.ContainsKey(p.ProjectId))
        .ToList();
    var projects = listed
        .Where(p => p.StartDate.HasValue && p.TargetEndDate.HasValue
                 && p.StartDate.Value.Date <= dateTo && (p.ForecastEndDate ?? p.TargetEndDate).Value.Date >= dateFrom)
        .OrderBy(p => p.StartDate).ThenBy(p => p.ProjectId)
        .ToList();
    var withoutDates = listed.Count(p => IsProjectOpen(p) && (!p.StartDate.HasValue || !p.TargetEndDate.HasValue));

    // Phases of the shown projects, with their (active) members
    var shownIds    = projects.Select(p => p.ProjectId).ToList();
    var phases      = await db.ProjectPhases.Where(ph => shownIds.Contains(ph.ProjectId))
        .OrderBy(ph => ph.SortOrder).ThenBy(ph => ph.StartDate).ThenBy(ph => ph.ProjectPhaseId).ToListAsync();
    var phaseIdList = phases.Select(ph => ph.ProjectPhaseId).ToList();
    var phaseMembers = (await db.ProjectPhaseMembers.Where(m => phaseIdList.Contains(m.ProjectPhaseId)).ToListAsync())
        .Where(m => activeIds.Contains(m.UserId)).ToList();

    // Lanes: the Process Development holiday group, plus anyone allocated to (or on a phase of) a shown project
    var laneIds = (await PdTeamUserIds(db))
        .Concat(projects.SelectMany(p => teamOf[p.ProjectId]))
        .Concat(phaseMembers.Select(m => m.UserId))
        .Where(activeIds.Contains)
        .ToHashSet();

    var patterns       = await db.WorkingPatterns.Where(w => w.IsActive).ToListAsync();
    var defaultPattern = patterns.FirstOrDefault(w => w.IsDefault);
    var people = users.Where(u => laneIds.Contains(u.UserId)).OrderBy(u => u.FullName).Select(u =>
    {
        var pattern = patterns.FirstOrDefault(w => w.WorkingPatternId == u.WorkingPatternId) ?? defaultPattern;
        return new TeamOverviewPerson(u.UserId, u.FullName, pattern?.WeeklyHours ?? 37.5m, PatternWorkDays(pattern).Count);
    }).ToList();

    // Hours per person × project × timesheet week, grouped in SQL. Not bounded by the window:
    // tooltips show lifetime totals and overruns can sit anywhere outside the project's dates.
    var projectIds = projects.Select(p => p.ProjectId).ToList();
    var laneIdList = laneIds.ToList();
    var nonProjectTypes = new[] { "Admin", "Training", "DepartmentSupport" };
    var weekly = await db.TimesheetEntries
        .Where(e => e.ProjectId != null && projectIds.Contains(e.ProjectId.Value) && !nonProjectTypes.Contains(e.WorkType))
        .Join(db.TimesheetWeeks.Where(w => laneIdList.Contains(w.UserId)),
            e => e.TimesheetWeekId, w => w.TimesheetWeekId,
            (e, w) => new { w.UserId, ProjectId = e.ProjectId!.Value, w.WeekStartDate, e.Hours })
        .GroupBy(x => new { x.UserId, x.ProjectId, x.WeekStartDate })
        .Select(g => new { g.Key.UserId, g.Key.ProjectId, g.Key.WeekStartDate, Hours = g.Sum(x => x.Hours) })
        .ToListAsync();
    var actuals = weekly
        .GroupBy(x => new { x.UserId, x.ProjectId, Week = x.WeekStartDate.Date.AddDays(-(((int)x.WeekStartDate.DayOfWeek + 6) % 7)) })
        .Select(g => new TeamOverviewActual(g.Key.UserId, g.Key.ProjectId, Ymd(g.Key.Week), decimal.Round(g.Sum(x => x.Hours), 2)))
        .Where(a => a.Hours != 0)
        .OrderBy(a => a.WeekStart)
        .ToList();

    var holidays = (await db.HolidayRequests
            .Where(h => h.Status == "Booked" && laneIdList.Contains(h.UserId) && h.EndDate >= dateFrom && h.StartDate <= dateTo)
            .OrderBy(h => h.StartDate)
            .ToListAsync())
        .Select(h => new TeamOverviewHoliday(h.UserId, Ymd(h.StartDate), Ymd(h.EndDate), h.IsHalfDay))
        .ToList();

    var projectRows = projects.Select(p => new TeamOverviewProject(
        p.ProjectId,
        p.ProjectNumber ?? p.ProjectCode ?? $"#{p.ProjectId}",
        p.ProjectName,
        Ymd(p.StartDate!.Value),
        Ymd(p.TargetEndDate!.Value),
        p.LifecycleStage,
        p.Status,
        teamOf[p.ProjectId],
        IsProjectOpen(p) && (isLead || (uid.HasValue && p.ProjectManagerUserId == uid)),
        phases.Where(ph => ph.ProjectId == p.ProjectId).Select(ph => new TeamOverviewPhase(
            ph.ProjectPhaseId, ph.PhaseName, Ymd(ph.StartDate), Ymd(ph.EndDate), ph.SortOrder,
            phaseMembers.Where(m => m.ProjectPhaseId == ph.ProjectPhaseId).Select(m => m.UserId).OrderBy(id => id).ToList(),
            phaseMembers.Where(m => m.ProjectPhaseId == ph.ProjectPhaseId && m.StartDate != null && m.EndDate != null)
                .Select(m => new TeamOverviewMemberDates(m.UserId, Ymd(m.StartDate!.Value), Ymd(m.EndDate!.Value))).ToList()
        )).ToList(),
        p.ForecastEndDate > p.TargetEndDate ? Ymd(p.ForecastEndDate!.Value) : null
    )).ToList();

    return new TeamOverviewData(
        Ymd(DateTime.Today), Ymd(dateFrom), Ymd(dateTo),
        isLead || projectRows.Any(p => p.CanEdit),
        people, projectRows, actuals, holidays, withoutDates);
}

// Members of the "Process Development" holiday group (the Team Overview lanes / phase pickers)
static async Task<List<int>> PdTeamUserIds(AppDbContext db)
{
    var pdGroupIds = await db.DepartmentHolidayCaps
        .Where(c => c.IsActive && c.HolidayGroupName == "Process Development")
        .Select(c => c.DepartmentHolidayCapId).ToListAsync();
    return await db.HolidayGroupUsers
        .Where(g => g.IsActive && pdGroupIds.Contains(g.DepartmentHolidayCapId))
        .Select(g => g.UserId).Distinct().ToListAsync();
}

// Signed in, project exists and is open, and the user may edit it. Returns the project or the error to send.
static async Task<(Project? project, IResult? error)> PhaseWriteGuard(AppDbContext db, ClaimsPrincipal userClaims, int projectId)
{
    if (GetCurrentUserId(userClaims) == null)
        return (null, Results.Json(new { success = false, message = "Sign in to change project phases." }, statusCode: 401));
    var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == projectId);
    if (project == null)
        return (null, Results.NotFound(new { success = false, message = "Project not found." }));
    if (!CanEditProject(userClaims, project))
        return (null, Results.Json(new { success = false, message = "Only managers, admins or this project's manager can change its phases." }, statusCode: 403));
    if (!IsProjectOpen(project))
        return (null, Results.BadRequest(new { success = false, message = "This project is closed, so its phases can't be changed." }));
    return (project, null);
}

// While a project has phases, its dates are the earliest phase start and the latest phase end
// (then StartFY/EndFY). With no phases the dates are left as they are. Call after saving phase changes.
static async Task<bool> DeriveProjectDatesFromPhases(AppDbContext db, Project project)
{
    var phases = await db.ProjectPhases.Where(ph => ph.ProjectId == project.ProjectId)
        .Select(ph => new { ph.StartDate, ph.EndDate }).ToListAsync();
    if (phases.Count == 0) return false;
    project.StartDate     = phases.Min(ph => ph.StartDate).Date;
    project.TargetEndDate = phases.Max(ph => ph.EndDate).Date;
    project.StartFY       = DeriveFY(project.StartDate);
    project.EndFY         = DeriveFY(project.TargetEndDate);
    return true;
}

// Hours the given people logged on the project in timesheet weeks that none of their own phases
// of that project touch (the amber "not on a phase this week" blocks). 0 for a project with no phases.
static async Task<decimal> HoursOffPhase(AppDbContext db, int projectId, List<int> userIds)
{
    var phases = await db.ProjectPhases.Where(ph => ph.ProjectId == projectId).ToListAsync();
    if (phases.Count == 0 || userIds.Count == 0) return 0m;
    var phaseIds = phases.Select(ph => ph.ProjectPhaseId).ToList();
    var members  = await db.ProjectPhaseMembers.Where(m => phaseIds.Contains(m.ProjectPhaseId)).ToListAsync();
    var nonProjectTypes = new[] { "Admin", "Training", "DepartmentSupport" };
    var weekly = await db.TimesheetEntries
        .Where(e => e.ProjectId == projectId && !nonProjectTypes.Contains(e.WorkType))
        .Join(db.TimesheetWeeks.Where(w => userIds.Contains(w.UserId)),
            e => e.TimesheetWeekId, w => w.TimesheetWeekId, (e, w) => new { w.UserId, w.WeekStartDate, e.Hours })
        .GroupBy(x => new { x.UserId, x.WeekStartDate })
        .Select(g => new { g.Key.UserId, g.Key.WeekStartDate, Hours = g.Sum(x => x.Hours) })
        .ToListAsync();
    decimal total = 0;
    foreach (var w in weekly)
    {
        var monday = w.WeekStartDate.Date.AddDays(-(((int)w.WeekStartDate.DayOfWeek + 6) % 7));
        var covered = phases.Any(ph => ph.StartDate.Date <= monday.AddDays(6) && ph.EndDate.Date >= monday
            && members.Any(m => m.ProjectPhaseId == ph.ProjectPhaseId && m.UserId == w.UserId));
        if (!covered) total += w.Hours;
    }
    return decimal.Round(total, 2);
}

// A project with its phases (in SortOrder, with members) and the people who can be put on them:
// the project's team first, then the PD team. Every phase write returns this.
static async Task<object> PhaseView(AppDbContext db, Project project, ClaimsPrincipal userClaims)
{
    var phases = await db.ProjectPhases.Where(ph => ph.ProjectId == project.ProjectId)
        .OrderBy(ph => ph.SortOrder).ThenBy(ph => ph.StartDate).ThenBy(ph => ph.ProjectPhaseId).ToListAsync();
    var phaseIds  = phases.Select(ph => ph.ProjectPhaseId).ToList();
    var members   = await db.ProjectPhaseMembers.Where(m => phaseIds.Contains(m.ProjectPhaseId)).ToListAsync();
    var allocated = await db.ProjectAllocations.Where(a => a.ProjectId == project.ProjectId).Select(a => a.UserId).Distinct().ToListAsync();
    var pdTeam    = await PdTeamUserIds(db);
    var wanted    = allocated.Concat(pdTeam).Concat(members.Select(m => m.UserId)).Distinct().ToList();
    var users     = await db.Users.Where(u => wanted.Contains(u.UserId)).ToListAsync();
    string NameOf(int id) => users.FirstOrDefault(u => u.UserId == id)?.FullName ?? $"User {id}";
    var seesHours = CanEditProject(userClaims, project);   // others see who and when, and only their own hours
    var me = GetCurrentUserId(userClaims);

    return new
    {
        project = new
        {
            id     = project.ProjectId,
            code   = project.ProjectNumber ?? project.ProjectCode ?? $"#{project.ProjectId}",
            name   = project.ProjectName,
            status = project.Status,
            start  = project.StartDate.HasValue ? Ymd(project.StartDate.Value) : null,
            end    = project.TargetEndDate.HasValue ? Ymd(project.TargetEndDate.Value) : null,
            startFY = project.StartFY,
            endFY   = project.EndFY,
            datesSetByPhases = phases.Count > 0
        },
        canEdit = CanEditProject(userClaims, project) && IsProjectOpen(project),
        phaseHours = true, memberDates = true,   // this API saves hours per phase member (the editor shows the hours boxes)
        phases = phases.Select(ph => new
        {
            id        = ph.ProjectPhaseId,
            name      = ph.PhaseName,
            start     = Ymd(ph.StartDate),
            end       = Ymd(ph.EndDate),
            sortOrder = ph.SortOrder,
            notes     = ph.Notes,
            members   = members.Where(m => m.ProjectPhaseId == ph.ProjectPhaseId)
                .Select(m => new { id = m.UserId, name = NameOf(m.UserId), hours = seesHours || m.UserId == me ? m.PlannedHours : null,
                    start = m.StartDate.HasValue ? Ymd(m.StartDate.Value) : null, end = m.EndDate.HasValue ? Ymd(m.EndDate.Value) : null }).OrderBy(m => m.name).ToList()
        }).ToList(),
        people = users.Where(u => u.IsActive)
            .Select(u => new { id = u.UserId, name = u.FullName, allocated = allocated.Contains(u.UserId) })
            .OrderByDescending(p => p.allocated).ThenBy(p => p.name).ToList()
    };
}

// A phase moved by shiftDays and now runs phaseStart–phaseEnd: people with their own dates move
// with it and stay inside it. A window that no longer fits, or now covers the whole phase, is cleared.
static void MoveMemberDates(List<ProjectPhaseMember> members, int shiftDays, DateTime phaseStart, DateTime phaseEnd)
{
    foreach (var m in members.Where(m => m.StartDate != null && m.EndDate != null))
    {
        var s = m.StartDate!.Value.Date.AddDays(shiftDays);
        var e = m.EndDate!.Value.Date.AddDays(shiftDays);
        if (s < phaseStart) s = phaseStart.Date;
        if (e > phaseEnd) e = phaseEnd.Date;
        var whole = s == phaseStart.Date && e == phaseEnd.Date;
        m.StartDate = e < s || whole ? null : s;
        m.EndDate   = e < s || whole ? null : e;
    }
}

// Best effort: a failed audit write must never undo the change it describes
static async Task TryAudit(AppDbContext db, ILogger logger, ClaimsPrincipal userClaims, HttpContext http,
    string action, string entityType, string entityId, object? oldValues, object? newValues)
{
    try
    {
        db.AuditLog.Add(new AuditLog
        {
            UserId     = GetCurrentUserId(userClaims),
            UserName   = userClaims.FindFirstValue("fullName") ?? userClaims.Identity?.Name,
            Action     = action,
            EntityType = entityType,
            EntityId   = entityId,
            OldValues  = oldValues == null ? null : System.Text.Json.JsonSerializer.Serialize(oldValues),
            NewValues  = newValues == null ? null : System.Text.Json.JsonSerializer.Serialize(newValues),
            IpAddress  = http.Connection.RemoteIpAddress?.ToString(),
            CreatedAt  = DateTime.UtcNow
        });
        await db.SaveChangesAsync();
    }
    catch (Exception ex)
    {
        db.ChangeTracker.Clear();
        logger.LogWarning(ex, "Audit log write failed: {Action} {EntityType} {EntityId}", action, entityType, entityId);
    }
}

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

// Dates in the range that are working days on the pattern, excluding bank holidays
static List<DateTime> GetWorkingDatesInRange(WorkingPattern? pattern, DateTime start, DateTime end, List<DateTime> bankHolidayDates)
{
    var dates = new List<DateTime>();

    for (var date = start.Date; date <= end.Date; date = date.AddDays(1))
    {
        if (!PatternWorksOn(pattern, date.DayOfWeek))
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
    var userGroup = await db.HolidayGroupUsers
        .Where(gu => gu.UserId == userId && gu.IsActive)
        .Join(db.DepartmentHolidayCaps,
            gu => gu.DepartmentHolidayCapId,
            c => c.DepartmentHolidayCapId,
            (gu, c) => c)
        .FirstOrDefaultAsync(c => c.IsActive);

    if (userGroup == null)
    {
        return new HolidayCapValidationResult(true, "No holiday group assigned to this user.");
    }

    var bookingGroup = userGroup.HolidayGroupName;
    var capRule = userGroup;

    if (capRule == null)
    {
        return new HolidayCapValidationResult(true, "No cap rule configured.");
    }

    var bankHolidayDatesForRange = await db.BankHolidays
        .Where(b => b.HolidayDate >= startDate.Date && b.HolidayDate <= endDate.Date)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    // Only the booker's own working days can be over the cap
    var bookerPattern = await GetUserWorkingPattern(db, userId);
    var selectedWorkingDates = GetWorkingDatesInRange(
        bookerPattern,
        startDate.Date,
        endDate.Date,
        bankHolidayDatesForRange
    );

    var bookedHolidaysInRange = await db.HolidayRequests
        .Where(h => h.Status == "Booked" && h.StartDate <= endDate.Date && h.EndDate >= startDate.Date)
        .Join(db.HolidayGroupUsers,
            h => h.UserId,
            gu => gu.UserId,
            (h, gu) => new { Holiday = h, GroupUser = gu })
        .Join(db.DepartmentHolidayCaps,
            hgu => hgu.GroupUser.DepartmentHolidayCapId,
            c => c.DepartmentHolidayCapId,
            (hgu, c) => new
            {
                hgu.Holiday.UserId,
                hgu.Holiday.StartDate,
                hgu.Holiday.EndDate,
                GroupName = c.HolidayGroupName,
                hgu.GroupUser.IsActive,
                CapIsActive = c.IsActive
            })
        .Where(x => x.IsActive && x.CapIsActive)
        .ToListAsync();

    // A colleague only counts as "off" on days they'd normally work
    // (e.g. a 4-day worker's Mon–Fri booking doesn't make them off on Friday).
    var colleagueIds = bookedHolidaysInRange.Select(h => h.UserId).Distinct().ToList();
    var patternIdByUser = await db.Users
        .Where(u => colleagueIds.Contains(u.UserId))
        .ToDictionaryAsync(u => u.UserId, u => u.WorkingPatternId);
    var activePatterns = await db.WorkingPatterns.Where(w => w.IsActive).ToListAsync();
    var defaultPattern = activePatterns.FirstOrDefault(w => w.IsDefault);
    WorkingPattern? PatternOf(int uid) =>
        (patternIdByUser.TryGetValue(uid, out var pid) && pid.HasValue
            ? activePatterns.FirstOrDefault(w => w.WorkingPatternId == pid.Value)
            : null) ?? defaultPattern;

    foreach (var date in selectedWorkingDates)
    {
        var peopleOff = bookedHolidaysInRange
            .Where(h =>
                h.GroupName == bookingGroup &&
                h.StartDate.Date <= date &&
                h.EndDate.Date >= date &&
                PatternWorksOn(PatternOf(h.UserId), date.DayOfWeek))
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

// Hours a booking costs: the person's working days in the range (per their pattern,
// excluding bank holidays) × their daily hours. A half day over several days is half of each.
static async Task<decimal> CalculateHolidayHours(AppDbContext db, int userId, DateTime startDate, DateTime endDate, bool isHalfDay)
{
    var pattern = await GetUserWorkingPattern(db, userId);
    var dailyHours = PatternDailyHours(pattern);

    var bankHolidayDates = await db.BankHolidays
        .Where(b => b.HolidayDate >= startDate.Date && b.HolidayDate <= endDate.Date)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    var workingDates = GetWorkingDatesInRange(pattern, startDate.Date, endDate.Date, bankHolidayDates);

    return decimal.Round(workingDates.Count * (isHalfDay ? dailyHours / 2 : dailyHours), 2);
}


static async Task<decimal> CalculateDailyExtraHoursWorked(AppDbContext db, int userId, DateTime weekStartDate, int timesheetWeekId)
{
    var weekStart = weekStartDate.Date;
    var weekEnd = weekStart.AddDays(6);

    var user = await db.Users.FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);

    WorkingPattern? pattern = null;

    if (user?.WorkingPatternId != null)
    {
        pattern = await db.WorkingPatterns
            .FirstOrDefaultAsync(w => w.WorkingPatternId == user.WorkingPatternId.Value && w.IsActive);
    }

    pattern ??= await db.WorkingPatterns.FirstOrDefaultAsync(w => w.IsDefault && w.IsActive);

    var baseWeeklyHours = pattern?.WeeklyHours ?? 37.5m;
    var workingDates = GetWorkingDatesForWeek(pattern, weekStart);
    var normalDailyHours = workingDates.Count == 0 ? 0 : baseWeeklyHours / workingDates.Count;

    var bankHolidayDates = await db.BankHolidays
        .Where(b => b.HolidayDate >= weekStart && b.HolidayDate <= weekEnd)
        .Select(b => b.HolidayDate.Date)
        .ToListAsync();

    var annualLeaveBookings = await db.HolidayRequests
        .Where(h =>
            h.UserId == userId &&
            h.Status == "Booked" &&
            !h.UsesExtraHoursWorked &&
            h.StartDate <= weekEnd &&
            h.EndDate >= weekStart)
        .ToListAsync();

    var entries = await db.TimesheetEntries
        .Where(e => e.TimesheetWeekId == timesheetWeekId)
        .ToListAsync();

    decimal totalExtraHours = 0;

    for (var i = 0; i < 7; i++)
    {
        var day = weekStart.AddDays(i).Date;
        var dayWorkedHours = entries
            .Where(e => e.EntryDate.Date == day)
            .Sum(e => e.Hours);

        if (dayWorkedHours <= 0)
        {
            continue;
        }

        var isWorkingDay = workingDates.Contains(day);
        var isBankHoliday = bankHolidayDates.Contains(day);

        decimal dayAllocation = 0;

        if (isWorkingDay && !isBankHoliday)
        {
            dayAllocation = normalDailyHours;

            foreach (var holiday in annualLeaveBookings)
            {
                if (day < holiday.StartDate.Date || day > holiday.EndDate.Date)
                {
                    continue;
                }

                // Deduct the person's real daily rate (weekly ÷ working days),
                // not the holiday record's HoursPerDay which can carry the 7.5 default.
                var deduction = holiday.IsHalfDay ? normalDailyHours / 2 : normalDailyHours;
                dayAllocation -= deduction;
            }

            if (dayAllocation < 0)
            {
                dayAllocation = 0;
            }
        }

        // Daily rule:
        // - Standard working day: only hours above that day's allocation count as extra.
        // - Bank holidays / weekends / non-working days: all worked hours count as extra.
        var dayExtra = dayWorkedHours - dayAllocation;

        if (dayExtra > 0)
        {
            totalExtraHours += dayExtra;
        }
    }

    return decimal.Round(totalExtraHours, 2);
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

            holidayDeduction += holiday.IsHalfDay ? dailyHours / 2 : dailyHours;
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

// A user's working pattern: their own active pattern, else the default pattern,
// else null (treated as Mon–Fri, 37.5h). Same rule as the allocated-hours calculation.
static async Task<WorkingPattern?> GetUserWorkingPattern(AppDbContext db, int userId)
{
    var patternId = await db.Users.Where(u => u.UserId == userId).Select(u => u.WorkingPatternId).FirstOrDefaultAsync();

    WorkingPattern? pattern = null;
    if (patternId.HasValue)
    {
        pattern = await db.WorkingPatterns.FirstOrDefaultAsync(w => w.WorkingPatternId == patternId.Value && w.IsActive);
    }

    return pattern ?? await db.WorkingPatterns.FirstOrDefaultAsync(w => w.IsDefault && w.IsActive);
}

static bool PatternWorksOn(WorkingPattern? pattern, DayOfWeek day) => day switch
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

// Working days as JavaScript day numbers (0 = Sunday … 6 = Saturday) for the frontend
static List<int> PatternWorkDays(WorkingPattern? pattern) =>
    Enum.GetValues<DayOfWeek>().Where(d => PatternWorksOn(pattern, d)).Select(d => (int)d).OrderBy(d => d).ToList();

// Hours in one working day: weekly hours ÷ number of working days (e.g. 37.5h / 4 = 9.375h)
static decimal PatternDailyHours(WorkingPattern? pattern)
{
    var days = Enum.GetValues<DayOfWeek>().Count(d => PatternWorksOn(pattern, d));
    return days == 0 ? 0m : (pattern?.WeeklyHours ?? 37.5m) / days;
}

static List<DateTime> GetWorkingDatesForWeek(WorkingPattern? pattern, DateTime weekStart)
{
    var dates = new List<DateTime>();

    for (var i = 0; i < 7; i++)
    {
        var date = weekStart.Date.AddDays(i);

        if (PatternWorksOn(pattern, date.DayOfWeek))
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

public class ProjectAllocationInput
{
    public int UserId { get; set; }
    public decimal AllocatedHours { get; set; }
}

public class OvertimeLogRequest
{
    public int UserId { get; set; }
    public DateTime WorkDate { get; set; }
    public DateTime? StartDateTime { get; set; }
    public DateTime? EndDateTime { get; set; }
    public decimal Hours { get; set; }
    public string? TimeType { get; set; }
    public string? AreaName { get; set; }
    public string? ChargeCode { get; set; }
    public string? ActivityName { get; set; }
    public string? ActivityCategory { get; set; }
    public string Reason { get; set; } = "";
}

public class OvertimeDecisionRequest
{
    public int OvertimeEntryId { get; set; }
    public string? Decision { get; set; }        // approve / reject
    public string? ApprovalType { get; set; }    // Paid / Credit (when approving)
    public string? RejectionReason { get; set; }
}

public class CreditAdjustRequest
{
    public int UserId { get; set; }
    public string? EntryType { get; set; }       // Taken / Adjustment
    public decimal Hours { get; set; }
    public string? Notes { get; set; }
}

// One flat overtime row for reporting/export (mirrors the legacy spreadsheet columns)
public class OvertimeReportRow
{
    public DateTime WorkDate { get; set; }
    public DateTime? StartDateTime { get; set; }
    public DateTime? EndDateTime { get; set; }
    public decimal Hours { get; set; }
    public decimal? HourlyRate { get; set; }
    public decimal? Pay { get; set; }
    public string? TimeType { get; set; }
    public string? AreaName { get; set; }
    public string? ChargeCode { get; set; }
    public string? ActivityName { get; set; }
    public string? ActivityCategory { get; set; }
    public string? Reason { get; set; }
    public string? Auth { get; set; }
    public string FullName { get; set; } = "";
    public string? SalaryNo { get; set; }
    public string Status { get; set; } = "";
}

public static class OvertimeReporting
{
    // Shared filtered query used by the Excel / PDF exports and the per-user report
    public static async Task<List<OvertimeReportRow>> GetRowsAsync(
        AppDbContext db, DateTime? from, DateTime? to, string? status, int? userId = null,
        string? person = null, string? type = null, string? area = null)
    {
        var q = db.OvertimeEntries.AsQueryable();
        if (userId.HasValue) q = q.Where(o => o.UserId == userId.Value);
        if (from.HasValue) q = q.Where(o => o.WorkDate >= from.Value.Date);
        if (to.HasValue)   q = q.Where(o => o.WorkDate <= to.Value.Date);
        if (!string.IsNullOrWhiteSpace(status)) q = q.Where(o => o.Status == status);
        if (!string.IsNullOrWhiteSpace(type)) q = q.Where(o => o.TimeType == type);
        if (!string.IsNullOrWhiteSpace(area)) q = q.Where(o => o.AreaName == area);

        var rows = q
            .Join(db.Users, o => o.UserId, u => u.UserId, (o, u) => new OvertimeReportRow
            {
                WorkDate = o.WorkDate,
                StartDateTime = o.StartDateTime,
                EndDateTime = o.EndDateTime,
                Hours = o.Hours,
                HourlyRate = o.HourlyRate,
                Pay = o.Pay,
                TimeType = o.TimeType,
                AreaName = o.AreaName,
                ChargeCode = o.ChargeCode,
                ActivityName = o.ActivityName,
                ActivityCategory = o.ActivityCategory,
                Reason = o.Reason,
                Auth = o.Auth,
                FullName = u.FullName,
                SalaryNo = u.SalaryNumber,
                Status = o.Status
            });

        // Person is on the joined user, so filter after the join
        if (!string.IsNullOrWhiteSpace(person)) rows = rows.Where(r => r.FullName == person);

        return await rows
            .OrderByDescending(o => o.WorkDate)
            .ToListAsync();
    }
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
    public string? ProjectFolderUrl { get; set; }
    public string? LifecycleStage { get; set; }
    public string? ProjectType { get; set; }
    public List<ProjectAllocationInput>? Allocations { get; set; }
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
    public string? ProjectFolderUrl { get; set; }
    public string? LifecycleStage { get; set; }
    public string? ProjectType { get; set; }
    public List<ProjectAllocationInput>? Allocations { get; set; }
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
    public List<int>? KnownEntryIds { get; set; }   // the entries the page read; left out = not checked
}

public class SaveTimesheetEntryRequest
{
    public DateTime EntryDate { get; set; }
    public string WorkType { get; set; } = "";
    public int? DepartmentId { get; set; }
    public int? ProjectId { get; set; }
    public decimal Hours { get; set; }
    public string? Notes { get; set; }
    public int? TaskId { get; set; }   // kept through a save so hours logged from My Day stay linked
}

public class DeleteTimesheetEntryRequest
{
    public int TimesheetEntryId { get; set; }
}

public class ReplaceTimesheetWeekRequest
{
    public int UserId { get; set; }
    public DateTime WeekStartDate { get; set; }
    public decimal AllocatedHours { get; set; }
    public List<SaveTimesheetEntryRequest> Entries { get; set; } = new();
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

public class SupplierSaveRequest
{
    public string? SupplierName { get; set; }
    public string? VendorCode { get; set; }
}

public class CostReportSaveRequest
{
    public string CostType { get; set; } = "";
    public string? RequisitionNumber { get; set; }
    public DateTime RequisitionDate { get; set; } = DateTime.UtcNow.Date;
    public string? SupplierName { get; set; }
    public decimal Amount { get; set; }
    public int? ProjectId { get; set; }
    public string? AccountCode { get; set; }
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


public class SaveHolidayGroupsRequest
{
    public List<HolidayGroupSaveRequest> Groups { get; set; } = new();
}

public class HolidayGroupSaveRequest
{
    public int? DepartmentHolidayCapId { get; set; }
    public string HolidayGroupName { get; set; } = "";
    public int MaxPeopleOff { get; set; }
    public bool IsActive { get; set; } = true;
    public List<int> UserIds { get; set; } = new();
}

public class CostReportUpdateRequest
{
    public int      CostReportId          { get; set; }
    public string   CostType              { get; set; } = "";
    public string?  RequisitionNumber     { get; set; }
    public DateTime RequisitionDate       { get; set; }
    public string?  SupplierName          { get; set; }
    public decimal  Amount                { get; set; }
    public int?     ProjectId             { get; set; }
    public string?  AccountCode           { get; set; }
    public string?  InternalAccountNumber { get; set; }
    public string?  OpexAccountNumber     { get; set; }
    public string?  CostCentreCode        { get; set; }
    public int?     DepartmentId          { get; set; }
    public string?  Notes                 { get; set; }
}

public class ManagerMessageRequest { public string? Message { get; set; } }

public class CreateUserRequest
{
    public string  Username { get; set; } = ""; public string FullName { get; set; } = "";
    public string? Email { get; set; }          public string Password { get; set; } = "";
    public int? DepartmentId { get; set; }       public int? WorkingPatternId { get; set; }
    public string? SalaryNumber { get; set; }    public decimal? HourlyRate { get; set; }
    public List<string> Roles { get; set; } = new();
}

public class UpdateUserRequest
{
    public int     UserId { get; set; }          public string? Username { get; set; }
    public string  FullName { get; set; } = "";  public string? Email { get; set; }
    public string? Password { get; set; }        public int? DepartmentId { get; set; }
    public int? WorkingPatternId { get; set; }   public bool IsActive { get; set; } = true;
    public string? SalaryNumber { get; set; }    public decimal? HourlyRate { get; set; }
    public List<string> Roles { get; set; } = new();
}

public class UserIdRequest        { public int UserId { get; set; } }
public class ResetPasswordRequest { public int UserId { get; set; } public string NewPassword { get; set; } = ""; }

public class DeleteCostReportRequest { public int CostReportId { get; set; } }
public class SaveUserHolidayGroupAssignmentsRequest { public List<UserHolidayGroupAssignment> Assignments { get; set; } = new(); }
public class UserHolidayGroupAssignment { public int UserId { get; set; } public int HolidayGroupId { get; set; } }
public class TargetUtilisationRequest { public decimal Value { get; set; } }

public class ChangePasswordRequest
{
    public string Username        { get; set; } = "";
    public string CurrentPassword { get; set; } = "";
    public string NewPassword     { get; set; } = "";
}

public class SavePresenceRequest
{
    public int      UserId       { get; set; }
    public DateTime StartDate    { get; set; }
    public DateTime EndDate      { get; set; }
    public string   PresenceType { get; set; } = "";
    public string?  Notes        { get; set; }
}

public class DeletePresenceRequest { public int PresenceEntryId { get; set; } }

public class SaveStandingAllocationRequest
{
    public int     StandingAllocationId { get; set; }
    public int     UserId               { get; set; }
    public string  Label                { get; set; } = "";
    public decimal Percentage           { get; set; }
}

public class DeleteStandingAllocationRequest { public int StandingAllocationId { get; set; } }

public class SaveProjectUpdateRequest
{
    public int    ProjectId  { get; set; }
    public int    UserId     { get; set; }
    public string MonthYear  { get; set; } = "";
    public string UpdateText { get; set; } = "";
    public string? PlannedText { get; set; }
    public bool    IsSubmitted { get; set; } = false;
}

public class SavePriorityRequest
{
    public int     UserPriorityId { get; set; }   // 0 = new
    public int     UserId         { get; set; }
    public string? MonthYear      { get; set; }   // 'YYYY-MM' — new priorities only
    public string? Title          { get; set; }
}

public class AddPriorityUpdateRequest
{
    public int     UserPriorityId { get; set; }
    public int     UserId         { get; set; }
    public string? RagStatus      { get; set; }   // Green / Amber / Red
    public string? UpdateText     { get; set; }
}

public class PriorityActionRequest
{
    public int     UserPriorityId { get; set; }
    public int     UserId         { get; set; }
    public string? Note           { get; set; }   // closing note (close only)
}
public class UpdateProjectDatesRequest
{
    public int       ProjectId     { get; set; }
    public DateTime? StartDate     { get; set; }
    public DateTime? TargetEndDate { get; set; }   // inclusive, same as Projects.TargetEndDate
}

public class SavePhaseRequest
{
    public int        ProjectId      { get; set; }
    public int        ProjectPhaseId { get; set; }   // 0 = new
    public string?    PhaseName      { get; set; }
    public DateTime?  StartDate      { get; set; }
    public DateTime?  EndDate        { get; set; }   // inclusive
    public string?    Notes          { get; set; }
    public List<int>? MemberIds      { get; set; }
    // Hours set for a member on this phase: a budget of its own (e.g. an overrun phase). Missing = none.
    public List<PhaseMemberHours>? MemberHours { get; set; }
}

public class UpdatePhaseDatesRequest
{
    public int       ProjectPhaseId { get; set; }
    public DateTime? StartDate      { get; set; }
    public DateTime? EndDate        { get; set; }   // inclusive
}

public class ShiftPhasesRequest
{
    public int ProjectId { get; set; }
    public int Days      { get; set; }   // + later, - earlier
}

public class PhaseIdRequest { public int ProjectPhaseId { get; set; } }

public class ReorderPhasesRequest
{
    public int        ProjectId { get; set; }
    public List<int>? PhaseIds  { get; set; }   // every phase of the project, first to last
}

public class PhaseMemberHours
{
    public int       UserId { get; set; }
    public decimal?  Hours  { get; set; }
    public DateTime? Start  { get; set; }   // their own dates within the phase; both missing = the whole phase
    public DateTime? End    { get; set; }
}

public class SaveEstimateRequest
{
    public List<EstimateHours>? People { get; set; }
    public string?              Notes  { get; set; }
    // Forecast finish (after the target end date); null clears it. Left alone unless SetForecast.
    public DateTime?            ForecastEnd { get; set; }
    public bool                 SetForecast { get; set; }
}

public class EstimateHours
{
    public int      UserId { get; set; }
    public decimal? Hours  { get; set; }   // null = clear the estimate
}
