using System.ComponentModel;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE TOOLS — Meetings. A meeting made here is always a draft: it's issued (and its actions
// sent to people's My Day) only from the app. Uses MeetingOps, like the Meetings page.
// ============================================================

public record McpActionInput(
    [property: Description("What needs doing")] string Text,
    [property: Description("Who: a PD person's name, or a name and company for someone outside PD")] string? Owner,
    [property: Description("Due date: 2026-11-06, 06/11/2026, tomorrow, fri")] string? Due);

[McpServerToolType]
public static class MeetingTools
{
    static ILogger Log(ILoggerFactory f) => f.CreateLogger("Mcp");

    // A project by name or part of it; null when not found, with the reply to give
    internal static async Task<(int? Id, string? Name, string? Problem)> FindProject(AppDbContext db, string text, bool openOnly)
    {
        var all = (await db.Projects.AsNoTracking().ToListAsync()).Where(p => openOnly ? TaskOps.IsOpenProject(p) : p.IsActive)
            .Select(p => (p.ProjectId, p.ProjectName)).ToList();
        var match = ProjectMatcher.Match(text, all);
        if (match.Kind == ProjectMatchKind.Single) return (match.ProjectId, all.First(p => p.ProjectId == match.ProjectId).ProjectName, null);
        if (match.Kind == ProjectMatchKind.None) return (null, null, $"No project matches \"{text}\".");
        var names = all.Where(p => p.ProjectName.Contains(text.Trim(), StringComparison.OrdinalIgnoreCase)).Select(p => p.ProjectName).Take(10);
        return (null, null, $"\"{text}\" matches {match.Count} projects: {string.Join("; ", names)}. Which one?");
    }

