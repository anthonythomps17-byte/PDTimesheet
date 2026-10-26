/* ============================================================
   Maintenance planning - jobs over several days, and one-off jobs.

   mnt.MaintenanceTasks.DaysJson  - a task done over 2+ days, e.g.
       [{"name":"Oven","mechHours":8,"elecHours":2,"mechPeople":2,"elecPeople":1},
        {"name":"Twister","mechHours":6,"elecHours":0,"mechPeople":2,"elecPeople":0}]
       NULL = one day (the task's own Mech/Elec hours and people).
   mnt.MaintenancePlan.ExtraDates - a planned job's 2nd, 3rd... days
       (yyyy-MM-dd, comma separated); NULL = one day.
   mnt.OneOffJobs                 - work added by hand to the plan
       ("Workshop Pump Repairs", "Environ - RTO Heat recovery system"):
       PM Maintenance or Planned Work, on one or more days, with an
       optional machine and Mech/Elec hours per day.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It is additive and idempotent - safe to run more than once.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF COL_LENGTH('mnt.MaintenanceTasks', 'DaysJson') IS NULL
BEGIN
    ALTER TABLE [mnt].[MaintenanceTasks] ADD [DaysJson] NVARCHAR(MAX) NULL;
    PRINT 'Added mnt.MaintenanceTasks.DaysJson.';
END
GO

IF COL_LENGTH('mnt.MaintenancePlan', 'ExtraDates') IS NULL
BEGIN
    ALTER TABLE [mnt].[MaintenancePlan] ADD [ExtraDates] NVARCHAR(200) NULL;
    PRINT 'Added mnt.MaintenancePlan.ExtraDates.';
END
GO

IF OBJECT_ID('mnt.OneOffJobs', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[OneOffJobs]
    (
        [JobId]      INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntOneOffJobs] PRIMARY KEY,
        [Title]      NVARCHAR(200) NOT NULL,
        [Category]   NVARCHAR(20)  NOT NULL CONSTRAINT [DF_MntOneOffJobs_Category] DEFAULT ('PM'),
        [MachineId]  INT           NULL,
        [StartDate]  DATE          NOT NULL,
        [EndDate]    DATE          NOT NULL,
        [MechHours]  DECIMAL(6,2)  NOT NULL CONSTRAINT [DF_MntOneOffJobs_MechHours] DEFAULT (0),   -- per day
        [ElecHours]  DECIMAL(6,2)  NOT NULL CONSTRAINT [DF_MntOneOffJobs_ElecHours] DEFAULT (0),   -- per day
        [Notes]      NVARCHAR(500) NULL,
        [Status]     NVARCHAR(20)  NOT NULL CONSTRAINT [DF_MntOneOffJobs_Status] DEFAULT ('Planned'),
        [CreatedBy]  NVARCHAR(200) NULL,
        [CreatedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntOneOffJobs_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [ModifiedBy] NVARCHAR(200) NULL,
        [ModifiedAt] DATETIME2     NULL,
        CONSTRAINT [FK_MntOneOffJobs_Machines] FOREIGN KEY ([MachineId]) REFERENCES [mnt].[Machines]([MachineId]),
        CONSTRAINT [CK_MntOneOffJobs_Category] CHECK ([Category] IN ('PM', 'Planned')),
        CONSTRAINT [CK_MntOneOffJobs_Status]   CHECK ([Status] IN ('Planned', 'Done', 'Cancelled')),
        CONSTRAINT [CK_MntOneOffJobs_Dates]    CHECK ([EndDate] >= [StartDate])
    );
    CREATE INDEX [IX_MntOneOffJobs_Dates] ON [mnt].[OneOffJobs] ([StartDate], [EndDate]);
    PRINT 'Created mnt.OneOffJobs.';
END
GO
