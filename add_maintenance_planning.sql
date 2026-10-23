/* ============================================================
   Maintenance planning - plans maintenance from machine run
   hours and calendar intervals, limited by the rules on the
   Rules page and by Mech/Elec labour, and records completions
   for schedule adherence.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to
   run more than once, and it will not touch existing data.
   Make sure nothing is highlighted when you press Execute, or SSMS
   will only run the highlighted part.

   New schema: mnt
   New tables: Departments, MachineGroups, MachineTypes, Machines,
               MaintenanceRules, MaintenanceRuleAudit,
               MaintenanceTasks, MachineTaskState, ManualHourReadings,
               ShiftPatterns, LabourPeople, LabourAbsences,
               LabourAdditions, MaintenancePlan, MaintenanceCompletion,
               PlanChanges
   New views:  vw_ScadaRunHours, vw_ScadaRecentRunHours,
               vw_MachineCurrentHours

   SCADA: SCADA_LIVE.dbo.TOTAL_RUN_HOURS (same server) gets one row
   an hour with one column per machine (H12, P4, CR2, ...) holding
   that machine's running total of hours. A machine's ScadaKey is
   its column name. We only ever SELECT from it.
   ============================================================ */

SET NOCOUNT ON;
-- Needed for the filtered index and the XML in the SCADA view (SSMS has these on by default)
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF SCHEMA_ID('mnt') IS NULL
    EXEC('CREATE SCHEMA [mnt]');
GO

/* --- mnt.Departments --------------------------------------- */

IF OBJECT_ID('mnt.Departments', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[Departments]
    (
        [DepartmentId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntDepartments] PRIMARY KEY,
        [Name]         NVARCHAR(100) NOT NULL,
        [Site]         NVARCHAR(100) NULL,
        [SortOrder]    INT           NOT NULL CONSTRAINT [DF_MntDepartments_SortOrder] DEFAULT (0),
        [Active]       BIT           NOT NULL CONSTRAINT [DF_MntDepartments_Active] DEFAULT (1)
    );
    PRINT 'Created mnt.Departments.';
END
GO

/* --- mnt.MachineGroups (e.g. "4SP Plying", "Coating Lines") - */

IF OBJECT_ID('mnt.MachineGroups', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MachineGroups]
    (
        [MachineGroupId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMachineGroups] PRIMARY KEY,
        [DepartmentId]   INT           NOT NULL,
        [Name]           NVARCHAR(100) NOT NULL,
        [SortOrder]      INT           NOT NULL CONSTRAINT [DF_MntMachineGroups_SortOrder] DEFAULT (0),
        [Active]         BIT           NOT NULL CONSTRAINT [DF_MntMachineGroups_Active] DEFAULT (1),
        CONSTRAINT [FK_MntMachineGroups_Departments] FOREIGN KEY ([DepartmentId])
            REFERENCES [mnt].[Departments]([DepartmentId])
    );
    PRINT 'Created mnt.MachineGroups.';
END
GO

/* --- mnt.MachineTypes (4SP, 12SP, ...) --------------------- */

IF OBJECT_ID('mnt.MachineTypes', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MachineTypes]
    (
        [MachineTypeId] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMachineTypes] PRIMARY KEY,
        [Name]          NVARCHAR(100) NOT NULL,
        [Active]        BIT           NOT NULL CONSTRAINT [DF_MntMachineTypes_Active] DEFAULT (1)
    );
    PRINT 'Created mnt.MachineTypes.';
END
GO

/* --- mnt.Machines ------------------------------------------
   HoursSource: Scada  - hours from SCADA_LIVE, column = ScadaKey
                Manual - hours from mnt.ManualHourReadings
                None   - no hours (calendar tasks only)
------------------------------------------------------------- */

