/* ============================================================
   Phase 3 - actions carried forward between meetings on a project.

   While a meeting is a draft, its page lists every open action from
   the project's earlier meetings, live. When it is issued, that list
   is frozen here, so the minutes always show the previous actions as
   they stood at issue time.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part. Phases 1 and 2 must have run first.

   New table:  projects.MeetingCarriedActions

   The repo is database-first (no EF migrations), so this script
   stands in for the spec's "Phase3_CarryForward" migration.
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- projects.MeetingCarriedActions -------------------------
   One row per earlier action shown on a meeting when it was
   issued: the action's text, owner, due date, status and latest
   comment at that moment, and the meeting it came from.
------------------------------------------------------------- */

IF OBJECT_ID('projects.MeetingCarriedActions', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[MeetingCarriedActions]
    (
        [Id]                 INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MeetingCarriedActions] PRIMARY KEY,
        [MeetingId]          INT            NOT NULL,
        [TaskId]             INT            NOT NULL,
        [Text]               NVARCHAR(200)  NOT NULL,
        [OwnerName]          NVARCHAR(200)  NOT NULL,
        [DueDate]            DATE           NULL,
        [Status]             NVARCHAR(20)   NOT NULL,
        [SourceMeetingId]    INT            NOT NULL,
        [SourceMeetingTitle] NVARCHAR(200)  NOT NULL,
        [SourceMeetingDate]  DATETIME2(0)   NOT NULL,
        [LatestComment]      NVARCHAR(2000) NULL,
        [SortOrder]          INT            NOT NULL CONSTRAINT [DF_MeetingCarriedActions_SortOrder] DEFAULT (0),
        CONSTRAINT [FK_MeetingCarriedActions_Meetings] FOREIGN KEY ([MeetingId])       REFERENCES [projects].[Meetings]([Id]),
        CONSTRAINT [FK_MeetingCarriedActions_Tasks]    FOREIGN KEY ([TaskId])          REFERENCES [projects].[Tasks]([Id]),
        CONSTRAINT [FK_MeetingCarriedActions_Source]   FOREIGN KEY ([SourceMeetingId]) REFERENCES [projects].[Meetings]([Id])
    );
    CREATE INDEX [IX_MeetingCarriedActions_MeetingId] ON [projects].[MeetingCarriedActions] ([MeetingId]);
    PRINT 'Created projects.MeetingCarriedActions.';
END
GO

PRINT 'Phase 3 (carry-forward) is in place.';
GO
