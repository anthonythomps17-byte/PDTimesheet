using System.Globalization;
using Microsoft.EntityFrameworkCore;

// ============================================================
// WEEK PLANNER — contractors on site. The HS App (hs schema, same database) books contractor
// visits with a host. On each working day the person hosts one or more, permit prep and the like
// takes time: a busy block (CalendarBusy, Source "HS") from 08:15, 0.75h for the first contractor
// and 0.25h for each one more. It's planned round like a meeting, and can be allocated and logged
// like one. Kept in step whenever the week is read or planned: today to the end of next week.
// appsettings "Planner": { "ContractorPrep": false } turns it off; "ContractorPrepStart" ("08:15"),
// "ContractorPrepHours" (0.75) and "ContractorPrepExtraHours" (0.25) change it. No SQL: hs tables
// are only read, and when they aren't there nothing happens.
// ============================================================

public static partial class PlannerOps
{
    public const string ContractorSource = "HS";

    public class HsVisit
    {
        public DateTime VisitDate { get; set; }
        public string CompanyName { get; set; } = "";
        public string? HostName { get; set; }
    }

    static decimal ConfigHours(IConfiguration config, string key, decimal fallback) =>
        decimal.TryParse(config[key], NumberStyles.Number, CultureInfo.InvariantCulture, out var h) && h >= 0 ? h : fallback;

    // Brings the person's contractor blocks into line with the HS App. A new or longer block takes
    // the place of planned blocks it lands on (not hand-placed ones): their hours come back to be
    // placed again (task → hours). A block already logged to the timesheet is left alone.
    public static async Task<Dictionary<int, decimal>> SyncContractors(AppDbContext db, IConfiguration config, int me, DateTime now, ILogger? logger = null)
    {
        var displaced = new Dictionary<int, decimal>();
        if (string.Equals(config["Planner:ContractorPrep"], "false", StringComparison.OrdinalIgnoreCase)) return displaced;
        var start = TimeSpan.TryParse(config["Planner:ContractorPrepStart"], CultureInfo.InvariantCulture, out var t) ? t : new TimeSpan(8, 15, 0);
        var first = ConfigHours(config, "Planner:ContractorPrepHours", 0.75m);
        var extra = ConfigHours(config, "Planner:ContractorPrepExtraHours", 0.25m);

        var from = now.Date;
        var monday = PlannerRules.Monday(now);
        var to = monday.AddDays(14);
        var name = await db.Users.AsNoTracking().Where(u => u.UserId == me).Select(u => u.FullName).FirstOrDefaultAsync();
        if (string.IsNullOrWhiteSpace(name)) return displaced;

        List<HsVisit> visits;
        try
        {
            visits = await db.Database.SqlQuery<HsVisit>(
                $"SELECT VisitDate, CompanyName, HostName FROM hs.ContractorVisits WHERE VisitDate >= {from} AND VisitDate < {to} AND HostName IS NOT NULL")
                .ToListAsync();
        }
        catch (Exception ex)
        {
            // No HS App here (or no access to it): plan without contractors
            logger?.LogDebug(ex, "HS App contractor visits couldn't be read");
            return displaced;
        }
        var hosted = visits.Where(v => PlannerRules.IsHost(v.HostName, name))
            .GroupBy(v => v.VisitDate.Date).ToDictionary(g => g.Key, g => g.Select(v => v.CompanyName).ToList());

        var days = (await Week(db, config, me, monday)).Concat(await Week(db, config, me, monday.AddDays(7))).Where(d => d.Date >= from).ToList();
        var want = days.Select(d => hosted.TryGetValue(d.Date, out var companies) ? PlannerRules.ContractorPrep(d, companies, start, first, extra) : null)
            .OfType<ContractorPrepBlock>().ToDictionary(b => b.Start.Date);

        var have = await db.CalendarBusy.Where(b => b.UserId == me && b.Source == ContractorSource && b.Start >= from && b.Start < to).ToListAsync();
        var changed = new List<(DateTime Start, DateTime End)>();
        foreach (var g in have.GroupBy(b => b.Start.Date))
        {
            // Logged: that day's done with
            if (g.Any(b => b.TimesheetEntryId != null))
            {
                want.Remove(g.Key);
                db.CalendarBusy.RemoveRange(g.Where(b => b.TimesheetEntryId == null));
                continue;
            }
            var keep = g.OrderBy(b => b.Id).First();
            db.CalendarBusy.RemoveRange(g.Where(b => b != keep));
            if (!want.Remove(g.Key, out var w)) { db.CalendarBusy.Remove(keep); continue; }
            // Changed in place, so what it's allocated to stays
            if (keep.Start != w.Start || keep.End != w.End) changed.Add((w.Start, w.End));
            (keep.Start, keep.End, keep.Label) = (w.Start, w.End, w.Label);
        }
        foreach (var w in want.Values)
        {
            db.CalendarBusy.Add(new CalendarBusy { UserId = me, Start = w.Start, End = w.End, Label = w.Label, Source = ContractorSource });
            changed.Add((w.Start, w.End));
        }

        // Planned blocks (not hand-placed, not started) under new or moved contractor time give way
        if (changed.Count > 0)
        {
            var clash = await db.TaskSchedules.Where(b => b.UserId == me && b.Status == PlannerCodes.Planned && !b.Pinned
                && b.Start >= now && b.Start >= from && b.Start < to).ToListAsync();
            foreach (var b in clash.Where(b => changed.Any(c => PlannerRules.Overlaps(b.Start, b.End, c.Start, c.End))))
            {
                displaced[b.TaskId] = displaced.GetValueOrDefault(b.TaskId) + PlannerRules.Hours(b.Start, b.End);
                db.TaskSchedules.Remove(b);
            }
        }
        if (db.ChangeTracker.HasChanges()) await db.SaveChangesAsync();
        return displaced;
    }
}