IF OBJECT_ID('mnt.Machines', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[Machines]
    (
        [MachineId]      INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMachines] PRIMARY KEY,
        [Code]           NVARCHAR(50)  NOT NULL,
        [Name]           NVARCHAR(150) NOT NULL,
        [MachineTypeId]  INT           NOT NULL,
        [DepartmentId]   INT           NOT NULL,
        [MachineGroupId] INT           NULL,
        [Site]           NVARCHAR(100) NULL,
        [HoursSource]    NVARCHAR(10)  NOT NULL CONSTRAINT [DF_MntMachines_HoursSource] DEFAULT ('None'),
        [ScadaKey]       NVARCHAR(128) NULL,
        [Active]         BIT           NOT NULL CONSTRAINT [DF_MntMachines_Active] DEFAULT (1),
        CONSTRAINT [FK_MntMachines_MachineTypes] FOREIGN KEY ([MachineTypeId])
            REFERENCES [mnt].[MachineTypes]([MachineTypeId]),
        CONSTRAINT [FK_MntMachines_Departments] FOREIGN KEY ([DepartmentId])
            REFERENCES [mnt].[Departments]([DepartmentId]),
        CONSTRAINT [FK_MntMachines_MachineGroups] FOREIGN KEY ([MachineGroupId])
            REFERENCES [mnt].[MachineGroups]([MachineGroupId]),
        CONSTRAINT [CK_MntMachines_HoursSource] CHECK ([HoursSource] IN ('Scada', 'Manual', 'None'))
    );
    CREATE UNIQUE INDEX [UX_MntMachines_Code] ON [mnt].[Machines] ([Code]);
    PRINT 'Created mnt.Machines.';
END
GO

/* --- mnt.MaintenanceRules -----------------------------------
   Edited on the Rules page, never hard-coded.
   ScopeType + ScopeId point at a Department, Group, Type or Machine.
   AllowedDays:       DaysMask, a bit per weekday (Mon=1, Tue=2,
                      Wed=4, Thu=8, Fri=16, Sat=32, Sun=64)
   MaxConcurrentDown: IntValue machines in the scope down on one day
   Blackout:          no work in the scope DateFrom..DateTo
   MinGapDays:        IntValue days between jobs on one machine
   DateFrom/DateTo (inclusive) limit any rule to a date range.
------------------------------------------------------------- */

IF OBJECT_ID('mnt.MaintenanceRules', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MaintenanceRules]
    (
        [RuleId]     INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMaintenanceRules] PRIMARY KEY,
        [Name]       NVARCHAR(150) NOT NULL,
        [ScopeType]  NVARCHAR(20)  NOT NULL,
        [ScopeId]    INT           NOT NULL,
        [RuleKind]   NVARCHAR(30)  NOT NULL,
        [DaysMask]   INT           NULL,
        [IntValue]   INT           NULL,
        [DateFrom]   DATE          NULL,
        [DateTo]     DATE          NULL,
        [Active]     BIT           NOT NULL CONSTRAINT [DF_MntMaintenanceRules_Active] DEFAULT (1),
        [CreatedBy]  NVARCHAR(200) NULL,
        [CreatedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntMaintenanceRules_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [ModifiedBy] NVARCHAR(200) NULL,
        [ModifiedAt] DATETIME2     NULL,
        CONSTRAINT [CK_MntMaintenanceRules_ScopeType] CHECK ([ScopeType] IN ('Department', 'Group', 'Type', 'Machine')),
        CONSTRAINT [CK_MntMaintenanceRules_RuleKind]  CHECK ([RuleKind] IN ('AllowedDays', 'MaxConcurrentDown', 'Blackout', 'MinGapDays')),
        CONSTRAINT [CK_MntMaintenanceRules_DaysMask]  CHECK ([DaysMask] IS NULL OR [DaysMask] BETWEEN 0 AND 127),
        CONSTRAINT [CK_MntMaintenanceRules_Dates]     CHECK ([DateFrom] IS NULL OR [DateTo] IS NULL OR [DateTo] >= [DateFrom])
    );
    PRINT 'Created mnt.MaintenanceRules.';
END
GO

/* --- mnt.MaintenanceRuleAudit (who changed what) ------------ */

IF OBJECT_ID('mnt.MaintenanceRuleAudit', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MaintenanceRuleAudit]
    (
        [Id]         INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMaintenanceRuleAudit] PRIMARY KEY,
        [RuleId]     INT           NOT NULL,
        [ChangedBy]  NVARCHAR(200) NULL,
        [ChangedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntMaintenanceRuleAudit_ChangedAt] DEFAULT (SYSUTCDATETIME()),
        [BeforeJson] NVARCHAR(MAX) NULL,
        [AfterJson]  NVARCHAR(MAX) NULL
    );
    CREATE INDEX [IX_MntMaintenanceRuleAudit_RuleId] ON [mnt].[MaintenanceRuleAudit] ([RuleId], [ChangedAt]);
    PRINT 'Created mnt.MaintenanceRuleAudit.';
