using System.Text.Json;
using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using static TestApi;

// One or more tests for each fault found in the code review. Two classes so they run side by side
public abstract class ReviewFixes : IDisposable
{
    protected readonly TestApi api = new();
    public void Dispose() => api.Dispose();

    protected const string Monday = "2026-06-01";
    protected static object Row(string date, decimal hours, string type = "Project", int? project = 1) => new { entryDate = date, workType = type, projectId = project, hours };
    protected static object Week(int user, params object[] rows) => new { userId = user, weekStartDate = Monday, entries = rows };
    protected Task<(int Status, JsonElement Body)> Save(int by, object week, string route = "save") => api.Post(by, "/api/timesheets/" + route, week);
    protected decimal Hours(int user) => api.Db(db => (from e in db.TimesheetEntries join w in db.TimesheetWeeks on e.TimesheetWeekId equals w.TimesheetWeekId where w.UserId == user select e.Hours).ToList().Sum());
    protected decimal Extra(int user) => api.Db(db => db.ExtraHoursLedger.Where(e => e.UserId == user).Select(e => e.Hours).ToList().Sum());
    protected static string Message(JsonElement body) => body.GetProperty("message").GetString()!;

    protected void AddWeek(int id, int user, string monday, string day, decimal hours, decimal allocated = 37.5m, string type = "Project") => api.Db(db =>
    {
        db.TimesheetWeeks.Add(new TimesheetWeek { TimesheetWeekId = id, UserId = user, WeekStartDate = DateTime.Parse(monday), AllocatedHours = allocated, Submitted = true });
        db.TimesheetEntries.Add(new TimesheetEntry { TimesheetWeekId = id, EntryDate = DateTime.Parse(day), WorkType = type, ProjectId = type == "Project" ? 1 : null, DepartmentId = type == "Project" ? null : 1, Hours = hours });
        return db.SaveChanges();
    });

}

public class HoursAndLeaveTests : ReviewFixes
{
    [Fact]
    public async Task Extra_hours_follow_a_corrected_week()
    {
        var week = new { userId = Worker, weekStartDate = Monday };
        await Save(Worker, Week(Worker, Row(Monday, 12)));
        Assert.Equal(200, (await Save(Worker, week, "submit")).Status);
        Assert.Equal(4.5m, Extra(Worker));
        Assert.Equal(200, (await Save(Worker, week, "reopen")).Status);
        Assert.Equal(0, Extra(Worker));
        await Save(Worker, Week(Worker, Row(Monday, 9)));
        await Save(Worker, week, "submit");
        Assert.Equal(1.5m, Extra(Worker));
        await Save(Worker, week, "reopen");
        await Save(Worker, Week(Worker, Row(Monday, 7.5m)));
        await Save(Worker, week, "submit");
        Assert.Equal(0, Extra(Worker));
    }

    [Fact]
    public async Task Only_you_or_a_manager_can_change_your_records()
    {
        await Save(Worker, Week(Worker, Row(Monday, 5)));
        foreach (var route in new[] { "save", "replace-week", "submit", "reopen" })
            Assert.Equal(403, (await Save(Colleague, Week(Worker, Row(Monday, 1)), route)).Status);
        var entry = api.Db(db => db.TimesheetEntries.Single().TimesheetEntryId);
        Assert.Equal(403, (await api.Post(Colleague, "/api/timesheets/entry/delete", new { timesheetEntryId = entry })).Status);
        Assert.Equal(5, Hours(Worker));
        Assert.Equal(200, (await Save(Manager, Week(Worker, Row(Monday, 6)))).Status);
        Assert.Equal(6, Hours(Worker));

        var leave = new { userId = Worker, startDate = "2026-06-08", endDate = "2026-06-08" };
        Assert.Equal(403, (await api.Post(Colleague, "/api/holidays/book", leave)).Status);
        Assert.Equal(200, (await api.Post(Worker, "/api/holidays/book", leave)).Status);
        var booking = new { holidayRequestId = api.Db(db => db.HolidayRequests.Single().HolidayRequestId) };
        Assert.Equal(403, (await api.Post(Colleague, "/api/holidays/cancel", booking)).Status);
        Assert.Equal(200, (await api.Post(Manager, "/api/holidays/cancel", booking)).Status);

        var away = new { userId = Worker, presenceType = "WFH", startDate = "2026-06-08", endDate = "2026-06-08" };
        Assert.Equal(403, (await api.Post(Colleague, "/api/presence/save", away)).Status);
        Assert.Equal(200, (await api.Post(Worker, "/api/presence/save", away)).Status);
        var presence = new { presenceEntryId = api.Db(db => db.PresenceEntries.Single().PresenceEntryId) };
        Assert.Equal(403, (await api.Post(Colleague, "/api/presence/delete", presence)).Status);
        Assert.Equal(200, (await api.Post(Worker, "/api/presence/delete", presence)).Status);
    }

