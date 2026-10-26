/* ============================================================
   Maintenance planning - run hours from SCADA's shift report.
   SCADA_LIVE.dbo.SHIFT_REPORT logs RUN_HRS_LAST_MAINT (run hours
   since the last maintenance) for every machine, about every
   45 minutes. Machines with HoursSource 'ScadaShift' take their
   hours from it: ScadaKey = SHIFT_REPORT.MACHINE (e.g. PC1, T1A,
   R2). The counter goes back to 0 when SCADA records a service,
   so for these machines last done is always 0 hours.

   Run this against ProcessDevelopment_QA in SSMS BEFORE deploying
   the updated API build (after add_maintenance_planning.sql).
   It is additive and idempotent - safe to run more than once.
   We only ever SELECT from SCADA_LIVE.
   Make sure nothing is highlighted when you press Execute.
   ============================================================ */

SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

/* --- Allow the new hours source ---------------------------- */

IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE name = 'CK_MntMachines_HoursSource' AND definition NOT LIKE '%ScadaShift%')
BEGIN
    ALTER TABLE [mnt].[Machines] DROP CONSTRAINT [CK_MntMachines_HoursSource];
    ALTER TABLE [mnt].[Machines] ADD CONSTRAINT [CK_MntMachines_HoursSource]
        CHECK ([HoursSource] IN ('Scada', 'ScadaShift', 'Manual', 'None'));
    PRINT 'mnt.Machines.HoursSource now allows ScadaShift.';
END
GO

/* --- mnt.vw_ScadaShiftHours ---------------------------------
   Newest hours-since-maintenance per SHIFT_REPORT machine, from
   its recent rows (about a week). Empty if SCADA_LIVE isn't here.
------------------------------------------------------------- */

IF DB_ID('SCADA_LIVE') IS NOT NULL AND OBJECT_ID('SCADA_LIVE.dbo.SHIFT_REPORT') IS NOT NULL
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaShiftHours] AS
SELECT x.ScadaKey, x.Hours, x.ReadingAt
FROM (
    SELECT s.MACHINE AS ScadaKey,
           CAST(s.RUN_HRS_LAST_MAINT AS decimal(12,2)) AS Hours,
           CAST(s.[DATE] AS datetime2) AS ReadingAt,
           ROW_NUMBER() OVER (PARTITION BY s.MACHINE ORDER BY s.DATA_ID DESC) AS rn
    FROM SCADA_LIVE.dbo.SHIFT_REPORT s WITH (NOLOCK)
    WHERE s.DATA_ID > (SELECT MAX(r.DATA_ID) - 10000 FROM SCADA_LIVE.dbo.SHIFT_REPORT r WITH (NOLOCK))
      AND s.RUN_HRS_LAST_MAINT IS NOT NULL
) x
WHERE x.rn = 1;');
ELSE
BEGIN
    EXEC('
CREATE OR ALTER VIEW [mnt].[vw_ScadaShiftHours] AS
SELECT CAST(NULL AS nvarchar(128)) AS ScadaKey, CAST(NULL AS decimal(12,2)) AS Hours, CAST(NULL AS datetime2) AS ReadingAt
WHERE 1 = 0;');
    PRINT 'WARNING: SCADA_LIVE.dbo.SHIFT_REPORT not found - vw_ScadaShiftHours is empty. Re-run this script once it exists.';
END
GO

/* --- mnt.vw_MachineCurrentHours -----------------------------
   One current reading per machine, from the machine's HoursSource:
   Scada      - newest non-blank value in the last 48 TOTAL_RUN_HOURS rows
   ScadaShift - newest RUN_HRS_LAST_MAINT in SHIFT_REPORT
   Manual     - newest meter reading
   None       - no row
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
SELECT m.MachineId, m.Code, m.HoursSource, sh.Hours, sh.ReadingAt
FROM [mnt].[Machines] m
JOIN [mnt].[vw_ScadaShiftHours] sh ON sh.ScadaKey = m.ScadaKey
WHERE m.HoursSource = 'ScadaShift'
UNION ALL
SELECT m.MachineId, m.Code, m.HoursSource, r.Hours, r.ReadingAt
FROM [mnt].[Machines] m
JOIN manual r ON r.MachineId = m.MachineId AND r.rn = 1
WHERE m.HoursSource = 'Manual';
GO
