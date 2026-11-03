using System.Globalization;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

// ============================================================
// MAINTENANCE PLANNING PDFs — the weekly plan (A4 landscape) and schedule adherence (A4 portrait).
// Same look as the PD reports: navy title, grey sub-line, navy table headers, generated/page footer.
// ============================================================

public static class MntPdf
{
    const string Navy = "#1e3a5f", Ink = "#1e293b", Grey = "#64748b", Line = "#e2e8f0", Alt = "#f8fafc",
                 Red = "#b91c1c", RedBg = "#fee2e2", Amber = "#b45309", AmberBg = "#fff7ed", Green = "#15803d", GreenBg = "#dcfce7",
                 Blue = "#2563eb";

    static readonly CultureInfo Gb = CultureInfo.GetCultureInfo("en-GB");
    static DateTime D(string s) => DateTime.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture);
    static string Day(string s) => D(s).ToString("ddd d MMM", Gb);
    static string H(decimal h) => h == 0 ? "–" : h.ToString("0.#", CultureInfo.InvariantCulture);
    static string Pct(decimal? p) => p.HasValue ? p.Value.ToString("0.#", CultureInfo.InvariantCulture) + "%" : "–";

    static void Footer(PageDescriptor page) => page.Footer().AlignRight().Text(t =>
    {
        t.Span("Generated ").FontSize(7).FontColor(Grey);
        t.Span($"{DateTime.Now:dd MMM yyyy HH:mm}").FontSize(7).FontColor(Grey);
        t.Span("   ·   Page ").FontSize(7).FontColor(Grey);
        t.CurrentPageNumber().FontSize(7).FontColor(Grey);
        t.Span(" / ").FontSize(7).FontColor(Grey);
        t.TotalPages().FontSize(7).FontColor(Grey);
    });

    static void HeaderCell(TableDescriptor table, string text, bool right = false)
    {
        var cell = table.Cell().Background(Navy).Padding(3);
        (right ? cell.AlignRight() : cell).Text(text).FontColor("#ffffff").Bold().FontSize(7.5f);
    }

    static string Flags(MntBoardCard c)
    {
        var f = new List<string>();
        if (c.Status == "Done") f.Add($"Done {(c.CompletedDate != null ? Day(c.CompletedDate) : "")}".Trim());
        if (c.Status == "Missed") f.Add("Missed");
        if (c.AtRisk) f.Add("At risk");
        if (c.LabourShort) f.Add("Labour short");
        return f.Count == 0 ? "Planned" : string.Join(", ", f);
    }

    // ── Weekly plan ───────────────────────────────────────────────────────────

    public static byte[] WeeklyPlan(MntBoard b)
    {
        var monday = D(b.Monday);
        var sunday = D(b.Sunday);
        var open = b.Cards.Where(c => c.Status != "Done").ToList();
        var risky = b.Cards.Where(c => c.Status != "Done" && (c.AtRisk || c.LabourShort || c.Status == "Missed"))
            .Concat(b.Backlog).ToList();

        return Document.Create(doc =>
        {
            doc.Page(page =>
            {
                page.Size(PageSizes.A4.Landscape());
                page.Margin(26);
                page.DefaultTextStyle(x => x.FontSize(8).FontColor(Ink));

                page.Header().Column(col =>
                {
                    col.Item().Text($"Weekly Maintenance Plan – week {b.Week}").FontSize(16).Bold().FontColor(Navy);
                    col.Item().Text($"{monday.ToString("ddd d MMM", Gb)} – {sunday.ToString("ddd d MMM yyyy", Gb)}  ·  {b.FilterText}")
                        .FontSize(9).FontColor(Grey);
                    col.Item().PaddingTop(2).Text(t =>
                    {
                        t.Span($"{b.Cards.Count} job{(b.Cards.Count == 1 ? "" : "s")}").Bold().FontColor(Navy);
                        t.Span($"  ·  {open.Sum(c => c.MechHours):0.#} Mech h  ·  {open.Sum(c => c.ElecHours):0.#} Elec h planned").FontColor(Grey);
                        if (risky.Count > 0) t.Span($"  ·  {risky.Count} at risk / short / missed").Bold().FontColor(Red);
                    });
                });

                page.Content().PaddingTop(8).Column(col =>
                {
                    // Labour capacity vs loading per day
                    col.Item().Text("Labour – capacity vs planned load (hours)").Bold().FontSize(10).FontColor(Navy);
                    col.Item().PaddingTop(3).Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(110);
                            foreach (var _ in b.Days) c.RelativeColumn();
                        });
                        HeaderCell(table, "");
                        foreach (var d in b.Days) HeaderCell(table, Day(d.Date), right: true);

                        void Row(string label, Func<MntBoardDay, string> value, Func<MntBoardDay, bool>? bad = null, bool bold = false)
                        {
                            table.Cell().BorderBottom(0.5f).BorderColor(Line).Padding(3).Text(label).SemiBold();
                            foreach (var d in b.Days)
                            {
                                var isBad = bad?.Invoke(d) == true;
                                var text = table.Cell().Background(isBad ? RedBg : "#ffffff").BorderBottom(0.5f).BorderColor(Line)
                                    .Padding(3).AlignRight().Text(value(d)).FontColor(isBad ? Red : Ink);
                                if (bold || isBad) text.Bold();
                            }
                        }
                        Row("Mech capacity", d => H(d.CapMech));
                        Row("Mech planned", d => H(d.LoadMech), d => d.Shortfall > 0 && d.LoadMech > d.CapMech);
                        Row("Elec capacity", d => H(d.CapElec));
                        Row("Elec planned", d => H(d.LoadElec), d => d.Shortfall > 0 && d.LoadElec > d.CapElec);
                        if (b.Days.Any(d => d.CapMulti > 0)) Row("Multi-skilled pool", d => H(d.CapMulti));
                        Row("Short by", d => d.Shortfall > 0 ? H(d.Shortfall) : "–", d => d.Shortfall > 0, bold: true);
                    });

                    // Jobs by day
                    foreach (var day in b.Days)
                    {
                        var jobs = b.Cards.Where(c => c.PlannedDate == day.Date).ToList();
                        col.Item().PaddingTop(10).Text(t =>
                        {
                            t.Span(D(day.Date).ToString("dddd d MMMM", Gb)).Bold().FontSize(10).FontColor(Navy);
                            t.Span(jobs.Count == 0 ? "   no jobs" : $"   {jobs.Count} job{(jobs.Count == 1 ? "" : "s")}").FontColor(Grey);
                        });
                        if (jobs.Count == 0) continue;
                        col.Item().PaddingTop(3).Element(c => JobTable(c, jobs, showDate: false));
                    }

                    if (risky.Count > 0)
                    {
                        col.Item().PaddingTop(14).Text("At risk, labour short or missed").Bold().FontSize(10).FontColor(Red);
                        col.Item().PaddingTop(3).Element(c => JobTable(c, risky, showDate: true));
                    }
                });

                Footer(page);
            });
        }).GeneratePdf();
    }

    // ── Engineering weekly maintenance plan (Saturday to Friday) ──────────────
    // Laid out like the Engineering Dept. sheet: logo / title / logo band, issue details, then a
    // grid of PM Maintenance and Planned Work by day. Logos come from Branding/ngf-logo.png and
    // Branding/nsg-logo.png next to the API when present, otherwise they're drawn as text.

    const string Band = "#29a9e1", Rule = "#000000", GridHead = "#bfbfbf";

    static string? Logo(string file) =>
        new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() }
            .Select(dir => Path.Combine(dir, "Branding", file))
            .FirstOrDefault(File.Exists);

    static string Ordinal(int day) => (day % 100) switch
    {
        11 or 12 or 13 => "th",
        _ => (day % 10) switch { 1 => "st", 2 => "nd", 3 => "rd", _ => "th" }
    };

    public static byte[] WeekGrid(MntWeekGrid g)
    {
        var saturday = D(g.Saturday);
        var pmRows = Math.Max(3, g.Pm.Max(d => d.Count));
        var plannedRows = Math.Max(2, g.Planned.Max(d => d.Count));

        return Document.Create(doc =>
        {
            doc.Page(page =>
            {
                page.Size(PageSizes.A4.Landscape());
                page.Margin(22);
                page.DefaultTextStyle(x => x.FontSize(9).FontColor(Ink));

                page.Content().Column(col =>
                {
                    // Logo | Engineering Dept. / Weekly Maintenance Plan | logo
                    col.Item().Border(1).BorderColor(Rule).Table(table =>
                    {
                        table.ColumnsDefinition(c => { c.RelativeColumn(1.4f); c.RelativeColumn(6); c.RelativeColumn(1.4f); });

                        void LogoCell(string file, string text, string sub)
                        {
                            var cell = table.Cell().BorderRight(file.StartsWith("ngf") ? 1 : 0).BorderLeft(file.StartsWith("nsg") ? 1 : 0)
                                .BorderColor(Rule).Height(62).Padding(6).AlignCenter().AlignMiddle();
                            var path = Logo(file);
                            if (path != null) { cell.Image(path).FitArea(); return; }
                            cell.Column(c =>
                            {
                                c.Item().AlignCenter().Text(text).FontSize(24).Bold().Italic().FontColor(Band);
                                if (sub != "") c.Item().AlignCenter().Text(sub).FontSize(8).Bold().FontColor(Band);
                            });
                        }

                        LogoCell("ngf-logo.png", "NGF", "");
                        table.Cell().Background(Band).Height(62).AlignCenter().AlignMiddle().Column(c =>
                        {
                            c.Item().AlignCenter().Text("Engineering Dept.").FontSize(24).Bold().FontColor("#404040");
                            c.Item().AlignCenter().Text("Weekly Maintenance Plan").FontSize(13).Bold().FontColor("#ffffff");
                        });
                        LogoCell("nsg-logo.png", "NSG", "GROUP");
                    });

                    // Date/Time | Issued by | Week Commencing | Week No
                    col.Item().PaddingTop(8).PaddingHorizontal(0).Border(1).BorderColor(Rule).Table(table =>
                    {
                        table.ColumnsDefinition(c => { c.RelativeColumn(1.5f); c.RelativeColumn(4.6f); c.RelativeColumn(2.3f); c.RelativeColumn(1.6f); });
                        foreach (var label in new[] { "Date/Time:", "Issued by:", "Week Commencing:", "Week No:" })
                            table.Cell().BorderBottom(1).BorderRight(label == "Week No:" ? 0 : 1).BorderColor(Rule).Padding(4).Text(label).Bold();
                        foreach (var (value, last) in new[] { (g.IssuedAt.ToString("dd/MM/yyyy HH:mm", Gb), false), (g.IssuedBy, false),
                                                              (saturday.ToString("dd/MM/yyyy", Gb), false), (g.WeekNo.ToString(), true) })
                            table.Cell().BorderRight(last ? 0 : 1).BorderColor(Rule).Padding(4)
                                .Text(value).FontSize(last ? 14 : 10);
                    });

                    if (!g.Issued)
                        col.Item().PaddingTop(3).Text("DRAFT – this week's plan hasn't been issued yet").FontSize(8.5f).Bold().FontColor(Red);
                    if (g.FilterText != "All machines")
                        col.Item().PaddingTop(3).Text(g.FilterText).FontSize(7.5f).FontColor(Grey);

                    // Activity | Saturday 24th … Friday 30th
                    void Grid(string activity, List<List<string>> byDay, int rows, bool header)
                    {
                        col.Item().PaddingTop(12).Border(1).BorderColor(Rule).Table(table =>
                        {
                            table.ColumnsDefinition(c =>
                            {
                                c.RelativeColumn(1.25f);
                                c.RelativeColumn(1f); c.RelativeColumn(1f);           // Sat, Sun
                                for (var i = 0; i < 5; i++) c.RelativeColumn(1.7f);   // Mon–Fri
                            });

                            if (header)
                            {
                                table.Cell().Background(GridHead).Border(0.75f).BorderColor(Rule).Padding(4).AlignCenter().AlignMiddle()
                                    .Text("Activity").Bold().FontSize(10);
                                foreach (var day in g.Days.Select(D))
                                    table.Cell().Background(GridHead).Border(0.75f).BorderColor(Rule).Padding(4).AlignCenter().AlignMiddle().Text(t =>
                                    {
                                        t.Span($"{day.ToString("dddd", Gb)} {day.Day}").Bold().FontSize(10);
                                        t.Span(Ordinal(day.Day)).Bold().FontSize(10).Superscript();
                                    });
                            }

                            for (var r = 0; r < rows; r++)
                            {
                                table.Cell().Border(0.75f).BorderColor(Rule).MinHeight(30).Padding(3).AlignCenter().AlignMiddle()
                                    .Text(activity).FontSize(8.5f);
                                foreach (var entries in byDay)
                                    table.Cell().Border(0.75f).BorderColor(Rule).MinHeight(30).Padding(3).AlignCenter().AlignMiddle()
                                        .Text(r < entries.Count ? entries[r] : "").FontSize(10);
                            }
                        });
                    }

                    Grid("PM Maintenance", g.Pm, pmRows, header: true);
                    Grid("Planned Work", g.Planned, plannedRows, header: false);
                });

                Footer(page);
            });
        }).GeneratePdf();
    }

    static void JobTable(IContainer container, List<MntBoardCard> jobs, bool showDate)
    {
        container.Table(table =>
        {
            table.ColumnsDefinition(c =>
            {
                if (showDate) c.ConstantColumn(62);
                c.ConstantColumn(70);   // machine
                c.ConstantColumn(60);   // type
                c.RelativeColumn(2);    // task
                c.ConstantColumn(34);   // mech
                c.ConstantColumn(34);   // elec
                c.ConstantColumn(62);   // due
                c.ConstantColumn(90);   // status
                c.RelativeColumn(2.4f); // notes
            });
            if (showDate) HeaderCell(table, "Planned");
            HeaderCell(table, "Machine"); HeaderCell(table, "Type"); HeaderCell(table, "Task");
            HeaderCell(table, "Mech h", true); HeaderCell(table, "Elec h", true); HeaderCell(table, "Due");
            HeaderCell(table, "Status"); HeaderCell(table, "Notes");

            var alt = false;
            foreach (var c in jobs)
            {
                var bg = alt ? Alt : "#ffffff";
                alt = !alt;
                var risky = c.Status != "Done" && (c.AtRisk || c.LabourShort || c.Status == "Missed");
                IContainer Cell() => table.Cell().Background(bg).BorderBottom(0.5f).BorderColor(Line).Padding(3);
                if (showDate) Cell().Text(Day(c.PlannedDate));
                Cell().Text(c.Machine).Bold();
                Cell().Text(c.Type);
                Cell().Text(c.DayName != null ? $"{c.Task} – {c.DayName} ({c.Day + 1}/{c.DayCount})" : c.Task);
                Cell().AlignRight().Text(H(c.MechHours));
                Cell().AlignRight().Text(H(c.ElecHours));
                Cell().Text(c.DueDate != null ? Day(c.DueDate) : "–");
                Cell().Text(Flags(c)).FontColor(risky ? Red : c.Status == "Done" ? Green : Ink).SemiBold();
                Cell().Column(col =>
                {
                    // Reported issues going with the job, on its first day
                    if (c.Day == 0)
                        foreach (var i in c.Issues)
                            col.Item().Text($"Issue: {i.Note} ({i.Need})").FontSize(7).FontColor(Ink);
                    col.Item().Text(string.Join(" · ", new[] { c.RescheduleReason, c.DelayReason, c.BlockedReason }
                        .Where(s => !string.IsNullOrWhiteSpace(s)).Distinct())).FontSize(7).FontColor(Grey);
                });
            }
        });
    }

    // ── Schedule adherence ────────────────────────────────────────────────────

    public static byte[] Adherence(MntAdherence a)
    {
        return Document.Create(doc =>
        {
            doc.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(28);
                page.DefaultTextStyle(x => x.FontSize(8).FontColor(Ink));

                page.Header().Column(col =>
                {
                    col.Item().Text("Schedule Adherence").FontSize(16).Bold().FontColor(Navy);
                    col.Item().Text($"Planned weeks {D(a.From).ToString("d MMM yyyy", Gb)} – {D(a.To).ToString("d MMM yyyy", Gb)}  ·  {a.FilterText}")
                        .FontSize(9).FontColor(Grey);
                });

                page.Content().PaddingTop(10).Column(col =>
                {
                    // Headline
                    col.Item().Row(row =>
                    {
                        void Tile(string label, string value, string colour, string bg)
                        {
                            row.RelativeItem().Background(bg).Padding(6).Column(c =>
                            {
                                c.Item().Text(label).FontSize(7).FontColor(Grey);
                                c.Item().Text(value).FontSize(15).Bold().FontColor(colour);
                            });
                            row.ConstantItem(5);
                        }
                        var h = a.Headline;
                        var pctColour = h.AdherencePct >= 90 ? Green : h.AdherencePct >= 75 ? Amber : Red;
                        Tile("Adherence", Pct(h.AdherencePct), h.AdherencePct == null ? Grey : pctColour, "#eef2f7");
                        Tile("Planned", (h.Planned).ToString(), Navy, "#eef2f7");
                        Tile("On time", h.OnTime.ToString(), Green, GreenBg);
                        Tile("Late", h.Late.ToString(), Amber, AmberBg);
                        Tile("Missed", h.Missed.ToString(), Red, RedBg);
                        Tile("Still open", h.Open.ToString(), Blue, "#eff6ff");
                        Tile("Cancelled", a.Cancelled.ToString(), Grey, "#f1f5f9");
                    });
                    col.Item().PaddingTop(3).Text("Adherence = on time ÷ (on time + late + missed). Jobs whose planned week hasn't finished are shown as still open.")
                        .FontSize(7).FontColor(Grey).Italic();

                    // Trend by week, with labour availability alongside
                    col.Item().PaddingTop(12).Text("Trend by week").Bold().FontSize(10).FontColor(Navy);
                    col.Item().PaddingTop(3).Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.ConstantColumn(78); c.ConstantColumn(40); c.ConstantColumn(38); c.ConstantColumn(30);
                            c.ConstantColumn(36); c.ConstantColumn(30); c.ConstantColumn(46); c.RelativeColumn(); c.ConstantColumn(52);
                        });
                        HeaderCell(table, "Week"); HeaderCell(table, "Planned", true); HeaderCell(table, "On time", true);
                        HeaderCell(table, "Late", true); HeaderCell(table, "Missed", true); HeaderCell(table, "Open", true);
                        HeaderCell(table, "Adherence", true); HeaderCell(table, ""); HeaderCell(table, "Labour avail.", true);
                        var alt = false;
                        foreach (var w in a.ByWeek)
                        {
                            var bg = alt ? Alt : "#ffffff";
                            alt = !alt;
                            IContainer Cell() => table.Cell().Background(bg).BorderBottom(0.5f).BorderColor(Line).Padding(3);
                            Cell().Text($"{w.Week}  {D(w.Monday).ToString("d MMM", Gb)}");
                            Cell().AlignRight().Text(w.Planned.ToString());
                            Cell().AlignRight().Text(w.OnTime.ToString());
                            Cell().AlignRight().Text(w.Late.ToString());
                            Cell().AlignRight().Text(w.Missed.ToString());
                            Cell().AlignRight().Text(w.Open.ToString());
                            Cell().AlignRight().Text(Pct(w.AdherencePct)).Bold();
                            Cell().AlignMiddle().Element(c => Bar(c, w.AdherencePct, w.AdherencePct >= 90 ? Green : w.AdherencePct >= 75 ? Amber : Red));
                            Cell().AlignRight().Text(Pct(w.LabourAvailabilityPct)).FontColor(w.LabourAvailabilityPct < 80 ? Red : Ink);
                        }
                    });
                    col.Item().PaddingTop(3).Text("Labour availability = (rostered − holiday, sickness and other absence) ÷ rostered hours.")
                        .FontSize(7).FontColor(Grey).Italic();

                    col.Item().PaddingTop(12).Row(row =>
                    {
                        row.RelativeItem().Element(c => GroupTable(c, "By trade", a.ByTrade));
                        row.ConstantItem(12);
                        row.RelativeItem().Element(c => GroupTable(c, "By machine type", a.ByType));
                    });

                    if (a.ByReason.Count > 0)
                    {
                        col.Item().PaddingTop(12).Text("Late and missed – reasons").Bold().FontSize(10).FontColor(Navy);
                        col.Item().PaddingTop(3).Table(table =>
                        {
                            table.ColumnsDefinition(c => { c.RelativeColumn(); c.ConstantColumn(40); c.ConstantColumn(40); c.ConstantColumn(40); });
                            HeaderCell(table, "Reason"); HeaderCell(table, "Late", true); HeaderCell(table, "Missed", true); HeaderCell(table, "Total", true);
                            foreach (var r in a.ByReason)
                            {
                                IContainer Cell() => table.Cell().BorderBottom(0.5f).BorderColor(Line).Padding(3);
                                Cell().Text(r.Key);
                                Cell().AlignRight().Text(r.Late.ToString());
                                Cell().AlignRight().Text(r.Missed.ToString());
                                Cell().AlignRight().Text(r.Planned.ToString()).Bold();
                            }
                        });
                    }

                    col.Item().PaddingTop(12).Text("By machine").Bold().FontSize(10).FontColor(Navy);
                    col.Item().PaddingTop(3).Element(c => GroupTable(c, null, a.ByMachine));

                    col.Item().PaddingTop(12).Text($"Late and missed jobs ({a.LateMissed.Count})").Bold().FontSize(10).FontColor(Navy);
                    if (a.LateMissed.Count == 0)
                        col.Item().PaddingTop(3).Text("None.").FontColor(Grey).Italic();
                    else
                        col.Item().PaddingTop(3).Table(table =>
                        {
                            table.ColumnsDefinition(c =>
                            {
                                c.ConstantColumn(40); c.ConstantColumn(54); c.RelativeColumn(1.6f); c.ConstantColumn(44);
                                c.ConstantColumn(52); c.RelativeColumn(1.5f); c.RelativeColumn(1.3f);
                            });
                            HeaderCell(table, "Week"); HeaderCell(table, "Machine"); HeaderCell(table, "Task"); HeaderCell(table, "Outcome");
                            HeaderCell(table, "Completed"); HeaderCell(table, "Reason"); HeaderCell(table, "Notes");
                            var alt = false;
                            foreach (var r in a.LateMissed)
                            {
                                var bg = alt ? Alt : "#ffffff";
                                alt = !alt;
                                IContainer Cell() => table.Cell().Background(bg).BorderBottom(0.5f).BorderColor(Line).Padding(3);
                                Cell().Text(r.PlannedWeek);
                                Cell().Text(r.Machine).Bold();
                                Cell().Text(r.Task);
                                Cell().Text(r.Outcome).FontColor(r.Outcome == "Missed" ? Red : Amber).SemiBold();
                                Cell().Text(r.CompletedDate != null ? Day(r.CompletedDate) : "–");
                                Cell().Text(r.Reason).FontColor(r.ReasonCode == null ? Grey : Ink);
                                Cell().Text(r.Notes ?? "").FontSize(7).FontColor(Grey);
                            }
                        });
                });

                Footer(page);
            });
        }).GeneratePdf();
    }

    static void Bar(IContainer container, decimal? pct, string colour)
    {
        var p = (float)Math.Clamp(pct ?? 0, 0, 100);
        container.Height(7).Row(r =>
        {
            if (p > 0) r.RelativeItem(p).Background(colour);
            if (p < 100) r.RelativeItem(100 - p).Background(Line);
        });
    }

    static void GroupTable(IContainer container, string? title, List<MntAdhGroup> groups)
    {
        container.Column(col =>
        {
            if (title != null) col.Item().Text(title).Bold().FontSize(10).FontColor(Navy);
            col.Item().PaddingTop(3).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(); c.ConstantColumn(36); c.ConstantColumn(36); c.ConstantColumn(30); c.ConstantColumn(36); c.ConstantColumn(44);
                });
                HeaderCell(table, ""); HeaderCell(table, "Planned", true); HeaderCell(table, "On time", true);
                HeaderCell(table, "Late", true); HeaderCell(table, "Missed", true); HeaderCell(table, "Adherence", true);
                if (groups.Count == 0)
                {
                    table.Cell().ColumnSpan(6).Padding(3).Text("No jobs.").FontColor(Grey).Italic();
                    return;
                }
                foreach (var g in groups)
                {
                    IContainer Cell() => table.Cell().BorderBottom(0.5f).BorderColor(Line).Padding(3);
                    Cell().Text(g.Key).SemiBold();
                    Cell().AlignRight().Text(g.Planned.ToString());
                    Cell().AlignRight().Text(g.OnTime.ToString());
                    Cell().AlignRight().Text(g.Late.ToString());
                    Cell().AlignRight().Text(g.Missed.ToString());
                    Cell().AlignRight().Text(Pct(g.AdherencePct)).Bold();
                }
            });
        });
    }
}
