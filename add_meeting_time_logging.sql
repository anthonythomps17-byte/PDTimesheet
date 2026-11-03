/* ============================================================
   Week planner - a meeting's time can be logged to the timesheet
   from the planner, against a project, a department (Department
   support) or Admin / Training / Reporting / Other.

   A logged meeting remembers what it went to and its timesheet
   entry, and stays put when the Outlook calendar is imported again.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part.

   New columns on projects.CalendarBusy: WorkType, ProjectId,
   DepartmentId, LoggedHours, TimesheetEntryId
   ============================================================ */

IF COL_LENGTH('projects.CalendarBusy', 'WorkType') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [WorkType] NVARCHAR(30) NULL;
    PRINT 'Added projects.CalendarBusy.WorkType.';
END
GO

IF COL_LENGTH('projects.CalendarBusy', 'ProjectId') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [ProjectId] INT NULL;
    PRINT 'Added projects.CalendarBusy.ProjectId.';
END
GO

IF COL_LENGTH('projects.CalendarBusy', 'DepartmentId') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [DepartmentId] INT NULL;
    PRINT 'Added projects.CalendarBusy.DepartmentId.';
END
GO

IF COL_LENGTH('projects.CalendarBusy', 'LoggedHours') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [LoggedHours] DECIMAL(5,2) NULL;
    PRINT 'Added projects.CalendarBusy.LoggedHours.';
END
GO

IF COL_LENGTH('projects.CalendarBusy', 'TimesheetEntryId') IS NULL
BEGIN
    ALTER TABLE [projects].[CalendarBusy] ADD [TimesheetEntryId] INT NULL;
    PRINT 'Added projects.CalendarBusy.TimesheetEntryId.';
END
GO
