/* ============================================================
   Projects - estimate to complete.

   When a project overruns, the planned hours less what's booked stop
   meaning anything. An estimate to complete says how many hours each
   person still needs on the project from a date on. Team Overview
   spreads that over their remaining weeks, and their weekly budget
   task in My Work asks for it, counted down by time booked since.

   Each save adds a row (so there's a history); the latest row for a
   project and person is the current estimate, and a row with
   HoursToComplete NULL clears it.

   Run against ProcessDevelopment_QA in SSMS BEFORE deploying the API
   build that reads it. Idempotent - safe to run more than once.
   ============================================================ */

IF OBJECT_ID('projects.ProjectEstimates', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[ProjectEstimates] (
        [ProjectEstimateId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_ProjectEstimates] PRIMARY KEY,
        [ProjectId]         INT            NOT NULL CONSTRAINT [FK_ProjectEstimates_Projects] REFERENCES [projects].[Projects] ([ProjectId]),
        [UserId]            INT            NOT NULL,
        [HoursToComplete]   DECIMAL(7,2)   NULL,
        [AsOfDate]          DATE           NOT NULL,
        [Notes]             NVARCHAR(500)  NULL,
        [SetByUserId]       INT            NULL,
        [SetAt]             DATETIME2      NOT NULL CONSTRAINT [DF_ProjectEstimates_SetAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [CK_ProjectEstimates_Hours] CHECK ([HoursToComplete] IS NULL OR ([HoursToComplete] >= 0 AND [HoursToComplete] <= 99999))
    );
    CREATE INDEX [IX_ProjectEstimates_Project_User] ON [projects].[ProjectEstimates] ([ProjectId], [UserId]);
    PRINT 'Created projects.ProjectEstimates.';
END
GO