    [Fact]
    public async Task Half_days_over_several_days_are_each_charged()
    {
        api.Db(db => { db.ExtraHoursLedger.Add(new ExtraHoursLedger { UserId = Worker, Hours = 20, EntryType = "Accrued", Reason = "x", EntryDate = DateTime.Today }); return db.SaveChanges(); });
        object Half(string to) => new { userId = Worker, startDate = "2026-06-08", endDate = to, isHalfDay = true, usesExtraHoursWorked = true };
        Assert.Equal(200, (await api.Post(Worker, "/api/holidays/book", Half("2026-06-12"))).Status);
        Assert.Equal(20 - 18.75m, Extra(Worker));
    }

    [Fact]
    public async Task Save_refuses_a_week_changed_since_it_was_opened()
    {
        await Save(Worker, Week(Worker, Row(Monday, 5)));
        int[] Ids() => api.Db(db => db.TimesheetEntries.Select(e => e.TimesheetEntryId).ToArray());
        var opened = Ids();
        await Save(Worker, Week(Worker, Row(Monday, 5), Row("2026-06-02", 2)));                 // logged somewhere else
        object Typed(int[] known) => new { userId = Worker, weekStartDate = Monday, entries = new[] { Row(Monday, 6) }, knownEntryIds = known };
        Assert.Equal(409, (await Save(Worker, Typed(opened))).Status);
        Assert.Equal(7, Hours(Worker));
        Assert.Equal(200, (await Save(Worker, Typed(Ids()))).Status);
        Assert.Equal(6, Hours(Worker));
        Assert.Equal(409, (await Save(Worker, Typed([]))).Status);                            // opened when it was empty
    }

    [Theory]
    [InlineData("save")]
    [InlineData("replace-week")]
    public async Task A_refused_save_leaves_the_week_alone(string route)
    {
        await Save(Worker, Week(Worker, Row(Monday, 5)));
        Assert.Contains("15 hours", Message((await Save(Worker, Week(Worker, Row(Monday, 16)), route)).Body));
        Assert.Contains("isn't in the week", Message((await Save(Worker, Week(Worker, Row("2026-07-20", 3)), route)).Body));
        Assert.Contains("27 hours", Message((await Save(Worker, Week(Worker, Row(Monday, 12), Row(Monday, 15)), route)).Body));
        Assert.Contains("requires a project", Message((await Save(Worker, Week(Worker, Row(Monday, 3, project: null)), route)).Body));
        Assert.Equal(5, Hours(Worker));
        Assert.Equal(200, (await Save(Worker, Week(Worker, Row(Monday, 7), Row("2026-06-07", 2)), route)).Status);   // Sunday is in the week
        Assert.Equal(9, Hours(Worker));
    }

