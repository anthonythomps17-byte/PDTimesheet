/* ============================================================
   Team Overview - weekly budget-hour tasks.

   Each person's planned hours on a project are spread over the weeks
   left, and this week's share becomes one task per person per project
   in My Work ("PD-003-26 Line trials - 5 h this week"), saved with
   Source = 'Budget'. CK_Tasks_Source has to allow it, or the API's
   inserts fail with "conflicted with the CHECK constraint".

   No new tables or columns. Run against ProcessDevelopment_QA in SSMS
   BEFORE deploying the API build that makes these tasks. Idempotent -
   safe to run more than once; it doesn't change any data.
   ============================================================ */

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Source' AND [parent_object_id] = OBJECT_ID('projects.Tasks')
           AND [definition] NOT LIKE '%Budget%')
BEGIN
    ALTER TABLE [projects].[Tasks] DROP CONSTRAINT [CK_Tasks_Source];
    PRINT 'Dropped the old CK_Tasks_Source.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Source' AND [parent_object_id] = OBJECT_ID('projects.Tasks'))
BEGIN
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [CK_Tasks_Source]
        CHECK ([Source] IN (N'Manual', N'Email', N'Assigned', N'Meeting', N'Mcp', N'Repeat', N'Research', N'Budget'));
    PRINT 'Added CK_Tasks_Source with Budget.';
END
GO

