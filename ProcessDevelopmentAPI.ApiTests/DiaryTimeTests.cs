using System.Text.Json;
using static TestApi;

// Time from the diary goes on the person's own timesheet, and the monthly updates see only what they should
public class DiaryTimeTests : IDisposable
{
    readonly TestApi api = new();
    public void Dispose() => api.Dispose();

    static string Day(int back) => DateTime.Today.AddDays(-back).ToString("yyyy-MM-dd");
    static DateTime Monday(DateTime d) => d.AddDays(-(((int)d.DayOfWeek + 6) % 7));
    static string Message(JsonElement body) => body.GetProperty("message").GetString()!;
    Task<(int Status, JsonElement Body)> Add(int user, string day, object body) => api.Post(user, $"/api/my-work/diary/{day}/time", body);
    List<(int User, DateTime Day, decimal Hours, string Type, int? Project)> Rows() => api.Db(db =>
        (from e in db.TimesheetEntries join w in db.TimesheetWeeks on e.TimesheetWeekId equals w.TimesheetWeekId select new { w.UserId, e.EntryDate, e.Hours, e.WorkType, e.ProjectId }).ToList()
        .Select(x => (x.UserId, x.EntryDate, x.Hours, x.WorkType, x.ProjectId)).ToList());

    public DiaryTimeTests() => api.Db(db =>
    {
        foreach (var key in new[] { FeatureKeys.MyTasks, FeatureKeys.WorkBoard, FeatureKeys.Copilot })
        {
            db.Features.Add(new Feature { Key = key, Name = key });
            foreach (var user in new[] { Manager, Worker, Colleague }) db.UserFeatures.Add(new UserFeature { UserId = user, FeatureKey = key, Enabled = true });
        }
        db.Projects.Add(new Project { ProjectId = 2, ProjectName = "Finished", IsActive = false, Status = "Complete" });
        return db.SaveChanges();
    });

    [Fact]
    public async Task Diary_time_is_put_on_your_own_timesheet()
    {
        var (status, body) = await Add(Worker, Day(1), new { hours = 4, projectId = 1, notes = "New recipe" });
        Assert.True(status == 200, body.ToString());
        Assert.Contains("4h to Oven", Message(body));
        await Add(Worker, Day(1), new { hours = 1.5, workType = "admin" });
        Assert.Equal([(Worker, DateTime.Today.AddDays(-1), 4m, "Project", 1), (Worker, DateTime.Today.AddDays(-1), 1.5m, "Admin", null)], Rows());

        var day = await api.Get(Worker, $"/api/my-work/diary/{Day(1)}");
        Assert.Equal(5.5m, day.GetProperty("hours").GetDecimal());
        Assert.Equal("Oven", day.GetProperty("lines")[0].GetProperty("what").GetString());
        Assert.Equal(0, (await api.Get(Colleague, $"/api/my-work/diary/{Day(1)}")).GetProperty("hours").GetDecimal());
    }

    [Fact]
    public async Task Time_that_does_not_fit_is_refused()
    {
        var good = new { hours = 4, projectId = 1, notes = "Same" };
        Assert.Equal(200, (await Add(Worker, Day(1), good)).Status);
        Assert.Contains("already on the timesheet", Message((await Add(Worker, Day(1), good)).Body));
        foreach (var (day, body) in new (string, object)[] {
            (Day(-1), good), (Day(1), new { hours = 0, projectId = 1 }), (Day(1), new { hours = 0.4, projectId = 1 }), (Day(1), new { hours = 16, projectId = 1 }), (Day(1), new { hours = 1 }),
            (Day(1), new { hours = 1, workType = "Project" }), (Day(1), new { hours = 1, projectId = 2 }), (Day(1), new { hours = 1, projectId = 99 }), (Day(1), new { hours = 1, departmentId = 99 }) })
            Assert.Equal(400, (await Add(Worker, day, body)).Status);
        Assert.Equal(200, (await Add(Worker, Day(1), new { hours = 15, projectId = 1 })).Status);
        Assert.Equal(400, (await Add(Worker, Day(1), new { hours = 6, workType = "Admin" })).Status);   // over 24 hours in the day
        Assert.Equal(2, Rows().Count);

        api.Db(db => { db.TimesheetWeeks.Single().Submitted = true; return db.SaveChanges(); });
        Assert.Contains("submitted", Message((await Add(Worker, Day(1), new { hours = 1, workType = "Admin" })).Body));
        Assert.True((await api.Get(Worker, $"/api/my-work/diary/{Day(1)}")).GetProperty("submitted").GetBoolean());
    }

