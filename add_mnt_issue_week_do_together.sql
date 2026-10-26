/* ============================================================
   Maintenance planning - issued (frozen) weeks, and "do together"
   rules.

   mnt.IssuedWeeks - Engineering weeks (Saturday to Friday) whose
       weekly plan has been issued. Nothing in them changes
       automatically: the planner doesn't add jobs there, and an
       absence only proposes moves for approval. Managers can still
       move jobs by hand.
   RuleKind 'DoTogetherDays' - tasks on the same machine due within
       N days of each other are booked on one stop.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_mnt_rule_max_per_week.sql).
   It is additive and idempotent - safe to run more than once.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
GO

IF OBJECT_ID('mnt.IssuedWeeks', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[IssuedWeeks]
    (
        [WeekStart] DATE          NOT NULL CONSTRAINT [PK_MntIssuedWeeks] PRIMARY KEY,   -- the Saturday
        [IssuedBy]  NVARCHAR(200) NULL,
        [IssuedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntIssuedWeeks_IssuedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [CK_MntIssuedWeeks_Saturday] CHECK (DATEDIFF(day, '19000106', [WeekStart]) % 7 = 0)   -- 6 Jan 1900 was a Saturday
    );
    PRINT 'Created mnt.IssuedWeeks.';
END
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = 'CK_MntMaintenanceRules_RuleKind' AND definition NOT LIKE '%DoTogetherDays%')
BEGIN
    ALTER TABLE [mnt].[MaintenanceRules] DROP CONSTRAINT [CK_MntMaintenanceRules_RuleKind];
    ALTER TABLE [mnt].[MaintenanceRules] ADD CONSTRAINT [CK_MntMaintenanceRules_RuleKind]
        CHECK ([RuleKind] IN ('AllowedDays', 'MaxConcurrentDown', 'MaxPerWeek', 'Blackout', 'MinGapDays', 'DoTogetherDays'));
    PRINT 'mnt.MaintenanceRules.RuleKind now allows DoTogetherDays.';
END
GO
