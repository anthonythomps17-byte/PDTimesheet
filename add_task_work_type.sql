/* ============================================================
   My Tasks - a task can be Admin, Training, Reporting or Other
   work instead of a project or a department.

   Hours logged from one of these tasks go on the timesheet under
   that work type, the same as picking it on the Timesheets page.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part. add_task_repeats.sql must have run first.

   New columns: projects.Tasks.WorkType
                projects.TaskRepeats.WorkType
   ============================================================ */

IF COL_LENGTH('projects.Tasks', 'WorkType') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [WorkType] NVARCHAR(20) NULL;
    PRINT 'Added projects.Tasks.WorkType.';
END
GO

IF COL_LENGTH('projects.TaskRepeats', 'WorkType') IS NULL
BEGIN
    ALTER TABLE [projects].[TaskRepeats] ADD [WorkType] NVARCHAR(20) NULL;
    PRINT 'Added projects.TaskRepeats.WorkType.';
END
GO
