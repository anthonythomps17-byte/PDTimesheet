/* ============================================================
   My Tasks - a task can be for a department instead of a project.

   Hours logged from a department task go on the timesheet as
   Department support for that department, the same as picking
   "Department support" on the Timesheets page.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part. Phase 1 must have run first.

   New column:  projects.Tasks.DepartmentId (security.Departments)
   ============================================================ */

IF COL_LENGTH('projects.Tasks', 'DepartmentId') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [DepartmentId] INT NULL;
    PRINT 'Added projects.Tasks.DepartmentId.';
END
GO

IF OBJECT_ID('projects.FK_Tasks_Departments', 'F') IS NULL
    ALTER TABLE [projects].[Tasks]
        ADD CONSTRAINT [FK_Tasks_Departments] FOREIGN KEY ([DepartmentId]) REFERENCES [security].[Departments]([DepartmentId]);
GO