    [Fact]
    public async Task Diary_gaps_are_working_days_without_notes_or_hours()
    {
        // A whole week at least a week ago: Monday has both, Tuesday a holiday, Wednesday a bank holiday, Thursday hours only, Friday nothing
        var monday = Monday(DateTime.Today).AddDays(-7);
        string D(int n) => monday.AddDays(n).ToString("yyyy-MM-dd");
        api.Db(db =>
        {
            db.DiaryEntries.Add(new DiaryEntry { UserId = Worker, EntryDate = monday, Text = "Notes" });
            db.DiaryEntries.Add(new DiaryEntry { UserId = Colleague, EntryDate = monday.AddDays(4), Text = "Someone else's" });
            db.HolidayRequests.Add(new HolidayRequest { UserId = Worker, StartDate = monday.AddDays(1), EndDate = monday.AddDays(1), Status = "Booked" });
            db.BankHolidays.Add(new BankHoliday { HolidayDate = monday.AddDays(2), HolidayName = "Bank" });
            return db.SaveChanges();
        });
        await Add(Worker, D(0), new { hours = 7.5, projectId = 1 });
        await Add(Worker, D(3), new { hours = 7.5, projectId = 1 });
        var facts = await api.Get(Worker, $"/api/my-work/facts?from={D(0)}&to={D(6)}");
        string[] Days(string key) => facts.GetProperty(key).EnumerateArray().Select(x => x.GetString()!).ToArray();
        Assert.Equal([D(3), D(4)], Days("noNotes"));
        Assert.Equal([D(4)], Days("noHours"));
        Assert.Equal(2, facts.GetProperty("logged").GetArrayLength());
    }

    [Fact]
    public async Task Facts_keep_each_month_s_update_and_nobody_else_s_time()
    {
        api.Db(db =>
        {
            foreach (var month in new[] { "2026-05", "2026-06" })
                db.ProjectUpdates.Add(new ProjectUpdate { ProjectId = 1, MonthYear = month, UpdateText = "Did " + month, PlannedText = "Next", CreatedByUserId = Worker });
            return db.SaveChanges();
        });
        await Add(Worker, Day(1), new { hours = 2, projectId = 1 });
        var url = $"/api/my-work/facts?from={Day(2)}&to={Day(0)}";
        var project = (await api.Get(Worker, url)).GetProperty("projects")[0];
        Assert.True(project.GetProperty("canUpdate").GetBoolean());
        Assert.Equal(["2026-06", "2026-05"], project.GetProperty("updates").EnumerateArray().Select(u => u.GetProperty("month").GetString()));
        Assert.Equal(0, (await api.Get(Colleague, url)).GetProperty("logged").GetArrayLength());

        // A manager's 1:1 brief has the person's tasks, not their diary or timesheet lines
        var brief = await api.Get(Manager, url + $"&personId={Worker}");
        Assert.Equal((0, 0), (brief.GetProperty("logged").GetArrayLength(), brief.GetProperty("noNotes").GetArrayLength()));
        // Someone not leading a project sees no update for it, and can't save one
        api.Db(db => { db.ProjectAllocations.Add(new ProjectAllocation { ProjectId = 1, UserId = Colleague }); return db.SaveChanges(); });
        project = (await api.Get(Colleague, url)).GetProperty("projects")[0];
        Assert.False(project.GetProperty("canUpdate").GetBoolean());
        Assert.Equal(0, project.GetProperty("updates").GetArrayLength());
    }

    [Fact]
    public async Task Projects_finished_in_the_month_are_in_its_updates()
    {
        DateTime D(int back) => DateTime.Today.AddDays(-back);
        api.Db(db =>
        {
            void Add(int id, string name, int lead, string status = "Complete", DateTime? target = null) =>
                db.Projects.Add(new Project { ProjectId = id, ProjectName = name, ProjectManagerUserId = lead, IsActive = true, Status = status, TargetEndDate = target });
            Add(10, "Hours", Worker); Add(11, "Planned finish", Worker, target: D(5)); Add(12, "Task", Manager); Add(13, "Old", Worker, target: D(60));
            Add(14, "Someone else's", Manager, target: D(5)); Add(15, "Given up", Worker, "Inactive", D(5)); Add(16, "Written", Worker);
            db.TimesheetWeeks.Add(new TimesheetWeek { TimesheetWeekId = 1, UserId = Colleague, WeekStartDate = Monday(D(5)) });
            db.TimesheetEntries.Add(new TimesheetEntry { TimesheetWeekId = 1, EntryDate = D(5), WorkType = "Project", ProjectId = 10, Hours = 1 });
            db.TimesheetEntries.Add(new TimesheetEntry { TimesheetWeekId = 1, EntryDate = D(60), WorkType = "Project", ProjectId = 13, Hours = 1 });
            db.Tasks.Add(new TaskItem { Title = "Fit guard", ProjectId = 12, AssigneeId = Worker, CreatedById = Manager, Status = TaskCodes.Done, CompletedAt = DateTime.UtcNow.AddDays(-5) });
            db.ProjectUpdates.Add(new ProjectUpdate { ProjectId = 16, MonthYear = "2026-01", UpdateText = "x", CreatedByUserId = Worker, UpdatedAt = DateTime.UtcNow.AddDays(-5) });
            return db.SaveChanges();
        });
        var url = $"/api/my-work/facts?from={Day(20)}&to={Day(0)}";
        async Task<string[]> Done(int user, string more) => (await api.Get(user, url + more)).GetProperty("projects").EnumerateArray()
            .Where(p => p.GetProperty("finished").GetBoolean()).Select(p => p.GetProperty("name").GetString()!).ToArray();
        var from = $"&finishedFrom={Day(20)}";
        Assert.Equal(["Hours", "Planned finish", "Task", "Written"], await Done(Worker, from));
        Assert.Empty(await Done(Worker, ""));
        Assert.Equal(["Hours"], await Done(Colleague, from));   // booked time to it
        Assert.Equal(["Hours", "Planned finish", "Someone else's", "Task", "Written"], await Done(Manager, from + "&scope=all"));
        Assert.Empty(await Done(Manager, from + $"&personId={Worker}"));
        Assert.Equal(200, (await api.Post(Worker, "/api/projects/updates/save", new { projectId = 10, monthYear = "2026-07", updateText = "Complete." })).Status);
    }

