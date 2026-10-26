/* ============================================================
   Maintenance planning - machines whose hours figure goes back
   to 0 at each service (an "hours since service" meter rather
   than a running total). For these, completing a service sets
   last done to 0 and records a 0 h meter reading, so the next
   reading starts again from 0.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It is additive and idempotent - safe to run more than once,
   and existing machines get 0 (a running total, as before).
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF COL_LENGTH('mnt.Machines', 'HoursResetOnService') IS NULL
BEGIN
    ALTER TABLE [mnt].[Machines]
        ADD [HoursResetOnService] BIT NOT NULL CONSTRAINT [DF_MntMachines_HoursResetOnService] DEFAULT (0);
    PRINT 'Added mnt.Machines.HoursResetOnService.';
END
GO
