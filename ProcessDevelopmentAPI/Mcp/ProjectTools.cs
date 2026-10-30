using System.ComponentModel;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE TOOLS — Projects. Look projects up, create one (managers and admins, like the
// + New project button), and write a project's monthly update (its manager or an admin, like
// the Projects page). Meeting minutes for a project go through pd_create_meeting_draft.
// ============================================================

public record McpTeamInput(
    [property: Description("A PD person's name")] string Person,
    [property: Description("Hours planned for them on the project")] decimal Hours);

[McpServerToolType]
public static class ProjectTools
{
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");
    static ILogger Log(ILoggerFactory f) => f.CreateLogger("Mcp");

    static string Date(DateTime? d) => d?.ToString("dd/MM/yyyy", Uk) ?? "no date";
    static string Hours(decimal h) => h.ToString("0.#", Uk) + "h";
    static string Short(string? text, int max) =>
        string.IsNullOrWhiteSpace(text) ? "" : text.Trim().Length <= max ? text.Trim() : text.Trim()[..max].TrimEnd() + "…";

    // "Delivery" from "delivery"; null when it isn't one of the options
    static string? Pick(string? text, string[] options) =>
        options.FirstOrDefault(o => o.Equals((text ?? "").Trim(), StringComparison.OrdinalIgnoreCase));

    [McpServerTool(Name = "pd_get_projects", ReadOnly = true, Title = "Projects")]
    [Description(McpText.Intro + "With no project: lists open projects as number | name | manager | stage | type | status | dates. " +
                 "With a project: its details, team and planned hours, hours logged, phases, latest monthly update and recent meetings. " + McpText.Scope)]
    public static Task<string> GetProjects(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("Project name or part of it, for one project's details. Leave out for the list.")] string? project = null,
        [Description("Include completed and on-hold projects in the list (default false)")] bool includeClosed = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_projects", null, async c =>
        {
            var names = await db.Users.AsNoTracking().ToDictionaryAsync(u => u.UserId, u => u.FullName);
            string Person(int? id) => id != null && names.TryGetValue(id.Value, out var n) ? n : "no manager";

            if (string.IsNullOrWhiteSpace(project))
            {
                var list = (await db.Projects.AsNoTracking().Where(p => p.IsActive).ToListAsync())
                    .Where(p => includeClosed || TaskOps.IsOpenProject(p) && p.Status != "On Hold")
                    .OrderBy(p => p.ProjectSeq ?? int.MaxValue).ThenBy(p => p.ProjectName).ToList();
                if (list.Count == 0) return new McpReply("No open projects.");
                var lines = list.Select(p => string.Join(" | ",
                    p.ProjectNumber ?? $"#{p.ProjectId}", p.ProjectName, Person(p.ProjectManagerUserId),
                    p.LifecycleStage ?? "no stage", p.ProjectType ?? "no type", p.Status ?? "Active",
                    $"{Date(p.StartDate)} to {Date(p.TargetEndDate)}"));
                return new McpReply($"{list.Count} {(includeClosed ? "" : "open ")}projects:\n{string.Join("\n", lines)}");
            }

            var (id, _, problem) = await MeetingTools.FindProject(db, project, openOnly: false);
            if (id == null) return McpReply.Fail(problem!);
            var p = await db.Projects.AsNoTracking().FirstAsync(x => x.ProjectId == id);

            var team = await db.ProjectAllocations.AsNoTracking().Where(a => a.ProjectId == id).ToListAsync();
            var logged = await db.TimesheetEntries.AsNoTracking().Where(e => e.ProjectId == id).SumAsync(e => (decimal?)e.Hours) ?? 0m;
            var phases = await db.ProjectPhases.AsNoTracking().Where(ph => ph.ProjectId == id).OrderBy(ph => ph.SortOrder).ThenBy(ph => ph.StartDate).ToListAsync();
            var update = await db.ProjectUpdates.AsNoTracking().Where(u => u.ProjectId == id).OrderByDescending(u => u.MonthYear).FirstOrDefaultAsync();
            var meetings = await db.Meetings.AsNoTracking().Where(m => m.ProjectId == id).OrderByDescending(m => m.MeetingDate).Take(3).ToListAsync();
            var meetingCount = await db.Meetings.CountAsync(m => m.ProjectId == id);
            var openActions = await db.Tasks.CountAsync(t => t.ProjectId == id && t.MeetingId != null && !t.IsDraft
                && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled);

            var text = new List<string>
            {
                $"{p.ProjectNumber ?? $"#{p.ProjectId}"} {p.ProjectName}",
                $"Manager: {Person(p.ProjectManagerUserId)} · Stage: {p.LifecycleStage ?? "not set"} · Type: {p.ProjectType ?? "not set"} · " +
                $"Status: {(p.IsActive ? p.Status ?? "Active" : "Inactive")}",
                $"Dates: {Date(p.StartDate)} to {Date(p.TargetEndDate)}" + (p.StartFY != null ? $" (FY {p.StartFY}{(p.EndFY != null && p.EndFY != p.StartFY ? $" to {p.EndFY}" : "")})" : ""),
                $"Internal order: {(string.IsNullOrWhiteSpace(p.InternalOrderNumber) ? "none" : p.InternalOrderNumber)}",
                team.Count == 0 ? "Team: none planned"
                    : $"Team: {string.Join(", ", team.Select(a => $"{Person(a.UserId)} {Hours(a.AllocatedHours)}"))} (planned {Hours(team.Sum(a => a.AllocatedHours))})",
                $"Hours logged: {Hours(logged)}" + (p.BudgetHours > 0 ? $" of {Hours(p.BudgetHours.Value)} budget" : "")
            };
            if (phases.Count > 0)
                text.Add($"Phases: {string.Join("; ", phases.Select(ph => $"{ph.PhaseName} {Date(ph.StartDate)} to {Date(ph.EndDate)}"))}");
            if (!string.IsNullOrWhiteSpace(p.ProjectFolderUrl)) text.Add($"Folder: {p.ProjectFolderUrl}");
            text.Add(update == null ? "Monthly update: none yet"
                : $"Latest monthly update ({update.MonthYear}, {(update.IsSubmitted ? "submitted" : "draft")}): {Short(update.UpdateText, 600)}" +
                  (string.IsNullOrWhiteSpace(update.PlannedText) ? "" : $"\nPlanned next: {Short(update.PlannedText, 400)}"));
            text.Add(meetingCount == 0 ? "Meetings: none"
                : $"Meetings: {meetingCount}, {openActions} open actions. Latest: " +
                  string.Join("; ", meetings.Select(m => $"#{m.Id} {m.Title} {Date(m.MeetingDate)} ({m.Status})")));
            return new McpReply(string.Join("\n", text));
        });

    [McpServerTool(Name = "pd_create_project", Title = "Create a project")]
    [Description(McpText.Intro + "Creates a new active project in the PD platform with the next project number, the same as + New project on the " +
                 "Projects page. Managers and admins only. People are matched to PD users by name. Budget cost is set in the app. " +
                 "Check the details with the user before calling: this creates a real project, not a draft.")]
    public static Task<string> CreateProject(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("Project name")] string name,
        [Description("Project manager: a PD person's name. Leave out for yourself.")] string? manager = null,
        [Description("Project type: Capital Investment, Process Improvement, Operational Support, Asset Reliability, Digital / Automation, " +
                     "Safety & Compliance, R&D / Innovation, Cost Reduction, Capacity Increase or Quality Improvement")] string? type = null,
        [Description("Lifecycle stage: Concept, Development or Delivery")] string? stage = null,
        [Description("Start date: 2026-11-02 or 02/11/2026")] string? start = null,
        [Description("Target end date: 2027-05-28 or 28/05/2027")] string? end = null,
        [Description("Internal order number")] string? internalOrder = null,
        [Description("Link to the project folder (SharePoint / OneDrive)")] string? folderUrl = null,
        [Description("The team and each person's planned hours; budget hours are their total")] McpTeamInput[]? team = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_create_project", null, async c =>
        {
            if (!c.Manager) return McpReply.Fail("Only managers and admins can create projects. Nothing was created.", "not manager");
            var title = TaskOps.Clean(name, 250);
            if (title == null) return McpReply.Fail("Give the project a name. Nothing was created.");

            var same = (await db.Projects.AsNoTracking().Where(p => p.IsActive).ToListAsync())
                .FirstOrDefault(p => p.ProjectName.Trim().Equals(title, StringComparison.OrdinalIgnoreCase));
            if (same != null) return McpReply.Fail($"{same.ProjectNumber} \"{same.ProjectName}\" already exists. Nothing was created.", "duplicate name");

            var people = (await db.Users.AsNoTracking().Where(u => u.IsActive).Select(u => new { u.UserId, u.FullName }).ToListAsync())
                .Select(u => (u.UserId, u.FullName)).ToList();
            string? problem = null;
            int? Find(string typed, string what)
            {
                var m = PeopleMatcher.Match(typed, people);
                if (m.Kind == PersonMatchKind.Single) return m.Id;
                problem ??= m.Kind == PersonMatchKind.Ambiguous
                    ? $"\"{typed}\" ({what}) could be {string.Join(" or ", m.Candidates)}. Which one?"
                    : $"No PD person matches \"{typed}\" ({what}).";
                return null;
            }

            var managerId = string.IsNullOrWhiteSpace(manager) ? c.UserId : Find(manager, "manager");
            var projectType = string.IsNullOrWhiteSpace(type) ? null : Pick(type, ProjectOps.ProjectTypes);
            if (!string.IsNullOrWhiteSpace(type) && projectType == null)
                problem ??= $"\"{type}\" isn't a project type. Use one of: {string.Join(", ", ProjectOps.ProjectTypes)}.";
            var lifecycle = string.IsNullOrWhiteSpace(stage) ? null : Pick(stage, ProjectOps.LifecycleStages);
            if (!string.IsNullOrWhiteSpace(stage) && lifecycle == null)
                problem ??= $"\"{stage}\" isn't a stage. Use Concept, Development or Delivery.";

            var today = DateTime.Today;
            DateTime? startDate = null, endDate = null;
            if (!string.IsNullOrWhiteSpace(start) && !McpText.TryDue(start, today, out startDate)) problem ??= $"Couldn't read the start date \"{start}\".";
            if (!string.IsNullOrWhiteSpace(end) && !McpText.TryDue(end, today, out endDate)) problem ??= $"Couldn't read the end date \"{end}\".";
            if (startDate != null && endDate != null && endDate < startDate) problem ??= "The end date is before the start date.";

            var allocations = new List<ProjectAllocationInput>();
            foreach (var t in team ?? Array.Empty<McpTeamInput>())
            {
                if (string.IsNullOrWhiteSpace(t.Person)) continue;
                if (t.Hours < 0 || t.Hours > 5000) { problem ??= $"{t.Person}'s hours must be between 0 and 5000."; continue; }
                var uid = Find(t.Person, "team");
                if (uid == null) continue;
                if (allocations.Any(a => a.UserId == uid)) { problem ??= $"{t.Person} is in the team twice."; continue; }
                allocations.Add(new ProjectAllocationInput { UserId = uid.Value, AllocatedHours = Math.Round(t.Hours, 2) });
            }
            if (problem != null) return McpReply.Fail(problem + " Nothing was created.");

            var created = await ProjectOps.Create(db, new ProjectSaveRequest
            {
                ProjectName = title,
                ProjectManagerUserId = managerId,
                ProjectType = projectType,
                LifecycleStage = lifecycle,
                StartDate = startDate,
                TargetEndDate = endDate,
                InternalOrderNumber = TaskOps.Clean(internalOrder, 100),
                ProjectFolderUrl = TaskOps.Clean(folderUrl, 1000),
                Status = "Active",
                Allocations = allocations
            });
            var managerName = people.FirstOrDefault(p => p.UserId == managerId).FullName ?? "no manager";
            return new McpReply(
                $"Created {created.ProjectNumber} \"{created.ProjectName}\": manager {managerName}, {lifecycle ?? "no stage"}, {projectType ?? "no type"}, " +
                $"{Date(startDate)} to {Date(endDate)}, " +
                (allocations.Count == 0 ? "no team yet." : $"team of {allocations.Count} with {Hours(allocations.Sum(a => a.AllocatedHours))} planned.") +
                " Set the budget cost and anything else on the Projects page.");
        });

    [McpServerTool(Name = "pd_add_project_update", Title = "Write a project's monthly update")]
    [Description(McpText.Intro + "Writes a project's monthly update (progress this month, and what's planned next), as on the Projects page. " +
                 "Only the project's manager or an admin can. By default the text is added to the end of that month's update, " +
                 "and it stays a draft unless submit is true.")]
    public static Task<string> AddProjectUpdate(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("Project name or part of it")] string project,
        [Description("Progress this month")] string? progress = null,
        [Description("What's planned for next month")] string? plans = null,
        [Description("Month, e.g. October 2026 or 2026-10. Default this month.")] string? month = null,
        [Description("Replace that month's text instead of adding to it (default false)")] bool replace = false,
        [Description("Submit the update instead of leaving it a draft (default false)")] bool submit = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_add_project_update", null, async c =>
        {
            var progressText = string.IsNullOrWhiteSpace(progress) ? null : progress.Trim();
            var plansText = string.IsNullOrWhiteSpace(plans) ? null : plans.Trim();
            if (progressText == null && plansText == null) return McpReply.Fail("Give the progress and/or the plans. Nothing was saved.");

            var (id, name, problem) = await MeetingTools.FindProject(db, project, openOnly: false);
            if (id == null) return McpReply.Fail(problem! + " Nothing was saved.");
            var p = await db.Projects.AsNoTracking().FirstAsync(x => x.ProjectId == id);
            if (p.ProjectManagerUserId != c.UserId && !FeatureAuth.IsAdmin(http.HttpContext!.User))
                return McpReply.Fail($"Only {name}'s project manager or an admin can write its updates. Nothing was saved.", "not manager");

            if (!McpText.TryMonth(month, DateTime.Today, out var first)) return McpReply.Fail($"Couldn't read the month \"{month}\". Nothing was saved.");
            var monthYear = first.ToString("yyyy-MM", CultureInfo.InvariantCulture);
            string? Join(string? had, string? add) =>
                add == null ? had : replace || string.IsNullOrWhiteSpace(had) ? add : had.TrimEnd() + "\n\n" + add;

            var row = await db.ProjectUpdates.FirstOrDefaultAsync(u => u.ProjectId == id && u.MonthYear == monthYear);
            var added = row == null;
            if (row == null)
            {
                row = new ProjectUpdate { ProjectId = id.Value, MonthYear = monthYear, CreatedAt = DateTime.UtcNow };
                db.ProjectUpdates.Add(row);
            }
            row.UpdateText = Join(row.UpdateText, progressText) ?? "";
            row.PlannedText = Join(row.PlannedText, plansText);
            row.IsSubmitted = submit || row.IsSubmitted;
            row.CreatedByUserId = c.UserId;
            row.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();

            var how = added ? "Saved" : replace ? "Replaced" : "Added to";
            return new McpReply($"{how} the {first:MMMM yyyy} update for {name}" +
                (row.IsSubmitted ? ", which is submitted." : ", as a draft: submit it on the Projects page when it's ready."));
        });
}
