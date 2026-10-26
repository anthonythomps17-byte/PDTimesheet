/* ============================================================
   Maintenance planning - "max machines per week" rules: at most N
   machines in a department, group or type serviced in the same
   week (Saturday to Friday, the Engineering week), e.g. one
   Primary Coating line a week, or two 4sp machines.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It only widens the allowed rule kinds - safe to run more than once.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = 'CK_MntMaintenanceRules_RuleKind' AND definition NOT LIKE '%MaxPerWeek%')
BEGIN
    ALTER TABLE [mnt].[MaintenanceRules] DROP CONSTRAINT [CK_MntMaintenanceRules_RuleKind];
    ALTER TABLE [mnt].[MaintenanceRules] ADD CONSTRAINT [CK_MntMaintenanceRules_RuleKind]
        CHECK ([RuleKind] IN ('AllowedDays', 'MaxConcurrentDown', 'MaxPerWeek', 'Blackout', 'MinGapDays'));
    PRINT 'mnt.MaintenanceRules.RuleKind now allows MaxPerWeek.';
END
GO