END
GO

/* --- mnt.MaintenanceTasks (the task library) ----------------
   TriggerType: Hours, Calendar or HoursOrCalendar (whichever is
   due first). Planning starts at DueThresholdPct of the interval.
   ChecklistJson: a JSON array of checklist item strings.
------------------------------------------------------------- */

IF OBJECT_ID('mnt.MaintenanceTasks', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MaintenanceTasks]
    (
        [TaskId]          INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMaintenanceTasks] PRIMARY KEY,
        [MachineTypeId]   INT            NOT NULL,
        [Name]            NVARCHAR(150)  NOT NULL,
        [Description]     NVARCHAR(1000) NULL,
        [TriggerType]     NVARCHAR(20)   NOT NULL,
        [IntervalHours]   DECIMAL(10,2)  NULL,
        [IntervalDays]    INT            NULL,
        [DueThresholdPct] INT            NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_DueThresholdPct] DEFAULT (90),
        [MechHours]       DECIMAL(6,2)   NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_MechHours] DEFAULT (0),
        [ElecHours]       DECIMAL(6,2)   NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_ElecHours] DEFAULT (0),
        [ChecklistJson]   NVARCHAR(MAX)  NULL,
        [Active]          BIT            NOT NULL CONSTRAINT [DF_MntMaintenanceTasks_Active] DEFAULT (1),
        CONSTRAINT [FK_MntMaintenanceTasks_MachineTypes] FOREIGN KEY ([MachineTypeId])
            REFERENCES [mnt].[MachineTypes]([MachineTypeId]),
        CONSTRAINT [CK_MntMaintenanceTasks_TriggerType] CHECK ([TriggerType] IN ('Hours', 'Calendar', 'HoursOrCalendar')),
        CONSTRAINT [CK_MntMaintenanceTasks_Threshold]   CHECK ([DueThresholdPct] BETWEEN 1 AND 100)
    );
    PRINT 'Created mnt.MaintenanceTasks.';
END
GO

/* --- mnt.MachineTaskState (one row per machine x task) ------
   When each task was last done on each machine. Completing a
   plan resets it. Rows are added by the planner for every
   machine x task of its type; blank until a baseline is set.
------------------------------------------------------------- */

IF OBJECT_ID('mnt.MachineTaskState', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MachineTaskState]
    (
        [MachineId]     INT           NOT NULL,
        [TaskId]        INT           NOT NULL,
        [LastDoneDate]  DATE          NULL,
        [LastDoneHours] DECIMAL(12,2) NULL,
        CONSTRAINT [PK_MntMachineTaskState] PRIMARY KEY ([MachineId], [TaskId]),
        CONSTRAINT [FK_MntMachineTaskState_Machines] FOREIGN KEY ([MachineId])
            REFERENCES [mnt].[Machines]([MachineId]),
        CONSTRAINT [FK_MntMachineTaskState_Tasks] FOREIGN KEY ([TaskId])
            REFERENCES [mnt].[MaintenanceTasks]([TaskId])
    );
    PRINT 'Created mnt.MachineTaskState.';
END
GO

/* --- mnt.ManualHourReadings (meter readings) ---------------- */

IF OBJECT_ID('mnt.ManualHourReadings', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[ManualHourReadings]
    (
        [Id]          INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntManualHourReadings] PRIMARY KEY,
        [MachineId]   INT           NOT NULL,
        [ReadingDate] DATETIME2     NOT NULL,
        [Hours]       DECIMAL(12,2) NOT NULL,
        [EnteredBy]   NVARCHAR(200) NULL,
        [EnteredAt]   DATETIME2     NOT NULL CONSTRAINT [DF_MntManualHourReadings_EnteredAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_MntManualHourReadings_Machines] FOREIGN KEY ([MachineId])
            REFERENCES [mnt].[Machines]([MachineId])
    );
    CREATE INDEX [IX_MntManualHourReadings_Machine] ON [mnt].[ManualHourReadings] ([MachineId], [ReadingDate]);
    PRINT 'Created mnt.ManualHourReadings.';
