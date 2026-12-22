using System.Text.RegularExpressions;

// ============================================================
// MONTHLY COST IMPORT — which SAP lines are already in the ledger. Kept free of EF and
// ASP.NET so ProcessDevelopmentAPI.Tests can compile this file on its own.
//
// Each imported line is tagged in its Notes with [req:REQ/ITEM] (requisition and line item),
// and a line whose tag is already there is recorded. Older rows don't have that tag:
//   - imports before September 2026 kept no tag, only the PO in RequisitionNumber
//   - the September 2026 import tagged [req:REQ] without the item
// so a line also counts as recorded when an untagged row has the same PO or requisition and
// the same text (and amount, or it's reported as a changed value). Each such row covers one
// line only, so a PO with several lines (stage payments, delivery) still brings in the lines
// that aren't there yet.
// ============================================================

public enum CostLineMatch { New, Recorded, ValueChanged }

// A row already in costs.CostReports
public record CostImportExisting(int Id, string? Reference, decimal Amount, string? Notes);

// A line from the SAP value sheet; Text is its Short Text
public record CostImportLine(string Req, string Item, string? Po, decimal Amount, string? Text);

// ExistingId: the ledger row the line was matched to (for ValueChanged, the row holding the old amount)
public record CostLineResult(CostLineMatch Match, int? ExistingId = null, decimal? ExistingAmount = null);

public static class CostImportRules
{
    static readonly Regex TagRx = new(@"\[req:([^\]/]+)(?:/([^\]]*))?\]", RegexOptions.Compiled);

    // The tag written into Notes. Do not change its format: the next import reads it back.
    public static string Tag(string req, string item) =>
        string.IsNullOrWhiteSpace(item) ? $"[req:{req.Trim()}]" : $"[req:{req.Trim()}/{item.Trim()}]";

    public static List<(string Req, string? Item)> Tags(string? notes) =>
        string.IsNullOrEmpty(notes) ? new()
            : TagRx.Matches(notes).Select(m => (m.Groups[1].Value.Trim(), m.Groups[2].Success ? m.Groups[2].Value.Trim() : (string?)null)).ToList();

    // Tags from the old notes that the new notes leave out, so editing a cost can't make it import again
    public static string? KeepTags(string? oldNotes, string? newNotes)
    {
        var lost = TagRx.Matches(oldNotes ?? "").Select(m => m.Value).Where(t => !(newNotes ?? "").Contains(t)).Distinct().ToList();
        if (lost.Count == 0) return newNotes;
        return string.IsNullOrWhiteSpace(newNotes) ? string.Join(" ", lost) : $"{newNotes.TrimEnd()} {string.Join(" ", lost)}";
    }

    // A date from the sheet: yyyy-MM-dd, SAP's yyyymmdd, or day first (15/07/2026, 15.07.2026, 15 Jul 2026). Null when it isn't one
    public static DateTime? ReadDate(string? text)
    {
        var t = (text ?? "").Trim();
        var uk = System.Globalization.CultureInfo.GetCultureInfo("en-GB");
        if (DateTime.TryParseExact(t, ["yyyy-MM-dd", "yyyyMMdd", "d/M/yyyy", "d.M.yyyy", "d-M-yyyy"], uk, System.Globalization.DateTimeStyles.None, out var d)
            || DateTime.TryParse(t, uk, System.Globalization.DateTimeStyles.None, out d))
            return d.Year is >= 2000 and <= 2100 ? d.Date : null;
        return null;
    }

    // The Short Text part of a note: what comes before the first " [" (currency and tags)
    public static string TextOf(string? notes)
    {
        var s = notes ?? "";
        var cut = s.IndexOf(" [", StringComparison.Ordinal);
        if (cut < 0 && s.StartsWith("[")) cut = 0;
        return Norm(cut >= 0 ? s[..cut] : s);
    }

    static string Norm(string? s) => Regex.Replace((s ?? "").Trim(), @"\s+", " ").ToUpperInvariant();
    static string LineKey(string req, string item) => $"{req.Trim()}/{item.Trim()}".ToUpperInvariant();

    sealed record Loose(CostImportExisting Row, string Text);

    public static List<CostLineResult> Classify(IEnumerable<CostImportExisting> existing, IReadOnlyList<CostImportLine> lines)
    {
        // Rows tagged with requisition and item are matched on that alone
        var exact = new HashSet<string>();
        var loose = new List<Loose>();
        var byKey = new Dictionary<string, List<int>>();
        void Index(string? key, int i)
        {
            if (string.IsNullOrWhiteSpace(key)) return;
            key = key.Trim().ToUpperInvariant();
            if (!byKey.TryGetValue(key, out var list)) byKey[key] = list = new();
            if (!list.Contains(i)) list.Add(i);
        }
        foreach (var e in existing)
        {
            var tags = Tags(e.Notes);
            var lineTags = tags.Where(t => !string.IsNullOrEmpty(t.Item)).ToList();
            if (lineTags.Count > 0) { foreach (var t in lineTags) exact.Add(LineKey(t.Req, t.Item!)); continue; }
            var i = loose.Count;
            loose.Add(new Loose(e, TextOf(e.Notes)));
            Index(e.Reference, i);
            foreach (var t in tags) Index(t.Req, i);
        }

        var results = new CostLineResult?[lines.Count];
        var seen = new HashSet<string>();
        for (int i = 0; i < lines.Count; i++)
        {
            var key = LineKey(lines[i].Req, lines[i].Item);
            if (exact.Contains(key) || !seen.Add(key)) results[i] = new CostLineResult(CostLineMatch.Recorded);   // or twice in the sheet
        }

        // Older rows, best match first so a near match can't take a row another line matches exactly:
        // same amount and text; then same amount where one side has no text; then same text with a
        // new amount (SAP value changed). The same amount alone isn't enough: stage payments on one
        // PO are often the same value ("20% Order Placement", "20% Upon completion").
        var used = new bool[loose.Count];
        for (int pass = 0; pass < 3; pass++)
            for (int i = 0; i < lines.Count; i++)
            {
                if (results[i] != null) continue;
                var l = lines[i];
                var text = Norm(l.Text);
                var hit = new[] { l.Po, l.Req }
                    .Where(k => !string.IsNullOrWhiteSpace(k) && byKey.ContainsKey(k!.Trim().ToUpperInvariant()))
                    .SelectMany(k => byKey[k!.Trim().ToUpperInvariant()])
                    .Distinct()
                    .Where(j => !used[j])
                    .Select(j => (int?)j)
                    .FirstOrDefault(j =>
                    {
                        var r = loose[j!.Value];
                        bool sameAmount = Math.Round(r.Row.Amount, 2) == Math.Round(l.Amount, 2);
                        bool sameText = text.Length > 0 && r.Text == text;
                        return pass switch
                        {
                            0 => sameAmount && sameText,
                            1 => sameAmount && (text.Length == 0 || r.Text.Length == 0),
                            _ => sameText
                        };
                    });
                if (hit == null) continue;
                used[hit.Value] = true;
                var row = loose[hit.Value].Row;
                results[i] = pass < 2 ? new CostLineResult(CostLineMatch.Recorded, row.Id)
                                      : new CostLineResult(CostLineMatch.ValueChanged, row.Id, row.Amount);
            }

        return results.Select(r => r ?? new CostLineResult(CostLineMatch.New)).ToList();
    }
}
