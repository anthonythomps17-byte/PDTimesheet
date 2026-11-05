using Microsoft.EntityFrameworkCore;

// ============================================================
// PROJECTS — creating one, shared by POST /api/projects/create (Projects page) and the
// pd_create_project Claude tool, so both number and set it up the same way.
// ============================================================

public static class ProjectOps
{
    public static readonly string[] LifecycleStages = { "Concept", "Development", "Delivery" };

    public static readonly string[] ProjectTypes =
    {
        "Capital Investment", "Process Improvement", "Operational Support",
        "Asset Reliability", "Digital / Automation", "Safety & Compliance",
        "R&D / Innovation", "Cost Reduction", "Capacity Increase", "Quality Improvement"
    };

    // Financial year from 1 April: 2026-05-01 → "2026/27"
    public static string? DeriveFY(DateTime? date)
    {
        if (!date.HasValue) return null;
        var d = date.Value;
        int startYear = d.Month >= 4 ? d.Year : d.Year - 1;
        int endYear = (startYear + 1) % 100;
        return $"{startYear}/{endYear:D2}";
    }

    // A new project's internal order numbers, tidied ("600659, 600660") and checked against every other project's
    public static async Task<(string? Value, string? Error)> CheckOrders(AppDbContext db, string? typed)
    {
        var others = await db.Projects.AsNoTracking().Where(p => p.InternalOrderNumber != null)
            .Select(p => new { p.ProjectName, p.InternalOrderNumber }).ToListAsync();
        return ProjectOrders.Check(typed, others.Select(p => (p.ProjectName, p.InternalOrderNumber)));
    }

    // The next number (PD-NNN-YY), the project, and its team. Budget hours are the team's
    // hours added up (or the explicit value when there's no team). The name is checked by the caller.
    public static async Task<Project> Create(AppDbContext db, ProjectSaveRequest request)
    {
        var allocList = request.Allocations ?? new List<ProjectAllocationInput>();
        decimal? budgetFromAlloc = allocList.Any() ? allocList.Sum(a => a.AllocatedHours) : request.BudgetHours;

        var maxSeq = await db.Projects.MaxAsync(p => (int?)p.ProjectSeq) ?? 0;
        var nextSeq = maxSeq + 1;
        var now = DateTime.UtcNow;

        var project = new Project
        {
            ProjectCode = request.ProjectCode,
            ProjectNumber = $"PD-{nextSeq:D3}-{now:yy}",
            ProjectSeq = nextSeq,
            ProjectName = request.ProjectName,
            ProjectManagerUserId = request.ProjectManagerUserId,
            BudgetHours = budgetFromAlloc,
            BudgetCost = request.BudgetCost,
            InternalOrderNumber = request.InternalOrderNumber,
            StartDate = request.StartDate,
            TargetEndDate = request.TargetEndDate,
            Status = request.Status ?? "Active",
            ProjectFolderUrl = request.ProjectFolderUrl,
            LifecycleStage = request.LifecycleStage,
            ProjectType = request.ProjectType,
            StartFY = DeriveFY(request.StartDate),
            EndFY = DeriveFY(request.TargetEndDate ?? request.StartDate),
            IsActive = true,
            CreatedAt = now
        };
        db.Projects.Add(project);
        await db.SaveChangesAsync();

        foreach (var a in allocList.Where(a => a.UserId > 0))
        {
            db.ProjectAllocations.Add(new ProjectAllocation
            {
                ProjectId = project.ProjectId,
                UserId = a.UserId,
                AllocatedHours = a.AllocatedHours,
                CreatedAt = DateTime.UtcNow
            });
        }
        if (allocList.Any(a => a.UserId > 0)) await db.SaveChangesAsync();
        return project;
    }
}
