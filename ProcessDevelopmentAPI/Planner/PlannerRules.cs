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
    // Plan my week never makes a block shorter than this (by the time you've refocused, half an
    // hour has gone) unless the task has less than that left altogether
    public const decimal MinPlanHours = 1m;
    static readonly CultureInfo Uk = CultureInfo.GetCultureInfo("en-GB");

    public static DateTime FloorSlot(DateTime t) => t.Date.AddMinutes(Math.Floor(t.TimeOfDay.TotalMinutes / SlotMinutes) * SlotMinutes);
    public static DateTime CeilSlot(DateTime t) => t.Date.AddMinutes(Math.Ceiling(t.TimeOfDay.TotalMinutes / SlotMinutes) * SlotMinutes);
    public static bool OnSlot(DateTime t) => t.Second == 0 && t.Millisecond == 0 && t.Minute % SlotMinutes == 0;
    public static decimal Hours(DateTime start, DateTime end) => (decimal)(end - start).TotalMinutes / 60m;
    public static bool Overlaps(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) => aStart < bEnd && bStart < aEnd;
    public static DateTime Monday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));

    // Hours covered by any of the spans, overlaps counted once
    public static decimal UnionHours(IEnumerable<(DateTime Start, DateTime End)> spans)
    {
        decimal total = 0;
        DateTime? from = null, to = null;
        foreach (var (s, e) in spans.Where(x => x.End > x.Start).OrderBy(x => x.Start))
        {
            if (to != null && s <= to) { if (e > to) to = e; continue; }
            if (from != null) total += Hours(from.Value, to!.Value);
            from = s; to = e;
        }
        if (from != null) total += Hours(from.Value, to!.Value);
        return total;
    }

    // The parts of a span outside all the others
    public static List<(DateTime Start, DateTime End)> Outside((DateTime Start, DateTime End) span, IEnumerable<(DateTime Start, DateTime End)> others)
    {
        var pieces = new List<(DateTime Start, DateTime End)> { span };
        foreach (var (s, e) in others.Where(o => o.End > o.Start))
            pieces = pieces.SelectMany(p => !Overlaps(p.Start, p.End, s, e) ? new[] { p }
                : new[] { (p.Start, s), (e, p.End) }.Where(x => x.Item2 > x.Item1)).ToList();
        return pieces;
    }

    // Meeting time that isn't already covered by a task block, so the two aren't counted twice
    public static decimal MeetingHoursOutside(IEnumerable<(DateTime Start, DateTime End)> meetings, IEnumerable<(DateTime Start, DateTime End)> blocks)
    {
        var b = blocks.ToList();
        return UnionHours(meetings.Concat(b)) - UnionHours(b);
    }
    // A re-imported meeting keeps what it was allocated to: the old meeting on the same day it overlaps
    // most (-1 when none overlaps, e.g. the meeting moved to another time or was cancelled)
    public static int MatchMeeting((DateTime Start, DateTime End) meeting, IReadOnlyList<(DateTime Start, DateTime End)> before)
    {
        var best = -1;
        var bestOverlap = TimeSpan.Zero;
        for (var i = 0; i < before.Count; i++)
        {
            var (s, e) = before[i];
            if (s.Date != meeting.Start.Date || !Overlaps(meeting.Start, meeting.End, s, e)) continue;
            var overlap = (e < meeting.End ? e : meeting.End) - (s > meeting.Start ? s : meeting.Start);
            if (overlap > bestOverlap) { best = i; bestOverlap = overlap; }
        }
        return best;
    }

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
        if (others.Any(o => Overlaps(start, end, o.Start, o.End))) return "That overlaps another block or a meeting.";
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

    // ── Making room ──────────────────────────────────────────────────────────

    // A block has been dropped where others already are. Each block that can move (movable, in start
    // order) stays put if it's clear, otherwise slides later on the same day to the first place it
    // fits whole, round lunch, meetings and the blocks that can't move (fixedTimes, which includes
    // the block just dropped). One with no room left that day comes back as overflow.
    public static PushResult Push(PlannerDay day, IEnumerable<(DateTime Start, DateTime End)> fixedTimes,
        IEnumerable<(int Id, DateTime Start, DateTime End)> movable)
    {
        var taken = fixedTimes.Concat(day.Off.Select(o => (o.Start, o.End))).ToList();
        var result = new PushResult(new(), new());
        foreach (var m in movable.OrderBy(m => m.Start).ThenBy(m => m.Id))
        {
            var len = m.End - m.Start;
            DateTime? at = null;
            for (var s = m.Start; s + len <= day.Closes; s = s.AddMinutes(SlotMinutes))
                if (!taken.Any(t => Overlaps(s, s + len, t.Start, t.End))) { at = s; break; }
            if (at == null) { result.Overflow.Add(m.Id); continue; }
            if (at != m.Start) result.Moves[m.Id] = (at.Value, at.Value + len);
            taken.Add((at.Value, at.Value + len));
        }
        return result;
    }

    // ── Plan my week from now ────────────────────────────────────────────────

    // A day's free time from `from` on (the next half hour after now): working hours less time off
    // and blocks already there. Each piece is whole half hours, so a meeting ending at 09:15 leaves
    // free time from 09:30 (blocks are planned in half-hour steps)
    public static List<(DateTime Start, DateTime End)> FreeTime(PlannerDay day, IEnumerable<(DateTime Start, DateTime End)> taken, DateTime from)
    {
        var free = new List<(DateTime Start, DateTime End)>();
        if (!day.Working || day.Date < from.Date) return free;
        void Add(DateTime s, DateTime e) { s = CeilSlot(s); e = FloorSlot(e); if (e > s) free.Add((s, e)); }
        var cursor = day.Date == from.Date && CeilSlot(from) > day.Opens ? CeilSlot(from) : day.Opens;
        var busy = day.Off.Select(o => (o.Start, o.End)).Concat(taken.Where(t => t.Start.Date == day.Date)).OrderBy(b => b.Start);
        foreach (var (start, end) in busy)
        {
            if (cursor >= day.Closes) break;
            if (end <= cursor) continue;
            if (start > cursor) Add(cursor, start < day.Closes ? start : day.Closes);
            if (end > cursor) cursor = end;
        }
        if (cursor < day.Closes) Add(cursor, day.Closes);
        return free;
    }

    // ── Contractors on site (HS App) ─────────────────────────────────────────

    // Permit prep and the like for the contractors you host on a day: the first takes `first` hours,
    // each one more adds `extra`
    public static decimal ContractorPrepHours(int contractors, decimal first, decimal extra) =>
        contractors <= 0 ? 0 : first + extra * (contractors - 1);

    // Whether a visit's host (typed in the HS App) is this person: the same name, case and dots aside,
    // or their first initial and surname ("A. Lowe" for Andy Lowe)
    public static bool IsHost(string? host, string? fullName)
    {
        static string[] Words(string? s) => (s ?? "").ToLowerInvariant().Split(new[] { ' ', '.', ',' }, StringSplitOptions.RemoveEmptyEntries);
        var h = Words(host);
        var n = Words(fullName);
        if (h.Length == 0 || n.Length == 0) return false;
        if (h.SequenceEqual(n)) return true;
        return h.Length == 2 && n.Length >= 2 && h[0].Length == 1 && n[0].StartsWith(h[0]) && h[1] == n[^1];
    }

    // The day's contractor block: from `start` (or when the day opens, if later), as long as the
    // contractors need, ending by the close. Null on a day off or with no contractors.
    // Companies are counted once each, whatever their case or spacing.
    public static ContractorPrepBlock? ContractorPrep(PlannerDay day, IEnumerable<string> companies, TimeSpan start, decimal first, decimal extra)
    {
        var names = companies.Select(c => string.Join(' ', (c ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries)))
            .Where(c => c.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(c => c, StringComparer.OrdinalIgnoreCase).ToList();
        if (!day.Working || day.AvailableHours <= 0 || names.Count == 0) return null;
        var s = day.Date + (start < day.DayStart ? day.DayStart : start);
        var e = s.AddMinutes((double)(ContractorPrepHours(names.Count, first, extra) * 60));
        if (e > day.Closes) e = day.Closes;
        if (e <= s) return null;
        var label = "Contractors on site · " + string.Join(", ", names);
        return new ContractorPrepBlock(s, e, label.Length > 200 ? label[..199] + "…" : label);
    }

    // Fills free time with each task's hours to plan, in blocks of 1h to 4h (less only for a task with
    // under 1h left), never past a day's available hours. Spread tasks (a project's hours for the week)
    // go in first, as an even share of each working day between their start and due dates, first thing
    // in the day: that's time you spend on the project every day, so other work is planned round it
    // rather than the project getting whatever's left on Friday. Then everything else, earliest due
    // first (then smallest), on or before its due date first. Work that only fits after its due date
    // is still placed but reported as short; work that doesn't fit at all comes back as unplaced.
    // Tasks overdue before the plan starts aren't reported short: they're already late.
    // Nothing is placed before a task's start date.
    public static PlanResult PlanWeek(IEnumerable<PlanTask> tasks, IReadOnlyList<PlannerDay> days,
        IEnumerable<(DateTime Start, DateTime End)> taken, DateTime from)
    {
        var takenList = taken.ToList();
        var ordered = days.OrderBy(d => d.Date).ToList();
        var free = ordered.ToDictionary(d => d.Date, d => FreeTime(d, takenList, from));
        var room = ordered.ToDictionary(d => d.Date,
            d => Math.Max(0, d.AvailableHours - takenList.Where(t => t.Start.Date == d.Date).Sum(t => Hours(t.Start, t.End))));
        var result = new PlanResult(new(), new(), new());

        // Up to `want` hours of the task on the day, in its earliest free time; the hours placed
        decimal Fill(PlanTask t, DateTime date, decimal want)
        {
            var list = free[date];
            var placed = 0m;
            var i = 0;
            while (i < list.Count && want > 0)
            {
                var (s, e) = list[i];
                var min = Math.Min(MinPlanHours, want);
                var len = Math.Floor(Math.Min(Math.Min(want, MaxDefaultHours), Math.Min(Hours(s, e), room[date])) * 2) / 2;
                // Don't leave a crumb shorter than the minimum for later: 4.5h goes 3.5h + 1h, not 4h + 0.5h
                if (len < want && want - len < MinPlanHours) len -= MinPlanHours - (want - len);
                if (len < min)
                {
                    if (room[date] < min) break;
                    i++;
                    continue;
                }
                var end = s.AddMinutes((double)(len * 60));
                result.Blocks.Add(new PlanBlock(t.TaskId, s, end));
                want -= len;
                placed += len;
                room[date] -= len;
                if (end >= e) list.RemoveAt(i); else list[i] = (end, e);
            }
            return placed;
        }

        bool InWindow(PlanTask t, PlannerDay d) => (t.Start == null || d.Date >= t.Start.Value.Date) && (t.Due == null || d.Date <= t.Due.Value.Date);

        var all = tasks.Where(t => t.Hours > 0).OrderBy(t => t.Due ?? DateTime.MaxValue).ThenBy(t => t.Hours).ThenBy(t => t.TaskId).ToList();
        var left = all.ToDictionary(t => t.TaskId, t => Math.Ceiling(t.Hours * 2) / 2);

        // Spread tasks first: what's left shared over the working days left in their window, worked out
        // again each day so a day with less room (meetings, a half day) passes its hours on to the next
        foreach (var t in all.Where(t => t.Spread))
        {
            var spreadDays = ordered.Where(d => InWindow(t, d) && d.Date >= from.Date && free[d.Date].Count > 0 && room[d.Date] > 0).ToList();
            for (var n = 0; n < spreadDays.Count && left[t.TaskId] > 0; n++)
            {
                var share = Math.Ceiling(left[t.TaskId] / (spreadDays.Count - n) * 2) / 2;
                share = Math.Min(left[t.TaskId], Math.Max(share, MinPlanHours));
                left[t.TaskId] -= Fill(t, spreadDays[n].Date, share);
            }
        }

        foreach (var t in all.Where(t => t.Spread).Concat(all.Where(t => !t.Spread)))
        {
            foreach (var beforeDue in new[] { true, false })
            {
                foreach (var d in ordered)
                {
                    if (left[t.TaskId] <= 0) break;
                    if ((t.Due == null || d.Date <= t.Due.Value.Date) != beforeDue) continue;
                    if (t.Start != null && d.Date < t.Start.Value.Date) continue;
                    left[t.TaskId] -= Fill(t, d.Date, left[t.TaskId]);
                }
                if (beforeDue && left[t.TaskId] > 0 && t.Due != null && t.Due.Value.Date >= from.Date)
                    result.Shortfalls.Add(new PlanShortfall(t.TaskId, t.Title, left[t.TaskId], t.Due.Value.Date));
            }
            if (left[t.TaskId] > 0) result.Unplaced.Add(new PlanUnplaced(t.TaskId, t.Title, left[t.TaskId]));
        }
        return result;
    }

    // "Weekly report: 2h short before Fri 6 Nov"
    public static string ShortfallText(PlanShortfall s) => $"{s.Title}: {s.Hours:0.##}h short before {s.Due.ToString("ddd d MMM", Uk)}";
}

// Spread: planned first, as a share of every working day up to its due date (a project's weekly hours)
public record PlanTask(int TaskId, string Title, DateTime? Due, decimal Hours, DateTime? Start = null, bool Spread = false);
public record PlanBlock(int TaskId, DateTime Start, DateTime End);
public record ContractorPrepBlock(DateTime Start, DateTime End, string Label);
public record PlanShortfall(int TaskId, string Title, decimal Hours, DateTime Due);
public record PlanUnplaced(int TaskId, string Title, decimal Hours);
public record PushResult(Dictionary<int, (DateTime Start, DateTime End)> Moves, List<int> Overflow);
public record PlanResult(List<PlanBlock> Blocks, List<PlanShortfall> Shortfalls, List<PlanUnplaced> Unplaced);