    [Fact]
    public async Task Leave_stops_at_the_yearly_allowance()
    {
        api.Db(db => { db.BankHolidays.Add(new BankHoliday { HolidayDate = new DateTime(2026, 5, 4), HolidayName = "May Day" }); return db.SaveChanges(); });
        object Leave(string from, string to, bool half = false) => new { userId = Worker, startDate = from, endDate = to, isHalfDay = half };
        async Task<int> Book(int by, object leave) => (await api.Post(by, "/api/holidays/book", leave)).Status;
        Assert.Equal(400, await Book(Worker, Leave("2026-07-01", "2026-09-22")));
        Assert.Equal(200, await Book(Worker, Leave("2026-05-04", "2026-06-05")));             // five weeks less the bank holiday: 24
        Assert.Equal(200, await Book(Worker, Leave("2026-07-06", "2026-07-08", half: true))); // 1.5
        var (status, body) = await api.Post(Worker, "/api/holidays/book", Leave("2026-08-03", "2026-08-03"));
        Assert.Equal(400, status);
        Assert.Contains("0.5 of 26 left", Message(body));
        Assert.Equal(200, await Book(Worker, Leave("2026-08-03", "2026-08-03", half: true))); // exactly 26
        Assert.Equal(200, await Book(Worker, Leave("2027-04-05", "2027-04-06")));             // next year has its own
        Assert.Equal(200, await Book(Manager, Leave("2026-08-10", "2026-08-10")));          // agreed by a manager
    }

}

public class ReportsAndAccountsTests : ReviewFixes
{
    [Fact]
    public async Task Overtime_needs_a_clear_decision_from_someone_else()
    {
        var log = new { workDate = Monday, hours = 3, timeType = "Pay Hours", reason = "r", areaName = "A" };
        Assert.Equal(200, (await api.Post(Manager, "/api/overtime/log", log)).Status);
        var id = api.Db(db => db.OvertimeEntries.Single().OvertimeEntryId);
        string Status() => api.Db(db => db.OvertimeEntries.Single().Status);
        Assert.Equal(403, (await api.Post(Manager, "/api/overtime/decide", new { overtimeEntryId = id, decision = "approve" })).Status);
        foreach (var unclear in new[] { "", "maybe" })
            Assert.Equal(400, (await api.Post(OtherManager, "/api/overtime/decide", new { overtimeEntryId = id, decision = unclear })).Status);
        Assert.Equal("Pending", Status());
        Assert.Equal(200, (await api.Post(OtherManager, "/api/overtime/decide", new { overtimeEntryId = id, decision = "approve" })).Status);
        Assert.Equal("Approved", Status());
    }

    [Fact]
    public async Task Dashboard_counts_the_days_worked_in_the_range()
    {
        AddWeek(1, Worker, "2026-06-29", "2026-07-01", 7);                       // July, in a week that starts in June
        AddWeek(2, Worker, "2026-07-27", "2026-08-01", 3);                       // August, in a week that starts in July
        AddWeek(3, Worker, "2026-07-06", "2026-07-06", 2, type: "DepartmentSupport");
        AddWeek(4, Colleague, "2026-06-29", "2026-07-02", 1, type: "DepartmentSupport");
        var july = await api.Get(Manager, "/api/dashboard/overview?from=2026-07-01&to=2026-07-31&userId=2");
        Assert.Equal(9, july.GetProperty("totalWorked").GetDecimal());
        Assert.Equal(22.5m + 37.5m + 37.5m, july.GetProperty("totalAllocated").GetDecimal());   // Wed to Fri of the first week, all of the others' working days
        var support = await api.Get(Manager, "/api/timesheets/support-breakdown?from=2026-07-01&to=2026-07-31");
        Assert.Equal(3, support.GetProperty("totalSupportHours").GetDecimal());
    }

    [Fact]
    public async Task Resource_loading_counts_this_financial_year()
    {
        var today = DateTime.Today;
        var start = new DateTime(today.Month >= 4 ? today.Year : today.Year - 1, 4, 1);
        string Mon(DateTime d) => d.AddDays(-((int)d.DayOfWeek + 6) % 7).ToString("yyyy-MM-dd");
        AddWeek(1, Worker, Mon(start), start.ToString("yyyy-MM-dd"), 10);
        AddWeek(2, Worker, Mon(start.AddDays(-40)), start.AddDays(-40).ToString("yyyy-MM-dd"), 100);
        var person = (await api.Get(Manager, "/api/resource-loading")).EnumerateArray().Single();
        Assert.Equal(10, person.GetProperty("actual").GetDecimal());
        var line = person.GetProperty("lines").EnumerateArray().Single();
        Assert.Equal((10m, 110m), (line.GetProperty("actual").GetDecimal(), line.GetProperty("actualEver").GetDecimal()));
    }

