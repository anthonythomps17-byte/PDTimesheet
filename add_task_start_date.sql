/* ============================================================
   My Tasks - a task can have a start date as well as a due date.

   Plan my week only plans a task between its start date and its
   due date, so work that's needed but not urgent isn't planned
   straight away.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part.

   New column: projects.Tasks.StartDate
   ============================================================ */

IF COL_LENGTH('projects.Tasks', 'StartDate') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [StartDate] DATE NULL;
    PRINT 'Added projects.Tasks.StartDate.';
END
GO
