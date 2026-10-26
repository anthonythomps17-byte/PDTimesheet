// ============================================================
// MAINTENANCE PLANNING — service intervals for the Run Hours page. For each SCADA column that is
// set up as a machine: its run-hours task closest to due (same sums as the Due list, MntDue).
// Read-only: a machine × task with no state row yet just shows "Set last done hours".
// ============================================================

public sealed record MntServiceSummary(
    string  Machine,        // machine code
    string  MachineName,
    string  Task,
    decimal Interval,       // run hours between services
    decimal? SinceService,  // run hours since last done
    decimal? DueIn,         // interval − since service (negative = overdue)
    decimal? PctUsed,
    string? DueDate,        // projected from the run rate (yyyy-MM-dd)
    string? PlannedDate,    // open plan, if the planner has booked it
    string  Rag,            // green / amber (past "start planning at") / red (overdue) / grey (no baseline)
    string? Issue);         // why it's grey

public static class MntRunHoursService
{
    // Keyed by SCADA column. Columns with no active machine, or whose type has no run-hours task, are left out.
    public static async Task<Dictionary<string, MntServiceSummary>> ForScadaColumns(AppDbContext db)
    {
        var today  = DateTime.Today;
        var w      = await MntWorld.Load(db, today, true, today, today);
        var result = new Dictionary<string, MntServiceSummary>(StringComparer.OrdinalIgnoreCase);

        foreach (var m in w.Machines.Values.Where(m => m.Active && m.HoursSource == "Scada" && m.ScadaKey != null))
        {
            var hours = w.HoursFor(m.MachineId);
            MntServiceSummary? pick = null;

            var tasks = w.Tasks.Values.Where(t => t.Active && t.MachineTypeId == m.MachineTypeId
                                               && (t.TriggerType is "Hours" or "HoursOrCalendar") && t.IntervalHours > 0);
            foreach (var t in tasks)
            {
                var state = w.States.FirstOrDefault(s => s.MachineId == m.MachineId && s.TaskId == t.TaskId)
                            ?? new MntMachineTaskState { MachineId = m.MachineId, TaskId = t.TaskId };
                var due      = MntDue.Compute(t, state, hours, today, w.Settings);
                var interval = t.IntervalHours!.Value;
                var plan     = w.OpenPlan(m.MachineId, t.TaskId);

                decimal? dueIn = null, pct = null;
                string rag;
                string? issue = null;
                if (due.HoursUsed is { } used)
                {
                    dueIn = interval - used;
                    pct   = Math.Round(used / interval * 100m, 1);
                    rag   = dueIn <= 0 ? "red" : pct >= t.DueThresholdPct ? "amber" : "green";
                }
                else
                {
                    rag   = "grey";
                    issue = hours.Current == null ? "No run hours reading"
                          : state.LastDoneHours == null ? "Set last done hours"
                          : "Hours counter is below last done";
                }

                var row = new MntServiceSummary(m.Code, m.Name, t.Name, interval, due.HoursUsed, dueIn, pct,
                    due.HoursDue is { } d ? MntDates.Ymd(d) : null,
                    plan != null ? MntDates.Ymd(plan.PlannedDate) : null,
                    rag, issue);

                // Show the task closest to due; one with no baseline only if there's nothing better
                if (pick == null || (row.PctUsed ?? -1) > (pick.PctUsed ?? -1)) pick = row;
            }

            if (pick != null) result[m.ScadaKey!] = pick;
        }
        return result;
    }
}
