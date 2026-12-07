/* ============================================================
   Week planner - a meeting's time can be allocated BEFORE the
   meeting: to one of your tasks, a project, a department
   (Department support) or Admin / Training / Reporting / Other.

   A meeting allocated to a task counts as time planned for that
   task, so Plan my week (and the plan that corrects itself)
   plans that much less for it. On the day, logging the meeting
   is one click, with what it was allocated to already picked.
   Allocations carry over when the Outlook calendar is imported
   again, as long as the meeting is still there.

   The existing WorkType / ProjectId / DepartmentId columns hold
   the allocation before the meeting is logged; TimesheetEntryId
   still says whether it has been logged.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part.

   Needs add_meeting_time_logging.sql to have been run first.

   New column on projects.CalendarBusy: TaskId
   ============================================================ */

IF COL_LENGTH('projects.CalendarBusy', 'TaskId') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [TaskId] INT NULL;
    PRINT 'Added projects.CalendarBusy.TaskId.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CalendarBusy_TaskId' AND object_id = OBJECT_ID('projects.CalendarBusy'))
BEGIN
    CREATE INDEX [IX_CalendarBusy_TaskId] ON [projects].[CalendarBusy] ([TaskId]) WHERE [TaskId] IS NOT NULL;
    PRINT 'Created IX_CalendarBusy_TaskId.';
END
GO

PRINT 'Meeting allocation ready.';
GO