END
GO

/* --- mnt.ShiftPatterns --------------------------------------
   DaysJson: one entry per day of the cycle, starting on
   CycleStartDate, e.g. 4-on-4-off days:
   [{"shift":"Days","hours":12}, x4, {"shift":"Off","hours":0}, x4]
------------------------------------------------------------- */

IF OBJECT_ID('mnt.ShiftPatterns', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[ShiftPatterns]
    (
        [ShiftPatternId]  INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntShiftPatterns] PRIMARY KEY,
        [Name]            NVARCHAR(100) NOT NULL,
        [CycleLengthDays] INT           NOT NULL,
        [CycleStartDate]  DATE          NOT NULL,
        [DaysJson]        NVARCHAR(MAX) NOT NULL,
        CONSTRAINT [CK_MntShiftPatterns_Cycle] CHECK ([CycleLengthDays] BETWEEN 1 AND 366)
    );
    PRINT 'Created mnt.ShiftPatterns.';
END
GO

/* --- mnt.LabourPeople ---------------------------------------
   MaintenanceAllocationPct: share of rostered time available
   for planned maintenance (the rest is breakdown cover).
------------------------------------------------------------- */

IF OBJECT_ID('mnt.LabourPeople', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[LabourPeople]
    (
        [PersonId]                 INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntLabourPeople] PRIMARY KEY,
        [Name]                     NVARCHAR(150) NOT NULL,
        [Trade]                    NVARCHAR(10)  NOT NULL,
        [Site]                     NVARCHAR(100) NULL,
        [ShiftPatternId]           INT           NULL,
        [MaintenanceAllocationPct] INT           NOT NULL CONSTRAINT [DF_MntLabourPeople_AllocationPct] DEFAULT (100),
        [Active]                   BIT           NOT NULL CONSTRAINT [DF_MntLabourPeople_Active] DEFAULT (1),
        [StartDate]                DATE          NULL,
        [EndDate]                  DATE          NULL,
        CONSTRAINT [FK_MntLabourPeople_ShiftPatterns] FOREIGN KEY ([ShiftPatternId])
            REFERENCES [mnt].[ShiftPatterns]([ShiftPatternId]),
        CONSTRAINT [CK_MntLabourPeople_Trade] CHECK ([Trade] IN ('Mech', 'Elec', 'Multi')),
        CONSTRAINT [CK_MntLabourPeople_Pct]   CHECK ([MaintenanceAllocationPct] BETWEEN 0 AND 100)
    );
    PRINT 'Created mnt.LabourPeople.';
END
GO

/* --- mnt.LabourAbsences -------------------------------------
   Holidays, sickness and other time away. EndDate is inclusive;
   sickness may be open-ended (EndDate NULL) and is planned up to
   the day before ExpectedReturnDate until the person returns.
   Holidays go Requested -> Approved; everything else is Approved
   on entry. No medical detail is stored here - that stays with HR.
------------------------------------------------------------- */

