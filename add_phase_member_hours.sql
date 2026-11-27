/* ============================================================
   Project phases - hours per person on a phase.

   A phase could say who is on it but not for how many hours, so an
   overrun phase couldn't carry extra time. PlannedHours on
   ProjectPhaseMembers is a budget of its own for that person on that
   phase: Team Overview spreads it over the phase's weeks and the weekly
   budget task in My Work asks for it, counted down by time booked
   within the phase's dates. NULL = no hours of its own (as before).

   Run against ProcessDevelopment_QA in SSMS BEFORE deploying the API
   build that reads it (the API selects this column). Idempotent - safe
   to run more than once; it doesn't change any data.
   ============================================================ */

IF COL_LENGTH('projects.ProjectPhaseMembers', 'PlannedHours') IS NULL
BEGIN
    ALTER TABLE [projects].[ProjectPhaseMembers] ADD [PlannedHours] DECIMAL(7,2) NULL;
    PRINT 'Added ProjectPhaseMembers.PlannedHours.';
END
GO
