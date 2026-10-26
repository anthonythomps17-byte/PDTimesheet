/* ============================================================
   Maintenance planning - crew size per task: how many Mech and
   Elec people a job needs at once. The planner only books a day
   when that many of the trade are in (multi-skilled people cover
   either trade). 0 = don't check (the hours check still applies).

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It is additive and idempotent - safe to run more than once,
   and existing tasks get 0 (no change to how they plan).
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF COL_LENGTH('mnt.MaintenanceTasks', 'MechPeople') IS NULL
BEGIN
    ALTER TABLE [mnt].[MaintenanceTasks]
        ADD [MechPeople] INT NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_MechPeople] DEFAULT (0);
    PRINT 'Added mnt.MaintenanceTasks.MechPeople.';
END
GO

IF COL_LENGTH('mnt.MaintenanceTasks', 'ElecPeople') IS NULL
BEGIN
    ALTER TABLE [mnt].[MaintenanceTasks]
        ADD [ElecPeople] INT NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_ElecPeople] DEFAULT (0);
    PRINT 'Added mnt.MaintenanceTasks.ElecPeople.';
END
GO

IF OBJECT_ID('mnt.CK_MntMaintenanceTasks_People', 'C') IS NULL
BEGIN
    ALTER TABLE [mnt].[MaintenanceTasks]
        ADD CONSTRAINT [CK_MntMaintenanceTasks_People] CHECK ([MechPeople] BETWEEN 0 AND 20 AND [ElecPeople] BETWEEN 0 AND 20);
    PRINT 'Added crew size check.';
END
GO
