/* ============================================================
   Phase 1 - per-user feature flags and My Tasks (My Day page),
   with a link from tasks to the timesheet.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build: the new build reads
   timesheets.TimesheetEntries.TaskId on every timesheet query, so
   timesheets break if the column is missing. It is additive and
   idempotent - safe to run more than once, and it will not touch
   existing data. Make sure nothing is highlighted when you press
   Execute, or SSMS will only run the highlighted part.

   New tables:  admin.Features
                admin.UserFeatures
                projects.Tasks
                projects.TaskComments
   New column:  timesheets.TimesheetEntries.TaskId

   The repo is database-first (no EF migrations), so this script
   stands in for the spec's "Phase1_FeatureFlagsAndTasks" migration.
   Column names are bracketed because Key, Status and Text are
   keywords in SQL Server.
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- admin.Features -----------------------------------------
   One row per switchable feature. DefaultOn applies to anyone
   without a row in admin.UserFeatures.
------------------------------------------------------------- */

IF OBJECT_ID('admin.Features', 'U') IS NULL
BEGIN
    CREATE TABLE [admin].[Features]
    (
        [Key]         NVARCHAR(50)  NOT NULL CONSTRAINT [PK_Features] PRIMARY KEY,
        [Name]        NVARCHAR(100) NOT NULL,
        [Description] NVARCHAR(500) NULL,
        [DefaultOn]   BIT           NOT NULL CONSTRAINT [DF_Features_DefaultOn] DEFAULT (0)
    );
    PRINT 'Created admin.Features.';
END
GO

/* --- admin.UserFeatures -------------------------------------
   A row overrides the feature's default for one user.
------------------------------------------------------------- */

IF OBJECT_ID('admin.UserFeatures', 'U') IS NULL
BEGIN
    CREATE TABLE [admin].[UserFeatures]
    (
        [UserId]      INT          NOT NULL,
        [FeatureKey]  NVARCHAR(50) NOT NULL,
        [Enabled]     BIT          NOT NULL,
        [ChangedById] INT          NULL,
        [ChangedAt]   DATETIME2    NOT NULL CONSTRAINT [DF_UserFeatures_ChangedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [PK_UserFeatures] PRIMARY KEY ([UserId], [FeatureKey]),
        CONSTRAINT [FK_UserFeatures_Users]    FOREIGN KEY ([UserId])      REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_UserFeatures_Features] FOREIGN KEY ([FeatureKey])  REFERENCES [admin].[Features]([Key]),
        CONSTRAINT [FK_UserFeatures_ChangedBy] FOREIGN KEY ([ChangedById]) REFERENCES [security].[Users]([UserId])
    );
    PRINT 'Created admin.UserFeatures.';
END
GO

/* Seed the four features, all off by default */
MERGE [admin].[Features] AS t
USING (VALUES
    (N'MyTasks',      N'My Tasks',      N'My Day page: a personal daily task list linked to projects and the timesheet.'),
    (N'Meetings',     N'Meetings',      N'Project meetings with minutes, decisions and actions.'),
    (N'McpAccess',    N'Claude access', N'Manage tasks and draft meetings from Claude through the MCP endpoint.'),
    (N'EmailCapture', N'Email capture', N'Drop an Outlook email on My Day to turn it into a task.')
) AS s ([Key], [Name], [Description])
ON t.[Key] = s.[Key]
WHEN NOT MATCHED THEN
    INSERT ([Key], [Name], [Description], [DefaultOn]) VALUES (s.[Key], s.[Name], s.[Description], 0);
GO

/* --- projects.Tasks -----------------------------------------
   Status   = ToDo / InProgress / Blocked / Done / Cancelled
   Source   = Manual / Email / Assigned / Meeting / Mcp
   IsDraft  = meeting actions before the meeting is issued
              (Phase 2); drafts never show on My Day
   ProjectHint = the #word from quick-add when it matched no
              project or more than one, so the row asks the
              user to pick
   MeetingId, AssignedById, Accepted, EmailFrom, EmailDate and
   SourceFile are for Phases 2 and 5; added now so those phases
   don't have to alter this table.
------------------------------------------------------------- */

