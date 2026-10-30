/* ============================================================
   My Tasks - tasks that repeat on a schedule.

   A repeat holds the task's details and its schedule (every N days,
   every N weeks on chosen weekdays, or every N months on a day of
   the month). The API checks every 15 minutes and makes a copy of
   the task for each scheduled date that has arrived, whether or not
   the last copy is finished. Each copy points back at its repeat.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data. Make sure
   nothing is highlighted when you press Execute, or SSMS will only
   run the highlighted part. Phase 1 and add_task_department.sql
   must have run first.

   New table:   projects.TaskRepeats
   New column:  projects.Tasks.RepeatId
   ============================================================ */

IF OBJECT_ID('projects.TaskRepeats', 'U') IS NULL
BEGIN
    CREATE TABLE [projects].[TaskRepeats] (
        [Id]           INT IDENTITY(1,1) NOT NULL,
        [AssigneeId]   INT            NOT NULL,   -- who each copy is for
        [CreatedById]  INT            NOT NULL,
        [AssignedById] INT            NULL,       -- a manager who gave it to someone else
        [Title]        NVARCHAR(200)  NOT NULL,
        [Notes]        NVARCHAR(MAX)  NULL,
        [ProjectId]    INT            NULL,
        [PhaseId]      INT            NULL,
        [DepartmentId] INT            NULL,
        [EstHours]     DECIMAL(5,2)   NULL,
        [Unit]         NVARCHAR(10)   NOT NULL,   -- Day / Week / Month
        [Every]        INT            NOT NULL CONSTRAINT [DF_TaskRepeats_Every] DEFAULT 1,
        [Days]         NVARCHAR(20)   NULL,       -- weekly: "1,4" = Mon, Thu (Mon = 1 ... Sun = 7)
        [MonthDay]     INT            NULL,       -- monthly: 1-31, 31 = last day
        [StartDate]    DATE           NOT NULL,
        [EndDate]      DATE           NULL,
        [NextDate]     DATE           NULL,       -- the next copy to make; NULL once it has ended
        [IsActive]     BIT            NOT NULL CONSTRAINT [DF_TaskRepeats_IsActive] DEFAULT 1,
        [CreatedAt]    DATETIME2      NOT NULL CONSTRAINT [DF_TaskRepeats_CreatedAt] DEFAULT SYSUTCDATETIME(),
        [UpdatedAt]    DATETIME2      NOT NULL CONSTRAINT [DF_TaskRepeats_UpdatedAt] DEFAULT SYSUTCDATETIME(),
        CONSTRAINT [PK_TaskRepeats] PRIMARY KEY ([Id]),
        CONSTRAINT [FK_TaskRepeats_Assignee]    FOREIGN KEY ([AssigneeId])   REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_TaskRepeats_CreatedBy]   FOREIGN KEY ([CreatedById])  REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_TaskRepeats_AssignedBy]  FOREIGN KEY ([AssignedById]) REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_TaskRepeats_Projects]    FOREIGN KEY ([ProjectId])    REFERENCES [projects].[Projects]([ProjectId]),
        CONSTRAINT [FK_TaskRepeats_Phases]      FOREIGN KEY ([PhaseId])      REFERENCES [projects].[ProjectPhases]([ProjectPhaseId]),
        CONSTRAINT [FK_TaskRepeats_Departments] FOREIGN KEY ([DepartmentId]) REFERENCES [security].[Departments]([DepartmentId])
    );
    CREATE INDEX [IX_TaskRepeats_Next] ON [projects].[TaskRepeats] ([IsActive], [NextDate]);
    PRINT 'Created projects.TaskRepeats.';
END
GO

IF COL_LENGTH('projects.Tasks', 'RepeatId') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [RepeatId] INT NULL;
    PRINT 'Added projects.Tasks.RepeatId.';
END
GO

IF OBJECT_ID('projects.FK_Tasks_Repeats', 'F') IS NULL
    ALTER TABLE [projects].[Tasks]
        ADD CONSTRAINT [FK_Tasks_Repeats] FOREIGN KEY ([RepeatId]) REFERENCES [projects].[TaskRepeats]([Id]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Tasks_RepeatId' AND object_id = OBJECT_ID('projects.Tasks'))
    CREATE INDEX [IX_Tasks_RepeatId] ON [projects].[Tasks] ([RepeatId]);
GO
