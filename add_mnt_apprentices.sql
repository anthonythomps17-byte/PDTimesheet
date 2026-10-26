/* ============================================================
   Maintenance planning - apprentices. They're on the People list
   (shift pattern, holidays, sickness) and counted each day, but
   their hours and heads are NOT in the labour pool the planner
   uses - planned jobs never rely on them.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It is additive and idempotent - safe to run more than once,
   and existing people get 0 (counted as labour, as before).
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF COL_LENGTH('mnt.LabourPeople', 'IsApprentice') IS NULL
BEGIN
    ALTER TABLE [mnt].[LabourPeople]
        ADD [IsApprentice] BIT NOT NULL CONSTRAINT [DF_MntLabourPeople_IsApprentice] DEFAULT (0);
    PRINT 'Added mnt.LabourPeople.IsApprentice.';
END
GO
