/* ============================================================
   Maintenance planning - reported issues: a problem found on a
   machine that can wait for its next service. Each one says how
   many days it needs, the trade (Mech / Elec) and how many people.
   It rides with the machine's next open planned job (PlanId),
   adding its days and labour to that job, until it's fixed.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build.
   It is additive and idempotent - safe to run more than once.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF OBJECT_ID('mnt.ReportedIssues', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[ReportedIssues]
    (
        [IssueId]     INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntReportedIssues] PRIMARY KEY,
        [MachineId]   INT            NOT NULL,
        [Note]        NVARCHAR(1000) NOT NULL,
        [Days]        INT            NOT NULL CONSTRAINT [DF_MntReportedIssues_Days] DEFAULT (1),
        [Trade]       NVARCHAR(10)   NOT NULL CONSTRAINT [DF_MntReportedIssues_Trade] DEFAULT ('Mech'),
        [People]      INT            NOT NULL CONSTRAINT [DF_MntReportedIssues_People] DEFAULT (1),
        [Status]      NVARCHAR(20)   NOT NULL CONSTRAINT [DF_MntReportedIssues_Status] DEFAULT ('Open'),
        [PlanId]      INT            NULL,   -- the job it goes with (open), or was fixed on
        [ReportedBy]  NVARCHAR(200)  NULL,
        [ReportedAt]  DATETIME2      NOT NULL CONSTRAINT [DF_MntReportedIssues_ReportedAt] DEFAULT (SYSUTCDATETIME()),
        [ClosedBy]    NVARCHAR(200)  NULL,
        [ClosedAt]    DATETIME2      NULL,
        [ClosedNotes] NVARCHAR(500)  NULL,
        [ModifiedBy]  NVARCHAR(200)  NULL,
        [ModifiedAt]  DATETIME2      NULL,
        CONSTRAINT [FK_MntReportedIssues_Machines] FOREIGN KEY ([MachineId]) REFERENCES [mnt].[Machines]([MachineId]),
        CONSTRAINT [FK_MntReportedIssues_Plan]     FOREIGN KEY ([PlanId])    REFERENCES [mnt].[MaintenancePlan]([PlanId]),
        CONSTRAINT [CK_MntReportedIssues_Days]     CHECK ([Days] BETWEEN 1 AND 10),
        CONSTRAINT [CK_MntReportedIssues_Trade]    CHECK ([Trade] IN ('Mech', 'Elec')),
        CONSTRAINT [CK_MntReportedIssues_People]   CHECK ([People] BETWEEN 1 AND 10),
        CONSTRAINT [CK_MntReportedIssues_Status]   CHECK ([Status] IN ('Open', 'Fixed', 'Cancelled'))
    );
    CREATE INDEX [IX_MntReportedIssues_Open] ON [mnt].[ReportedIssues] ([Status], [MachineId]) INCLUDE ([PlanId]);
    PRINT 'Created mnt.ReportedIssues.';
END
ELSE
    PRINT 'mnt.ReportedIssues already exists - nothing to do.';
GO