    [Fact]
    public async Task A_lead_sees_the_team_s_tasks_on_their_projects_only()
    {
        api.Db(db =>
        {
            db.Projects.Add(new Project { ProjectId = 3, ProjectName = "Not theirs", ProjectManagerUserId = Manager, IsActive = true, Status = "Active" });
            db.ProjectAllocations.Add(new ProjectAllocation { ProjectId = 3, UserId = Worker });
            void Add(string title, int project, string status = TaskCodes.Done, int daysAgo = 2, int person = Colleague, bool draft = false) => db.Tasks.Add(new TaskItem
                { Title = title, ProjectId = project, AssigneeId = person, CreatedById = person, Status = status, IsDraft = draft, CompletedAt = status == TaskCodes.Done ? DateTime.UtcNow.AddDays(-daysAgo) : null });
            Add("Theirs", 1); Add("Open", 1, TaskCodes.ToDo); Add("Long ago", 1, daysAgo: 40); Add("Draft", 1, draft: true); Add("My own", 1, person: Worker); Add("Another lead's", 3);
            Add("Cancelled", 1, TaskCodes.Cancelled); Add("Open elsewhere", 3, TaskCodes.ToDo); Add("Open draft", 1, TaskCodes.ToDo, draft: true);
            db.Tasks.Add(new TaskItem { Title = "Stuck", ProjectId = 1, AssigneeId = Colleague, CreatedById = Colleague, Status = TaskCodes.Blocked, BlockedReason = "PRIVATE", Notes = "PRIVATE" });
            return db.SaveChanges();
        });
        var url = $"/api/my-work/facts?from={Day(10)}&to={Day(0)}";
        async Task<string[]> Open(int user, string more) => (await api.Get(user, url + more)).GetProperty("teamOpen").EnumerateArray().Select(t => t.GetProperty("title").GetString()!).ToArray();
        Assert.Equal(["Open", "Stuck"], await Open(Worker, "&teamTasks=true"));
        Assert.Empty(await Open(Worker, ""));
        Assert.Empty(await Open(Colleague, "&teamTasks=true"));
        Assert.Empty(await Open(Manager, $"&teamTasks=true&personId={Worker}"));
        Assert.Equal(["Open", "Open elsewhere", "Stuck"], (await Open(Manager, "&teamTasks=true&scope=all")).Order());
        Assert.DoesNotContain("PRIVATE", (await api.Get(Worker, url + "&teamTasks=true")).ToString());
        async Task<string[]> Done(int user, string more) => (await api.Get(user, url + more)).GetProperty("teamDone").EnumerateArray().Select(t => t.GetProperty("title").GetString()!).ToArray();
        Assert.Equal(["Theirs"], await Done(Worker, "&teamTasks=true"));
        Assert.Equal(["Theirs"], await Done(Worker, "&teamTasks=true&projectIds=1,3"));
        Assert.Empty(await Done(Worker, ""));
        Assert.DoesNotContain("Theirs", (await api.Get(Worker, url)).ToString());
        Assert.Empty(await Done(Colleague, "&teamTasks=true"));
        Assert.Equal(["Another lead's", "My own", "Theirs"], (await Done(Manager, "&teamTasks=true&scope=all")).Order());
        Assert.Empty(await Done(Manager, $"&teamTasks=true&personId={Worker}"));
    }
}
