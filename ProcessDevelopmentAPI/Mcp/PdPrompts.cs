using System.ComponentModel;
using ModelContextProtocol.Server;

// ============================================================
// CLAUDE PROMPTS — shortcuts in Claude's prompt menu. Each only returns instructions; Claude then
// calls the pd_ tools as usual, so the tools' own checks still apply. A prompt is listed only for
// people who have every feature its tools need (see Needs and ListFilter).
// ============================================================

[McpServerPromptType]
public static class PdPrompts
{
    public const string MorningBrief = "pd_morning_brief", WriteMinutes = "pd_write_minutes", MonthEndHours = "pd_month_end_hours",
        MonthlyUpdate = "pd_monthly_update", NotesFromPhoto = "pd_notes_from_photo";

    // The features each prompt's tools need (McpAccess is already required to connect at all)
    public static readonly Dictionary<string, string[]> Needs = new()
    {
        [MorningBrief] = new[] { FeatureKeys.MyTasks },
        [WriteMinutes] = new[] { FeatureKeys.Meetings },
        [MonthEndHours] = Array.Empty<string>(),
        [MonthlyUpdate] = Array.Empty<string>(),
        [NotesFromPhoto] = Array.Empty<string>()   // checked against the target in the prompt itself
    };

    const string PdOnly = "Use only the pd_ tools from the PD platform for this, not Google Calendar, Gmail, Todoist or other connected tools.";

    static async Task<IReadOnlySet<string>?> Enabled(IHttpContextAccessor http, FeatureService features)
    {
        var userId = http.HttpContext == null ? null : FeatureAuth.UserId(http.HttpContext.User);
        return userId == null ? null : await features.GetEnabledAsync(userId.Value);
    }

    static async Task<string?> Refusal(IHttpContextAccessor http, FeatureService features, string prompt)
    {
        var on = await Enabled(http, features);
        if (on == null) return "There's no PD user for this request.";
        var missing = Needs[prompt].Where(f => !on.Contains(f)).ToList();
        return missing.Count == 0 ? null
            : $"Tell me that this PD shortcut needs {string.Join(" and ", missing.Select(f => McpAccess.FeatureNames.GetValueOrDefault(f, f)))} " +
              "switched on for my account, which an admin can do.";
    }

    // Hides prompts whose features are off for the caller
    public static McpRequestFilter<ModelContextProtocol.Protocol.ListPromptsRequestParams, ModelContextProtocol.Protocol.ListPromptsResult> ListFilter =>
        next => async (ctx, ct) =>
        {
            var result = await next(ctx, ct);
            var services = ctx.Services ?? throw new InvalidOperationException("No services for the request.");
            var on = await Enabled(services.GetRequiredService<IHttpContextAccessor>(), services.GetRequiredService<FeatureService>());
            result.Prompts = result.Prompts
                .Where(p => on != null && (!Needs.TryGetValue(p.Name, out var need) || need.All(on.Contains)))
                .ToList();
            return result;
        };

    [McpServerPrompt(Name = MorningBrief, Title = "PD morning brief")]
    [Description("My PD morning brief: overdue and today's tasks, my open meeting actions, blocked items and the hours I logged on the last working day.")]
    public static async Task<string> GetMorningBrief(IHttpContextAccessor http, FeatureService features)
    {
        if (await Refusal(http, features, MorningBrief) is { } no) return no;
        var meetings = (await Enabled(http, features))!.Contains(FeatureKeys.Meetings);
        var lastDay = McpText.PreviousWorkingDay(DateTime.Today);
        var steps = new List<string>
        {
            "Call pd_get_my_tasks with scope all.",
            $"Call pd_get_time_summary with from and to both {lastDay:yyyy-MM-dd} ({lastDay:dddd}), grouped by project."
        };
        if (meetings) steps.Insert(1, "Call pd_get_project_actions with no project, to get my open meeting actions.");
        return $"Give me my morning brief from the PD platform. {PdOnly}\n\n" +
               string.Join("\n", steps.Select((s, i) => $"{i + 1}. {s}")) + "\n\n" +
               "Reply as a short brief with these sections, leaving out any that are empty:\n" +
               "- Overdue: oldest first, with how late each is.\n" +
               "- Today: what's due today, with estimates.\n" +
               "- Chases due: tasks I've handed off whose chase date has come or that are overdue, with who has them and how many times I've chased.\n" +
               (meetings ? "- Meeting actions: my open ones that are overdue or due this week, with the meeting each came from.\n" : "") +
               "- Blocked: each blocked task and its reason.\n" +
               $"- Hours logged {lastDay:dddd}: per project and the total.\n" +
               "Use the task numbers (#123) so I can refer to them. No preamble, and don't change anything.";
    }