IF OBJECT_ID('mnt.LabourAbsences', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[LabourAbsences]
    (
        [AbsenceId]          INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntLabourAbsences] PRIMARY KEY,
        [PersonId]           INT           NOT NULL,
        [AbsenceType]        NVARCHAR(20)  NOT NULL,
        [StartDate]          DATE          NOT NULL,
        [EndDate]            DATE          NULL,
        [ExpectedReturnDate] DATE          NULL,
        [Portion]            NVARCHAR(10)  NOT NULL CONSTRAINT [DF_MntLabourAbsences_Portion] DEFAULT ('Full'),
        [Hours]              DECIMAL(5,2)  NULL,
        [Status]             NVARCHAR(20)  NOT NULL CONSTRAINT [DF_MntLabourAbsences_Status] DEFAULT ('Approved'),
        [Notes]              NVARCHAR(500) NULL,
        [CreatedBy]          NVARCHAR(200) NULL,
        [CreatedAt]          DATETIME2     NOT NULL CONSTRAINT [DF_MntLabourAbsences_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [ModifiedBy]         NVARCHAR(200) NULL,
        [ModifiedAt]         DATETIME2     NULL,
        CONSTRAINT [FK_MntLabourAbsences_People] FOREIGN KEY ([PersonId])
            REFERENCES [mnt].[LabourPeople]([PersonId]),
        CONSTRAINT [CK_MntLabourAbsences_Type]    CHECK ([AbsenceType] IN ('Holiday', 'Sickness', 'Training', 'OtherWork', 'Other')),
        CONSTRAINT [CK_MntLabourAbsences_Portion] CHECK ([Portion] IN ('Full', 'AM', 'PM', 'Hours')),
        CONSTRAINT [CK_MntLabourAbsences_Status]  CHECK ([Status] IN ('Requested', 'Approved', 'Cancelled')),
        CONSTRAINT [CK_MntLabourAbsences_Dates]   CHECK ([EndDate] IS NULL OR [EndDate] >= [StartDate])
    );
    CREATE INDEX [IX_MntLabourAbsences_Dates] ON [mnt].[LabourAbsences] ([StartDate], [EndDate]);
    PRINT 'Created mnt.LabourAbsences.';
END
GO

/* --- mnt.LabourAdditions (overtime, contractors, cover) ----- */

IF OBJECT_ID('mnt.LabourAdditions', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[LabourAdditions]
    (
        [Id]           INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntLabourAdditions] PRIMARY KEY,
        [PersonId]     INT           NULL,
        [Trade]        NVARCHAR(10)  NOT NULL,
        [Date]         DATE          NOT NULL,
        [Hours]        DECIMAL(5,2)  NOT NULL,
        [AdditionType] NVARCHAR(20)  NOT NULL,
        [Name]         NVARCHAR(150) NULL,
        [Site]         NVARCHAR(100) NULL,
        [CreatedBy]    NVARCHAR(200) NULL,
        CONSTRAINT [FK_MntLabourAdditions_People] FOREIGN KEY ([PersonId])
            REFERENCES [mnt].[LabourPeople]([PersonId]),
        CONSTRAINT [CK_MntLabourAdditions_Trade] CHECK ([Trade] IN ('Mech', 'Elec', 'Multi')),
        CONSTRAINT [CK_MntLabourAdditions_Type]  CHECK ([AdditionType] IN ('Overtime', 'Contractor', 'Cover'))
    );
    CREATE INDEX [IX_MntLabourAdditions_Date] ON [mnt].[LabourAdditions] ([Date]);
    PRINT 'Created mnt.LabourAdditions.';
END
GO

/* --- mnt.MaintenancePlan ------------------------------------
   One row per planned job. PlannedWeek (ISO yyyy-ww) is the week
   it was FIRST planned in: rescheduling makes a new row that keeps
   it (and points back via RescheduledFromPlanId), so adherence is
   always measured against the original week.
   Open = Planned or Missed (Missed stays open until done or
   cancelled). At most one open row per machine x task.
   AtRisk:      no slot before the due date.
   LabourShort: an absence left its day short of labour.
   DelayReasonCode: why it was late / missed (adherence report).
------------------------------------------------------------- */

IF OBJECT_ID('mnt.MaintenancePlan', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MaintenancePlan]
    (
        [PlanId]                INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntMaintenancePlan] PRIMARY KEY,
        [MachineId]             INT            NOT NULL,
        [TaskId]                INT            NOT NULL,
        [PlannedDate]           DATE           NOT NULL,
        [PlannedWeek]           CHAR(7)        NOT NULL,
        [DueDate]               DATE           NULL,
        [HoursAtPlan]           DECIMAL(12,2)  NULL,
        [Status]                NVARCHAR(20)   NOT NULL CONSTRAINT [DF_MntMaintenancePlan_Status] DEFAULT ('Planned'),
        [AtRisk]                BIT            NOT NULL CONSTRAINT [DF_MntMaintenancePlan_AtRisk] DEFAULT (0),
        [LabourShort]           BIT            NOT NULL CONSTRAINT [DF_MntMaintenancePlan_LabourShort] DEFAULT (0),
        [BlockedReason]         NVARCHAR(500)  NULL,
        [RescheduledFromPlanId] INT            NULL,
        [RescheduleReason]      NVARCHAR(500)  NULL,
        [DelayReasonCode]       NVARCHAR(40)   NULL,
        [DelayNotes]            NVARCHAR(500)  NULL,
        [CreatedBy]             NVARCHAR(200)  NULL,
        [CreatedAt]             DATETIME2      NOT NULL CONSTRAINT [DF_MntMaintenancePlan_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [ModifiedBy]            NVARCHAR(200)  NULL,
        [ModifiedAt]            DATETIME2      NULL,
        CONSTRAINT [FK_MntMaintenancePlan_Machines] FOREIGN KEY ([MachineId])
            REFERENCES [mnt].[Machines]([MachineId]),
        CONSTRAINT [FK_MntMaintenancePlan_Tasks] FOREIGN KEY ([TaskId])
            REFERENCES [mnt].[MaintenanceTasks]([TaskId]),
        CONSTRAINT [CK_MntMaintenancePlan_Status] CHECK ([Status] IN ('Planned', 'Done', 'Missed', 'Rescheduled', 'Cancelled')),
        CONSTRAINT [CK_MntMaintenancePlan_Delay]  CHECK ([DelayReasonCode] IS NULL OR [DelayReasonCode] IN
            ('LabourAbsence', 'LabourBreakdown', 'MachineNotReleased', 'Parts', 'Other'))
    );
    CREATE INDEX [IX_MntMaintenancePlan_Date] ON [mnt].[MaintenancePlan] ([PlannedDate], [Status]);
    CREATE INDEX [IX_MntMaintenancePlan_Week] ON [mnt].[MaintenancePlan] ([PlannedWeek]);
    PRINT 'Created mnt.MaintenancePlan.';
END
GO

-- The planner is idempotent: never two open plans for one machine x task
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_MntMaintenancePlan_Open'
      AND object_id = OBJECT_ID('mnt.MaintenancePlan'))
    CREATE UNIQUE INDEX [UX_MntMaintenancePlan_Open] ON [mnt].[MaintenancePlan] ([MachineId], [TaskId])
        WHERE [Status] IN ('Planned', 'Missed');
