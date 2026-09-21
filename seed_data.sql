-- ============================================================
-- SEED: Projects and Cost Reports from Projects_FY25_Cost_Tracking.xlsx
-- ============================================================

-- NOTE: Adjust ProjectId values after inserting projects if needed.
-- All costs linked to projects by InternalOrderNumber (AccountCode column).

-- ── PROJECTS ──────────────────────────────────────────────────────────────

DECLARE @Now DATETIME2 = GETUTCDATE();

DECLARE @ProjId1 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600563')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('2525', 'V&P External Improvements', 5000.00, '600563',
         '2024-07-10', 'Active', 1, @Now);
    SET @ProjId1 = SCOPE_IDENTITY();
END
ELSE SET @ProjId1 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600563');

DECLARE @ProjId2 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600647')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('2926', 'Single end bare carbon', 6500.00, '600647',
         '2025-11-14', 'Active', 1, @Now);
    SET @ProjId2 = SCOPE_IDENTITY();
END
ELSE SET @ProjId2 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600647');

DECLARE @ProjId3 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '91098')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        (NULL, 'H14 conversion and transfer', 15000.00, '91098',
         '2024-07-22', 'Active', 1, @Now);
    SET @ProjId3 = SCOPE_IDENTITY();
END
ELSE SET @ProjId3 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '91098');

DECLARE @ProjId4 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600562')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('1025', 'WAH Bushing Risk Reduction', 4350.00, '600562',
         '2024-08-02', 'Active', 1, @Now);
    SET @ProjId4 = SCOPE_IDENTITY();
END
ELSE SET @ProjId4 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600562');

DECLARE @ProjId5 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600556')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('6624', 'PC3 Creel Replacment', 27000.00, '600556',
         '2024-06-26', 'Active', 1, @Now);
    SET @ProjId5 = SCOPE_IDENTITY();
END
ELSE SET @ProjId5 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600556');

DECLARE @ProjId6 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600638')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('1925', 'Kardex Ventilation', 24000.00, '600638',
         '2025-09-26', 'Active', 1, @Now);
    SET @ProjId6 = SCOPE_IDENTITY();
END
ELSE SET @ProjId6 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600638');

DECLARE @ProjId7 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600576')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('1925', 'H26 Process improvement', 4000.00, '600576',
         '2025-01-07', 'Active', 1, @Now);
    SET @ProjId7 = SCOPE_IDENTITY();
END
ELSE SET @ProjId7 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600576');

DECLARE @ProjId8 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600567')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('1925', 'Rig Room modification', 7000.00, '600567',
         '2024-10-07', 'Active', 1, @Now);
    SET @ProjId8 = SCOPE_IDENTITY();
END
ELSE SET @ProjId8 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600567');

DECLARE @ProjId9 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600620')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('726', 'PC Creel Extras', 5000.00, '600620',
         '2025-01-08', 'Active', 1, @Now);
    SET @ProjId9 = SCOPE_IDENTITY();
END
ELSE SET @ProjId9 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600620');

DECLARE @ProjId10 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600619')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('826', 'Twisting Run off Drum', 3500.00, '600619',
         '2025-01-08', 'Active', 1, @Now);
    SET @ProjId10 = SCOPE_IDENTITY();
END
ELSE SET @ProjId10 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600619');

DECLARE @ProjId11 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600581')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('4425', 'R&D Run off Drum', 3500.00, '600581',
         '2025-01-08', 'Active', 1, @Now);
    SET @ProjId11 = SCOPE_IDENTITY();
END
ELSE SET @ProjId11 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600581');

DECLARE @ProjId12 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600668')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('227', 'Project Star Support', 13200.00, '600668',
         '2026-04-30', 'Active', 1, @Now);
    SET @ProjId12 = SCOPE_IDENTITY();
END
ELSE SET @ProjId12 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600668');

DECLARE @ProjId13 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600560')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('2432', 'Plying Run off Drum Replacement', 3500.00, '600560',
         '2024-06-25', 'Active', 1, @Now);
    SET @ProjId13 = SCOPE_IDENTITY();
END
ELSE SET @ProjId13 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600560');

DECLARE @ProjId14 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600486')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('124', 'CF + Hybrid Expansion', 240000.00, '600486',
         '2023-04-21', 'Active', 1, @Now);
    SET @ProjId14 = SCOPE_IDENTITY();
END
ELSE SET @ProjId14 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600486');

