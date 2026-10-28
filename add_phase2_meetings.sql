/* ============================================================
   Phase 2 - project meetings with minutes, decisions and actions.
   Actions are rows in projects.Tasks (Source = Meeting, MeetingId
   set), drafts until the meeting is issued.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to
   run more than once, and it will not touch existing data. Make
   sure nothing is highlighted when you press Execute, or SSMS will
   only run the highlighted part. The Phase 1 script
   (add_phase1_feature_flags_and_tasks.sql) must have run first.

   New tables:  projects.Meetings
                projects.MeetingAttendees
                projects.MeetingDecisions
                projects.MeetingRevisions
   Changes:     projects.Tasks.AssigneeId may now be NULL (an action
                owned by someone outside PD, or not yet given an owner)
                projects.Tasks.ExternalOwnerName (new)
                projects.Tasks.MeetingId now references Meetings

   The repo is database-first (no EF migrations), so this script
   stands in for the spec's "Phase2_Meetings" migration.
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- projects.Meetings --------------------------------------
   ProjectId NULL = a general / team meeting
   Status    = Draft / Issued
   Revision  = 0 when first issued; each edit after issue stores
               the previous version in MeetingRevisions and adds 1
   PdfFile   = where the issued minutes PDF was saved on PC5
------------------------------------------------------------- */

IF OBJECT_ID('projects.Meetings', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[Meetings]
    (
        [Id]                      INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_Meetings] PRIMARY KEY,
        [ProjectId]               INT            NULL,
        [PhaseId]                 INT            NULL,
        [Title]                   NVARCHAR(200)  NOT NULL,
        [MeetingDate]             DATETIME2(0)   NOT NULL,
        [Location]                NVARCHAR(200)  NULL,
        [Minutes]                 NVARCHAR(MAX)  NULL,
        [Status]                  NVARCHAR(20)   NOT NULL CONSTRAINT [DF_Meetings_Status] DEFAULT (N'Draft'),
        [CreatedById]             INT            NOT NULL,
        [CreatedAt]               DATETIME2      NOT NULL CONSTRAINT [DF_Meetings_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [UpdatedAt]               DATETIME2      NOT NULL CONSTRAINT [DF_Meetings_UpdatedAt] DEFAULT (SYSUTCDATETIME()),
        [IssuedAt]                DATETIME2      NULL,
        [IssuedById]              INT            NULL,
        [Revision]                INT            NOT NULL CONSTRAINT [DF_Meetings_Revision] DEFAULT (0),
        [EmailDraftGeneratedAt]   DATETIME2      NULL,
        [EmailDraftGeneratedById] INT            NULL,
        [PdfFile]                 NVARCHAR(500)  NULL,
        CONSTRAINT [FK_Meetings_Projects]  FOREIGN KEY ([ProjectId])   REFERENCES [projects].[Projects]([ProjectId]),
        CONSTRAINT [FK_Meetings_Phases]    FOREIGN KEY ([PhaseId])     REFERENCES [projects].[ProjectPhases]([ProjectPhaseId]),
        CONSTRAINT [FK_Meetings_CreatedBy] FOREIGN KEY ([CreatedById]) REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_Meetings_IssuedBy]  FOREIGN KEY ([IssuedById])  REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_Meetings_EmailBy]   FOREIGN KEY ([EmailDraftGeneratedById]) REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [CK_Meetings_Status] CHECK ([Status] IN (N'Draft', N'Issued'))
    );
    CREATE INDEX [IX_Meetings_ProjectId] ON [projects].[Meetings] ([ProjectId], [MeetingDate]);
    PRINT 'Created projects.Meetings.';
END
GO

/* --- projects.MeetingAttendees ------------------------------
   Either a PD user (UserId) or someone outside PD (ExternalName,
   optional ExternalEmail). Attendance = Attended / Apologies
------------------------------------------------------------- */

IF OBJECT_ID('projects.MeetingAttendees', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[MeetingAttendees]
    (
        [Id]            INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MeetingAttendees] PRIMARY KEY,
        [MeetingId]     INT            NOT NULL,
        [UserId]        INT            NULL,
        [ExternalName]  NVARCHAR(200)  NULL,
        [ExternalEmail] NVARCHAR(250)  NULL,
        [Attendance]    NVARCHAR(20)   NOT NULL CONSTRAINT [DF_MeetingAttendees_Attendance] DEFAULT (N'Attended'),
        [SortOrder]     INT            NOT NULL CONSTRAINT [DF_MeetingAttendees_SortOrder] DEFAULT (0),
        CONSTRAINT [FK_MeetingAttendees_Meetings] FOREIGN KEY ([MeetingId]) REFERENCES [projects].[Meetings]([Id]),
        CONSTRAINT [FK_MeetingAttendees_Users]    FOREIGN KEY ([UserId])    REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [CK_MeetingAttendees_Who]        CHECK ([UserId] IS NOT NULL OR LEN([ExternalName]) > 0),
        CONSTRAINT [CK_MeetingAttendees_Attendance] CHECK ([Attendance] IN (N'Attended', N'Apologies'))
    );
    CREATE INDEX [IX_MeetingAttendees_MeetingId] ON [projects].[MeetingAttendees] ([MeetingId]);
    PRINT 'Created projects.MeetingAttendees.';
