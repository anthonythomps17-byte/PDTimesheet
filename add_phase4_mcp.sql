/* ============================================================
   Phase 4 - Claude access (the MCP endpoint at /mcp on PD-API).

   Each person makes their own key on My Dashboard. Claude sends it
   in the X-PD-Key header and acts as that person, within their
   feature flags (McpAccess, plus MyTasks / Meetings per tool). Only
   a SHA-256 hash of each key is stored; the key itself is shown
   once, when it is made. Every tool call is logged.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent - safe to
   run more than once, and it will not touch existing data. Make
   sure nothing is highlighted when you press Execute, or SSMS will
   only run the highlighted part. Phases 1-3 must have run first.

   New tables:  admin.ApiKeys
                admin.McpAuditLog

   The repo is database-first (no EF migrations), so this script
   stands in for the spec's "Phase4_Mcp" migration.
   ============================================================ */

SET NOCOUNT ON;
GO

/* --- admin.ApiKeys ------------------------------------------
   KeyHash   = SHA-256 of the key, as 64 hex characters
   KeyPrefix = the key's first characters, so people can tell
               their keys apart without the key being stored
------------------------------------------------------------- */

IF OBJECT_ID('admin.ApiKeys', 'U') IS NULL
BEGIN
    CREATE TABLE [admin].[ApiKeys]
    (
        [Id]         INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_ApiKeys] PRIMARY KEY,
        [UserId]     INT            NOT NULL,
        [KeyHash]    CHAR(64)       NOT NULL,
        [KeyPrefix]  NVARCHAR(12)   NOT NULL,
        [Label]      NVARCHAR(100)  NOT NULL,
        [CreatedAt]  DATETIME2      NOT NULL CONSTRAINT [DF_ApiKeys_CreatedAt] DEFAULT (SYSUTCDATETIME()),
        [LastUsedAt] DATETIME2      NULL,
        [Revoked]    BIT            NOT NULL CONSTRAINT [DF_ApiKeys_Revoked] DEFAULT (0),
        [RevokedAt]  DATETIME2      NULL,
        CONSTRAINT [FK_ApiKeys_Users] FOREIGN KEY ([UserId]) REFERENCES [security].[Users]([UserId])
    );
    CREATE UNIQUE INDEX [UX_ApiKeys_KeyHash] ON [admin].[ApiKeys] ([KeyHash]);
    CREATE INDEX [IX_ApiKeys_UserId] ON [admin].[ApiKeys] ([UserId]);
    PRINT 'Created admin.ApiKeys.';
END
GO

/* --- admin.McpAuditLog --------------------------------------
   One row per tool call: who, which tool, when, and whether it
   worked. Detail holds a short reason on failure, never data.
------------------------------------------------------------- */

IF OBJECT_ID('admin.McpAuditLog', 'U') IS NULL
BEGIN
    CREATE TABLE [admin].[McpAuditLog]
    (
        [Id]       INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_McpAuditLog] PRIMARY KEY,
        [UserId]   INT            NULL,
        [ApiKeyId] INT            NULL,
        [Tool]     NVARCHAR(100)  NOT NULL,
        [CalledAt] DATETIME2      NOT NULL CONSTRAINT [DF_McpAuditLog_CalledAt] DEFAULT (SYSUTCDATETIME()),
        [Success]  BIT            NOT NULL,
        [Detail]   NVARCHAR(500)  NULL,
        CONSTRAINT [FK_McpAuditLog_Users]   FOREIGN KEY ([UserId])   REFERENCES [security].[Users]([UserId]),
        CONSTRAINT [FK_McpAuditLog_ApiKeys] FOREIGN KEY ([ApiKeyId]) REFERENCES [admin].[ApiKeys]([Id])
    );
    CREATE INDEX [IX_McpAuditLog_CalledAt] ON [admin].[McpAuditLog] ([CalledAt]);
    PRINT 'Created admin.McpAuditLog.';
END
GO

PRINT 'Phase 4 (Claude access) is in place. McpAccess is off for everyone: switch it on for yourself only under Admin > Feature access.';
GO
