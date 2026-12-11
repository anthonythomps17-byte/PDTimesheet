using System.Globalization;
using System.Text;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

// ============================================================
// TEAM OVERVIEW DATA (shared by GET /api/team-overview and the PDF report)
// Serialised camelCase, so the JSON keys are id, name, weeklyHours, … as the page expects.
// Dates are "yyyy-MM-dd"; ends are inclusive.
// ============================================================

public record TeamOverviewPerson(int Id, string Name, decimal WeeklyHours, int DaysPerWeek);
// MemberDates: people with their own dates inside the phase (others are on it for the whole phase)
public record TeamOverviewMemberDates(int Id, string Start, string End);
public record TeamOverviewPhase(int Id, string Name, string Start, string End, int SortOrder, List<int> Members,
    List<TeamOverviewMemberDates>? MemberDates = null);
public record TeamOverviewProject(int Id, string Code, string Name, string Start, string End, string? Stage, string? Status,
    List<int> Team, bool CanEdit, List<TeamOverviewPhase> Phases, string? ForecastEnd = null);
public record TeamOverviewActual(int PersonId, int ProjectId, string WeekStart, decimal Hours);
public record TeamOverviewHoliday(int PersonId, string Start, string End, bool IsHalfDay);
public record TeamOverviewData(string Today, string From, string To, bool CanEdit,
    List<TeamOverviewPerson> People, List<TeamOverviewProject> Projects, List<TeamOverviewActual> Actuals,
    List<TeamOverviewHoliday> Holidays, int ProjectsWithoutDates);

// ============================================================
// TEAM OVERVIEW PDF — the swimlane drawn for a date range (A4 landscape).
// Same rules as the page (team-overview.js): a project without phases is one row per person;
// with phases, the person's phases packed into rows. Strips go on the person's first covering
// phase; amber = hours outside the project's dates, or in weeks they're on no phase.
// Shapes are one SVG per lane block; labels are real PDF text laid over it.
// ============================================================

public static class TeamOverviewPdf
{
    const float Margin = 24f, LabelW = 132f, RowH = 20f, BarH = 15f, LanePad = 4f, AxisH = 26f;
    const int MaxRowsPerBlock = 16;   // a block never splits across pages, so keep it well under a page
    const string Navy = "#1e3a5f", Ink = "#0f172a", Grey = "#64748b", Line = "#e2e8f0", LineStrong = "#cbd5e1",
                 Warn = "#b45309", WarnBg = "#fff7ed", TodayRed = "#dc2626", Hol = "#dbe1e8";

    // Same palette as team-overview.css: mid colour, light fill, dark text. No amber/red.
    static readonly (string C, string Bg, string Ink)[] Palette =
    {
        ("#2563eb", "#dbeafe", "#1e3a8a"), ("#16a34a", "#dcfce7", "#14532d"), ("#7c3aed", "#ede9fe", "#4c1d95"),
        ("#0d9488", "#ccfbf1", "#134e4a"), ("#c026d3", "#fae8ff", "#701a75"), ("#0891b2", "#cffafe", "#164e63"),
        ("#4d7c0f", "#ecfccb", "#365314"), ("#475569", "#e2e8f0", "#1e293b")
    };

    record Bar(int Row, DateTime Start, DateTime End, string Title, string Sub, int Ci, bool OnHold, bool Complete,
               List<(DateTime From, DateTime To, decimal Hours)> Strips);
    record Amber(int Row, DateTime Week);
    record Lane(TeamOverviewPerson Person, int Rows, List<Bar> Bars, List<Amber> Ambers,
                List<(DateTime From, DateTime To)> Holidays, decimal HoursInRange);

