// A large project can have several internal order (600xxx) numbers in one field.

public class ProjectOrdersTests
{
    [Fact]
    public void Several_numbers_can_be_typed_in_one_field()
    {
        Assert.Equal(new[] { "600659", "600660", "600661" }, ProjectOrders.Parse("600659, 600660;600661"));
        Assert.Equal(new[] { "600659", "600660" }, ProjectOrders.Parse(" 600659 600660 600659 "));
        Assert.Empty(ProjectOrders.Parse(null));
        Assert.Empty(ProjectOrders.Parse(" , "));
        Assert.Empty(ProjectOrders.Parse("N/A"));                       // placeholder on two QA projects
        Assert.Equal(new[] { "600659" }, ProjectOrders.Parse("600659, none"));
        Assert.Equal("600659, 600660", ProjectOrders.Format(ProjectOrders.Parse("600659,600660")));
        Assert.Null(ProjectOrders.Format(ProjectOrders.Parse("")));
    }

    [Fact]
    public void A_cost_matches_any_of_the_projects_numbers()
    {
        Assert.True(ProjectOrders.Has("600659, 600660", "600660"));
        Assert.True(ProjectOrders.Has("600659", " 600659 "));
        Assert.False(ProjectOrders.Has("600659, 600660", "60066"));     // whole numbers only
        Assert.False(ProjectOrders.Has(null, "600659"));
    }

    [Fact]
    public void The_import_finds_the_project_from_any_number()
    {
        var projects = new[] { (Name: "Xylene", Orders: "600659, 600670"), (Name: "HTS", Orders: (string?)"600649"), (Name: "None", Orders: null) };
        var map = ProjectOrders.Index(projects, p => p.Orders);
        Assert.Equal("Xylene", map["600670"].Name);
        Assert.Equal("Xylene", map["600659"].Name);
        Assert.Equal("HTS", map["600649"].Name);
        Assert.Equal(3, map.Count);
    }

    [Fact]
    public void A_number_can_only_be_on_one_project()
    {
        var others = new List<(string, string?)> { ("HTS FF #12", "600649"), ("Project Star", "600601, 600602") };
        Assert.Equal(("600659, 600670", (string?)null), ProjectOrders.Check("600659,600670", others));
        var (value, error) = ProjectOrders.Check("600659, 600602", others);
        Assert.Null(value);
        Assert.Equal("Internal order 600602 is already on Project Star. A cost on that order can only go to one project.", error);
        // A clash the project already had doesn't stop it being saved
        Assert.Null(ProjectOrders.Check("600649, 600700", others, keep: "600649").Error);
        Assert.Equal((null, null), ProjectOrders.Check("  ", others));
    }

    [Fact]
    public void Too_many_numbers_for_the_column_is_refused()
    {
        var typed = string.Join(",", Enumerable.Range(600000, 15));
        Assert.Contains("too many", ProjectOrders.Check(typed, new List<(string, string?)>()).Error);
    }
}