    [Fact]
    public async Task Overtime_cost_is_what_was_paid()
    {
        await api.Post(Worker, "/api/overtime/log", new { workDate = Monday, hours = 10, timeType = "Pay Hours", reason = "r", areaName = "A" });
        await api.Post(Manager, "/api/overtime/decide", new { overtimeEntryId = 1, decision = "approve" });
        api.Db(db => { db.Users.Find(Worker)!.HourlyRate = 30; return db.SaveChanges(); });
        Assert.Equal(200, (await api.Get(Manager, "/api/overtime/stats")).GetProperty("totalCost").GetDecimal());
    }

    [Fact]
    public async Task Project_updates_go_by_who_is_signed_in()
    {
        object Update(int says, string month) => new { projectId = 1, userId = says, monthYear = month, updateText = "hi" };
        Assert.Equal(403, (await api.Post(Colleague, "/api/projects/updates/save", Update(Admin, "2026-06"))).Status);
        Assert.Equal(200, (await api.Post(Worker, "/api/projects/updates/save", Update(Admin, "2026-06"))).Status);   // the lead
        Assert.Equal(Worker, api.Db(db => db.ProjectUpdates.Single().CreatedByUserId));
        Assert.Equal(200, (await api.Post(Manager, "/api/projects/updates/save", Update(Manager, "2026-07"))).Status);
    }

    [Fact]
    public async Task Changing_an_old_plain_text_password_works()
    {
        object Change(string now, string to) => new { username = "u2", currentPassword = now, newPassword = to };
        Assert.InRange((await api.Post(Worker, "/api/auth/change-password", Change("wrong", "new-password-1"))).Status, 400, 401);
        Assert.Equal(200, (await api.Post(Worker, "/api/auth/change-password", Change("old-plain-text", "new-password-1"))).Status);
        Assert.StartsWith("$2", api.Db(db => db.Users.Find(Worker)!.PasswordHash));
        Assert.Equal(200, (await api.Post(Worker, "/api/auth/change-password", Change("new-password-1", "new-password-2"))).Status);
    }

    [Fact]
    public async Task Only_an_admin_can_make_or_change_an_admin()
    {
        object Person(int id, string role, bool active = true) => new { userId = id, username = "u" + id, fullName = "Person " + id, isActive = active, roles = new[] { role } };
        async Task<int> Update(int by, object person) => (await api.Post(by, "/api/admin/users/update", person)).Status;
        Assert.Equal(403, await Update(Manager, Person(Manager, "Admin")));
        Assert.Equal(403, (await api.Post(Manager, "/api/admin/users/create", new { username = "n", fullName = "N", password = "p", roles = new[] { "admin" } })).Status);
        Assert.Equal(403, (await api.Post(Manager, "/api/admin/users/reset-password", new { userId = Admin, newPassword = "mine-now" })).Status);
        Assert.Equal(403, (await api.Post(Manager, "/api/admin/users/deactivate", new { userId = Admin })).Status);
        Assert.Equal(403, await Update(Manager, Person(Admin, "User")));
        Assert.Equal(200, await Update(Manager, Person(Worker, "Manager")));                  // managers still look after everyone else
        Assert.Equal(400, await Update(Admin, Person(Admin, "User")));                      // the only admin
        Assert.Equal(400, (await api.Post(Admin, "/api/admin/users/deactivate", new { userId = Admin })).Status);
        Assert.Equal(200, await Update(Admin, Person(Manager, "Admin")));
        Assert.Equal(200, await Update(Admin, Person(Admin, "User")));                      // there's another now
    }