    static DateTime D(string s) => DateTime.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture);
    static DateTime Monday(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek + 6) % 7));
    // Inclusive end → exclusive; a Friday end runs to the Monday so week-aligned bars fill the week
    static DateTime TlEnd(DateTime end) => end.AddDays(end.DayOfWeek == DayOfWeek.Friday ? 3 : 1);
    static bool Touches(DateTime week, DateTime start, DateTime tlEnd) => start < week.AddDays(7) && tlEnd > week;
    static string N(double v) => v.ToString("0.##", CultureInfo.InvariantCulture);
    static string Hrs(decimal h) => h.ToString("0.##", CultureInfo.InvariantCulture) + "h";

    public static byte[] Render(TeamOverviewData data, List<int>? pick, bool showPhases, DateTime from, DateTime to)
    {
        var start  = Monday(from);
        var end    = Monday(to).AddDays(7);                      // whole weeks, exclusive
        var pageW  = PageSizes.A4.Landscape().Width;
        var chartW = pageW - 2 * Margin - LabelW;
        var pxDay  = chartW / (float)(end - start).TotalDays;
        float X(DateTime d) => (float)Math.Clamp((d - start).TotalDays * pxDay, 0, chartW);
        var today    = D(data.Today);
        var thisWeek = Monday(today);

        var hours = data.Actuals.ToDictionary(a => (a.PersonId, a.ProjectId, a.WeekStart), a => a.Hours);
        decimal H(int per, int proj, DateTime w) => hours.TryGetValue((per, proj, w.ToString("yyyy-MM-dd")), out var h) ? h : 0m;
        IEnumerable<DateTime> WeeksWithHours(int per, int proj) => data.Actuals
            .Where(a => a.PersonId == per && a.ProjectId == proj).Select(a => D(a.WeekStart))
            .Where(w => w >= start && w < end);

        var people = data.People.Where(p => pick == null || pick.Contains(p.Id)).ToList();
        var lanes  = people.Select(BuildLane).ToList();

        Lane BuildLane(TeamOverviewPerson person)
        {
            var per = person.Id;
            var bars = new List<Bar>();
            var ambers = new List<Amber>();
            var row = 0;
            foreach (var p in data.Projects)
            {
                var ci = p.Id % Palette.Length;
                var onHold = p.Status == "On Hold";
                var complete = p.Status == "Complete";
                var status = onHold ? " · On hold" : complete ? " · Complete" : "";
                var pStart = D(p.Start);
                var pTl = TlEnd(D(p.End));
                var localBars = new List<(int K, Bar Bar)>();
                var localAmbers = new List<(int K, DateTime W)>();

                List<(DateTime, DateTime, decimal)> Strips(DateTime bStart, DateTime bEnd, Func<DateTime, bool> owns)
                {
                    var list = new List<(DateTime, DateTime, decimal)>();
                    for (var w = Monday(bStart > start ? bStart : start); w < bEnd && w < end && w <= thisWeek; w = w.AddDays(7))
                    {
                        var h = H(per, p.Id, w);
                        if (h == 0 || !owns(w)) continue;
                        var a = new[] { w, bStart, start }.Max();
                        var b = new[] { w.AddDays(7), bEnd, end }.Min();
                        if (b > a) list.Add((a, b, h));
                    }
                    return list;
                }

                if (showPhases && p.Phases.Count > 0)
                {
                    var onProject = p.Team.Concat(p.Phases.SelectMany(ph => ph.Members)).ToHashSet();
                    if (!onProject.Contains(per)) continue;
                    var mine = p.Phases.Where(ph => ph.Members.Contains(per))
                        .Select(ph => (Ph: ph, S: D(ph.Start), E: TlEnd(D(ph.End))))
                        .OrderBy(x => x.S).ThenBy(x => x.Ph.SortOrder).ToList();
                    // Pack the person's phases into as few rows as possible
                    var ends = new List<DateTime>();
                    foreach (var x in mine)
                    {
                        var k = ends.FindIndex(e => e <= x.S);
                        if (k < 0) { k = ends.Count; ends.Add(x.E); } else ends[k] = x.E;
                        if (x.S >= end || x.E <= start) continue;
                        // Strip goes on the first phase (by SortOrder) of theirs covering the week
                        bool Owns(DateTime w) => p.Phases.First(ph => ph.Members.Contains(per) && Touches(w, D(ph.Start), TlEnd(D(ph.End)))).Id == x.Ph.Id;
                        localBars.Add((k, new Bar(0, x.S, x.E, x.Ph.Name, $"{p.Name}  {p.Code}{status}", ci, onHold, complete, Strips(x.S, x.E, Owns))));
                    }
                    foreach (var w in WeeksWithHours(per, p.Id))
                        if (!mine.Any(x => Touches(w, x.S, x.E))) localAmbers.Add((0, w));
                }
                else
                {
                    if (!p.Team.Contains(per)) continue;
                    localBars.Add((0, new Bar(0, pStart, pTl, p.Name, $"{p.Code}{status}", ci, onHold, complete, Strips(pStart, pTl, _ => true))));
                    foreach (var w in WeeksWithHours(per, p.Id))
                        if (!Touches(w, pStart, pTl)) localAmbers.Add((0, w));
                }

                // Keep only the rows with something in the range, in order
                var used = localBars.Select(b => b.K).Concat(localAmbers.Select(a => a.K)).Distinct().OrderBy(k => k).ToList();
                foreach (var k in used)
                {
                    bars.AddRange(localBars.Where(b => b.K == k).Select(b => b.Bar with { Row = row }));
                    ambers.AddRange(localAmbers.Where(a => a.K == k).Select(a => new Amber(row, a.W)));
                    row++;
                }
            }

            var hols = data.Holidays.Where(h => h.PersonId == per)
                .Select(h => (From: D(h.Start), To: TlEnd(D(h.End)))).ToList();
            var inRange = data.Actuals.Where(a => a.PersonId == per)
                .Where(a => { var w = D(a.WeekStart); return w >= start && w < end; }).Sum(a => a.Hours);
            return new Lane(person, row, bars, ambers, hols, inRange);
        }

        // ── Drawing ─────────────────────────────────────────────────────────────

        string LaneSvg(Lane lane, int r0, int r1, float height)
        {
            var sb = new StringBuilder();
            sb.Append($"<svg xmlns='http://www.w3.org/2000/svg' width='{N(chartW)}' height='{N(height)}' viewBox='0 0 {N(chartW)} {N(height)}'>");
            sb.Append($"<rect x='0' y='0' width='{N(chartW)}' height='{N(height)}' fill='#ffffff'/>");
            // Holidays: hatched background across the lane
            foreach (var (hs, he) in lane.Holidays)
            {
                if (he <= start || hs >= end) continue;
                float x0 = X(hs), x1 = X(he);
                sb.Append($"<rect x='{N(x0)}' y='0' width='{N(x1 - x0)}' height='{N(height)}' fill='#f1f5f9'/>");
                for (var hx = x0 - height; hx < x1; hx += 5)
                {
                    float ax = hx, ay = height, bx = hx + height, by = 0;
                    // clip the diagonal to [x0, x1]
                    if (ax < x0) { ay -= x0 - ax; ax = x0; }
                    if (bx > x1) { by += bx - x1; bx = x1; }
                    if (bx > ax) sb.Append($"<line x1='{N(ax)}' y1='{N(ay)}' x2='{N(bx)}' y2='{N(by)}' stroke='{Hol}' stroke-width='1.2'/>");
                }
            }
            // Week grid (month starts darker)
            for (var w = start; w <= end; w = w.AddDays(7))
            {
                var x = X(w);
                var monthStart = w.Day <= 7;
                sb.Append($"<line x1='{N(x)}' y1='0' x2='{N(x)}' y2='{N(height)}' stroke='{(monthStart ? LineStrong : Line)}' stroke-width='0.6'/>");
            }
            // Bars and their weekly strips
            foreach (var b in lane.Bars.Where(b => b.Row >= r0 && b.Row < r1))
            {
                var (c, bg, _) = Palette[b.Ci];
                float x0 = X(b.Start), x1 = X(b.End), y = LanePad + (b.Row - r0) * RowH + (RowH - BarH) / 2;
                if (x1 - x0 < 0.5f) continue;
                var op = b.Complete ? " opacity='0.55'" : "";
                var dash = b.OnHold ? " stroke-dasharray='3 2'" : "";
                sb.Append($"<rect x='{N(x0 + 0.4)}' y='{N(y)}' width='{N(x1 - x0 - 0.8)}' height='{N(BarH)}' rx='3' fill='{bg}' stroke='{c}' stroke-width='0.8'{dash}{op}/>");
                foreach (var (sf, st, h) in b.Strips)
                {
                    float sx0 = X(sf) + 0.8f, sx1 = X(st) - 0.8f;
                    if (sx1 - sx0 < 0.6f) continue;
                    var alpha = Math.Min(1.0, 0.18 + (double)h / 30);
                    sb.Append($"<rect x='{N(sx0)}' y='{N(y + BarH - 4.5)}' width='{N(sx1 - sx0)}' height='3' rx='1' fill='{c}' fill-opacity='{N(b.Complete ? alpha * 0.55 : alpha)}'/>");
                }
            }
            // Amber: time logged outside the project's dates / the person's phases
            foreach (var a in lane.Ambers.Where(a => a.Row >= r0 && a.Row < r1))
            {
                float x0 = X(a.Week), x1 = X(a.Week.AddDays(7)), y = LanePad + (a.Row - r0) * RowH + (RowH - BarH) / 2;
                if (x1 - x0 < 0.5f) continue;
                sb.Append($"<rect x='{N(x0 + 0.8)}' y='{N(y)}' width='{N(x1 - x0 - 1.6)}' height='{N(BarH)}' rx='2.5' fill='{WarnBg}' stroke='{Warn}' stroke-width='0.7' stroke-dasharray='2 1.5'/>");
            }
            // Today
            if (today >= start && today < end)
            {
                var x = X(today);
                sb.Append($"<line x1='{N(x)}' y1='0' x2='{N(x)}' y2='{N(height)}' stroke='{TodayRed}' stroke-width='1.3'/>");
            }
            sb.Append("</svg>");
            return sb.ToString();
        }

        string AxisSvg()
        {
            var sb = new StringBuilder();
            sb.Append($"<svg xmlns='http://www.w3.org/2000/svg' width='{N(chartW)}' height='{N(AxisH)}' viewBox='0 0 {N(chartW)} {N(AxisH)}'>");
            for (var w = start; w <= end; w = w.AddDays(7))
            {
                var x = X(w);
                var monthStart = w.Day <= 7;
                sb.Append($"<line x1='{N(x)}' y1='{(monthStart ? 0 : 13)}' x2='{N(x)}' y2='{N(AxisH)}' stroke='{(monthStart ? LineStrong : Line)}' stroke-width='0.6'/>");
            }
            sb.Append($"<line x1='0' y1='{N(AxisH - 0.3)}' x2='{N(chartW)}' y2='{N(AxisH - 0.3)}' stroke='{LineStrong}' stroke-width='0.6'/>");
            sb.Append("</svg>");
            return sb.ToString();
        }

        void Axis(IContainer container)
        {
            var weekPx = 7 * pxDay;
            var every = Math.Max(1, (int)Math.Ceiling(24 / weekPx));   // keep week labels from colliding
            container.Row(r =>
            {
                r.ConstantItem(LabelW);
                r.ConstantItem(chartW).Height(AxisH).Layers(layers =>
                {
                    layers.PrimaryLayer().Svg(AxisSvg());
                    // Month names at the first week of each month (and at the left edge)
                    for (var w = start; w < end; w = w.AddDays(7))
                    {
                        if (w != start && w.Day > 7) continue;
                        var x = X(w);
                        if (w == start && w.Day > 7 && X(new DateTime(w.Year, w.Month, 1).AddMonths(1)) - x < 50) continue;   // next month's label would collide
                        var label = w.ToString(w.Month == 1 || w == start ? "MMMM yyyy" : "MMMM", CultureInfo.GetCultureInfo("en-GB"));
                        layers.Layer().TranslateX(x + 2).TranslateY(0).Width(Math.Max(10, chartW - x - 2)).Height(12)
                            .Text(t => { t.Span(label).FontSize(7.5f).Bold().FontColor(Ink); t.ClampLines(1, ""); });
                    }
                    var i = 0;
                    for (var w = start; w < end; w = w.AddDays(7), i++)
                    {
                        if (i % every != 0) continue;
                        var x = X(w);
                        layers.Layer().TranslateX(x + 1.5f).TranslateY(14).Width(Math.Max(10, Math.Min(weekPx * every, chartW - x) - 1.5f)).Height(11)
                            .Text(t => { t.Span(w.ToString(weekPx * every >= 30 ? "d MMM" : "d/M", CultureInfo.GetCultureInfo("en-GB"))).FontSize(6.5f).FontColor(Grey); t.ClampLines(1, ""); });
                    }
                });
            });
        }

        void Legend(IContainer container)
        {
            container.Row(r =>
            {
                void Key(string svg, string text)
                {
                    r.AutoItem().AlignMiddle().Width(18).Height(10).Svg($"<svg xmlns='http://www.w3.org/2000/svg' width='18' height='10' viewBox='0 0 18 10'>{svg}</svg>");
                    r.AutoItem().PaddingLeft(4).PaddingRight(12).AlignMiddle().Text(text).FontSize(7).FontColor(Grey);
                }
                Key($"<rect x='0' y='3' width='18' height='4' rx='1' fill='#2563eb' fill-opacity='0.75'/>", "Hours logged that week (darker = more)");
                Key($"<rect x='1' y='0.5' width='16' height='9' rx='2' fill='{WarnBg}' stroke='{Warn}' stroke-width='0.7' stroke-dasharray='2 1.5'/>", "Time logged outside project dates or phases");
                Key($"<rect x='1' y='0.5' width='16' height='9' rx='2' fill='#f1f5f9' stroke='#64748b' stroke-width='0.7' stroke-dasharray='3 2'/>", "On hold");
                Key($"<rect x='1' y='0.5' width='16' height='9' rx='2' fill='#dcfce7' stroke='#16a34a' stroke-width='0.7' opacity='0.55'/>", "Complete");
                Key($"<rect x='0' y='0' width='18' height='10' fill='#f1f5f9'/><line x1='0' y1='10' x2='10' y2='0' stroke='{Hol}' stroke-width='1.2'/><line x1='6' y1='10' x2='16' y2='0' stroke='{Hol}' stroke-width='1.2'/>", "Holiday");
                Key($"<line x1='9' y1='0' x2='9' y2='10' stroke='{TodayRed}' stroke-width='1.5'/>", "Today");
            });
        }

        void LaneBlock(IContainer container, Lane lane, int r0, int r1, bool continued)
        {
            var rows = Math.Max(1, r1 - r0);
            var height = Math.Max(rows * RowH + 2 * LanePad, 40f);
            container.BorderBottom(0.6f).BorderColor(LineStrong).Row(r =>
            {
                r.ConstantItem(LabelW).PaddingVertical(5).PaddingRight(8).Column(c =>
                {
                    c.Item().Text(lane.Person.Name + (continued ? " (cont.)" : "")).FontSize(9).Bold().FontColor(Ink);
                    c.Item().Text($"{lane.Person.WeeklyHours.ToString("0.##", CultureInfo.InvariantCulture)}h · {lane.Person.DaysPerWeek} days").FontSize(7).FontColor(Grey);
                    if (!continued)
                        c.Item().PaddingTop(2).Text($"{Hrs(lane.HoursInRange)} on projects in range").FontSize(7).FontColor(Navy).SemiBold();
                });
                r.ConstantItem(chartW).Height(height).Layers(layers =>
                {
                    layers.PrimaryLayer().Svg(LaneSvg(lane, r0, r1, height));
                    foreach (var b in lane.Bars.Where(b => b.Row >= r0 && b.Row < r1))
                    {
                        float x0 = X(b.Start), x1 = X(b.End), y = LanePad + (b.Row - r0) * RowH + (RowH - BarH) / 2;
                        var w = x1 - x0 - 6;
                        if (w < 14) continue;
                        var ink = Palette[b.Ci].Ink;
                        layers.Layer().TranslateX(x0 + 3).TranslateY(y + 1).Width(w).Height(BarH - 5)
                            .Text(t =>
                            {
                                t.Span(b.Title).FontSize(6.8f).Bold().FontColor(ink);
                                t.Span("  " + b.Sub).FontSize(6).FontColor(ink);
                                t.ClampLines(1, "…");
                            });
                    }
                });
            });
        }

        var rangeLabel = $"{from:d MMM yyyy} – {to:d MMM yyyy}";
        var who = pick == null ? "Everyone" : $"{people.Count} {(people.Count == 1 ? "person" : "people")}";

        return Document.Create(doc =>
        {
            doc.Page(page =>
            {
                page.Size(PageSizes.A4.Landscape());
                page.Margin(Margin);
                page.DefaultTextStyle(x => x.FontSize(8).FontColor("#1e293b"));

                page.Header().Column(col =>
                {
                    col.Item().Row(r =>
                    {
                        r.RelativeItem().Column(c =>
                        {
                            c.Item().Text("Team Overview").FontSize(16).Bold().FontColor(Navy);
                            c.Item().Text($"{rangeLabel}  ·  {who}  ·  {(showPhases ? "phases shown" : "whole projects")}").FontSize(9).FontColor(Grey);
                        });
                    });
                    col.Item().PaddingTop(5).Element(Legend);
                    col.Item().PaddingTop(6).Element(Axis);
                });

                page.Content().Column(col =>
                {
                    if (lanes.Count == 0)
                        col.Item().PaddingTop(20).Text("No people to show for this selection.").FontColor(Grey).Italic();
                    foreach (var lane in lanes)
                    {
                        if (lane.Rows == 0)
                        {
                            col.Item().Element(c => LaneBlock(c, lane, 0, 0, false));
                            continue;
                        }
                        for (var r0 = 0; r0 < lane.Rows; r0 += MaxRowsPerBlock)
                        {
                            var r1 = Math.Min(lane.Rows, r0 + MaxRowsPerBlock);
                            col.Item().Element(c => LaneBlock(c, lane, r0, r1, r0 > 0));
                        }
                    }
                    if (data.ProjectsWithoutDates > 0)
                        col.Item().PaddingTop(8).Text($"{data.ProjectsWithoutDates} open project{(data.ProjectsWithoutDates == 1 ? "" : "s")} without a start or end date {(data.ProjectsWithoutDates == 1 ? "isn't" : "aren't")} shown.")
                            .FontSize(7).FontColor(Grey).Italic();
                });

                page.Footer().AlignRight().Text(t =>
                {
                    t.Span("Generated ").FontSize(7).FontColor(Grey);
                    t.Span($"{DateTime.Now:dd MMM yyyy HH:mm}").FontSize(7).FontColor(Grey);
                    t.Span("   ·   Page ").FontSize(7).FontColor(Grey);
                    t.CurrentPageNumber().FontSize(7).FontColor(Grey);
                    t.Span(" / ").FontSize(7).FontColor(Grey);
                    t.TotalPages().FontSize(7).FontColor(Grey);
                });
            });
        }).GeneratePdf();
    }
}