DECLARE @ProjId15 INT;
IF NOT EXISTS (SELECT 1 FROM projects.Projects WHERE InternalOrderNumber = '600568')
BEGIN
    INSERT INTO projects.Projects
        (ProjectCode, ProjectName, BudgetCost, InternalOrderNumber, StartDate, Status, IsActive, CreatedAt)
    VALUES
        ('1425', 'SCADA Expansion', 20000.00, '600568',
         '2024-02-02', 'Active', 1, @Now);
    SET @ProjId15 = SCOPE_IDENTITY();
END
ELSE SET @ProjId15 = (SELECT ProjectId FROM projects.Projects WHERE InternalOrderNumber = '600568');


-- ── COST REPORTS (Other sheet) ────────────────────────────────────────────

INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '4500016739', '2022-10-15', 'Tritec',
     580.00, NULL, NULL, 'Robopac Siemens PLC mods for AI', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '4500016715', '2022-10-21', 'Robosystems',
     2125.00, NULL, NULL, 'Mods to robot for AI', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '4500016716', '2022-10-21', 'Robosystems',
     425.00, '14201', '80', 'Mods to cognex camera program', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '172032559', '2022-10-25', 'RS',
     14.83, '13301', '78', '100 Through Crimps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '172064042', '2022-10-26', 'RS',
     512.00, NULL, NULL, 'Brainbox units (ED-538 x 2)', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10103012', '2022-10-31', 'Corex',
     912.24, '14201', '16', '203mm x 3.5mm x 440mm sleeves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10103488', '2022-11-07', 'MCE',
     1561.00, '14201', '12', 'Top Hats for T4A', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '172243409', '2022-11-07', 'RS',
     62.42, NULL, NULL, 'Network Switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '172365378', '2022-11-14', 'RS',
     38.00, '14201', '78', 'Continuity Tester (Gucci)', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10103925', '2022-11-14', 'MCE',
     916.00, '14201', '7', 'HSN Rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10104643', '2022-11-29', 'Compass',
     24.00, '14201', '13', '3200 Alternative bearings', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10104866', '2022-12-05', 'Enterprise',
     180.00, '14201', '12', 'Brackets', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105263', '2022-12-08', 'Compass',
     901.00, '14201', '12', 'Ring Oil', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105375', '2022-12-13', 'MCE',
     856.00, '14201', '54', 'P9 Bare Carbon work', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105372', '2022-12-13', 'MCE',
     968.00, '14201', '75', 'Package holders HTS R&D', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '4500017192', '2022-12-13', 'WaterJetCutter',
     290.80, '14201', '12', 'Plates as per JOB-3373', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105435', '2022-12-15', 'Corex',
     912.24, '14201', '53', '203mm x 3.5mm x 440mm sleeves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105521', '2022-12-19', 'MCE',
     305.00, '14201', '13', 'Web clamp', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105522', '2022-12-19', 'MCE',
     460.00, '14201', '13', '6-8-10 end web', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10105856', '2022-12-22', 'Ascotex',
     108.00, '14201', '13', 'Eylets E622', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '173469132', '2023-01-24', 'RS',
     83.65, '14201', '78', 'Patch leads and Whiteboard paper', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107009', '2023-01-24', 'LC Automation',
     165.00, '14201', '54', 'RE1 Magnetic switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107010', '2023-01-24', 'MCE',
     987.00, '14201', '53', 'PC mini bath assembly', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107092', '2023-01-31', 'Corex',
     912.24, '13501', '53', '203mm x 3.5mm x 440mm sleeves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107404', '2023-01-31', 'MCE',
     1156.00, '14201', '7', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107478', '2023-02-02', 'Ascotex',
     320.00, '14201', '13', 'Ceramics plying E939, E176', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '173803846', '2023-02-10', 'RS',
     33.55, '14201', '78', 'PC7 DED Upgrades', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10107731', '2023-02-10', 'MCE',
     915.00, '14201', '22', 'Web Clamp', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2023-02-22', 'Amazon',
     30.00, '14201', '78', 'Track pad', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10108730', '2023-03-06', 'PFE',
     956.00, '13701', '7', 'Flyer Balancing', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10109206', '2023-03-13', 'Ascotex',
     74.00, '14201', '6', 'Cermaics T15 PC 1.67', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10109216', '2023-03-14', 'MCE',
     1156.00, '14201', '7', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2023-03-15', 'RS',
     50.00, '14201', '7', 'Laser pen', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10109605', '2023-03-27', 'MCE',
     1408.00, '14201', '75', 'Misc', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '174766515', '2023-04-05', 'RS',
     95.10, '14201', '78', 'Netowrk switches', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '174768435', '2023-04-05', 'RS',
     16.33, '14201', '78', 'SD card reader', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10110386', '2023-04-12', 'Corex',
     912.00, '14201', '6', '203mm x 3.5mm x 440mm sleeves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10111134', '2023-04-17', 'Ascotex',
     900.00, '14201', '34', 'Ceramic rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '174979210', '2023-04-17', 'RS',
     109.48, '14201', '78', 'Network Siwtches', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '175186700', '2023-05-03', 'RS',
     31.06, '14201', '78', 'Extension leads', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10113641', '2023-05-10', 'Corex',
     912.24, '14201', '16', '203mm x 3.5mm x 440mm sleeves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10113802', '2023-05-12', 'Contex Associates',
     168.00, '14201', '78', 'Yarn Guides', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10114249', '2023-05-18', 'Denatec',
     322.92, '13701', '16', 'Air motor PC7 Rig', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10114734', '2023-05-24', 'Keyence',
     489.00, '14201', '78', 'Laser sensors', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10114832', '2023-05-25', 'MCE',
     1156.00, '14201', '7', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '176166106', '2023-07-04', 'RS',
     22.75, '14201', '17', 'Circular connector plug/socket for P9', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '176166106', '2023-07-04', 'RS',
     45.35, '14201', '78', 'Black tough PLA 3D printer filament', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10118577', '2023-07-18', 'Galan',
     1071.00, '14201', '12', 'Package holders Galan', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10118646', '2023-07-20', 'Galan',
     423.50, '14201', '12', 'Splitter plate delviery', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '176435830', '2023-07-20', 'RS',
     30.35, '14201', '78', 'SD Card / AA Bateries', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2023-07-25', 'Amazon',
     9.92, '14201', '78', 'Handheld Air pump dust cleaner', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2023-07-25', 'Amazon',
     15.74, '14201', '78', 'Compressed Air in a can', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10118891', '2023-07-27', 'Clancy',
     5995.00, '91098', NULL, 'Clancy Consulting', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10119428', '2023-08-02', 'MCE',
     268.00, '14201', '6', 'PC Handles', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10119648', '2023-08-07', 'Synergy',
     1975.00, '14201', '58', 'Manual packing station sockets', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10119649', '2023-08-07', 'Synergy',
     2806.10, '14201', '58', 'Manual packing station consumer unit', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10120162', '2023-08-14', 'MCE',
     320.00, '14201', '11', 'Stainless Steel Bath Pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10120528', '2023-08-23', 'LC Automation',
     192.82, '14201', '78', 'Analog card for linear drive', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177127199', '2023-09-06', 'RS',
     5.46, '14201', '78', '9V battery plugs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177188863', '2023-09-11', 'RS',
     40.83, '14201', '78', 'Crimps and PLA', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177338619', '2023-09-11', 'RS',
     39.22, '14201', '78', 'Glue, Buzzer, Terminal Block, Plug', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '101222567', '2023-09-29', 'MCE',
     1156.00, '14201', '7', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177570147', '2023-09-29', 'RS',
     46.80, '14201', '78', 'Grey PLA 3D printer filament', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177612599', '2023-10-05', 'RS',
     46.75, '14201', '78', 'Buzzer game equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '177629484', '2023-10-06', 'RS',
     30.28, '14201', '78', 'Batteries', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '177954051', '2023-10-25', 'RS',
     261.38, NULL, NULL, 'Brainbox for AI guards', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10124162', '2023-10-31', 'MCE',
     550.00, '14201', '6', 'Bronze filled PTFE Entrance pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '178075043', '2023-11-02', 'RS',
     25.86, '14201', '78', 'Angle bracket and T bolt nut', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10124732', '2023-11-09', 'MCE',
     1156.00, '14201', '7', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '178605169', '2023-12-01', 'RS',
     186.95, NULL, NULL, 'FF AI Elec install equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '178710335', '2023-12-07', 'RS',
     43.44, NULL, NULL, 'FF AI Elec install equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '178710335', '2023-12-07', 'RS',
     122.49, '14201', '78', 'Tools and equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10126382', '2023-12-18', 'Cornfield',
     5139.38, '13701', '8', 'Spare LENZE PLC / HMI for SC Oven', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '179038933', '2024-01-08', 'RS',
     30.52, NULL, NULL, 'Cable gland and hinge FF AI', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '179092778', '2024-01-10', 'RS',
     14.70, NULL, NULL, '0.75/11mm bootlace crimps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('CAPEX', '179476637', '2024-01-31', 'RS',
     275.21, NULL, NULL, 'Brainbox ED-538 for AI guard', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '179476637', '2024-01-31', 'RS',
     14.19, '14201', '78', 'Superglue', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10128584', '2024-01-31', 'LC Automation',
     1035.88, '14201', '80', 'Robopac guard safety interlocks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10129549', '2024-02-20', 'LC Automation',
     542.22, '14201', '6', '14mm CT clamps for twisters', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10129701', '2024-02-27', 'MCE',
     1156.00, '14201', '22', 'HSN Extended rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10131233', '2024-02-27', 'LC Automation',
     2588.00, '13701', '5', 'HMI''s for PX8', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10131593', '2024-04-08', 'Motion Drives',
     3000.00, '14201', '13', 'Variation order', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '190044446', '2024-04-29', 'RS',
     15.85, '14201', '78', 'Cable tie mounts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10132258', '2024-05-02', 'Galan',
     500.00, '14201', '78', 'Connection Scanda update', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '190406335', '2024-05-23', 'RS',
     71.82, '14201', '78', 'Replacement isolator for SC3', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '190521014', '2024-05-23', 'RS',
     25.55, '14201', '78', 'PC7 Toggle switches', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '190710184', '2024-06-11', 'RS',
     96.84, '11307', '79', 'HRA - V&P equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10133776', '2024-06-13', 'Keyence',
     189.00, '14201', '78', 'Radio wave level sensor for trials', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10133840', '2024-06-14', 'North west Water Jet',
     172.58, '14201', '78', 'Parts for PC Creel, RD Creel and FF Auto Guard', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '190965991', '2024-06-26', 'RS',
     65.00, '11307', '79', 'Eye Bolt for V&P', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '191225475', '2024-07-11', 'RS',
     78.87, '14201', '78', 'ethernet cables and extension leads', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '191288560', '2024-07-16', 'RS',
     220.00, '14201', '78', 'Clip on ammeter', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '191335822', '2024-07-18', 'RS',
     97.52, '14201', '78', 'Signal Tower', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '191772031', '2024-08-05', 'RS',
     38.52, '14201', '78', 'PSU for training rig', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2024-08-05', 'Amazon',
     124.00, NULL, NULL, 'Door Lock', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '191808863', '2024-08-05', 'RS',
     324.03, '14201', '78', 'IO Link Master for trials', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '192005640', '2024-08-22', 'RS',
     35.07, '14201', '78', 'Power supply unit for IO link Mater', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2024-09-12', 'Amazon',
     43.57, '14201', '78', 'SSD for PC5 PC', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '192547978', '2024-09-13', 'RS',
     41.97, '14201', '78', 'Batteries and SATA to USB cable', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '192756884', '2024-09-19', 'RS',
     12.82, '14201', '78', 'Limit switch for traverse rig', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '192833076', '2024-09-24', 'RS',
     148.99, '13301', '78', 'H26 safety circuit addon', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '192944909', '2024-10-01', 'RS',
     39.88, '13301', '78', 'Limit switch for traverse rig', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '193059287', '2024-10-08', 'RS',
     195.04, '14201', '78', 'Signal Towers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10139324', '2024-10-11', 'North west Water Jet',
     210.56, '14201', '22', 'Parts for H26 Head Gear', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10140397', '2024-11-01', 'Tritec',
     85.00, '14201', '78', 'Ethernet switch for SC3', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10141175', '2024-11-01', 'Metalbuild',
     720.00, '13758', '70', 'Mesh infills for gate barriers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10142688', '2024-12-02', 'North west Water Jet',
     70.00, '14201', '55', 'Sc Traverse Holding Mechanism', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10143755', '2024-12-18', 'North west Water Jet',
     80.00, '14201', '12', 'Twister rings', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10145477', '2025-01-13', 'Galan',
     62.03, '13701', '12', 'Fixing ring', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10145813', '2025-01-22', 'igus',
     21.53, '14201', '78', 'Cable Track', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10146593', '2025-01-31', 'North west Water Jet',
     50.00, '14201', '55', 'Back plate SC Winder', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '195784762', '2025-02-03', 'RS',
     9.04, '14201', '78', 'Shaft Collar', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10146636', '2025-02-04', 'Metalbuild',
     617.00, '14201', '53', 'PC Hooks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '195839640', '2025-02-05', 'RS',
     61.90, '14201', '78', 'Shaft Collar and enclosure', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10146857', '2025-02-10', 'Galan',
     500.00, '14201', '12', 'DED Program modifications', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10147228', '2025-02-11', 'North west Water Jet',
     89.00, '14201', '57', 'CR Aramid tension box', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10147229', '2025-02-11', 'Ascotex',
     185.00, '14201', '57', 'T36 Ceramic rollers', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10148031', '2025-02-21', 'North west Water Jet',
     70.00, '14201', '55', 'Plte for SC3 Traverse', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '196180535', '2025-02-24', 'RS',
     10.68, '14201', '78', 'RJ12 cable', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10149145', '2025-03-07', 'North west Water Jet',
     173.00, '14201', '55', 'Sc Traverse Holding Mechanism', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10151849', '2025-04-08', 'North west Water Jet',
     76.00, '14201', '55', 'Sc Traverse Holding Mechanism', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10151913', '2025-04-11', 'North west Water Jet',
     68.00, '14201', '55', 'Sc Traverse Holding Mechanism', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10152399', '2025-04-24', 'Ascotex',
     114.00, '14201', '54', 'Plying Modifcations', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3010851377', '2025-04-29', 'RS',
     29.04, '14201', '78', '3 way selector switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10153017', '2025-05-06', 'Kempston Controls',
     313.32, '14201', '78', '4x BALLUFF inductive sensor & Leads', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3010973254', '2025-05-06', 'RS',
     169.30, '14201', '78', '2x Lapp 12 core coiled flex', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3010973254', '2025-05-06', 'RS',
     69.18, '14201', '78', '2x Rittal 200x200 JB', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3011092181', '2025-05-13', 'RS',
     54.74, '14201', '78', 'PSU,mains plugs and plc cable', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3011110125', '2025-05-13', 'RS',
     85.48, '14201', '78', 'Cable market kit', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10153149', '2025-05-13', 'LC Automation',
     209.64, '14201', '78', 'Weidmuller analog card', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2025-05-20', 'North west Water Jet',
     70.00, '14201', '55', 'SC traverse parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10153688', '2025-05-27', 'MCE',
     135.00, '14201', '12', 'Twisting parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2025-06-09', 'RS',
     31.00, '14201', '78', '4x BALLUFF 3 core Leads', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10154191', '2025-06-11', 'Total Racking Solutions',
     179.94, '14201', '16', 'Leg Protectors', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3011799273', '2025-06-18', 'RS',
     139.70, '14201', '78', 'PC7 Sensor parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '0010154751', '2025-06-26', 'LC Automation',
     233.60, '14201', '54', 'Inverter', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155214', '2025-07-03', 'North west Water Jet',
     112.00, '14201', '55', 'Parts for SC traverse laser cut', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155284', '2025-07-07', 'Igus',
     21.36, '14201', '55', 'Parts for SC Traverse', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155340', '2025-07-07', 'PDS Vision',
     2810.00, '20101', '78', 'Creo Licesne', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155341', '2025-07-07', 'MG Cases',
     50.00, '91098', NULL, 'JPN Spindles Packing', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155422', '2025-07-10', 'Asctex',
     131.20, '14201', '78', 'Eyelets double flanged DF26', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155426', '2025-07-11', 'Ascotex',
     2362.00, '57301', '75', 'Pulleys P9 R&D', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2025-07-16', 'MCE',
     1444.00, '57301', '75', 'Head gear pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2025-07-24', 'North west Water Jet',
     280.00, '57301', '75', 'Head gear pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10155993', '2025-07-24', 'Cool Planet',
     977.51, '20105', '78', 'SAP Data modification', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3012622764', '2025-07-31', 'RS',
     58.15, '14201', '78', 'Label machine', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10156451', '2025-08-04', 'MCE',
     406.00, '14201', '78', 'as per Qref MCE5191', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10156553', '2025-08-11', 'Techna',
     1244.00, '14201', '78', 'Parts for Card Tubes W/H Creel R&D', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3013033761', '2025-08-26', 'RS',
     47.82, '14201', '6', 'PC7 Hinges', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10157604', '2025-09-01', 'North west Water Jet',
     73.34, '14201', '78', 'H26 11 end webs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3013133589', '2025-09-01', 'RS',
     95.00, '14201', '78', 'Digital manometer', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10158672', '2025-09-25', 'North west Water Jet',
     70.00, '14201', '78', '12 end webs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3014540151', '2025-11-10', 'RS',
     67.78, '14201', '7', '2x Rittal 200x150 JB', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3014563319', '2025-11-11', 'RS',
     123.17, '14201', '78', 'SC Test rig panel parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10160863', '2025-11-12', 'Tritec',
     340.00, '14201', '78', 'FF Batch level HMI support', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10160863', '2025-11-12', 'Tritec',
     275.00, '14201', '78', 'H26 Containment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3014689186', '2025-11-17', 'RS',
     169.54, '14201', '78', 'Cable Glands', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3014795028', '2025-11-21', 'RS',
     275.25, '14201', '8', 'Compressed air FRL', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3014996215', '2025-12-02', 'RS',
     85.78, '14201', '78', 'Cable rods', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3015010285', '2025-12-02', 'RS',
     37.40, '14201', '78', 'G Clamps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3015023750', '2025-12-03', 'RS',
     111.06, '14201', '78', 'H26 Encoder 9 pin plugs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3015474531', '2026-01-06', 'RS',
     34.46, '14201', '78', 'Araldite', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3015495239', '2026-01-07', 'RS',
     24.71, '14201', '78', '4x Cat6a patch leads', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2026-01-27', 'Amazon',
     21.99, '14201', '78', 'Monitor stand', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10164179', '2026-01-29', 'Redbay',
     660.00, '14201', '5', 'Floor plates FF', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3016027210', '2026-02-02', 'RS',
     56.65, '14201', '78', 'Brainbox Ethernet Switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10164297', '2026-02-04', 'LC Automation',
     269.33, '14201', '78', 'SICK SEC100 Camera & bracket', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3016210513', '2026-02-10', 'RS',
     64.14, '14201', '78', 'M12 to RJ45 patch lead', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10164917', '2026-02-16', 'North west Water Jet',
     220.61, '14201', '78', 'PC4 project evie parts (friction disc holders)', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10165013', '2026-02-19', 'PAR Group',
     41.70, '14201', '78', 'Parts flow calibration rig', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10165468', '2026-02-25', 'North west Water Jet',
     80.00, '14201', '78', 'PC4 Parts for diablos', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3016584952', '2026-02-27', 'RS',
     119.54, '14201', '78', 'LED Strip & plugs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10165621', '2026-03-03', 'Engineering Services',
     20.04, '14201', '53', 'Fixings PC4 Trial', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3016657460', '2026-03-03', 'RS',
     56.65, '14201', '78', 'Brainbox Ethernet Switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '3016883729', '2026-03-13', 'RS',
     51.00, '14201', '78', 'ATEX cable glands', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', '10167894', '2026-04-22', 'Applied Integration',
     6541.50, '13701', '8', 'AMR Repair', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, AccountCode, CostCentreCode, Notes, CreatedAt)
