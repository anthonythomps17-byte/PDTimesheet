/* ============================================================
   My Work board: a daily diary, your own risks, a focus for the day,
   and the Copilot copy-and-paste page.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part.

   New tables:
     projects.DiaryEntries  one row per person per day: notes, log, focus
     projects.Risks         a person's own risks: Red, Amber or Green
   New feature flags, both OFF until switched on in Admin > Feature access:
     WorkBoard  the board layout, diary and risks on My Work
     Copilot    the Copilot button (needs WorkBoard as well)

   Diaries and risks are shown in the app only to the person who wrote
   them. Anyone who can query this database directly can still read them.
   ============================================================ */

IF OBJECT_ID('projects.DiaryEntries', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[DiaryEntries] (
        [UserId]    INT           NOT NULL,
        [EntryDate] DATE          NOT NULL,
        [Text]      NVARCHAR(MAX) NULL,      -- the person's own notes
        [Log]       NVARCHAR(MAX) NULL,      -- what happened, one per line
        [Focus]     NVARCHAR(MAX) NULL,      -- JSON [{"Label","Text"}], 4 at most
        [UpdatedAt] DATETIME2     NOT NULL CONSTRAINT [DF_DiaryEntries_UpdatedAt] DEFAULT SYSUTCDATETIME(),
        CONSTRAINT [PK_DiaryEntries] PRIMARY KEY ([UserId], [EntryDate])
    );
    PRINT 'Created projects.DiaryEntries.';
END
GO

IF OBJECT_ID('projects.Risks', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[Risks] (
        [Id]        INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_Risks] PRIMARY KEY,
        [OwnerId]   INT            NOT NULL,
        [Title]     NVARCHAR(200)  NOT NULL,
        [Rating]    NVARCHAR(10)   NOT NULL CONSTRAINT [DF_Risks_Rating] DEFAULT N'Amber',
        [ProjectId] INT            NULL,
        [Note]      NVARCHAR(2000) NULL,
        [CreatedAt] DATETIME2      NOT NULL CONSTRAINT [DF_Risks_CreatedAt] DEFAULT SYSUTCDATETIME(),
        [UpdatedAt] DATETIME2      NOT NULL CONSTRAINT [DF_Risks_UpdatedAt] DEFAULT SYSUTCDATETIME(),
        [ClosedAt]  DATETIME2      NULL,
        CONSTRAINT [CK_Risks_Rating] CHECK ([Rating] IN (N'Red', N'Amber', N'Green'))
    );
    CREATE INDEX [IX_Risks_OwnerId_ClosedAt] ON [projects].[Risks] ([OwnerId], [ClosedAt]);
    PRINT 'Created projects.Risks.';
END
GO

MERGE [admin].[Features] AS t
USING (VALUES
    (N'WorkBoard', N'My Work board', N'My Work laid out as a board, with a daily diary, your own risks, a focus and what''s coming up. Needs My Tasks.'),
    (N'Copilot',   N'Copilot copy and paste', N'My Work > Copilot: copies a summary of your work for you to paste into Microsoft Copilot, and reads its suggestions back. Needs My Work board.')
) AS s ([Key], [Name], [Description])
ON t.[Key] = s.[Key]
WHEN NOT MATCHED THEN
    INSERT ([Key], [Name], [Description], [DefaultOn]) VALUES (s.[Key], s.[Name], s.[Description], 0);
GO

SELECT [Key], [Name], [DefaultOn] FROM [admin].[Features] WHERE [Key] IN (N'WorkBoard', N'Copilot');
GO
