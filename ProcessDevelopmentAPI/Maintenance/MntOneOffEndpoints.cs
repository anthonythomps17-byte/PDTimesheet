using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

// ============================================================
// MAINTENANCE PLANNING — one-off jobs: work added by hand to the plan ("Workshop Pump Repairs",
// "PC4 Ram install", "Environ – RTO Heat recovery system"), as PM Maintenance or Planned Work.
// They take their Mech/Elec hours on each of their days (and their machine, when set), so the
// planner plans around them; they show on the Plan board and the weekly plan. Repeat jobs (mostly
// contractor work) are kept on a list (mnt.JobTemplates) to pick from instead of typing them again.
// ============================================================

public static partial class MntEndpoints
{
    static readonly string[] OneOffCategories = { "PM", "Planned" };
    static readonly string[] OneOffStatuses   = { "Planned", "Done", "Cancelled" };

    static object OneOffView(MntOneOffJob j, string? machine) => new
    {
        j.JobId, j.Title, j.Category, j.Contractor, j.MachineId, machine,
        startDate = MntDates.Ymd(j.StartDate), endDate = MntDates.Ymd(j.EndDate),
        j.MechHours, j.ElecHours, j.Notes, j.Status, j.CreatedBy, j.CreatedAt, j.ModifiedBy, j.ModifiedAt
    };

    static async Task<IResult> SaveTemplate(int? id, MntJobTemplateRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change the job list");
        var title = Clean(r.Title, 200);
        if (title == null) return Bad("Describe the job, e.g. Environ – RTO Heat recovery system.");
        var category = OneOffCategories.FirstOrDefault(c => c.Equals(r.Category ?? "", StringComparison.OrdinalIgnoreCase));
        if (category == null) return Bad("Choose PM Maintenance or Planned Work.");
        if (r.Days is < 1 or > 60) return Bad("Days must be 1 to 60.");
        if (r.MechHours is < 0 or > 999 || r.ElecHours is < 0 or > 999) return Bad("Mech and Elec hours must be between 0 and 999.");
        if (r.MachineId != null && !await db.MntMachines.AnyAsync(m => m.MachineId == r.MachineId)) return Bad("That machine wasn't found.");

        var row = id == null ? new MntJobTemplate { CreatedBy = MntAuth.Name(user) } : await db.MntJobTemplates.FindAsync(id.Value);
        if (row == null) return NotFound("Job on the list");
        row.Title = title;
        row.Category = category;
        row.Contractor = Clean(r.Contractor, 150);
        row.MachineId = r.MachineId;
        row.Days = r.Days;
        row.MechHours = r.MechHours;
        row.ElecHours = r.ElecHours;
        row.Notes = Clean(r.Notes, 500);
        row.Active = r.Active;
        if (id == null) db.MntJobTemplates.Add(row);
        await db.SaveChangesAsync();
        return Results.Ok(new { success = true, message = $"{title} saved to the job list.", item = row });
    }

