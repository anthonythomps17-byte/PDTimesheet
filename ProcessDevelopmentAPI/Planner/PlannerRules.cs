using System.Globalization;

// ============================================================
// WEEK PLANNER — the rules with no database behind them: 30-minute slots, what a day has free,
// where a block may go, and how long a new block is. Kept free of EF and ASP.NET so
// ProcessDevelopmentAPI.Tests can compile this file on its own. Times are UK local.
// ============================================================

public static class PlannerCodes
{
    public const string Planned = "Planned", Logged = "Logged", Missed = "Missed", Returned = "Returned";
}

// Time that can't take work: lunch, a bank holiday, a booked holiday (a half day is the afternoon)
public record PlannerOff(DateTime Start, DateTime End, string Label, string Kind);

// One day of the grid: its working hours, whether it's a working day, and the time that's off
public record PlannerDay(DateTime Date, TimeSpan DayStart, TimeSpan DayEnd, TimeSpan LunchStart, TimeSpan LunchEnd,
    bool Working, decimal AvailableHours, List<PlannerOff> Off)
{
    public DateTime Opens => Date.Date + DayStart;
    public DateTime Closes => Date.Date + DayEnd;
}

public static class PlannerRules
{
    public const int SlotMinutes = 30;
    public const decimal MaxDefaultHours = 4m;
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    public static DateTime FloorSlot(DateTime t) => t.Date.AddMinutes(Math.Floor(t.TimeOfDay.TotalMinutes / SlotMinutes) * SlotMinutes);
    public static DateTime CeilSlot(DateTime t) => t.Date.AddMinutes(Math.Ceiling(t.TimeOfDay.TotalMinutes / SlotMinutes) * SlotMinutes);
    public static bool OnSlot(DateTime t) => t.Second == 0 && t.Millisecond == 0 && t.Minute % SlotMinutes == 0;
    public static decimal Hours(DateTime start, DateTime end) => (decimal)(end - start).TotalMinutes / 60m;
    public static bool Overlaps(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) => aStart < bEnd && bStart < aEnd;
    public static DateTime Monday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));
    static string Clock(TimeSpan t) => $"{t.Hours:00}:{t.Minutes:00}";

    // Hours still to plan for a task: what's left less what's already in future planned blocks
    public static decimal ToPlan(decimal? remaining, decimal futurePlanned) => Math.Max(0, (remaining ?? 0) - futurePlanned);

    // A new block's length: what's left to plan, in half hours, at most 4h; 1h for a task with no estimate
    public static decimal DefaultLength(decimal? toPlan) =>
        toPlan is null or <= 0 ? 1m : Math.Min(MaxDefaultHours, Math.Ceiling(toPlan.Value * 2) / 2);

    // A day's time off and the hours it leaves to plan. dailyHours comes from the working pattern
    // (weekly hours ÷ working days), as on the timesheet. A half-day holiday is the afternoon.
    public static PlannerDay Day(DateTime date, TimeSpan dayStart, TimeSpan dayEnd, TimeSpan lunchStart, TimeSpan lunchEnd,
        bool working, decimal dailyHours, string? bankHoliday, bool holiday, bool halfDayHoliday)
    {
        var d = date.Date;
        var off = new List<PlannerOff>();
        decimal available = working ? dailyHours : 0;
        if (working && bankHoliday != null)
        {
            off.Add(new(d + dayStart, d + dayEnd, bankHoliday, "bank"));
            available = 0;
        }
        else if (working && holiday && !halfDayHoliday)
        {
            off.Add(new(d + dayStart, d + dayEnd, "Holiday", "holiday"));
            available = 0;
        }
        else if (working)
        {
            if (lunchEnd > lunchStart) off.Add(new(d + lunchStart, d + lunchEnd, "Lunch", "lunch"));
            if (holiday && halfDayHoliday)
            {
                off.Add(new(d + lunchEnd, d + dayEnd, "Holiday · ½ day", "holiday"));
                available = dailyHours / 2;
            }
        }
        return new PlannerDay(d, dayStart, dayEnd, lunchStart, lunchEnd, working, available, off);
    }

    // Null when a block from start to end can go on the day, otherwise why not. startChanged is
    // false when only the end moved (a resize), which may happen to a block that has started.
    public static string? CheckBlock(DateTime start, DateTime end, PlannerDay day, IEnumerable<(DateTime Start, DateTime End)> others,
        DateTime now, bool startChanged = true)
    {
        if (end <= start) return "A block needs an end after its start.";
        if (!OnSlot(start) || !OnSlot(end)) return "Plan in half-hour steps.";
        if (start.Date != day.Date || end.Date != day.Date && end != day.Date.AddDays(1)) return "A block has to start and end on the same day.";
        if (!day.Working) return $"{day.Date.ToString("dddd d MMM", Uk)} isn't one of your working days.";
        if (start < day.Opens || end > day.Closes) return $"Plan inside your working hours ({Clock(day.DayStart)}–{Clock(day.DayEnd)}).";
        if (startChanged && start < FloorSlot(now)) return "That time has gone. Plan from now on.";
        if (!startChanged && end <= now) return "That block is over. Log its time instead.";
        var off = day.Off.FirstOrDefault(o => Overlaps(start, end, o.Start, o.End));
        if (off != null) return off.Kind == "lunch" ? $"That runs into lunch ({Clock(day.LunchStart)}–{Clock(day.LunchEnd)})." : $"You're off then ({off.Label}).";
        if (others.Any(o => Overlaps(start, end, o.Start, o.End))) return "That overlaps another planned block.";
        return null;
    }

    // Where a new block dropped at start ends: its default length, cut short at the next thing in the
    // way (lunch, time off, another block, the end of the day). Null when nothing fits at start.
    public static DateTime? FitEnd(DateTime start, decimal hours, PlannerDay day, IEnumerable<(DateTime Start, DateTime End)> others)
    {
        var end = start.AddMinutes((double)(hours * 60));
        if (end > day.Closes) end = day.Closes;
        foreach (var o in day.Off.Select(o => (o.Start, o.End)).Concat(others))
            if (o.Start >= start && o.Start < end) end = o.Start;
        end = FloorSlot(end);
        return end > start ? end : null;
    }
}
