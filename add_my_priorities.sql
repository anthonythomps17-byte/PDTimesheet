/* ============================================================
   My Priorities - personal monthly priorities on My Dashboard,
   each with a running log of status updates.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to
   run more than once, and it will not touch existing data.
   Make sure nothing is highlighted when you press Execute, or SSMS
   will only run the highlighted part.

   New tables: projects.UserPriorities
               projects.UserPriorityUpdates

   Column names are bracketed because UpdateText is a reserved
   word in SQL Server (the old UPDATETEXT statement).
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- projects.UserPriorities --------------------------------
   MonthYear = 'YYYY-MM' the priority was set for
   Status    = Open / Closed
------------------------------------------------------------- */

IF OBJECT_ID('projects.UserPriorities', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[UserPriorities]
    (
        [UserPriorityId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_UserPriorities] PRIMARY KEY,
        [UserId]         INT            NOT NULL,
        [MonthYear]      NVARCHAR(7)    NOT NULL,
        [Title]          NVARCHAR(200)  NOT NULL,
        [Status]         NVARCHAR(20)   NOT NULL CONSTRAINT [DF_UserPriorities_Status] DEFAULT (N'Open'),
        [ClosingNote]    NVARCHAR(2000) NULL,
        [CreatedAt]      DATETIME2      NOT NULL CONSTRAINT [DF_UserPriorities_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [ClosedAt]       DATETIME2      NULL,
        CONSTRAINT [FK_UserPriorities_Users] FOREIGN KEY ([UserId]) REFERENCES [security].[Users]([UserId])
    );
    PRINT 'Created projects.UserPriorities.';
END
ELSE
    PRINT 'projects.UserPriorities already exists - no change.';
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_UserPriorities_UserId'
      AND object_id = OBJECT_ID('projects.UserPriorities'))
    CREATE INDEX [IX_UserPriorities_UserId]
        ON [projects].[UserPriorities] ([UserId], [MonthYear]);
GO

/* --- projects.UserPriorityUpdates ---------------------------
   RagStatus = Green / Amber / Red
------------------------------------------------------------- */

IF OBJECT_ID('projects.UserPriorityUpdates', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[UserPriorityUpdates]
    (
        [UserPriorityUpdateId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_UserPriorityUpdates] PRIMARY KEY,
        [UserPriorityId]       INT            NOT NULL,
        [RagStatus]            NVARCHAR(10)   NOT NULL,
        [UpdateText]           NVARCHAR(2000) NOT NULL,
        [CreatedAt]            DATETIME2      NOT NULL CONSTRAINT [DF_UserPriorityUpdates_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_UserPriorityUpdates_UserPriorities] FOREIGN KEY ([UserPriorityId])
            REFERENCES [projects].[UserPriorities]([UserPriorityId]) ON DELETE CASCADE
    );
    PRINT 'Created projects.UserPriorityUpdates.';
END
ELSE
    PRINT 'projects.UserPriorityUpdates already exists - no change.';
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_UserPriorityUpdates_UserPriorityId'
      AND object_id = OBJECT_ID('projects.UserPriorityUpdates'))
    CREATE INDEX [IX_UserPriorityUpdates_UserPriorityId]
        ON [projects].[UserPriorityUpdates] ([UserPriorityId]);
GO

/* --- Check: both tables should be listed -------------------- */

SELECT s.name AS SchemaName, t.name AS TableName
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE s.name = 'projects'
  AND t.name IN ('UserPriorities', 'UserPriorityUpdates');
GO
