/* ============================================================
   Projects - forecast finish.

   An estimate to complete needs weeks to spread its hours over.
   When a project has overrun, its target end date has passed, so
   ForecastEndDate says when the work is now expected to finish.
   TargetEndDate stays as the original plan; Team Overview shows
   the gap between the two as the slip.

   NULL = no forecast (the target end date stands).

   Run against ProcessDevelopment_QA in SSMS BEFORE deploying the API
   build that reads it. Idempotent - safe to run more than once.
   ============================================================ */

IF COL_LENGTH('projects.Projects', 'ForecastEndDate') IS NULL
BEGIN
    ALTER TABLE [projects].[Projects] ADD [ForecastEndDate] DATE NULL;
    PRINT 'Added projects.Projects.ForecastEndDate.';
END
GO
