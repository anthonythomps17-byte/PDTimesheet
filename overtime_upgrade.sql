/* ============================================================
   Overtime upgrade – capture the fields transferred from the
   legacy ENG_Overtime spreadsheet, plus audit + pay snapshot.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build. It is additive and idempotent — safe to
   run more than once, and it will not touch existing data.

   Target table: overtime.OvertimeEntries
   ============================================================ */

SET NOCOUNT ON;

/* --- overtime.OvertimeEntries: new columns ------------------ */

IF COL_LENGTH('overtime.OvertimeEntries', 'ChargeCode') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD ChargeCode nvarchar(50) NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'HourlyRate') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD HourlyRate decimal(18,2) NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'Pay') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD Pay decimal(18,2) NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'Auth') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD Auth nvarchar(100) NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'CreatedByUserId') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD CreatedByUserId int NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'LastUpdatedByUserId') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD LastUpdatedByUserId int NULL;

IF COL_LENGTH('overtime.OvertimeEntries', 'LastUpdatedAt') IS NULL
    ALTER TABLE overtime.OvertimeEntries ADD LastUpdatedAt datetime2 NULL;
GO

/* --- helpful index for date-range reporting ----------------- */

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_OvertimeEntries_WorkDate'
      AND object_id = OBJECT_ID('overtime.OvertimeEntries'))
    CREATE INDEX IX_OvertimeEntries_WorkDate
        ON overtime.OvertimeEntries (WorkDate);
GO

/* --- OPTIONAL backfill for existing approved rows -----------
   Populates HourlyRate / Pay from the user's current rate, and
   Auth from the approver, for rows created before this upgrade.
   Review before running: it uses the CURRENT hourly rate, which
   may differ from the rate that applied when the overtime was
   worked. Comment out if you would rather leave history blank.
------------------------------------------------------------- */

/*
UPDATE o
   SET o.HourlyRate = u.HourlyRate,
       o.Pay        = CASE WHEN u.HourlyRate IS NOT NULL
                           THEN ROUND(o.Hours * u.HourlyRate, 2) END
  FROM overtime.OvertimeEntries o
  JOIN security.Users u ON u.UserId = o.UserId
 WHERE o.HourlyRate IS NULL;

UPDATE o
   SET o.Auth = u.FullName
  FROM overtime.OvertimeEntries o
  JOIN security.Users u ON u.UserId = o.ApprovedByUserId
 WHERE o.Auth IS NULL
   AND o.ApprovedByUserId IS NOT NULL;
GO
*/

PRINT 'Overtime upgrade columns applied.';
GO