IF OBJECT_ID('projects.Tasks', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[Tasks]
    (
        [Id]            INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_Tasks] PRIMARY KEY,
        [Title]         NVARCHAR(200)  NOT NULL,
        [Notes]         NVARCHAR(MAX)  NULL,
        [ProjectId]     INT            NULL,
        [PhaseId]       INT            NULL,
        [AssigneeId]    INT            NOT NULL,
        [CreatedById]   INT            NOT NULL,
        [AssignedById]  INT            NULL,
        [Accepted]      BIT            NULL,
        [Source]        NVARCHAR(20)   NOT NULL CONSTRAINT [DF_Tasks_Source] DEFAULT (N'Manual'),
        [MeetingId]     INT            NULL,
        [Status]        NVARCHAR(20)   NOT NULL CONSTRAINT [DF_Tasks_Status] DEFAULT (N'ToDo'),
        [BlockedReason] NVARCHAR(500)  NULL,
        [DueDate]       DATE           NULL,
        [EstHours]      DECIMAL(5,2)   NULL,
        [CompletedAt]   DATETIME2      NULL,
        [CreatedAt]     DATETIME2      NOT NULL CONSTRAINT [DF_Tasks_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [UpdatedAt]     DATETIME2      NOT NULL CONSTRAINT [DF_Tasks_UpdatedAt] DEFAULT (SYSUTCDATETIME()),
        [IsDraft]       BIT            NOT NULL CONSTRAINT [DF_Tasks_IsDraft] DEFAULT (0),
        [ProjectHint]   NVARCHAR(100)  NULL,
        [EmailFrom]     NVARCHAR(300)  NULL,
        [EmailDate]     DATETIME2      NULL,
        [SourceFile]    NVARCHAR(500)  NULL,
        CONSTRAINT [FK_Tasks_Projects]   FOREIGN KEY ([ProjectId])    REFERENCES [projects].[Projects]([ProjectId]),
        CONSTRAINT [FK_Tasks_Phases]     FOREIGN KEY ([PhaseId])      REFERENCES [projects].[ProjectPhases]([ProjectPhaseId]),
        CONSTRAINT [FK_Tasks_Assignee]   FOREIGN KEY ([AssigneeId])   REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_Tasks_CreatedBy]  FOREIGN KEY ([CreatedById])  REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_Tasks_AssignedBy] FOREIGN KEY ([AssignedById]) REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [CK_Tasks_Status]  CHECK ([Status] IN (N'ToDo', N'InProgress', N'Blocked', N'Done', N'Cancelled')),
        CONSTRAINT [CK_Tasks_Source]  CHECK ([Source] IN (N'Manual', N'Email', N'Assigned', N'Meeting', N'Mcp')),
        CONSTRAINT [CK_Tasks_Blocked] CHECK ([Status] <> N'Blocked' OR LEN([BlockedReason]) > 0)
    );
    PRINT 'Created projects.Tasks.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Tasks_Assignee_Status_Due' AND object_id = OBJECT_ID('projects.Tasks'))
    CREATE INDEX [IX_Tasks_Assignee_Status_Due] ON [projects].[Tasks] ([AssigneeId], [Status], [DueDate]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Tasks_ProjectId' AND object_id = OBJECT_ID('projects.Tasks'))
    CREATE INDEX [IX_Tasks_ProjectId] ON [projects].[Tasks] ([ProjectId]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Tasks_MeetingId' AND object_id = OBJECT_ID('projects.Tasks'))
    CREATE INDEX [IX_Tasks_MeetingId] ON [projects].[Tasks] ([MeetingId]);
GO

/* --- projects.TaskComments ----------------------------------
   Progress notes and push-back comments. IsSystem rows are the
   audit trail the app writes itself (status and assignment
   changes); UserId is whoever made that change.
------------------------------------------------------------- */

IF OBJECT_ID('projects.TaskComments', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[TaskComments]
    (
        [Id]        INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_TaskComments] PRIMARY KEY,
        [TaskId]    INT            NOT NULL,
        [UserId]    INT            NOT NULL,
        [Text]      NVARCHAR(2000) NOT NULL,
        [IsSystem]  BIT            NOT NULL CONSTRAINT [DF_TaskComments_IsSystem] DEFAULT (0),
        [CreatedAt] DATETIME2      NOT NULL CONSTRAINT [DF_TaskComments_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_TaskComments_Tasks] FOREIGN KEY ([TaskId]) REFERENCES [projects].[Tasks]([Id]),
        CONSTRAINT [FK_TaskComments_Users] FOREIGN KEY ([UserId]) REFERENCES [security].[Users]([UserId])
    );
    CREATE INDEX [IX_TaskComments_TaskId] ON [projects].[TaskComments] ([TaskId]);
    PRINT 'Created projects.TaskComments.';
END
GO

/* --- timesheets.TimesheetEntries.TaskId ---------------------
   Set when hours are logged from a task on My Day. The timesheet
   page carries it through its save, so editing the week keeps
   the link.
------------------------------------------------------------- */

IF COL_LENGTH('timesheets.TimesheetEntries', 'TaskId') IS NULL
BEGIN
    ALTER TABLE [timesheets].[TimesheetEntries] ADD [TaskId] INT NULL;
    PRINT 'Added timesheets.TimesheetEntries.TaskId.';
END
GO

IF OBJECT_ID('timesheets.FK_TimesheetEntries_Tasks', 'F') IS NULL
    ALTER TABLE [timesheets].[TimesheetEntries]
        ADD CONSTRAINT [FK_TimesheetEntries_Tasks] FOREIGN KEY ([TaskId]) REFERENCES [projects].[Tasks]([Id]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TimesheetEntries_TaskId' AND object_id = OBJECT_ID('timesheets.TimesheetEntries'))
    CREATE INDEX [IX_TimesheetEntries_TaskId] ON [timesheets].[TimesheetEntries] ([TaskId]);
GO

PRINT 'Phase 1 (feature flags and My Tasks) is in place. All features are off: switch MyTasks on for yourself under Admin > Feature access.';
GO
