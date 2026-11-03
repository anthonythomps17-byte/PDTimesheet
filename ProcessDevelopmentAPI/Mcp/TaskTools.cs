using System.ComponentModel;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE TOOLS — My Tasks. Each runs as the person whose key made the call (McpAccess.Run) and
// uses the same operations as the My Day page (TaskOps), so the rules are the same either way.
// No tool deletes anything.
// ============================================================

[McpServerToolType]
public static class TaskTools
{
    static ILogger Log(ILoggerFactory f) => f.CreateLogger("Mcp");

    // "done", "in progress", "to do" → Done, InProgress, ToDo
    static string? StatusFrom(string? text)
    {
        var s = (text ?? "").Replace(" ", "").Replace("-", "").Replace("_", "");
        return s.Length == 0 ? null : TaskCodes.Statuses.FirstOrDefault(x => x.Equals(s, StringComparison.OrdinalIgnoreCase)) ?? text;
    }

    // The project, "Dept: Engineering" for a department task, or the work type (Training…)
    static string? ProjectOrDept(TaskView v) => v.ProjectName ?? (v.DepartmentName != null ? $"Dept: {v.DepartmentName}" : v.WorkType);

    static async Task<string> Line(AppDbContext db, TaskItem t, McpCaller c)
    {
        var v = (await TaskEndpoints.Views(db, new List<TaskItem> { t }, c.UserId, c.Manager))[0];
        return McpText.TaskLine(t.Id, t.Title, ProjectOrDept(v), t.DueDate, t.EstHours, v.LoggedHours, t.Status, DateTime.Today, t.BlockedReason, v.RemainingHours, v.EstimateText);
    }

