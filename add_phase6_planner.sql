/* ============================================================
   Phase 6 - week planner (My Work › Week) and, later, the Outlook
   calendar feed.

   Tasks are planned into the working week as blocks; one task can
   have several. Uid never changes, so Outlook updates an event rather
   than duplicating it; Sequence goes up on every change.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute.

   New tables: projects.TaskSchedules      (planned blocks)
               projects.CalendarFeedKeys   (Outlook feed key per person, used later)
               projects.CalendarBusy       (meetings imported from Outlook, used later)
   New flag:   Planner (off for everyone)
   ============================================================ */

SET NOCOUNT ON;
GO

IF OBJECT_ID('projects.TaskSchedules', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[TaskSchedules] (
        [Id]          INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_TaskSchedules] PRIMARY KEY,
        [TaskId]      INT            NOT NULL,
        [UserId]      INT            NOT NULL,
        [Start]       DATETIME2(0)   NOT NULL,     -- UK local time
        [End]         DATETIME2(0)   NOT NULL,
        [Uid]         NVARCHAR(100)  NOT NULL,     -- stable id for Outlook
        [Sequence]    INT            NOT NULL CONSTRAINT [DF_TaskSchedules_Sequence] DEFAULT 0,
        [Status]      NVARCHAR(20)   NOT NULL CONSTRAINT [DF_TaskSchedules_Status] DEFAULT 'Planned',   -- Planned / Logged / Missed / Returned
        [LoggedHours] DECIMAL(5,2)   NULL,
        [Pinned]      BIT            NOT NULL CONSTRAINT [DF_TaskSchedules_Pinned] DEFAULT 1,           -- placed by hand (not by Plan my week)
        [CreatedAt]   DATETIME2      NOT NULL CONSTRAINT [DF_TaskSchedules_CreatedAt] DEFAULT SYSUTCDATETIME(),
        [UpdatedAt]   DATETIME2      NOT NULL CONSTRAINT [DF_TaskSchedules_UpdatedAt] DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX [IX_TaskSchedules_User_Start] ON [projects].[TaskSchedules] ([UserId], [Start]);
    CREATE INDEX [IX_TaskSchedules_TaskId] ON [projects].[TaskSchedules] ([TaskId]);
    CREATE UNIQUE INDEX [UX_TaskSchedules_Uid] ON [projects].[TaskSchedules] ([Uid]);
    PRINT 'Created projects.TaskSchedules.';
END
GO

IF OBJECT_ID('projects.CalendarFeedKeys', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[CalendarFeedKeys] (
        [UserId]        INT           NOT NULL CONSTRAINT [PK_CalendarFeedKeys] PRIMARY KEY,
        [KeyHash]       NVARCHAR(100) NOT NULL,
        [CreatedAt]     DATETIME2     NOT NULL CONSTRAINT [DF_CalendarFeedKeys_CreatedAt] DEFAULT SYSUTCDATETIME(),
        [LastFetchedAt] DATETIME2     NULL,
        [Revoked]       BIT           NOT NULL CONSTRAINT [DF_CalendarFeedKeys_Revoked] DEFAULT 0
    );
    PRINT 'Created projects.CalendarFeedKeys.';
END
GO

IF OBJECT_ID('projects.CalendarBusy', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[CalendarBusy] (
        [Id]            INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_CalendarBusy] PRIMARY KEY,
        [UserId]        INT            NOT NULL,
        [Start]         DATETIME2(0)   NOT NULL,   -- UK local time
        [End]           DATETIME2(0)   NOT NULL,
        [Label]         NVARCHAR(200)  NOT NULL CONSTRAINT [DF_CalendarBusy_Label] DEFAULT 'Meeting',
        [Source]        NVARCHAR(20)   NOT NULL,   -- Ics / Photo / Manual
        [ImportBatchId] NVARCHAR(50)   NULL,
        [CreatedAt]     DATETIME2      NOT NULL CONSTRAINT [DF_CalendarBusy_CreatedAt] DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX [IX_CalendarBusy_User_Start] ON [projects].[CalendarBusy] ([UserId], [Start]);
    PRINT 'Created projects.CalendarBusy.';
END
GO

MERGE [admin].[Features] AS t
USING (VALUES
    (N'Planner', N'Week planner', N'My Work › Week: plan tasks into the working week by dragging, with daily capacity and holidays.')
) AS s ([Key], [Name], [Description])
ON t.[Key] = s.[Key]
WHEN NOT MATCHED THEN
    INSERT ([Key], [Name], [Description], [DefaultOn]) VALUES (s.[Key], s.[Name], s.[Description], 0);
GO

PRINT 'Planner ready. Switch it on per person on the Feature access admin page.';
GO
