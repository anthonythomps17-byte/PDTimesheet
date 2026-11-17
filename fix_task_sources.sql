/* ============================================================
   My Tasks - let the Tasks.Source rule allow every source the API uses.

   CK_Tasks_Source (from add_phase1_feature_flags_and_tasks.sql) only
   allowed Manual, Email, Assigned, Meeting and Mcp. The API also saves
   Repeat (copies of a repeating task) and Research (tasks Claude adds
   from research), so making repeat copies failed with
   "conflicted with the CHECK constraint CK_Tasks_Source".

   Run against ProcessDevelopment_QA in SSMS. No API restart needed: the
   repeat service retries on its own every 15 minutes. Idempotent - safe
   to run more than once; it doesn't change any data.
   ============================================================ */

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Source' AND [parent_object_id] = OBJECT_ID('projects.Tasks')
           AND ([definition] NOT LIKE '%Repeat%' OR [definition] NOT LIKE '%Research%'))
BEGIN
    ALTER TABLE [projects].[Tasks] DROP CONSTRAINT [CK_Tasks_Source];
    PRINT 'Dropped the old CK_Tasks_Source.';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE [name] = 'CK_Tasks_Source' AND [parent_object_id] = OBJECT_ID('projects.Tasks'))
BEGIN
    ALTER TABLE [projects].[Tasks] ADD CONSTRAINT [CK_Tasks_Source]
        CHECK ([Source] IN (N'Manual', N'Email', N'Assigned', N'Meeting', N'Mcp', N'Repeat', N'Research'));
    PRINT 'Added CK_Tasks_Source with Repeat and Research.';
END
GO