    static void MapOneOffs(RouteGroupBuilder mnt)
    {
        mnt.MapGet("/one-off", async (DateTime? from, DateTime? to, AppDbContext db) =>
        {
            var dFrom = (from ?? DateTime.Today.AddDays(-7)).Date;
            var dTo   = (to ?? dFrom.AddDays(60)).Date;
            var jobs = await db.MntOneOffJobs.AsNoTracking()
                .Where(j => j.Status != "Cancelled" && j.StartDate <= dTo && j.EndDate >= dFrom)
                .OrderBy(j => j.StartDate).ThenBy(j => j.Title).ToListAsync();
            var codes = await db.MntMachines.AsNoTracking().ToDictionaryAsync(m => m.MachineId, m => m.Code);
            return Results.Ok(jobs.Select(j => OneOffView(j, j.MachineId != null ? codes.GetValueOrDefault(j.MachineId.Value) : null)));
        });

        // ── The job list: repeat jobs to pick from ───────────────────────────
        mnt.MapGet("/one-off/templates", async (bool? all, AppDbContext db) =>
            Results.Ok(await db.MntJobTemplates.AsNoTracking().Where(t => all == true || t.Active)
                .OrderBy(t => t.Title).ToListAsync()));
        mnt.MapPost("/one-off/templates", async (MntJobTemplateRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveTemplate(null, r, user, db));
        mnt.MapPut("/one-off/templates/{id:int}", async (int id, MntJobTemplateRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveTemplate(id, r, user, db));

        mnt.MapPost("/one-off", async (MntOneOffRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveOneOff(null, r, user, db));
        mnt.MapPut("/one-off/{id:int}", async (int id, MntOneOffRequest r, ClaimsPrincipal user, AppDbContext db) => await SaveOneOff(id, r, user, db));

        mnt.MapPost("/one-off/{id:int}/status", async (int id, MntOneOffStatusRequest r, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change one-off jobs");
            var status = OneOffStatuses.FirstOrDefault(s => s.Equals(r.Status ?? "", StringComparison.OrdinalIgnoreCase));
            if (status == null) return Bad("Status must be Planned, Done or Cancelled.");
            var job = await db.MntOneOffJobs.FindAsync(id);
            if (job == null) return NotFound("Job");
            job.Status = status;
            job.ModifiedBy = MntAuth.Name(user);
            job.ModifiedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            var text = status switch { "Done" => "marked done", "Cancelled" => "cancelled", _ => "back on the plan" };
            return Results.Ok(new { success = true, message = $"{job.Title} {text}." });
        });
    }

    static async Task<IResult> SaveOneOff(int? id, MntOneOffRequest r, ClaimsPrincipal user, AppDbContext db)
    {
        if (!MntAuth.IsManager(user)) return MntAuth.Forbidden("change one-off jobs");
        var title = Clean(r.Title, 200);
        if (title == null) return Bad("Describe the job, e.g. Workshop Pump Repairs.");
        var category = OneOffCategories.FirstOrDefault(c => c.Equals(r.Category ?? "", StringComparison.OrdinalIgnoreCase));
        if (category == null) return Bad("Choose PM Maintenance or Planned Work.");
        if (r.StartDate == null) return Bad("Choose the day it's planned for.");
        var start = r.StartDate.Value.Date;
        var end = (r.EndDate ?? start).Date;
        if (end < start) return Bad("The last day can't be before the first.");
        if ((end - start).TotalDays > 60) return Bad("A one-off job can run for at most 60 days – add it again for longer work.");
        if (r.MechHours is < 0 or > 999 || r.ElecHours is < 0 or > 999) return Bad("Mech and Elec hours must be between 0 and 999.");
        MntMachine? machine = null;
        if (r.MachineId != null && (machine = await db.MntMachines.FindAsync(r.MachineId.Value)) == null) return Bad("That machine wasn't found.");

        var job = id == null ? new MntOneOffJob { CreatedBy = MntAuth.Name(user) } : await db.MntOneOffJobs.FindAsync(id.Value);
        if (job == null) return NotFound("Job");
        job.Title = title;
        job.Category = category;
        job.Contractor = Clean(r.Contractor, 150);
        job.MachineId = machine?.MachineId;
        job.StartDate = start;
        job.EndDate = end;
        job.MechHours = r.MechHours;
        job.ElecHours = r.ElecHours;
        job.Notes = Clean(r.Notes, 500);
        if (id != null) { job.ModifiedBy = MntAuth.Name(user); job.ModifiedAt = DateTime.UtcNow; }
        if (id == null) db.MntOneOffJobs.Add(job);

        // "Add to the list for next time": a repeat job to pick from (not if one with this title is there)
        var listed = false;
        if (r.SaveToList && !await db.MntJobTemplates.AnyAsync(t => t.Active && t.Title == title))
        {
            db.MntJobTemplates.Add(new MntJobTemplate
            {
                Title = title, Category = category, Contractor = job.Contractor, MachineId = job.MachineId,
                Days = (end - start).Days + 1, MechHours = job.MechHours, ElecHours = job.ElecHours, Notes = job.Notes,
                CreatedBy = MntAuth.Name(user)
            });
            listed = true;
        }
        await db.SaveChangesAsync();

        // Days it now leaves short of labour (it's still saved – planned jobs on them may need moving)
        var warnings = new List<string>();
        if (job.Status == "Planned" && (job.MechHours > 0 || job.ElecHours > 0))
        {
            var w = await MntWorld.Load(db, DateTime.Today, false, start, end);
            foreach (var d in MntJobDays.Dates(job).Where(d => d >= DateTime.Today))
            {
                var cap = w.Labour.Day(d, machine?.Site);
                var (bm, be) = w.Bookings.Load(d, machine?.Site);
                var shortBy = cap.Shortfall(bm, be);
                if (shortBy > 0) warnings.Add($"{MntDates.Short(d)} is now {shortBy:0.#} h short");
            }
        }
        var message = $"{title} saved{(listed ? " and added to the job list" : "")}."
                    + (warnings.Count > 0 ? $" {string.Join("; ", warnings)} – check the Plan board." : "");
        return Results.Ok(new { success = true, message, warnings, item = OneOffView(job, machine?.Code) });
    }
}

public class MntOneOffRequest
{
    public string?   Title      { get; set; }
    public string?   Category   { get; set; }   // PM / Planned
    public string?   Contractor { get; set; }
    public int?      MachineId  { get; set; }
    public DateTime? StartDate  { get; set; }
    public DateTime? EndDate    { get; set; }   // blank = one day
    public decimal   MechHours  { get; set; }   // per day
    public decimal   ElecHours  { get; set; }   // per day
    public string?   Notes      { get; set; }
    public bool      SaveToList { get; set; }   // also keep it on the job list
}

public class MntJobTemplateRequest
{
    public string?  Title      { get; set; }
    public string?  Category   { get; set; }   // PM / Planned
    public string?  Contractor { get; set; }
    public int?     MachineId  { get; set; }
    public int      Days       { get; set; } = 1;
    public decimal  MechHours  { get; set; }   // per day
    public decimal  ElecHours  { get; set; }   // per day
    public string?  Notes      { get; set; }
    public bool     Active     { get; set; } = true;
}

public class MntOneOffStatusRequest { public string? Status { get; set; } }
