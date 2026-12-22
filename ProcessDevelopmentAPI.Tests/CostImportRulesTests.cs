// Monthly SAP cost import: which lines are already in the ledger. Cases are from QA's
// Xylene Tank Replacement (600659) duplicates of November 2026.

public class CostImportRulesTests
{
    static CostImportLine Line(string req, string item, string po, decimal amount, string text) => new(req, item, po, amount, text);
    static CostImportExisting Row(int id, string reference, decimal amount, string notes) => new(id, reference, amount, notes);

    static List<CostLineMatch> Classify(List<CostImportExisting> ledger, params CostImportLine[] lines) =>
        CostImportRules.Classify(ledger, lines).Select(r => r.Match).ToList();

    [Fact]
    public void A_line_from_before_the_tag_existed_is_recorded()
    {
        // July import: PO only, no tag. September brought it in again.
        var ledger = new List<CostImportExisting> { Row(3392, "4500027633", 40191.38m, "MJA59 Formation of concrete base & bund") };
        Assert.Equal(new[] { CostLineMatch.Recorded },
            Classify(ledger, Line("10170559", "10", "4500027633", 40191.38m, "MJA59 Formation of concrete base & bund")));
    }

    [Fact]
    public void Each_older_row_covers_one_line_so_other_lines_of_the_po_come_in()
    {
        // PO 4500026967 has two lines in July; September's import is tagged by requisition only
        var ledger = new List<CostImportExisting>
        {
            Row(3389, "4500026967", 5940m, "Stainless steel 125mm Offset Fill Point"),
            Row(3390, "4500026967", 1545m, "HIAB Delivery to WA9 4PR – Off loaded ke"),
        };
        Assert.Equal(new[] { CostLineMatch.Recorded, CostLineMatch.Recorded, CostLineMatch.New },
            Classify(ledger,
                Line("10166832", "10", "4500026967", 5940m, "Stainless steel 125mm Offset Fill Point"),
                Line("10166832", "20", "4500026967", 1545m, "HIAB Delivery to WA9 4PR – Off loaded ke"),
                Line("10166832", "30", "4500026967", 300m, "Certification")));
    }

    [Fact]
    public void Stage_payments_with_the_same_value_are_different_lines()
    {
        var ledger = new List<CostImportExisting> { Row(1, "4500026999", 5000m, "40% At Drawing Approval for procurement") };
        Assert.Equal(new[] { CostLineMatch.New },
            Classify(ledger, Line("10166731", "20", "4500026999", 5000m, "20% Order Placement")));
    }

    [Fact]
    public void A_requisition_tag_without_the_item_still_counts_once()
    {
        // September 2026 rows: [req:REQ] only, and RequisitionNumber holds the PO
        var ledger = new List<CostImportExisting> { Row(3881, "4500027640", 7980m, "Installation of 50mm xylene line [req:10170565]") };
        Assert.Equal(new[] { CostLineMatch.Recorded, CostLineMatch.New },
            Classify(ledger,
                Line("10170565", "10", "4500027640", 7980m, "Installation of 50mm xylene line"),
                Line("10170565", "20", "4500027640", 1790m, "Installation of 15mm xylene line")));
    }

    [Fact]
    public void Lines_tagged_with_their_item_match_on_that_alone()
    {
        var notes = $"80% Upon readiness to ship [EUR 124,000.00 @ 1.1719] {CostImportRules.Tag("10162489", "20")}";
        Assert.Equal("80% Upon readiness to ship [EUR 124,000.00 @ 1.1719] [req:10162489/20]", notes);
        var ledger = new List<CostImportExisting> { Row(9, "4500026142", 105811.08m, notes) };
        Assert.Equal(new[] { CostLineMatch.Recorded, CostLineMatch.New },
            Classify(ledger,
                Line("10162489", "20", "4500026142", 106000m, "80% Upon readiness to ship"),   // rate changed: still the same line
                Line("10162489", "10", "4500026142", 105811.08m, "80% Upon readiness to ship")));
    }

    [Fact]
    public void A_line_twice_in_the_sheet_comes_in_once()
    {
        var empty = new List<CostImportExisting>();
        Assert.Equal(new[] { CostLineMatch.New, CostLineMatch.Recorded, CostLineMatch.New },
            Classify(empty,
                Line("1", "10", "45", 10m, "A"),
                Line("1", "10", "45", 10m, "A"),
                Line("1", "20", "45", 10m, "A")));
    }

    [Fact]
    public void A_new_value_in_sap_is_reported_not_imported_again()
    {
        var ledger = new List<CostImportExisting> { Row(3364, "4500027787", 6198m, "Ventilation FF Workshop") };
        var r = CostImportRules.Classify(ledger, new[] { Line("10171263", "10", "4500027787", 6500m, "Ventilation  FF workshop") }).Single();
        Assert.Equal(CostLineMatch.ValueChanged, r.Match);
        Assert.Equal(3364, r.ExistingId);
        Assert.Equal(6198m, r.ExistingAmount);
    }

    [Fact]
    public void An_exact_match_isnt_taken_by_a_changed_value_first()
    {
        var ledger = new List<CostImportExisting> { Row(1, "45", 100m, "Delivery") };
        var r = CostImportRules.Classify(ledger, new[] { Line("1", "10", "45", 80m, "Delivery"), Line("1", "20", "45", 100m, "Delivery") });
        Assert.Equal(new[] { CostLineMatch.New, CostLineMatch.Recorded }, r.Select(x => x.Match));
    }

    [Fact]
    public void A_manual_cost_with_no_text_matches_on_po_and_amount()
    {
        var ledger = new List<CostImportExisting> { Row(1, "4500020000", 250m, "") };
        Assert.Equal(new[] { CostLineMatch.Recorded }, Classify(ledger, Line("1", "10", "4500020000", 250m, "Gaskets")));
    }

    [Fact]
    public void Editing_a_cost_keeps_its_import_tag()
    {
        Assert.Equal("Checked with Dave [req:10170559/10]", CostImportRules.KeepTags("MJA59 base [req:10170559/10]", "Checked with Dave"));
        Assert.Equal("[req:1]", CostImportRules.KeepTags("x [req:1]", ""));
        Assert.Equal("MJA59 base [req:1/10] ok", CostImportRules.KeepTags("MJA59 base [req:1/10]", "MJA59 base [req:1/10] ok"));
        Assert.Equal("Manual", CostImportRules.KeepTags(null, "Manual"));
    }

    [Theory]
    [InlineData("2026-07-05", 5, 7)]
    [InlineData("20260705", 5, 7)]
    [InlineData("05/07/2026", 5, 7)]
    [InlineData("5.7.2026", 5, 7)]
    [InlineData("05/07/2026 00:00:00", 5, 7)]
    [InlineData("15 Jul 2026", 15, 7)]
    public void Dates_are_read_day_first(string text, int day, int month) =>
        Assert.Equal(new DateTime(2026, month, day), CostImportRules.ReadDate(text));

    [Theory]
    [InlineData("")]
    [InlineData(null)]
    [InlineData("20261345")]
    [InlineData("07/25/2026")]
    [InlineData("soon")]
    [InlineData("00.00.0000")]
    public void Anything_else_is_not_guessed(string? text) => Assert.Null(CostImportRules.ReadDate(text));
}
