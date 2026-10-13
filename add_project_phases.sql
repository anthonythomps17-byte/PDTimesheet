/* ============================================================
   Project phases - stages of a project (Design, Build, ...) with
   their own dates and their own people. The Team Overview shows
   each person on the phases they are working on.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to
   run more than once, and it will not touch existing data.
   Existing projects get no phases and keep working as before.
   Make sure nothing is highlighted when you press Execute, or SSMS
   will only run the highlighted part.

   New tables: projects.ProjectPhases
               projects.ProjectPhaseMembers
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- projects.ProjectPhases ---------------------------------
   EndDate is inclusive, the same as Projects.TargetEndDate.
   Deleting a project deletes its phases.
------------------------------------------------------------- */

IF OBJECT_ID('projects.ProjectPhases', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[ProjectPhases]
    (
        [ProjectPhaseId]  INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_ProjectPhases] PRIMARY KEY,
        [ProjectId]       INT           NOT NULL,
        [PhaseName]       NVARCHAR(100) NOT NULL,
        [StartDate]       DATE          NOT NULL,
        [EndDate]         DATE          NOT NULL,
        [SortOrder]       INT           NOT NULL CONSTRAINT [DF_ProjectPhases_SortOrder] DEFAULT (0),
        [Notes]           NVARCHAR(500) NULL,
        [CreatedByUserId] INT           NULL,
        [CreatedAt]       DATETIME2     NOT NULL CONSTRAINT [DF_ProjectPhases_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [UpdatedByUserId] INT           NULL,
        [UpdatedAt]       DATETIME2     NULL,
        CONSTRAINT [FK_ProjectPhases_Projects] FOREIGN KEY ([ProjectId])
            REFERENCES [projects].[Projects]([ProjectId]) ON DELETE CASCADE,
        CONSTRAINT [CK_ProjectPhases_Dates] CHECK ([EndDate] >= [StartDate])
    );
    PRINT 'Created projects.ProjectPhases.';
END
ELSE
    PRINT 'projects.ProjectPhases already exists - no change.';
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_ProjectPhases_ProjectId'
      AND object_id = OBJECT_ID('projects.ProjectPhases'))
    CREATE INDEX [IX_ProjectPhases_ProjectId]
        ON [projects].[ProjectPhases] ([ProjectId], [SortOrder]);
GO

/* --- projects.ProjectPhaseMembers ---------------------------
   One row per person on a phase. Deleting a phase removes its
   members.
------------------------------------------------------------- */

IF OBJECT_ID('projects.ProjectPhaseMembers', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[ProjectPhaseMembers]
    (
        [ProjectPhaseId] INT NOT NULL,
        [UserId]         INT NOT NULL,
        CONSTRAINT [PK_ProjectPhaseMembers] PRIMARY KEY ([ProjectPhaseId], [UserId]),
        CONSTRAINT [FK_ProjectPhaseMembers_ProjectPhases] FOREIGN KEY ([ProjectPhaseId])
            REFERENCES [projects].[ProjectPhases]([ProjectPhaseId]) ON DELETE CASCADE,
        CONSTRAINT [FK_ProjectPhaseMembers_Users] FOREIGN KEY ([UserId])
            REFERENCES [security].[Users]([UserId])
    );
    PRINT 'Created projects.ProjectPhaseMembers.';
END
ELSE
    PRINT 'projects.ProjectPhaseMembers already exists - no change.';
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_ProjectPhaseMembers_UserId'
      AND object_id = OBJECT_ID('projects.ProjectPhaseMembers'))
    CREATE INDEX [IX_ProjectPhaseMembers_UserId]
        ON [projects].[ProjectPhaseMembers] ([UserId]);
GO

/* --- Check: both tables should be listed -------------------- */

SELECT s.name AS SchemaName, t.name AS TableName
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE s.name = 'projects'
  AND t.name IN ('ProjectPhases', 'ProjectPhaseMembers');
GO