GO

/* --- mnt.MaintenanceCompletion ------------------------------ */

IF OBJECT_ID('mnt.MaintenanceCompletion', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[MaintenanceCompletion]
    (
        [PlanId]              INT            NOT NULL CONSTRAINT [PK_MntMaintenanceCompletion] PRIMARY KEY,
        [CompletedDate]       DATE           NOT NULL,
        [HoursAtCompletion]   DECIMAL(12,2)  NULL,
        [CompletedBy]         NVARCHAR(200)  NULL,
        [ChecklistResultJson] NVARCHAR(MAX)  NULL,
        [Notes]               NVARCHAR(1000) NULL,
        [SignedOffBy]         NVARCHAR(200)  NULL,
        [SignedOffAt]         DATETIME2      NULL,
        [CreatedAt]           DATETIME2      NOT NULL CONSTRAINT [DF_MntMaintenanceCompletion_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT [FK_MntMaintenanceCompletion_Plan] FOREIGN KEY ([PlanId])
            REFERENCES [mnt].[MaintenancePlan]([PlanId])
    );
    PRINT 'Created mnt.MaintenanceCompletion.';
END
GO

/* --- mnt.PlanChanges ----------------------------------------
   The "Changes since last plan" panel. Moves the planner made by
   itself (Applied), and moves into a different week that wait for
   a manager (Pending -> Approved / Rejected).
------------------------------------------------------------- */

IF OBJECT_ID('mnt.PlanChanges', 'U') IS NULL
BEGIN
    CREATE TABLE [mnt].[PlanChanges]
    (
        [ChangeId]   INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_MntPlanChanges] PRIMARY KEY,
        [PlanId]     INT           NOT NULL,
        [ChangeType] NVARCHAR(20)  NOT NULL,
        [FromDate]   DATE          NULL,
        [ToDate]     DATE          NULL,
        [Reason]     NVARCHAR(500) NULL,
        [Status]     NVARCHAR(20)  NOT NULL,
        [Source]     NVARCHAR(20)  NOT NULL,
        [CreatedBy]  NVARCHAR(200) NULL,
        [CreatedAt]  DATETIME2     NOT NULL CONSTRAINT [DF_MntPlanChanges_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [DecidedBy]  NVARCHAR(200) NULL,
        [DecidedAt]  DATETIME2     NULL,
        CONSTRAINT [CK_MntPlanChanges_Type]   CHECK ([ChangeType] IN ('Created', 'Moved', 'ProposedMove', 'AtRisk')),
        CONSTRAINT [CK_MntPlanChanges_Status] CHECK ([Status] IN ('Applied', 'Pending', 'Approved', 'Rejected'))
    );
    CREATE INDEX [IX_MntPlanChanges_Status] ON [mnt].[PlanChanges] ([Status], [CreatedAt]);
    PRINT 'Created mnt.PlanChanges.';
END
GO

/* --- Settings (in the existing admin.AppSettings) -----------
   Change these on the Setup > Settings tab.
------------------------------------------------------------- */

MERGE [admin].[AppSettings] AS t
USING (VALUES
    ('Mnt.HorizonDays',               '14'),   -- plan calendar tasks due within this many days
    ('Mnt.RunRateDays',               '28'),   -- run rate = average hours/day over this many days
    ('Mnt.IncludeRequestedHolidays',  'false'),-- deduct Requested (not yet approved) holidays
    ('Mnt.SicknessDefaultReturnDays', '3'),    -- open sickness with no expected return: today + this
    ('Mnt.DefaultAllowedDaysMask',    '31'),   -- no AllowedDays rule: Mon-Fri (127 = every day)
    ('Mnt.SearchAfterDueDays',        '90')    -- how far past the due date to look for an at-risk slot
) AS s ([SettingKey], [SettingValue])
ON t.[SettingKey] = s.[SettingKey]
WHEN NOT MATCHED THEN INSERT ([SettingKey], [SettingValue]) VALUES (s.[SettingKey], s.[SettingValue]);
GO

/* --- Example shift patterns (edit or delete on Setup) ------- */

IF NOT EXISTS (SELECT 1 FROM [mnt].[ShiftPatterns])
BEGIN
    INSERT INTO [mnt].[ShiftPatterns] ([Name], [CycleLengthDays], [CycleStartDate], [DaysJson]) VALUES
    ('5-day 37.5h (Mon-Fri 7.5h)', 7, '2026-01-05',
     '[{"shift":"Days","hours":7.5},{"shift":"Days","hours":7.5},{"shift":"Days","hours":7.5},{"shift":"Days","hours":7.5},{"shift":"Days","hours":7.5},{"shift":"Off","hours":0},{"shift":"Off","hours":0}]'),
    ('4-day 32h (Mon-Thu 8h)', 7, '2026-01-05',
     '[{"shift":"Days","hours":8},{"shift":"Days","hours":8},{"shift":"Days","hours":8},{"shift":"Days","hours":8},{"shift":"Off","hours":0},{"shift":"Off","hours":0},{"shift":"Off","hours":0}]'),
    ('4-on-4-off days (12h)', 8, '2026-01-05',
     '[{"shift":"Days","hours":12},{"shift":"Days","hours":12},{"shift":"Days","hours":12},{"shift":"Days","hours":12},{"shift":"Off","hours":0},{"shift":"Off","hours":0},{"shift":"Off","hours":0},{"shift":"Off","hours":0}]'),
    ('4-on-4-off nights (12h)', 8, '2026-01-09',
     '[{"shift":"Nights","hours":12},{"shift":"Nights","hours":12},{"shift":"Nights","hours":12},{"shift":"Nights","hours":12},{"shift":"Off","hours":0},{"shift":"Off","hours":0},{"shift":"Off","hours":0},{"shift":"Off","hours":0}]');
    PRINT 'Added example shift patterns.';
END
GO

/* --- mnt.vw_ScadaRunHours -----------------------------------
   SCADA_LIVE.dbo.TOTAL_RUN_HOURS turned into one row per reading
   per machine column (ScadaKey). Machine columns are the decimal
   columns, read as found (FOR XML turns the row's columns into
   attributes; BINARY BASE64 lets it pass the binary vv_ columns),
   so a machine SCADA adds later appears without changing this view.
   If SCADA_LIVE isn't on this server the view is created empty.
------------------------------------------------------------- */

IF DB_ID('SCADA_LIVE') IS NOT NULL AND OBJECT_ID('SCADA_LIVE.dbo.TOTAL_RUN_HOURS') IS NOT NULL
BEGIN
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaRunHours] AS
SELECT r.[DATA_ID]                                                     AS DataId,
       r.[DATE]                                                        AS ReadingAt,
       c.a.value(''local-name(.)'', ''nvarchar(128)'')                 AS ScadaKey,
       TRY_CONVERT(decimal(12,2), c.a.value(''.'', ''nvarchar(64)''))  AS Hours
FROM SCADA_LIVE.dbo.TOTAL_RUN_HOURS r WITH (NOLOCK)
CROSS APPLY (SELECT r.* FOR XML RAW(''r''), BINARY BASE64, TYPE) x(doc)
CROSS APPLY x.doc.nodes(''/r/@*'') c(a)
WHERE c.a.value(''local-name(.)'', ''nvarchar(128)'') IN (
        SELECT col.name FROM SCADA_LIVE.sys.columns col
        WHERE col.object_id = OBJECT_ID(''SCADA_LIVE.dbo.TOTAL_RUN_HOURS'')
          AND col.system_type_id IN (106, 108)            -- decimal / numeric: the machine columns
          AND col.name <> ''DATA_ID'' AND col.name NOT LIKE ''vv[_]%'');');

    -- The last 48 hourly rows only, filtered on the SCADA table before unpivoting
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaRecentRunHours] AS
SELECT s.DataId, s.ReadingAt, s.ScadaKey, s.Hours
FROM [mnt].[vw_ScadaRunHours] s
WHERE s.DataId >= (SELECT MIN(t.DATA_ID) FROM (
        SELECT TOP (48) r.DATA_ID FROM SCADA_LIVE.dbo.TOTAL_RUN_HOURS r WITH (NOLOCK) ORDER BY r.DATA_ID DESC) t);');