    [McpServerPrompt(Name = WriteMinutes, Title = "PD minutes from notes")]
    [Description("Turn my meeting notes into PD minutes, decisions and actions, and save them as a draft meeting for me to review and issue.")]
    public static async Task<string> GetWriteMinutes(IHttpContextAccessor http, FeatureService features,
        [Description("Project name or part of it (leave blank for a team meeting)")] string? project = null,
        [Description("Meeting title")] string? title = null,
        [Description("Meeting date, default today")] string? date = null,
        [Description("Your notes from the meeting, pasted in")] string? notes = null)
    {
        if (await Refusal(http, features, WriteMinutes) is { } no) return no;
        var when = string.IsNullOrWhiteSpace(date) ? DateTime.Today.ToString("yyyy-MM-dd") : date.Trim();
        return $"Write up a meeting in the PD platform from my notes. {PdOnly}\n\n" +
               $"Project: {(string.IsNullOrWhiteSpace(project) ? "none (general / team meeting)" : project.Trim())}\n" +
               $"Title: {(string.IsNullOrWhiteSpace(title) ? "work one out from the notes and check it with me" : title.Trim())}\n" +
               $"Date: {when}\n\n" +
               "1. Turn the notes into clear minutes in markdown (short headings and bullets), a list of decisions, and actions. " +
               "Every action needs an owner; give it a due date when the notes say one, otherwise leave it out. Attendees and apologies come from the notes.\n" +
               "2. If an owner or who attended is unclear, show me what you have and ask before going on.\n" +
               "3. Call pd_create_meeting_draft with the project, title, date, attendees, apologies, minutes, decisions and actions.\n" +
               "4. Give me the review link it returns and anything it flagged. Never issue the meeting: I do that in the app after checking it.\n\n" +
               $"Notes:\n{(string.IsNullOrWhiteSpace(notes) ? "(none given: ask me to paste them)" : notes.Trim())}";
    }

    [McpServerPrompt(Name = MonthEndHours, Title = "PD month-end hours")]
    [Description("My hours for a month from PD timesheets, split by project with percentages, plus estimated vs actual on tasks I completed, ready to paste into a report.")]
    public static async Task<string> GetMonthEndHours(IHttpContextAccessor http, FeatureService features,
        [Description("Month, e.g. October 2026 or 2026-10. Default this month.")] string? month = null,
        [Description("project (default), phase, week or month")] string? groupBy = null)
    {
        if (await Refusal(http, features, MonthEndHours) is { } no) return no;
        var today = DateTime.Today;
        var range = McpText.TryMonth(month, today, out var first)
            ? $"from {first:yyyy-MM-dd} to {(first.AddMonths(1).AddDays(-1) < today ? first.AddMonths(1).AddDays(-1) : today):yyyy-MM-dd} ({first:MMMM yyyy}{(first.Year == today.Year && first.Month == today.Month ? ", so far" : "")})"
            : $"for the month \"{month}\" (work out its first and last days)";
        var by = string.IsNullOrWhiteSpace(groupBy) ? "project" : groupBy.Trim();
        return $"Put together my month-end hours from the PD platform. {PdOnly}\n\n" +
               $"1. Call pd_get_time_summary for me, {range}, grouped by {by}.\n" +
               $"2. Reply with a table of hours by {by}: hours and % of the total, biggest first, with a total row.\n" +
               "3. Under it, estimated vs actual hours on the tasks I completed that month, from the same reply: the totals and the biggest differences.\n" +
               "Keep it ready to paste into a report: no preamble, UK dates.";
    }

