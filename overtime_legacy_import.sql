/* ============================================================
   Overtime legacy import – link imported rows back to the
   ENG_Overtime spreadsheet's EOT_ID so the import can be
   re-run without creating duplicates.

   Run this against ProcessDevelopment_QA in SSMS BEFORE seeding
   the spreadsheet data. It is additive and idempotent — safe to
   run more than once, and it will not touch existing data.

   Target table: overtime.OvertimeEntries
   ============================================================ */

SET NOCOUNT ON;

IF COL_LENGTH('overtime.OvertimeEntries', 'LegacyEotId') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD LegacyEotId int NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_OvertimeEntries_LegacyEotId'
      AND object_id = OBJECT_ID('overtime.OvertimeEntries'))
    CREATE UNIQUE INDEX UX_OvertimeEntries_LegacyEotId
        ON overtime.OvertimeEntries (LegacyEotId)
        WHERE LegacyEotId IS NOT NULL;
GO

PRINT 'Overtime legacy import column applied.';
GO
