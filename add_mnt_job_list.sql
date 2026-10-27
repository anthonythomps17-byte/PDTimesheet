/* ============================================================
   Maintenance planning - a saved list of repeat jobs (mostly
   contractor work: "Environ - RTO Heat recovery system", lift
   inspections...) to pick from when adding a one-off job, and who
   the contractor is on a one-off job.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_mnt_multiday_oneoff.sql).
   It is additive and idempotent - safe to run more than once.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF COL_LENGTH('mnt.OneOffJobs', 'Contractor') IS NULL
BEGIN
    ALTER TABLE [mnt].[OneOffJobs] ADD [Contractor] NVARCHAR(150) NULL;
    PRINT 'Added mnt.OneOffJobs.Contractor.';
END
GO

IF OBJECT_ID('mnt.JobTemplates', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[JobTemplates]
    (
        [TemplateId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntJobTemplates] PRIMARY KEY,
        [Title]      NVARCHAR(200) NOT NULL,
        [Category]   NVARCHAR(20)  NOT NULL CONSTRAINT [DF_MntJobTemplates_Category] DEFAULT ('Planned'),
        [Contractor] NVARCHAR(150) NULL,
        [MachineId]  INT           NULL,
        [Days]       INT           NOT NULL CONSTRAINT [DF_MntJobTemplates_Days] DEFAULT (1),
        [MechHours]  DECIMAL(6,2)  NOT NULL CONSTRAINT [DF_MntJobTemplates_MechHours] DEFAULT (0),   -- per day
        [ElecHours]  DECIMAL(6,2)  NOT NULL CONSTRAINT [DF_MntJobTemplates_ElecHours] DEFAULT (0),   -- per day
        [Notes]      NVARCHAR(500) NULL,
        [Active]     BIT           NOT NULL CONSTRAINT [DF_MntJobTemplates_Active] DEFAULT (1),
        [CreatedBy]  NVARCHAR(200) NULL,
        [CreatedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntJobTemplates_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_MntJobTemplates_Machines] FOREIGN KEY ([MachineId]) REFERENCES [mnt].[Machines]([MachineId]),
        CONSTRAINT [CK_MntJobTemplates_Category] CHECK ([Category] IN ('PM', 'Planned')),
        CONSTRAINT [CK_MntJobTemplates_Days]     CHECK ([Days] BETWEEN 1 AND 60)
    );
    PRINT 'Created mnt.JobTemplates.';
END
GO