END
ELSE
BEGIN
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaRunHours] AS
SELECT CAST(NULL AS int) AS DataId, CAST(NULL AS datetime2) AS ReadingAt,
       CAST(NULL AS nvarchar(128)) AS ScadaKey, CAST(NULL AS decimal(12,2)) AS Hours
WHERE 1 = 0;');
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaRecentRunHours] AS
SELECT DataId, ReadingAt, ScadaKey, Hours FROM [mnt].[vw_ScadaRunHours];');
    PRINT 'WARNING: SCADA_LIVE.dbo.TOTAL_RUN_HOURS not found - the SCADA views are empty. Re-run this script once it exists.';
END
GO

/* --- mnt.vw_MachineCurrentHours -----------------------------
   One current reading per machine, from the machine's HoursSource:
   Scada  - newest non-blank value in the last 48 SCADA rows
   Manual - newest meter reading
   None   - no row
------------------------------------------------------------- */

CREATE OR ALTER VIEW [mnt].[vw_MachineCurrentHours] AS
WITH scada AS (
    SELECT s.ScadaKey, s.Hours, s.ReadingAt,
           ROW_NUMBER() OVER (PARTITION BY s.ScadaKey ORDER BY s.DataId DESC) AS rn
    FROM [mnt].[vw_ScadaRecentRunHours] s
    WHERE s.Hours IS NOT NULL
),
manual AS (
    SELECT r.MachineId, r.Hours, r.ReadingDate AS ReadingAt,
           ROW_NUMBER() OVER (PARTITION BY r.MachineId ORDER BY r.ReadingDate DESC, r.Id DESC) AS rn
    FROM [mnt].[ManualHourReadings] r
)
SELECT m.MachineId, m.Code, m.HoursSource, s.Hours AS CurrentHours, s.ReadingAt
FROM [mnt].[Machines] m
JOIN scada s ON s.ScadaKey = m.ScadaKey AND s.rn = 1
WHERE m.HoursSource = 'Scada'
UNION ALL
SELECT m.MachineId, m.Code, m.HoursSource, r.Hours, r.ReadingAt
FROM [mnt].[Machines] m
JOIN manual r ON r.MachineId = m.MachineId AND r.rn = 1
WHERE m.HoursSource = 'Manual';
GO

/* --- Check: 16 tables and 3 views should be listed ---------- */

SELECT o.type_desc, o.name
FROM sys.objects o
WHERE o.schema_id = SCHEMA_ID('mnt') AND o.type IN ('U', 'V')
ORDER BY o.type, o.name;
GO