    [Fact]
    public async Task Import_leaves_out_what_it_cannot_read()
    {
        static ByteArrayContent Sheet(object[][] rows)
        {
            using var book = new XLWorkbook();
            var ws = book.AddWorksheet();
            for (var r = 0; r < rows.Length; r++)
                for (var c = 0; c < rows[r].Length; c++)
                    ws.Cell(r + 1, c + 1).Value = XLCellValue.FromObject(rows[r][c]);
            using var file = new MemoryStream();
            book.SaveAs(file);
            return new ByteArrayContent(file.ToArray());
        }
        object[] Line(string req, string cur, object date) => [req, "10", 100, "Acme", date, "PO" + req, cur, "Line " + req];
        var form = new MultipartFormDataContent
        {
            { Sheet([["Purchase Requisition", "Item of requisition", "Total Value", "Supplier", "Release Date", "PO", "Currency", "Short Text"],
                Line("1", "GBP", "05/06/2026"), Line("2", "CHF", "05/06/2026"), Line("3", "GBP", "20261345"), Line("4", "GBP", new DateTime(2026, 6, 7)), Line("5", "GBP", "")]), "basicFile", "a.xlsx" },
            { Sheet([["Purchase Requisition", "Item of requisition", "Order", "G/L Account", "Cost Center"],
                .. Enumerable.Range(1, 5).Select(i => new object[] { i.ToString(), "10", "700100", "1", "1" })]), "accFile", "b.xlsx" }
        };
        var (status, body) = await api.Post(Manager, "/api/costs/import", form);
        Assert.True(status == 200, body.ToString());
        Assert.Equal(3, body.GetProperty("imported").GetInt32());
        Assert.Equal(1, body.GetProperty("undated").GetInt32());
        var why = body.GetProperty("notImported").EnumerateArray().Select(x => x.GetProperty("reason").GetString()!).ToList();
        Assert.Contains("CHF", why[0]);
        Assert.Contains("20261345", why[1]);
        var dates = api.Db(db => db.CostReports.OrderBy(c => c.RequisitionNumber).Select(c => c.RequisitionDate).ToList());
        Assert.Equal([new DateTime(2026, 6, 5), new DateTime(2026, 6, 7), DateTime.Today], dates);
    }

    [Fact]
    public async Task Holiday_groups_are_added_changed_removed_and_brought_back()
    {
        const string address = "/api/admin/holiday-groups/save";
        object Group(int id, string name, int max, bool active = true) => new { departmentHolidayCapId = id, holidayGroupName = name, maxPeopleOff = max, isActive = active };
        Task<(int Status, JsonElement Body)> SaveGroups(params object[] groups) => api.Post(Admin, address, new { groups });
        List<(int Id, string Name, int Max, bool Active)> Saved() => api.Db(db => db.DepartmentHolidayCaps.OrderBy(c => c.DepartmentHolidayCapId).ToList())
            .Select(c => (c.DepartmentHolidayCapId, c.HolidayGroupName, c.MaxPeopleOff, c.IsActive)).ToList();

        Assert.Equal(403, (await api.Post(Worker, address, new { groups = new[] { Group(0, "Night", 1) } })).Status);
        Assert.Equal(200, (await SaveGroups(Group(0, " Night ", 2), Group(0, "Days", 1), Group(0, "Never saved", 1, active: false))).Status);
        var (night, days) = (Saved()[0].Id, Saved()[1].Id);
        Assert.Equal([(night, "Night", 2, true), (days, "Days", 1, true)], Saved());

        // Members stay in their group when it is renamed, or removed and brought back
        Assert.Equal(200, (await api.Post(Admin, "/api/admin/user-holiday-groups/save", new { assignments = new[] { new { userId = Worker, holidayGroupId = night } } })).Status);
        Assert.Equal(200, (await SaveGroups(Group(night, "Nights", 0), Group(days, "Days", 1, active: false))).Status);
        Assert.Equal([(night, "Nights", 0, true), (days, "Days", 1, false)], Saved());
        Assert.Equal(200, (await SaveGroups(Group(night, "Nights", 0), Group(0, "days", 3))).Status);
        Assert.Equal([(night, "Nights", 0, true), (days, "days", 3, true)], Saved());
        Assert.Equal(night, api.Db(db => db.HolidayGroupUsers.Single(g => g.UserId == Worker).DepartmentHolidayCapId));

        // Refused, and nothing in the same save is kept
        var before = Saved();
        foreach (var bad in new[] { Group(days, "NIGHTS", 1), Group(0, "Nights", 1), Group(days, "", 1), Group(days, "Days", -1), Group(999, "Gone", 1), Group(0, new string('x', 101), 1) })
            Assert.Equal(400, (await SaveGroups(Group(night, "Nights", 5), bad)).Status);
        Assert.Equal(400, (await SaveGroups()).Status);
        Assert.Equal(before, Saved());
    }
}