END
GO

/* --- projects.MeetingDecisions ------------------------------ */

IF OBJECT_ID('projects.MeetingDecisions', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[MeetingDecisions]
    (
        [Id]        INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MeetingDecisions] PRIMARY KEY,
        [MeetingId] INT            NOT NULL,
        [Text]      NVARCHAR(1000) NOT NULL,
        [SortOrder] INT            NOT NULL CONSTRAINT [DF_MeetingDecisions_SortOrder] DEFAULT (0),
        CONSTRAINT [FK_MeetingDecisions_Meetings] FOREIGN KEY ([MeetingId]) REFERENCES [projects].[Meetings]([Id])
    );
    CREATE INDEX [IX_MeetingDecisions_MeetingId] ON [projects].[MeetingDecisions] ([MeetingId]);
    PRINT 'Created projects.MeetingDecisions.';
END
GO

/* --- projects.MeetingRevisions ------------------------------
   Written when issued minutes are edited: the version being
   replaced (title, date, location, attendees, minutes and
   decisions as JSON in MinutesSnapshot) and its revision number.
------------------------------------------------------------- */

IF OBJECT_ID('projects.MeetingRevisions', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[MeetingRevisions]
    (
        [Id]              INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MeetingRevisions] PRIMARY KEY,
        [MeetingId]       INT           NOT NULL,
        [Revision]        INT           NOT NULL,
        [MinutesSnapshot] NVARCHAR(MAX) NOT NULL,
        [ChangedById]     INT           NOT NULL,
        [ChangedAt]       DATETIME2     NOT NULL CONSTRAINT [DF_MeetingRevisions_ChangedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_MeetingRevisions_Meetings] FOREIGN KEY ([MeetingId])   REFERENCES [projects].[Meetings]([Id]),
        CONSTRAINT [FK_MeetingRevisions_Users]    FOREIGN KEY ([ChangedById]) REFERENCES [security].[Users]([UserId])
    );
    CREATE INDEX [IX_MeetingRevisions_MeetingId] ON [projects].[MeetingRevisions] ([MeetingId]);
    PRINT 'Created projects.MeetingRevisions.';
END
GO

/* --- projects.Tasks: owners outside PD ----------------------
   AssigneeId becomes nullable. Its foreign key and index have to
   come off while the column changes, then go back on.
------------------------------------------------------------- */

SET XACT_ABORT ON;   -- any error below rolls the whole change back
IF COLUMNPROPERTY(OBJECT_ID('projects.Tasks'), 'AssigneeId', 'AllowsNull') = 0
BEGIN
    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Tasks_Assignee_Status_Due' AND object_id = OBJECT_ID('projects.Tasks'))
        DROP INDEX [IX_Tasks_Assignee_Status_Due] ON [projects].[Tasks];
    IF OBJECT_ID('projects.FK_Tasks_Assignee', 'F') IS NOT NULL
        ALTER TABLE [projects].[Tasks] DROP CONSTRAINT [FK_Tasks_Assignee];
    ALTER TABLE [projects].[Tasks] ALTER COLUMN [AssigneeId] INT NULL;
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [FK_Tasks_Assignee] FOREIGN KEY ([AssigneeId]) REFERENCES [security].[Users]([UserId]);
    CREATE INDEX [IX_Tasks_Assignee_Status_Due] ON [projects].[Tasks] ([AssigneeId], [Status], [DueDate]);
    COMMIT TRANSACTION;
    PRINT 'projects.Tasks.AssigneeId can now be NULL.';
END
GO

IF COL_LENGTH('projects.Tasks', 'ExternalOwnerName') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [ExternalOwnerName] NVARCHAR(200) NULL;
    PRINT 'Added projects.Tasks.ExternalOwnerName.';
END
GO

IF OBJECT_ID('projects.FK_Tasks_Meetings', 'F') IS NULL
    ALTER TABLE [projects].[Tasks]
        ADD CONSTRAINT [FK_Tasks_Meetings] FOREIGN KEY ([MeetingId]) REFERENCES [projects].[Meetings]([Id]);
GO

PRINT 'Phase 2 (meetings) is in place. Meetings is off for everyone: switch it on under Admin > Feature access.';
GO
