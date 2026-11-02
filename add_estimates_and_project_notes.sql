/* ============================================================
   My Tasks & Meetings spec, additions of 2026-11:
     1. Estimates, remaining and overruns on tasks
     2. A Background / research section on meetings, kept apart from the minutes
     3. Project notes (the project's Notes tab; Claude's research goes here)

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data apart from
   filling in RemainingHours on tasks that don't have it yet. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part.

   New columns: projects.Tasks.EstLockedAt, RemainingHours, RemainingUpdatedAt
                projects.Meetings.Background
   New table:   projects.ProjectNotes
   ============================================================ */

IF COL_LENGTH('projects.Tasks', 'EstLockedAt') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [EstLockedAt] DATETIME2 NULL;
    PRINT 'Added projects.Tasks.EstLockedAt.';
END
GO

IF COL_LENGTH('projects.Tasks', 'RemainingHours') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [RemainingHours] DECIMAL(5,2) NULL;
    PRINT 'Added projects.Tasks.RemainingHours.';
END
GO

IF COL_LENGTH('projects.Tasks', 'RemainingUpdatedAt') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [RemainingUpdatedAt] DATETIME2 NULL;
    PRINT 'Added projects.Tasks.RemainingUpdatedAt.';
END
GO

-- Existing tasks: the estimate is locked from the first hours logged; what's left is the
-- estimate less those hours (never below 0); done tasks have nothing left.
UPDATE t SET t.EstLockedAt = l.FirstLogged
FROM [projects].[Tasks] t
JOIN (SELECT TaskId, MIN(CreatedAt) AS FirstLogged FROM [timesheets].[TimesheetEntries] WHERE TaskId IS NOT NULL GROUP BY TaskId) l ON l.TaskId = t.Id
WHERE t.EstLockedAt IS NULL;

UPDATE t SET
    t.RemainingHours = CASE WHEN t.Status IN ('Done', 'Cancelled') THEN 0
                            WHEN t.EstHours - ISNULL(l.Logged, 0) < 0 THEN 0
                            ELSE t.EstHours - ISNULL(l.Logged, 0) END,
    t.RemainingUpdatedAt = SYSUTCDATETIME()
FROM [projects].[Tasks] t
LEFT JOIN (SELECT TaskId, SUM(Hours) AS Logged FROM [timesheets].[TimesheetEntries] WHERE TaskId IS NOT NULL GROUP BY TaskId) l ON l.TaskId = t.Id
WHERE t.RemainingHours IS NULL AND t.EstHours IS NOT NULL;
PRINT 'Filled in RemainingHours on existing tasks with an estimate.';
GO

IF COL_LENGTH('projects.Meetings', 'Background') IS NULL
BEGIN
    ALTER TABLE [projects].[Meetings] ADD [Background] NVARCHAR(MAX) NULL;
    PRINT 'Added projects.Meetings.Background.';
END
GO

IF OBJECT_ID('projects.ProjectNotes', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[ProjectNotes] (
        [Id]          INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_ProjectNotes] PRIMARY KEY,
        [ProjectId]   INT            NOT NULL,
        [MeetingId]   INT            NULL,
        [Title]       NVARCHAR(200)  NOT NULL,
        [Body]        NVARCHAR(MAX)  NULL,
        [Links]       NVARCHAR(MAX)  NULL,      -- one URL per line
        [Source]      NVARCHAR(20)   NOT NULL CONSTRAINT [DF_ProjectNotes_Source] DEFAULT 'Manual',   -- Manual / Research / Mcp
        [CreatedById] INT            NOT NULL,
        [CreatedAt]   DATETIME2      NOT NULL CONSTRAINT [DF_ProjectNotes_CreatedAt] DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX [IX_ProjectNotes_ProjectId] ON [projects].[ProjectNotes] ([ProjectId], [CreatedAt]);
    CREATE INDEX [IX_ProjectNotes_MeetingId] ON [projects].[ProjectNotes] ([MeetingId]);
    PRINT 'Created projects.ProjectNotes.';
END
GO
