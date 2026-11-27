/* ============================================================
   Project phases - each person's own dates within a phase.

   People supporting a phase (e.g. an overrun) may only be needed for
   part of it. StartDate / EndDate on ProjectPhaseMembers give that
   person's own window inside the phase (inclusive; both NULL = the
   whole phase, as before). Their phase hours are spread over these
   weeks, Team Overview draws their bar on these dates, and the dates
   move with the phase when it is dragged or shifted.

   Run against ProcessDevelopment_QA in SSMS BEFORE deploying the API
   build that reads them (the API selects these columns). Idempotent -
   safe to run more than once; it doesn't change any data.
   ============================================================ */

IF COL_LENGTH('projects.ProjectPhaseMembers', 'StartDate') IS NULL
BEGIN
    ALTER TABLE [projects].[ProjectPhaseMembers] ADD [StartDate] DATE NULL;
    PRINT 'Added ProjectPhaseMembers.StartDate.';
END
GO

IF COL_LENGTH('projects.ProjectPhaseMembers', 'EndDate') IS NULL
BEGIN
    ALTER TABLE [projects].[ProjectPhaseMembers] ADD [EndDate] DATE NULL;
    PRINT 'Added ProjectPhaseMembers.EndDate.';
END
GO
