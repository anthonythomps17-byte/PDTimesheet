using System.Globalization;
using System.Text;

// ============================================================
// CALENDAR FILES (iCalendar, .ics) — writing the planner's blocks for Outlook (the subscribed feed
// and the "Send week to Outlook" download), and reading an Outlook calendar export so meetings
// become busy time. No database here, so ProcessDevelopmentAPI.Tests compiles it on its own.
// All times in and out of these helpers are UK local (Europe/London), like the rest of the planner.
// ============================================================

public record IcsEvent(string Uid, int Sequence, DateTime Start, DateTime End, string Summary, string? Description, string? Category);
public record IcsBusy(DateTime Start, DateTime End, string Title);

public static class IcsRules
{
    const string Tz = "Europe/London";
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    public static TimeZoneInfo London { get; } = FindZone("Europe/London") ?? FindZone("GMT Standard Time") ?? TimeZoneInfo.Local;

    static TimeZoneInfo? FindZone(string id)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException) { return null; }
    }

    // ── Writing ──────────────────────────────────────────────────────────────

    public static string Escape(string? text) => (text ?? "")
        .Replace("\\", "\\\\").Replace(";", "\\;").Replace(",", "\\,").Replace("\r\n", "\\n").Replace("\n", "\\n").Replace("\r", "");

    // Lines longer than 75 octets continue on the next line after a space (RFC 5545 3.1)
    public static string Fold(string line)
    {
        if (Encoding.UTF8.GetByteCount(line) <= 75) return line;
        var sb = new StringBuilder();
        var count = 0;
        foreach (var rune in line.EnumerateRunes())
        {
            var bytes = rune.Utf8SequenceLength;
            if (count + bytes > 75) { sb.Append("\r\n "); count = 1; }
            sb.Append(rune.ToString());
            count += bytes;
        }
        return sb.ToString();
    }

    static string Local(DateTime d) => d.ToString("yyyyMMdd'T'HHmmss", Inv);

    // A whole calendar. refreshMinutes is a hint to subscribers (Outlook decides when it actually refreshes).
    public static string Calendar(string name, IEnumerable<IcsEvent> events, DateTime stampUtc, int refreshMinutes = 30)
    {
        var lines = new List<string>
        {
            "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NGF//PD Planner//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
            $"X-WR-CALNAME:{Escape(name)}", $"X-WR-TIMEZONE:{Tz}",
            $"REFRESH-INTERVAL;VALUE=DURATION:PT{refreshMinutes}M", $"X-PUBLISHED-TTL:PT{refreshMinutes}M",
            "BEGIN:VTIMEZONE", $"TZID:{Tz}",
            "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0100", "TZNAME:BST", "DTSTART:19700329T010000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
            "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0000", "TZNAME:GMT", "DTSTART:19701025T020000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
            "END:VTIMEZONE"
        };
        var stamp = stampUtc.ToString("yyyyMMdd'T'HHmmss'Z'", Inv);
        foreach (var e in events)
        {
            lines.Add("BEGIN:VEVENT");
            lines.Add($"UID:{e.Uid}@pd");
            lines.Add($"SEQUENCE:{e.Sequence}");
            lines.Add($"DTSTAMP:{stamp}");
            lines.Add($"DTSTART;TZID={Tz}:{Local(e.Start)}");
            lines.Add($"DTEND;TZID={Tz}:{Local(e.End)}");
            lines.Add($"SUMMARY:{Escape(e.Summary)}");
            if (!string.IsNullOrWhiteSpace(e.Description)) lines.Add($"DESCRIPTION:{Escape(e.Description)}");
            if (!string.IsNullOrWhiteSpace(e.Category)) lines.Add($"CATEGORIES:{Escape(e.Category)}");
            lines.Add("TRANSP:OPAQUE");
            lines.Add("STATUS:CONFIRMED");
            lines.Add("END:VEVENT");
        }
        lines.Add("END:VCALENDAR");
        return string.Join("\r\n", lines.Select(Fold)) + "\r\n";
    }

    // ── Reading an Outlook export ────────────────────────────────────────────

    record Prop(string Name, Dictionary<string, string> Params, string Value);

    static List<Prop> Props(string text)
    {
        // Unfold: a line starting with a space or tab continues the one before
        var raw = text.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n');
        var lines = new List<string>();
        foreach (var l in raw)
        {
            if ((l.StartsWith(' ') || l.StartsWith('\t')) && lines.Count > 0) lines[^1] += l[1..];
            else if (l.Length > 0) lines.Add(l);
        }
        var props = new List<Prop>();
        foreach (var l in lines)
        {
            // NAME;PARAM=a;PARAM="b:c":VALUE — the first colon outside quotes ends the name part
            var inQuotes = false;
            var colon = -1;
            for (var i = 0; i < l.Length; i++)
            {
                if (l[i] == '"') inQuotes = !inQuotes;
                else if (l[i] == ':' && !inQuotes) { colon = i; break; }
            }
            if (colon < 0) continue;
            var head = l[..colon].Split(';');
            var ps = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in head.Skip(1))
            {
                var eq = p.IndexOf('=');
                if (eq > 0) ps[p[..eq]] = p[(eq + 1)..].Trim('"');
            }
            props.Add(new Prop(head[0].ToUpperInvariant(), ps, l[(colon + 1)..]));
        }
        return props;
    }

    static string Unescape(string s) => s.Replace("\\n", " ").Replace("\\N", " ").Replace("\\,", ",").Replace("\\;", ";").Replace("\\\\", "\\").Trim();

    // A DTSTART / DTEND / RECURRENCE-ID / EXDATE value as UK local time; null for all-day dates
    static DateTime? When(string value, Dictionary<string, string> ps)
    {
        value = value.Trim();
        if (ps.TryGetValue("VALUE", out var kind) && kind.Equals("DATE", StringComparison.OrdinalIgnoreCase) || value.Length == 8) return null;
        var utc = value.EndsWith('Z');
        if (!DateTime.TryParseExact(value.TrimEnd('Z'), new[] { "yyyyMMdd'T'HHmmss", "yyyyMMdd'T'HHmm" }, Inv, DateTimeStyles.None, out var t)) return null;
        if (utc) return TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(t, DateTimeKind.Utc), London);
        if (ps.TryGetValue("TZID", out var tzid) && FindZone(tzid) is { } zone && zone.Id != London.Id)
        {
            try { return TimeZoneInfo.ConvertTime(DateTime.SpecifyKind(t, DateTimeKind.Unspecified), zone, London); }
            catch (ArgumentException) { return t; }
        }
        return t;   // London, a zone this PC doesn't know (Outlook's own names), or floating: taken as UK time
    }

    static TimeSpan? Duration(string v)
    {
        // PT1H30M, P1D, PT45M
        var m = System.Text.RegularExpressions.Regex.Match(v.Trim(), @"^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$");
        if (!m.Success) return null;
        int G(int i) => m.Groups[i].Success ? int.Parse(m.Groups[i].Value, Inv) : 0;
        return new TimeSpan(G(1) * 7 + G(2), G(3), G(4), G(5));
    }

    static readonly Dictionary<string, DayOfWeek> Days = new()
    {
        ["MO"] = DayOfWeek.Monday, ["TU"] = DayOfWeek.Tuesday, ["WE"] = DayOfWeek.Wednesday, ["TH"] = DayOfWeek.Thursday,
        ["FR"] = DayOfWeek.Friday, ["SA"] = DayOfWeek.Saturday, ["SU"] = DayOfWeek.Sunday
    };

    // The starts of a repeating meeting up to `until` (daily, weekly on given days, or monthly on a day
    // of the month); anything else just its first time
    public static List<DateTime> Occurrences(DateTime first, string? rrule, DateTime until, int max = 500)
    {
        var result = new List<DateTime> { first };
        if (string.IsNullOrWhiteSpace(rrule)) return result;
        var parts = rrule.Split(';').Select(p => p.Split('=', 2)).Where(p => p.Length == 2)
            .ToDictionary(p => p[0].ToUpperInvariant(), p => p[1], StringComparer.OrdinalIgnoreCase);
        var freq = parts.GetValueOrDefault("FREQ", "").ToUpperInvariant();
        var interval = int.TryParse(parts.GetValueOrDefault("INTERVAL"), out var iv) && iv > 0 ? iv : 1;
        var count = int.TryParse(parts.GetValueOrDefault("COUNT"), out var c) && c > 0 ? c : int.MaxValue;
        if (parts.TryGetValue("UNTIL", out var u))
        {
            var untilAt = When(u, new Dictionary<string, string>()) ?? (DateTime.TryParseExact(u, "yyyyMMdd", Inv, DateTimeStyles.None, out var ud) ? ud.AddDays(1).AddTicks(-1) : (DateTime?)null);
            if (untilAt != null && untilAt < until) until = untilAt.Value;
        }
        var byDay = (parts.GetValueOrDefault("BYDAY") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(d => d.Length >= 2 && Days.TryGetValue(d[^2..].ToUpperInvariant(), out var dw) ? dw : (DayOfWeek?)null)
            .Where(d => d != null).Select(d => d!.Value).ToHashSet();
        IEnumerable<DateTime> candidates = freq switch
        {
            "DAILY" => Enumerable.Range(1, 3660).Select(i => first.AddDays(i * interval)),
            "WEEKLY" when byDay.Count > 0 => Enumerable.Range(0, 3660).Select(i => first.AddDays(i))
                .Where(d => d > first && byDay.Contains(d.DayOfWeek)
                            && ((d.Date - first.Date.AddDays(-(((int)first.DayOfWeek + 6) % 7))).Days / 7) % interval == 0),
            "WEEKLY" => Enumerable.Range(1, 600).Select(i => first.AddDays(7 * i * interval)),
            "MONTHLY" => Enumerable.Range(1, 120).Select(i => first.AddMonths(i * interval)).Where(d => d.Day == first.Day),
            _ => Enumerable.Empty<DateTime>()
        };
        foreach (var d in candidates)
        {
            if (d > until || result.Count >= Math.Min(count, max)) break;
            result.Add(d);
        }
        return result;
    }

    // The busy times in an Outlook export that fall between from and to: timed meetings only (no
    // all-day events), not ones marked free or cancelled, repeating ones expanded with their
    // exceptions and moved occurrences
    public static List<IcsBusy> ReadBusy(string text, DateTime from, DateTime to)
    {
        var props = Props(text);
        var events = new List<List<Prop>>();
        List<Prop>? current = null;
        var depth = 0;   // VALARMs etc. inside a VEVENT
        foreach (var p in props)
        {
            if (p.Name == "BEGIN" && p.Value.Equals("VEVENT", StringComparison.OrdinalIgnoreCase)) { current = new(); depth = 0; continue; }
            if (current == null) continue;
            if (p.Name == "BEGIN") { depth++; continue; }
            if (p.Name == "END" && depth > 0) { depth--; continue; }
            if (p.Name == "END" && p.Value.Equals("VEVENT", StringComparison.OrdinalIgnoreCase)) { events.Add(current); current = null; continue; }
            if (depth == 0) current.Add(p);
        }

        // Moved or cancelled single occurrences of a series: (UID, original start)
        var overridden = new HashSet<(string, DateTime)>();
        foreach (var e in events)
        {
            var rid = e.FirstOrDefault(p => p.Name == "RECURRENCE-ID");
            var uid = e.FirstOrDefault(p => p.Name == "UID")?.Value ?? "";
            if (rid != null && When(rid.Value, rid.Params) is { } at) overridden.Add((uid, at));
        }

        var busy = new List<IcsBusy>();
        foreach (var e in events)
        {
            string? Get(string name) => e.FirstOrDefault(p => p.Name == name)?.Value;
            if ((Get("STATUS") ?? "").Equals("CANCELLED", StringComparison.OrdinalIgnoreCase)) continue;
            if ((Get("TRANSP") ?? "").Equals("TRANSPARENT", StringComparison.OrdinalIgnoreCase)) continue;
            if ((Get("X-MICROSOFT-CDO-BUSYSTATUS") ?? "").Equals("FREE", StringComparison.OrdinalIgnoreCase)) continue;
            var startProp = e.FirstOrDefault(p => p.Name == "DTSTART");
            if (startProp == null || When(startProp.Value, startProp.Params) is not { } start) continue;
            var endProp = e.FirstOrDefault(p => p.Name == "DTEND");
            var end = endProp != null ? When(endProp.Value, endProp.Params) : Get("DURATION") is { } dur && Duration(dur) is { } ts ? start + ts : null;
            if (end == null || end <= start) continue;
            var length = end.Value - start;
            var title = Unescape(Get("SUMMARY") ?? "Meeting");
            var uid = Get("UID") ?? "";
            var isOverride = e.Any(p => p.Name == "RECURRENCE-ID");
            var excluded = e.Where(p => p.Name == "EXDATE")
                .SelectMany(p => p.Value.Split(',').Select(v => When(v, p.Params)))
                .Where(x => x != null).Select(x => x!.Value).ToHashSet();

            foreach (var s in isOverride ? new List<DateTime> { start } : Occurrences(start, Get("RRULE"), to))
            {
                if (!isOverride && (excluded.Contains(s) || Get("RRULE") != null && overridden.Contains((uid, s)))) continue;
                if (s + length <= from || s >= to) continue;
                busy.Add(new IcsBusy(s, s + length, title.Length == 0 ? "Meeting" : title));
            }
        }
        return busy.OrderBy(b => b.Start).ToList();
    }

    // A meeting rounded out to half hours (start down, end up) and cut to the working day; null if
    // nothing is left inside it
    public static (DateTime Start, DateTime End)? FitToDay(DateTime start, DateTime end, TimeSpan open, TimeSpan close)
    {
        var s = PlannerRules.FloorSlot(start);
        var e = PlannerRules.CeilSlot(end);
        if (e.Date > s.Date) e = s.Date + close;
        var dayOpen = s.Date + open;
        var dayClose = s.Date + close;
        if (s < dayOpen) s = dayOpen;
        if (e > dayClose) e = dayClose;
        return e > s ? (s, e) : null;
    }
}
