-- All projects that have an internal order number (for seeding cost data)
SELECT
    ProjectId,
    ProjectName,
    InternalOrderNumber,
    BudgetCost,
    LifecycleStage,
    ProjectType,
    StartFY,
    EndFY,
    IsActive
FROM projects.Projects
WHERE InternalOrderNumber IS NOT NULL
  AND LTRIM(RTRIM(InternalOrderNumber)) <> ''
ORDER BY InternalOrderNumber;
