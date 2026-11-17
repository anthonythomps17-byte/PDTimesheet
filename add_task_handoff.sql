/* ============================================================
   My Tasks - hand a task off and chase it, and give tasks a priority.

   A task you stay accountable for but someone else is doing goes to
   the new status "With others" (WithOthers): who has it (a PD person
   or an outside name), when you contacted them, and when to chase
   next. Chasing moves the next chase date on and counts the chases.
   Every task also gets a priority: High, Normal (the default) or Low.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to run
   more than once, and it will not touch existing data (every task
   starts as Normal priority). Make sure nothing is highlighted when
   you press Execute, or SSMS will only run the highlighted part.

   New columns on projects.Tasks:
     Priority, WithUserId, WithName, HandedOffAt, NextChaseDate,
     ChaseEveryDays, ChaseCount, LastChasedAt
   Changed rule: CK_Tasks_Status now allows WithOthers.
   New rules: CK_Tasks_Priority, CK_Tasks_WithOthers.
   ============================================================ */

IF COL_LENGTH('projects.Tasks', 'Priority') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [Priority] NVARCHAR(10) NOT NULL CONSTRAINT [DF_Tasks_Priority] DEFAULT (N'Normal');
    PRINT 'Added projects.Tasks.Priority.';
END
GO

IF COL_LENGTH('projects.Tasks', 'WithUserId') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [WithUserId] INT NULL;
    PRINT 'Added projects.Tasks.WithUserId.';
END
GO

IF COL_LENGTH('projects.Tasks', 'WithName') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [WithName] NVARCHAR(200) NULL;
    PRINT 'Added projects.Tasks.WithName.';
END
GO

IF COL_LENGTH('projects.Tasks', 'HandedOffAt') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [HandedOffAt] DATE NULL;
    PRINT 'Added projects.Tasks.HandedOffAt.';
END
GO

IF COL_LENGTH('projects.Tasks', 'NextChaseDate') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [NextChaseDate] DATE NULL;
    PRINT 'Added projects.Tasks.NextChaseDate.';
END
GO

IF COL_LENGTH('projects.Tasks', 'ChaseEveryDays') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [ChaseEveryDays] INT NULL;
    PRINT 'Added projects.Tasks.ChaseEveryDays.';
END
GO

IF COL_LENGTH('projects.Tasks', 'ChaseCount') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [ChaseCount] INT NOT NULL CONSTRAINT [DF_Tasks_ChaseCount] DEFAULT (0);
    PRINT 'Added projects.Tasks.ChaseCount.';
END
GO

IF COL_LENGTH('projects.Tasks', 'LastChasedAt') IS NULL
BEGIN
    ALTER TABLE [projects].[Tasks] ADD [LastChasedAt] DATETIME2 NULL;
    PRINT 'Added projects.Tasks.LastChasedAt.';
END
GO

-- The status rule gains WithOthers (dropped and added again only while it lacks it)
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Status' AND [parent_object_id] = OBJECT_ID('projects.Tasks')
           AND [definition] NOT LIKE '%WithOthers%')
BEGIN
    ALTER TABLE [projects].[Tasks] DROP CONSTRAINT [CK_Tasks_Status];
    PRINT 'Dropped the old CK_Tasks_Status.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Status' AND [parent_object_id] = OBJECT_ID('projects.Tasks'))
BEGIN
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [CK_Tasks_Status]
        CHECK ([Status] IN (N'ToDo', N'InProgress', N'Blocked', N'WithOthers', N'Done', N'Cancelled'));
    PRINT 'Added CK_Tasks_Status with WithOthers.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Priority' AND [parent_object_id] = OBJECT_ID('projects.Tasks'))
BEGIN
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [CK_Tasks_Priority] CHECK ([Priority] IN (N'High', N'Normal', N'Low'));
    PRINT 'Added CK_Tasks_Priority.';
END
GO

-- A task with others says who has it
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_WithOthers' AND [parent_object_id] = OBJECT_ID('projects.Tasks'))
BEGIN
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [CK_Tasks_WithOthers]
        CHECK ([Status] <> N'WithOthers' OR [WithUserId] IS NOT NULL OR LEN([WithName]) > 0);
    PRINT 'Added CK_Tasks_WithOthers.';
END
GO
