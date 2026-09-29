/* ============================================================
   Add a "4 Day Week (37.5 hrs)" working pattern.

   Run against ProcessDevelopment_QA in SSMS. Idempotent — only
   inserts if a pattern with this name doesn't already exist.

   Days: Monday–Thursday worked, Friday–Sunday off.
   If your 4-day week uses different days, edit the bit values below
   (1 = worked, 0 = off) before running.
   ============================================================ */

SET NOCOUNT ON;

IF NOT EXISTS (SELECT 1 FROM security.WorkingPatterns WHERE PatternName = N'4 Day Week (37.5 hrs)')
BEGIN
    INSERT INTO security.WorkingPatterns
        (PatternName, WeeklyHours, Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday, IsDefault, IsActive)
    VALUES
        (N'4 Day Week (37.5 hrs)', 37.5, 1, 1, 1, 1, 0, 0, 0, 0, 1);

    PRINT '4 Day Week (37.5 hrs) working pattern added.';
END
ELSE
    PRINT '4 Day Week (37.5 hrs) already exists - no change.';
GO