    [McpServerPrompt(Name = MonthlyUpdate, Title = "PD monthly project update")]
    [Description("A short paragraph on each active project for the month, from PD project status, plus a list of exceptions: behind, over budget or stalled.")]
    public static async Task<string> GetMonthlyUpdate(IHttpContextAccessor http, FeatureService features,
        [Description("Month, e.g. October 2026 or 2026-10. Default this month.")] string? month = null)
    {
        if (await Refusal(http, features, MonthlyUpdate) is { } no) return no;
        var today = DateTime.Today;
        var first = McpText.TryMonth(month, today, out var f) ? f : new DateTime(today.Year, today.Month, 1);
        return $"Write the PD monthly project update for {first:MMMM yyyy}. {PdOnly}\n\n" +
               $"1. Call pd_get_project_status with no project and since {first:yyyy-MM-dd}, to get every active project with what changed this month.\n" +
               "2. Write one short paragraph per project (2-4 sentences): where it is (stage, current phase, share of schedule and hours used), " +
               "what moved this month (hours, items done, meetings), and what's next or at risk.\n" +
               "3. Then an Exceptions list: projects that are behind (end date passed or overdue actions), over budget (hours forecast or spend over budget), " +
               "or stalled (no hours in 30 days), each with the reason in a few words. Say \"None\" if there are none.\n" +
               "Plain UK English, UK dates, no preamble. Don't change anything; if I want an update saved, I'll ask (pd_add_project_update).";
    }

    [McpServerPrompt(Name = NotesFromPhoto, Title = "PD tasks or minutes from a photo")]
    [Description("Read a photo of handwritten notes, a whiteboard or an agenda, check what was read with me, then add PD tasks or draft a meeting.")]
    public static async Task<string> GetNotesFromPhoto(IHttpContextAccessor http, FeatureService features,
        [Description("tasks (add them to my My Day) or meeting (draft minutes and actions)")] string? target = null,
        [Description("Project name or part of it (optional)")] string? project = null,
        [Description("Meeting title, for target meeting (optional)")] string? meetingTitle = null)
    {
        var on = await Enabled(http, features);
        if (on == null) return "There's no PD user for this request.";
        var meeting = (target ?? "").Trim().StartsWith("meet", StringComparison.OrdinalIgnoreCase);
        var need = meeting ? FeatureKeys.Meetings : FeatureKeys.MyTasks;
        if (!on.Contains(need))
            return $"Tell me that this PD shortcut needs {McpAccess.FeatureNames.GetValueOrDefault(need, need)} switched on for my account, which an admin can do.";
        var where = string.IsNullOrWhiteSpace(project) ? "" : $" on the project \"{project.Trim()}\"";
        return $"Turn the attached photo into PD {(meeting ? "meeting minutes" : "tasks")}{where}. {PdOnly}\n\n" +
               "1. Transcribe the image: every item, name, date and number you can read. If no image is attached, ask me for one.\n" +
               "2. Show me what you read as a list, and ask about anything unclear: handwriting you're not sure of, owners, dates, or text cut off at the edge.\n" +
               "3. Only after I confirm: " + (meeting
                   ? $"call pd_create_meeting_draft once{where}{(string.IsNullOrWhiteSpace(meetingTitle) ? ", with a title worked out from the notes and checked with me" : $", titled \"{meetingTitle.Trim()}\"")}, " +
                     "with attendees, minutes (markdown), decisions and actions (owner and due date for each). Give me the review link. Never issue it: I do that in the app."
                   : $"call pd_add_task once per item{where}, with a due date and estimate where the notes give one. Then list the task numbers you added.") +
               "\nDon't add anything I didn't confirm.";
    }
}