VALUES
    ('OPEX', NULL, '2026-04-24', 'RS',
     60.00, NULL, NULL, 'Ladder Tags', @Now);

-- Total cost rows from Other sheet: 177

-- ── COST REPORTS (project sheets) ────────────────────────────────────────

INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10136559', '2024-08-13', 'Shalon',
     4895.00, @ProjId1, '600563', 'Barriers and Gates', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-11-14', 'RS',
     47.00, @ProjId2, '600647', 'Screws', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10160926', '2025-11-14', 'NWWJ',
     188.00, @ProjId2, '600647', 'Extract Box', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10160925', '2025-11-14', 'NWWJ',
     120.00, @ProjId2, '600647', 'Plates', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-11-14', 'RS',
     500.00, @ProjId2, '600647', 'Valves', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10160288', '2025-11-14', 'Silvent',
     500.00, @ProjId2, '600647', 'Nozzels', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10160939', '2025-11-17', 'NWWJ',
     79.00, @ProjId2, '600647', 'Perspex parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10162517', '2025-12-16', 'MCE',
     2760.00, @ProjId2, '600647', 'Machined parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10137162', '2024-08-29', 'Compass',
     1416.00, @ProjId3, '91098', 'Belts Bearings drive parts, Compass', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10136088', '2024-08-05', 'Stellar',
     4535.00, @ProjId3, '91098', 'Conversion Parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10136089', '2024-08-05', 'MCE',
     1380.00, @ProjId3, '91098', 'Conversion Parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10138750', '2024-10-02', 'Stellar',
     6560.00, @ProjId3, '91098', 'Spindle Parts *Extra*', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10142687', '2024-12-02', 'Synergy',
     408.00, @ProjId3, '91098', 'Disconnection of H14', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2024-01-01', NULL,
     750.00, @ProjId3, '91098', 'Hyster', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2024-01-01', NULL,
     500.00, @ProjId3, '91098', 'Air modifications', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10136031', '2024-08-02', 'Link Lifting',
     3950.00, @ProjId4, '600562', 'FF Bushing Risk Reduction', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10139499', '2024-10-17', 'Canceld Visit',
     720.00, @ProjId4, '600562', 'FFLift Failure Canceled visit', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10135626', '2024-01-01', 'Enterprise',
     10720.00, @ProjId5, '600556', 'PC3 Creel Frames', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10135626', '2024-01-01', 'Enterprise',
     10720.00, @ProjId5, '600556', 'PC6 Creel Frames', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10136033', '2024-01-01', 'MCE',
     1520.00, @ProjId5, '600556', 'MCE Creel Removal', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10145960', '2024-01-01', 'Acotex',
     2220.00, @ProjId5, '600556', 'Pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10146502', '2024-01-01', 'MCE',
     786.00, @ProjId5, '600556', 'Black sheets', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10148495', '2024-01-01', 'Enterprise',
     2000.00, @ProjId5, '600556', 'Painting addtional', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10158943', '2025-10-02', 'COSAF',
     21855.00, @ProjId6, '600638', 'Kardex Ventilation', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2024-01-01', 'Mersery Scaffholding',
     890.00, @ProjId6, '600638', 'Scaffhold on-hire', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10163124', '2025-01-06', 'Merseyside Scaffholding',
     864.97, @ProjId6, '600638', 'Mersey Scaf Total Claims for P STAR', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-01-07', 'MCE',
     658.00, @ProjId7, '600576', 'Head Gear', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-01-07', 'North west water jet',
     286.00, @ProjId7, '600576', 'Head Gear', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-01-22', 'RS',
     84.44, @ProjId7, '600576', 'Head Gear', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2025-03-18', 'MCE',
     380.00, @ProjId7, '600576', 'Head Gear', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10150137', '2025-03-18', 'MCE',
     2450.00, @ProjId7, '600576', 'Platform', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10139149', '2024-10-07', 'Shalon',
     2071.00, @ProjId8, '600567', 'Trims Doors and Floors and walls painting.', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10142278', '2024-11-28', 'Shalon',
     3592.00, @ProjId8, '600567', 'Doors', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10148618', '2025-02-28', 'Synergy',
     1300.00, @ProjId8, '600567', 'Water heater and Electrical work', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10154714', '2024-01-01', 'MCE',
     2590.00, @ProjId9, '600620', 'PC3 Creel Extras', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10154715', '2024-01-01', 'MCE',
     2342.00, @ProjId10, '600619', 'Twisting run off drum', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10144918', '2025-01-08', 'MCE',
     2342.00, @ProjId11, '600581', 'Run off drum modifications', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10148487', '2025-02-25', 'MCE',
     1437.00, @ProjId11, '600581', 'Parts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10168069', '2026-04-30', 'Alliance fire',
     840.00, @ProjId12, '600668', 'Pump room modifications', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '4500027183', '2026-04-30', 'Applied integration',
     6500.00, @ProjId12, '600668', 'Removal Labour', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '4500027109', '2026-04-30', 'Charlie Thomas Electrical',
     4500.00, @ProjId12, '600668', 'CCTV Cell installation', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10134309', '2024-06-25', 'MCE',
     2342.00, @ProjId13, '600560', 'Plying run off drum as per quote MCE4934/JM', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10146652', '2025-02-06', 'MCE',
     1330.00, @ProjId13, '600560', 'Removal Labour', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2024-01-01', NULL,
     60000.00, @ProjId14, '600486', 'Capex Returned', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10111596', '2024-01-01', 'Stellar Eng',
     4535.00, @ProjId14, '600486', 'H24 Conversion Mech - Machining', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10111594', '2024-01-01', 'MCE',
     3978.00, @ProjId14, '600486', 'H24 Conversion Mech - Machining', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10112902', '2024-01-01', 'LC Automation',
     2309.64, @ProjId14, '600486', 'H24 Conversion Elec - PLC and HMI Equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10112906', '2024-01-01', 'Compass',
     950.00, @ProjId14, '600486', 'H24 Standard items', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10113168', '2024-01-01', 'MCE',
     2633.00, @ProjId14, '600486', 'H24 Creel Pulley Sticks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10113634', '2024-01-01', 'MCE',
     2848.00, @ProjId14, '600486', 'H24 Head Gear pulley sticks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10114731', '2024-01-01', 'LC Automation',
     39.64, @ProjId14, '600486', 'H24 Conversion Elec - Comms board', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10114831', '2024-01-01', 'Motion Drives + Controls',
     84200.00, @ProjId14, '600486', 'H26 High Tension creel', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10116977 (4500018801)', '2024-01-01', 'DENT Instruments',
     2860.00, @ProjId14, '600486', 'H24 New DEDs', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10117123', '2024-01-01', 'Ascotex',
     696.00, @ProjId14, '600486', 'H24 New DED Pulleys', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10118883', '2024-01-01', 'Compass',
     55.00, @ProjId14, '600486', 'Compass parts addtional items', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '101188987', '2024-01-01', 'MCE',
     1050.00, @ProjId14, '600486', 'DED Brackets', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '176596303', '2024-01-01', 'RS',
     159.42, @ProjId14, '600486', 'Allen Bradley 100S-C Series Contactor', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '176626583', '2024-01-01', 'RS',
     23.55, @ProjId14, '600486', 'Crimps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '176659373', '2024-01-01', 'RS',
     16.89, @ProjId14, '600486', 'Crimps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10119506', '2024-01-01', 'Synergy',
     1700.00, @ProjId14, '600486', 'DED replacement and materials', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', NULL, '2023-08-08', 'RS',
     120.00, @ProjId14, '600486', 'Lamps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '176791759', '2023-08-14', 'RS',
     80.84, @ProjId14, '600486', 'Lamp contact and light blocks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10120326', '2023-08-17', 'Compass',
     75.00, @ProjId14, '600486', '48T HTD Pulley', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10121030', '2023-09-01', 'Compass',
     1641.00, @ProjId14, '600486', 'Twist pulley set', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177079705', '2023-09-04', 'RS',
     29.43, @ProjId14, '600486', 'Terminal Blocks', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177127199', '2023-09-06', 'RS',
     15.10, @ProjId14, '600486', 'Terminal block jumper bar and end caps', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177155791', '2023-09-07', 'RS',
     25.22, @ProjId14, '600486', 'Cable Trunking', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177304487', '2023-09-18', 'RS',
     69.76, @ProjId14, '600486', 'Brainbox Ethernet Switch', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177338619', '2023-09-18', 'RS',
     37.35, @ProjId14, '600486', 'Siemens 3RH2 Series Contactor', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '177570147', '2023-10-03', 'RS',
     11.67, @ProjId14, '600486', 'Cable Tie mounts', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10122739', '2023-10-04', 'Ascotex',
     64.50, @ProjId14, '600486', 'Ceramics', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', 'Eng Month End Oct 23', '2023-11-02', 'MCE',
     248.00, @ProjId14, '600486', 'Plates', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', 'Eng Month End Oct 23', '2023-11-02', 'MCE',
     220.00, @ProjId14, '600486', 'Drive mods', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10125648', '2023-11-02', 'LC Automation',
     870.00, @ProjId14, '600486', 'FX3U-48MR/ES PLC', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', 'M/End', '2023-12-06', 'MCE',
     120.00, @ProjId14, '600486', 'Bracket Modification', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10128138', '2024-01-24', 'Turck Banner',
     2170.19, @ProjId14, '600486', 'Power monitoring equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10129412', '2024-02-19', 'Tritec Developments',
     31030.00, @ProjId14, '600486', 'Brake Voltage controller, design and integration', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10129595', '2024-02-21', 'Extract IT',
     2320.00, @ProjId14, '600486', 'Extraction Modifications', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10129602', '2024-02-22', 'LC Automation',
     2598.62, @ProjId14, '600486', 'PLC and HMI', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10130783', '2024-03-20', 'Arfon Rewinds',
     15564.00, @ProjId14, '600486', 'Split Drive mecahnical conversion', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10130827', '2024-03-21', 'Synergy',
     4000.00, @ProjId14, '600486', 'Cable and containment for H26 creel', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10130828', '2024-03-21', 'Synergy',
     3067.11, @ProjId14, '600486', 'H26 Creel intergation works', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10130879', '2024-03-25', 'Motion Drives + Controls',
     4103.10, @ProjId14, '600486', 'H26 Creel spares.', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010138808', '2024-10-04', 'Tritec Developments',
     894.00, @ProjId15, '600568', 'MAPS server upgrade Q04777', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010138807', '2024-10-04', 'Tritec Developments',
     9920.50, @ProjId15, '600568', 'Remote license 10 at 2500 points Q04776', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010140932', '2024-11-06', 'LC Automation',
     843.00, @ProjId15, '600568', 'FX5U promotion bundle for CR coating', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010142031', '2024-11-26', 'LC Automation',
     774.68, @ProjId15, '600568', 'Weidmuller PLC Equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010144584', '2025-01-07', 'IGUS',
     680.95, @ProjId15, '600568', 'Traverse equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '195417309', '2025-01-13', 'RS',
     208.12, @ProjId15, '600568', 'PC Equipment', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '195784762', '2025-02-03', 'RS',
     100.56, @ProjId15, '600568', 'Wifi adapter and ethernet cables', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '195853272', '2025-02-05', 'RS',
     29.71, @ProjId15, '600568', 'Wifi adapter', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '0010147754', '2025-02-19', 'Synergy',
     1669.00, @ProjId15, '600568', 'CR Coating sockets', @Now);
INSERT INTO costs.CostReports
    (CostType, RequisitionNumber, RequisitionDate, SupplierName,
     Amount, ProjectId, InternalAccountNumber, Notes, CreatedAt)
VALUES
    ('CAPEX', '10150053', '2025-03-14', 'Cornfeild',
     4970.00, @ProjId15, '600568', 'SC2 Winder connection', @Now);

-- Total cost rows from project sheets: 93
-- Grand total cost rows: 270
-- Total projects: 15