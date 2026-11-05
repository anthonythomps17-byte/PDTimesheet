// ============================================================
// PROJECT SPEND — which cost report lines count against a project: those linked to it, plus
// those on its internal order that aren't already linked to it (so a line with both is counted
// once). Used by the financial dashboard and Claude's cost summary, so both agree.
// ============================================================

public static class ProjectSpend
{
    public static IEnumerable<CostReport> Linked(Project p, IEnumerable<CostReport> costs) =>
        costs.Where(c => c.ProjectId == p.ProjectId);

    // Any of the project's internal orders (a large project can have several: ProjectOrders)
    public static IEnumerable<CostReport> ViaOrder(Project p, IEnumerable<CostReport> costs)
    {
        var orders = ProjectOrders.Parse(p.InternalOrderNumber).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return orders.Count == 0
            ? Enumerable.Empty<CostReport>()
            : costs.Where(c => c.InternalAccountNumber != null && orders.Contains(c.InternalAccountNumber.Trim())
                            && (c.ProjectId == null || c.ProjectId != p.ProjectId));
    }

    public static IEnumerable<CostReport> Lines(Project p, IEnumerable<CostReport> costs) =>
        Linked(p, costs).Concat(ViaOrder(p, costs));
}