    [McpServerTool(Name = "pd_get_my_tasks", ReadOnly = true, Title = "My tasks")]
    [Description(McpText.Intro + "Lists the caller's open tasks from My Day in the PD platform, grouped as Overdue, Today, This week, Later, No date and Blocked. " +
                 "Each line: #id | title | project | due | estimate | status. " + McpText.Scope)]
    public static Task<string> GetMyTasks(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("overdue, today, week (today and the rest of this week) or all. Leave out for overdue, today and this week.")] string? scope = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_my_tasks", FeatureKeys.MyTasks, async c =>
        {
            var today = DateTime.Today;
            var tasks = await db.Tasks.AsNoTracking()
                .Where(t => t.AssigneeId == c.UserId && !t.IsDraft && t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)
                .ToListAsync();
            var views = (await TaskEndpoints.Views(db, tasks, c.UserId, c.Manager)).ToDictionary(v => v.Id);

            var wanted = (scope ?? "").Trim().ToLowerInvariant() switch
            {
                "overdue" => new[] { TaskBuckets.Overdue },
                "today"   => new[] { TaskBuckets.Today },
                "week"    => new[] { TaskBuckets.Today, TaskBuckets.Week },
                "all"     => TaskBuckets.All,
                ""        => new[] { TaskBuckets.Overdue, TaskBuckets.Today, TaskBuckets.Week },
                _         => null
            };
            if (wanted == null) return McpReply.Fail("Scope must be overdue, today, week or all.");

            var titles = new Dictionary<string, string>
            {
                [TaskBuckets.Overdue] = "Overdue", [TaskBuckets.Today] = "Today", [TaskBuckets.Week] = "This week",
                [TaskBuckets.Later] = "Later", [TaskBuckets.NoDate] = "No date", [TaskBuckets.BlockedBucket] = "Blocked"
            };
            var byBucket = tasks.GroupBy(t => TaskBuckets.For(t.Status, t.DueDate, today)).ToDictionary(g => g.Key, g => g.ToList());
            var lines = new List<string>();
            foreach (var b in wanted)
            {
                if (!byBucket.TryGetValue(b, out var list) || list.Count == 0) continue;
                lines.Add($"{titles[b]} ({list.Count}):");
                lines.AddRange(list.OrderBy(t => t.DueDate ?? DateTime.MaxValue).ThenBy(t => t.Id).Select(t =>
                    McpText.TaskLine(t.Id, t.Title, ProjectOrDept(views[t.Id]), t.DueDate, t.EstHours, views[t.Id].LoggedHours, t.Status, today, t.BlockedReason, views[t.Id].RemainingHours, views[t.Id].EstimateText)));
            }
            var others = TaskBuckets.All.Except(wanted).Where(b => byBucket.ContainsKey(b))
                .Select(b => $"{byBucket[b].Count} {titles[b].ToLowerInvariant()}").ToList();
            if (lines.Count == 0) lines.Add("Nothing open for that.");
            if (others.Count > 0) lines.Add($"Not shown: {string.Join(", ", others)} (scope all shows everything).");
            return new McpReply(string.Join("\n", lines));
        });

    [McpServerTool(Name = "pd_add_task", Title = "Add a task")]
    [Description(McpText.Intro + "Adds a task to the caller's My Day. The project can be part of its name; if that matches more than one open project nothing is added " +
                 "and the reply lists them so you can ask which. A task can be for a department instead of a project: its hours then go to Department support. " +
                 "Due defaults to today: for work that isn't urgent, ask when it's needed by, and give a start date if it can't or shouldn't begin yet, because the week planner only plans a task between its start and due dates. For a task that comes out of research, set fromResearch and give its source links. " + McpText.Scope)]
    public static Task<string> AddTask(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("What needs doing")] string title,
        [Description("Project name or part of it, e.g. 'coating'. Leave out for a non-project task.")] string? project = null,
        [Description("Due date: 2026-10-30, 30/10/2026, today, tomorrow, fri, or nodate. Leave out for today.")] string? due = null,
        [Description("Estimated hours, e.g. 1.5")] decimal? estHours = null,
        [Description("Notes")] string? notes = null,
        [Description("Department name or part of it, for department support work instead of a project, e.g. 'engineering'")] string? department = null,
        [Description("Admin, Training, Reporting or Other, for work that isn't for a project or a department")] string? workType = null,
        [Description("true when the task comes out of research you did: it's marked as from research")] bool fromResearch = false,
        [Description("Source links for a task from research; added to its notes")] string[]? links = null,
        [Description("Start date, when it can't or shouldn't begin before then: 2026-11-16, 16/11/2026, mon. Leave out to start now.")] string? start = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_add_task", FeatureKeys.MyTasks, async c =>
        {
            if (!string.IsNullOrWhiteSpace(project) && !string.IsNullOrWhiteSpace(department))
                return McpReply.Fail("A task is for a project or a department, not both. Nothing was added.");
            var workTypeError = TaskOps.CheckWorkType(string.IsNullOrWhiteSpace(project) ? null : 0, string.IsNullOrWhiteSpace(department) ? null : 0, workType);
            if (workTypeError != null) return McpReply.Fail(workTypeError + " Nothing was added.");
            int? departmentId = null;
            if (!string.IsNullOrWhiteSpace(department))
            {
                var depts = await db.Departments.AsNoTracking().Where(d => d.IsActive).ToListAsync();
                var exact = depts.Where(d => d.DepartmentName.Equals(department.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
                var found = exact.Count > 0 ? exact : depts.Where(d => d.DepartmentName.Contains(department.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
                if (found.Count == 0)
                    return McpReply.Fail($"No department matches \"{department}\". Nothing was added. Departments: {string.Join("; ", depts.Select(d => d.DepartmentName).OrderBy(n => n))}.");
                if (found.Count > 1)
                    return McpReply.Fail($"\"{department}\" matches {found.Count} departments: {string.Join("; ", found.Select(d => d.DepartmentName))}. Nothing was added. Which one?", "ambiguous department");
                departmentId = found[0].DepartmentId;
            }

            int? projectId = null;
            if (!string.IsNullOrWhiteSpace(project))
            {
                var open = await TaskOps.OpenProjects(db);
                var match = ProjectMatcher.Match(project, open);
                if (match.Kind == ProjectMatchKind.None)
                    return McpReply.Fail($"No open project matches \"{project}\". Nothing was added. Leave the project out, or try another part of its name.");
                if (match.Kind == ProjectMatchKind.Ambiguous)
                {
                    var names = open.Where(p => p.Name.Contains(project.Trim(), StringComparison.OrdinalIgnoreCase)).Select(p => p.Name).Take(10);
                    return McpReply.Fail($"\"{project}\" matches {match.Count} open projects: {string.Join("; ", names)}. Nothing was added. Which one?", "ambiguous project");
                }
                projectId = match.ProjectId;
            }

            DateTime? dueDate = DateTime.Today;
            if (!string.IsNullOrWhiteSpace(due) && !McpText.TryDue(due, DateTime.Today, out dueDate))
                return McpReply.Fail($"Couldn't read the due date \"{due}\". Use 2026-10-30, 30/10/2026, today, tomorrow or a weekday. Nothing was added.");

            DateTime? startDate = null;
            if (!string.IsNullOrWhiteSpace(start) && !McpText.TryDue(start, DateTime.Today, out startDate))
                return McpReply.Fail($"Couldn't read the start date \"{start}\". Use 2026-11-16, 16/11/2026 or a weekday. Nothing was added.");

            var sources = NoteCodes.CleanLinks(links);
            if (sources.Count > 0) notes = (string.IsNullOrWhiteSpace(notes) ? "" : notes.TrimEnd() + "\n\n") + "Sources:\n" + string.Join("\n", sources);
            var (task, error) = await TaskOps.Create(db, c.UserId, title, notes, projectId, null, dueDate, estHours,
                fromResearch ? TaskCodes.Research : TaskCodes.Mcp, departmentId: departmentId, workType: workType, start: startDate);
            if (error != null) return McpReply.Fail(error);
            return new McpReply($"Added {await Line(db, task!, c)}");
        });

    [McpServerTool(Name = "pd_update_task", Title = "Update a task")]
    [Description(McpText.Intro + "Changes one of the caller's tasks: its status, its start or due date, and/or adds a comment. The week planner only plans a task between its start and due dates. For status Blocked the comment is the reason. " +
                 "Can also set how many hours are left (remainingHours): logged hours are fact, hours left are the person's own judgement. Returns the task's updated line. " + McpText.Scope)]
    public static Task<string> UpdateTask(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("The task number, e.g. 142 for #142")] int taskId,
        [Description("ToDo, InProgress, Blocked, Done or Cancelled")] string? status = null,
        [Description("New due date: 2026-10-30, 30/10/2026, today, tomorrow, fri, or nodate to clear it")] string? dueDate = null,
        [Description("A progress note; for Blocked, what it's blocked by")] string? comment = null,
        [Description("Hours still to do on the task, e.g. 3 (0 is allowed; it doesn't close the task)")] decimal? remainingHours = null,
        [Description("New start date: 2026-11-16, 16/11/2026, mon, or nodate to clear it")] string? startDate = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_update_task", FeatureKeys.MyTasks, async c =>
        {
            if (string.IsNullOrWhiteSpace(status) && string.IsNullOrWhiteSpace(dueDate) && string.IsNullOrWhiteSpace(startDate) && string.IsNullOrWhiteSpace(comment) && remainingHours == null)
                return McpReply.Fail("Give a status, a start or due date, hours left or a comment.");
            var (task, why, _) = await TaskOps.Find(db, taskId, c.UserId, c.Manager);
            if (task == null) return McpReply.Fail(why!);

            var done = new List<string>();
            if (!string.IsNullOrWhiteSpace(startDate))
            {
                if (!McpText.TryDue(startDate, DateTime.Today, out var s))
                    return McpReply.Fail($"Couldn't read the start date \"{startDate}\". Nothing was changed.");
                // Checked against the new due date when that's being changed too
                DateTime? due = task.DueDate;
                if (!string.IsNullOrWhiteSpace(dueDate) && !McpText.TryDue(dueDate, DateTime.Today, out due))
                    return McpReply.Fail($"Couldn't read the due date \"{dueDate}\". Nothing was changed.");
                var error = TaskOps.CheckStart(s, due);
                if (error != null) return McpReply.Fail(error + " Nothing was changed.");
                task.StartDate = s;
                task.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                done.Add(s == null ? "start date cleared" : $"starts {McpText.Day(s.Value)}");
            }
            if (!string.IsNullOrWhiteSpace(dueDate))
            {
                if (!McpText.TryDue(dueDate, DateTime.Today, out var d))
                    return McpReply.Fail($"Couldn't read the due date \"{dueDate}\". Nothing was changed.");
                var error = await TaskOps.SetDue(db, task, d);
                if (error != null) return McpReply.Fail(error);
                done.Add(d == null ? "due date cleared" : $"due {McpText.Day(d.Value)}");
            }
            if (remainingHours != null)
            {
                var error = TaskOps.SetRemaining(task, remainingHours);
                if (error != null) return McpReply.Fail(error + (done.Count > 0 ? $" ({string.Join(", ", done)} was saved.)" : ""));
                await db.SaveChangesAsync();
                done.Add($"{McpText.Hours(remainingHours.Value)} left");
            }
            if (!string.IsNullOrWhiteSpace(status))
            {
                var s = StatusFrom(status);
                var blocked = s == TaskCodes.Blocked;
                var (error, message) = await TaskOps.SetStatus(db, task, c.UserId, s, blocked ? comment : null, blocked ? null : comment);
                if (error != null) return McpReply.Fail(error + (done.Count > 0 ? $" ({string.Join(", ", done)} was saved.)" : ""));
                done.Add(message.TrimEnd('.').ToLowerInvariant() + (comment != null ? " with your comment" : ""));
            }
            else if (!string.IsNullOrWhiteSpace(comment))
            {
                var error = await TaskOps.AddComment(db, task, c.UserId, comment);
                if (error != null) return McpReply.Fail(error);
                done.Add("comment added");
            }
            var summary = string.Join("; ", done);
            return new McpReply($"{char.ToUpperInvariant(summary[0])}{summary[1..]}.\n{await Line(db, task, c)}");
        });

    [McpServerTool(Name = "pd_log_time", Title = "Log hours to the timesheet")]
    [Description(McpText.Intro + "Logs hours against one of the caller's tasks on their PD timesheet (the task's project, Department support for a department task, " +
                 "or Admin/Training/Reporting/Other for a task with neither). Same rules as the timesheet page: quarter hours, at most 15h per entry, no future dates, not on a submitted week. " +
                 "Returns the timesheet total for that day and the hours left. Ask the person how much is left on the task (suggest what was left less these hours) " +
                 "and pass it as remainingHours, or finished=true if the task is done (that marks it Done). Logging past the estimate is fine; the reply flags the overrun. " + McpText.Scope)]
    public static Task<string> LogTime(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        AllocatedHoursForWeek allocated,
        [Description("The task number, e.g. 142")] int taskId,
        [Description("Hours, in quarter hours, e.g. 1.5")] decimal hours,
        [Description("The day worked: 2026-10-28, 28/10/2026, today or a weekday. Leave out for today.")] string? date = null,
        [Description("Only for a task without a project: Admin, Training, Reporting or Other (default Other)")] string? workType = null,
        [Description("Hours still to do after this, in the person's own judgement. Leave out to take these hours off what was left.")] decimal? remainingHours = null,
        [Description("true when the task is finished: nothing left, and it is marked Done")] bool finished = false) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_log_time", FeatureKeys.MyTasks, async c =>
        {
            var task = await db.Tasks.FindAsync(taskId);
            if (task == null || task.IsDraft) return McpReply.Fail("Task not found.");
            DateTime? day = DateTime.Today;
            if (!string.IsNullOrWhiteSpace(date) && (!McpText.TryDue(date, DateTime.Today, out day) || day == null))
                return McpReply.Fail($"Couldn't read the date \"{date}\". Nothing was logged.");
            // A weekday name means the most recent one, not the next
            if (day > DateTime.Today && !string.IsNullOrWhiteSpace(date) && !date.Contains('/') && !date.Contains('-')) day = day.Value.AddDays(-7);

            var result = await TaskOps.LogTime(db, allocated, task, c.UserId, hours, day, workType ?? (task.ProjectId == null && task.DepartmentId == null ? "Other" : null), null,
                remainingHours, finished);
            return result.Error != null ? McpReply.Fail(result.Error) : new McpReply(result.Message);
        });

    [McpServerTool(Name = "pd_get_team_summary", ReadOnly = true, Title = "Team summary")]
    [Description(McpText.Intro + "For managers: per person, tasks completed in the period, open tasks due today, overdue and blocked. " + McpText.Scope)]
    public static Task<string> GetTeamSummary(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs,
        [Description("yesterday or week (this week so far). Default yesterday.")] string? period = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_team_summary", FeatureKeys.MyTasks, async c =>
        {
            if (!c.Manager) return McpReply.Fail("Only managers can see the team summary.", "not a manager");
            var today = DateTime.Today;
            var (from, to, label) = (period ?? "yesterday").Trim().ToLowerInvariant() switch
            {
                "week" => (today.AddDays(-(((int)today.DayOfWeek + 6) % 7)), today.AddDays(1), "this week"),
                "yesterday" or "" => (today.AddDays(-1), today, "yesterday"),
                _ => (DateTime.MinValue, DateTime.MinValue, "")
            };
            if (label == "") return McpReply.Fail("Period must be yesterday or week.");
            var fromUtc = from.ToUniversalTime();
            var toUtc = to.ToUniversalTime();

            var rows = await db.Tasks.AsNoTracking()
                .Where(t => t.AssigneeId != null && !t.IsDraft &&
                            ((t.Status == TaskCodes.Done && t.CompletedAt >= fromUtc && t.CompletedAt < toUtc) ||
                             (t.Status != TaskCodes.Done && t.Status != TaskCodes.Cancelled)))
                .Select(t => new { AssigneeId = t.AssigneeId!.Value, t.Status, t.DueDate })
                .ToListAsync();
            var ids = rows.Select(r => r.AssigneeId).Distinct().ToList();
            var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.UserId) && u.IsActive).ToDictionaryAsync(u => u.UserId, u => u.FullName);

            var lines = rows.Where(r => names.ContainsKey(r.AssigneeId)).GroupBy(r => r.AssigneeId)
                .Select(g => new
                {
                    Name = names[g.Key],
                    Done = g.Count(r => r.Status == TaskCodes.Done),
                    DueToday = g.Count(r => r.Status != TaskCodes.Done && r.Status != TaskCodes.Blocked && r.DueDate == today),
                    Overdue = g.Count(r => TaskBuckets.IsOverdue(r.Status, r.DueDate, today)),
                    Blocked = g.Count(r => r.Status == TaskCodes.Blocked)
                })
                .OrderBy(p => p.Name)
                .Select(p => $"{p.Name}: {p.Done} done {label}, {p.DueToday} due today, {p.Overdue} overdue, {p.Blocked} blocked")
                .ToList();
            return new McpReply(lines.Count == 0 ? "No one has tasks on My Day yet." : string.Join("\n", lines));
        });
}