    [McpServerTool(Name = "pd_get_project_actions", ReadOnly = true, Title = "Project actions")]
    [Description(McpText.Intro + "Lists a project's open actions, as on its Actions tab: its meeting actions and its other tasks. " +
                 "#id | action | owner | due | status | the meeting it came from (or when the task was added). " +
                 "Leave the project out for the caller's own actions from every meeting. The reply ends with a link to the Actions page in the app, filtered the same way: give it to the user. " + McpText.Scope)]
    public static Task<string> GetProjectActions(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("Project name or part of it. Leave out for your own actions across all meetings.")] string? project = null,
        [Description("Only actions not done yet (default true)")] bool openOnly = true) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_get_project_actions", FeatureKeys.Meetings, async c =>
        {
            int? projectId = null;
            var projectName = "Your meeting actions";
            if (!string.IsNullOrWhiteSpace(project))
            {
                (projectId, var name, var problem) = await FindProject(db, project, openOnly: false);
                if (projectId == null) return McpReply.Fail(problem!);
                projectName = name!;
            }
            var today = DateTime.Today;
            var rows = (projectId != null ? await CarryForwardData.ProjectActionsAndTasks(db, features, projectId.Value)
                    : await CarryForwardData.ProjectActions(db, features, null, ownerId: c.UserId))
                .Where(r => !openOnly || TaskCodes.IsOpen(r.Status)).ToList();
            var link = $"Open on the Actions page: {(config["Meetings:AppUrl"] ?? "http://192.168.3.240:8080/").TrimEnd('/')}/#actions/{(projectId != null ? projectId.Value.ToString() : "mine")}";
            if (rows.Count == 0) return new McpReply($"{projectName}: no {(openOnly ? "open " : "")}actions.\n{link}");
            var lines = rows.Select(r => string.Join(" | ",
                $"#{r.TaskId}", r.Text, r.OwnerName + (r.NoMyTasks ? " (no My Tasks: chase manually)" : ""),
                McpText.DueText(r.DueDate, r.Status, today),
                r.Status == TaskCodes.Blocked && r.BlockedReason != null ? $"Blocked: {r.BlockedReason}"
                    : r.Status == TaskCodes.WithOthers ? $"With {r.WithName}, {HandOffRules.ChaseText(r.NextChaseDate, today)}{(r.ChaseCount > 0 ? $", chased {r.ChaseCount}×" : "")}"
                    : r.Status,
                r.SourceMeetingId == 0 ? $"task added {r.SourceMeetingDate:dd/MM/yyyy}" : $"from {r.SourceMeetingTitle} {r.SourceMeetingDate:dd/MM/yyyy}"));
            return new McpReply($"{projectName} ({rows.Count}):\n{string.Join("\n", lines)}\n{link}");
        });

    [McpServerTool(Name = "pd_create_meeting_draft", Title = "Draft a meeting")]
    [Description(McpText.Intro + "Creates a DRAFT meeting in the PD platform with attendees, minutes (markdown), decisions and actions, and returns a link to review " +
                 "and issue it in the app. Nothing is sent to anyone and no action reaches My Day until someone issues it there. " +
                 "People are matched to PD users by name; anyone else is recorded as outside PD. Research or context goes in background, never in the minutes: " +
                 "the minutes are only what the meeting said and decided. Suggested actions from research stay drafts until the meeting is issued. " + McpText.Scope)]
    public static Task<string> CreateMeetingDraft(IHttpContextAccessor http, AppDbContext db, FeatureService features, ILoggerFactory logs, IConfiguration config,
        [Description("Meeting title")] string title,
        [Description("Project name or part of it. Leave out for a general / team meeting.")] string? project = null,
        [Description("When: 2026-10-28T14:00, 2026-10-28, 28/10/2026, today. Leave out for now.")] string? date = null,
        [Description("Where, e.g. PD office or Teams")] string? location = null,
        [Description("Who attended: PD people's names, or names (and company) of people outside PD. You are added anyway.")] string[]? attendees = null,
        [Description("Apologies: people who couldn't come")] string[]? apologies = null,
        [Description("The minutes, in markdown (# headings, - bullets, **bold**)")] string? minutes = null,
        [Description("Decisions made, one per item")] string[]? decisions = null,
        [Description("Actions agreed")] McpActionInput[]? actions = null,
        [Description("Background / research for the meeting in markdown, kept in its own section and never in the minutes. " + McpText.ResearchRules)] string? background = null) =>
        McpAccess.Run(http, db, features, Log(logs), "pd_create_meeting_draft", FeatureKeys.Meetings, async c =>
        {
            var today = DateTime.Today;
            var notes = new List<string>();

            int? projectId = null;
            if (!string.IsNullOrWhiteSpace(project))
            {
                var (id, _, problem) = await FindProject(db, project, openOnly: true);
                if (id == null) return McpReply.Fail(problem! + " Nothing was created.");
                projectId = id;
            }

            DateTime when = DateTime.Now.Date.AddHours(DateTime.Now.Hour);
            if (!string.IsNullOrWhiteSpace(date))
            {
                if (DateTime.TryParseExact(date.Trim(), new[] { "yyyy-MM-ddTHH:mm", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-dd HH:mm", "dd/MM/yyyy HH:mm" },
                        CultureInfo.InvariantCulture, DateTimeStyles.None, out var at)) when = at;
                else if (McpText.TryDue(date, today, out var d) && d != null) when = d.Value;
                else return McpReply.Fail($"Couldn't read the date \"{date}\". Nothing was created.");
            }

            var people = await db.Users.AsNoTracking().Where(u => u.IsActive).Select(u => new { u.UserId, u.FullName }).ToListAsync();
            var list = people.Select(p => (p.UserId, p.FullName)).ToList();
            (int? UserId, string? External) Person(string name, string what)
            {
                var m = PeopleMatcher.Match(name, list);
                if (m.Kind == PersonMatchKind.Single) return (m.Id, null);
                if (m.Kind == PersonMatchKind.Ambiguous)
                    notes.Add($"\"{name}\" ({what}) could be {string.Join(" or ", m.Candidates)}, so it's recorded as typed: pick the right person in the app.");
                return (null, name.Trim());
            }

            await using var tx = await db.Database.BeginTransactionAsync();
            var (meeting, error) = await MeetingOps.Create(db, c.UserId, projectId, null, title, when, location);
            if (error != null) return McpReply.Fail(error + " Nothing was created.");

            var wanted = new List<MeetingAttendeeRequest> { new() { UserId = c.UserId, Attendance = MeetingCodes.Attended } };
            foreach (var (names, attendance) in new[] { (attendees, MeetingCodes.Attended), (apologies, MeetingCodes.Apologies) })
                foreach (var n in (names ?? Array.Empty<string>()).Where(n => !string.IsNullOrWhiteSpace(n)))
                {
                    var (uid, ext) = Person(n, attendance == MeetingCodes.Attended ? "attendee" : "apologies");
                    wanted.Add(new MeetingAttendeeRequest { UserId = uid, ExternalName = ext, Attendance = attendance });
                }
            var (attendeeRows, attendeeError) = await MeetingOps.CheckAttendees(db, wanted);
            if (attendeeError != null) return McpReply.Fail(attendeeError + " Nothing was created.");
            var decisionRows = MeetingOps.CleanDecisions(decisions ?? Array.Empty<string>());
            MeetingOps.ReplaceContent(db, meeting!, attendeeRows!, decisionRows);
            meeting!.Minutes = string.IsNullOrWhiteSpace(minutes) ? null : minutes.TrimEnd();
            meeting.Background = string.IsNullOrWhiteSpace(background) ? null : background.TrimEnd();
            await db.SaveChangesAsync();

            var added = 0;
            foreach (var a in actions ?? Array.Empty<McpActionInput>())
            {
                if (string.IsNullOrWhiteSpace(a.Text)) continue;
                var (uid, ext) = string.IsNullOrWhiteSpace(a.Owner) ? (null, null) : Person(a.Owner, $"owner of \"{a.Text}\"");
                DateTime? due = null;
                if (!string.IsNullOrWhiteSpace(a.Due) && !McpText.TryDue(a.Due, today, out due))
                    notes.Add($"Couldn't read the due date \"{a.Due}\" for \"{a.Text}\": set it in the app.");
                var (_, actionError) = await MeetingOps.AddAction(db, meeting, c.UserId, a.Text, uid, ext, due, null);
                if (actionError != null) return McpReply.Fail($"Action \"{a.Text}\": {actionError} Nothing was created.");
                added++;
            }
            await tx.CommitAsync();

            var missing = await db.Tasks.CountAsync(t => t.MeetingId == meeting.Id && t.AssigneeId == null && t.ExternalOwnerName == null);
            if (missing > 0) notes.Add($"{missing} action{(missing == 1 ? " needs" : "s need")} an owner before it can be issued.");
            var link = MinutesOutput.AppLink(config, meeting.Id);
            return new McpReply(
                $"Draft meeting #{meeting.Id} \"{meeting.Title}\" created ({meeting.MeetingDate:ddd dd/MM/yyyy HH:mm}): " +
                $"{attendeeRows!.Count(a => a.Attendance == MeetingCodes.Attended)} attended, {decisionRows.Count} decisions, {added} actions. " +
                $"It stays a draft until someone issues it in the app: {link}" +
                (notes.Count > 0 ? "\nNotes:\n- " + string.Join("\n- ", notes) : ""));
        });
}
