/* ============================================================
   Phase 4 additions - the McpCost feature flag.

   pd_get_cost_summary (Claude's cost tool) needs the manager role
   plus this separate flag, so cost data never reaches Claude just
   because someone has Claude access. Off for everyone by default;
   switch it on per person on the Feature access admin page.

   Additive and idempotent: safe to run more than once. Run it
   before deploying the updated API build.
   ============================================================ */

SET NOCOUNT ON;
GO

MERGE [admin].[Features] AS t
USING (VALUES
    (N'McpCost', N'Claude cost access', N'Lets managers with Claude access ask for project spend, budget vs actual and aggregated labour cost.')
) AS s ([Key], [Name], [Description])
ON t.[Key] = s.[Key]
WHEN NOT MATCHED THEN
    INSERT ([Key], [Name], [Description], [DefaultOn]) VALUES (s.[Key], s.[Name], s.[Description], 0);
GO

/* Claude access now covers hours summaries too */
UPDATE [admin].[Features]
SET [Description] = N'Manage tasks, draft meetings and see your hours from Claude through the MCP endpoint.'
WHERE [Key] = N'McpAccess'
  AND [Description] = N'Manage tasks and draft meetings from Claude through the MCP endpoint.';
GO

PRINT 'McpCost feature ready.';
GO
