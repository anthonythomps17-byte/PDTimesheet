-- ============================================================
-- Remove the cost lines the 8 Sept 2026 SAP import brought in a second time.
--
-- Lines imported before September (22 and 24 July) were saved without the [req:] tag, so
-- the September import didn't recognise them and added them again: 85 lines, £436,370.53,
-- on Project Star, Xylene Tank Replacement (600659) and HTS FF #12. The import now checks
-- line by line (CostImportRules.cs), so it won't happen again.
--
-- Each pair is (duplicate from 8 Sept, original kept). A duplicate is only removed if the
-- original is still there with the same PO, amount, project and text (not supplier:
-- SAP renamed Clancy Consulting Ltd to Clancy Consulting Engineers Ltd in between). Removed rows
-- are copied to costs.CostReports_Removed_20261105 first, so they can be put back.
-- Safe to run more than once.
-- ============================================================
SET NOCOUNT ON;

IF OBJECT_ID('costs.CostReports_Removed_20261105') IS NULL
BEGIN
    -- UNION ALL so the copy doesn't take the IDENTITY on CostReportId
    SELECT TOP 0 * INTO costs.CostReports_Removed_20261105 FROM costs.CostReports
    UNION ALL SELECT TOP 0 * FROM costs.CostReports;
    ALTER TABLE costs.CostReports_Removed_20261105 ADD KeptCostReportId int NULL;
END
GO

DECLARE @pairs TABLE (DupId int PRIMARY KEY, KeepId int NOT NULL);
INSERT @pairs (DupId, KeepId) VALUES
    (3782,1063), (3783,1064), (3784,1065), (3785,1066), (3786,1067), (3787,1068), (3788,1071), (3789,1073), (3790,1074), (3791,1075), (3792,1076), (3793,1077), (3794,1078), (3795,1079), (3796,1080), (3797,1081), (3798,1082), (3799,1084), (3800,1088), (3801,1089), (3802,1090), (3803,1093), (3804,1096), (3805,1097), (3806,1098), (3807,1099), (3808,1100), (3809,1103), (3810,1104), (3811,1105), (3812,1106), (3813,1108), (3814,1110), (3815,1111), (3816,1112), (3817,1113), (3818,1114), (3819,1115), (3820,1117), (3821,1118), (3822,1122), (3823,1123), (3824,1124), (3825,1125), (3826,1126), (3827,1127), (3828,1128), (3829,1131), (3831,1132), (3832,1133), (3834,3327), (3837,1138), (3840,3334), (3841,3335), (3842,1139), (3843,1140), (3844,1142), (3845,3336), (3847,1144), (3848,1145), (3849,1147), (3850,1149), (3851,1150), (3852,1151), (3853,1152), (3854,3342), (3855,3343), (3857,3385), (3859,3386), (3860,1153), (3861,1154), (3862,1156), (3863,3387), (3864,3388), (3869,1157), (3870,3353), (3871,3389), (3872,3354), (3873,3355), (3874,3357), (3876,3391), (3880,3392), (3881,3393), (3882,3362), (3884,3395);

DECLARE @remove TABLE (DupId int PRIMARY KEY, KeepId int NOT NULL);
INSERT @remove
SELECT p.DupId, p.KeepId
FROM @pairs p
JOIN costs.CostReports d ON d.CostReportId = p.DupId
JOIN costs.CostReports k ON k.CostReportId = p.KeepId
WHERE d.RequisitionNumber = k.RequisitionNumber
  AND d.Amount = k.Amount
  AND ISNULL(d.ProjectId, 0) = ISNULL(k.ProjectId, 0)
  AND d.Notes LIKE '%[[]req:%'
  AND CONVERT(varchar(16), d.CreatedAt, 120) = '2026-09-08 12:11'
  AND LEFT(d.Notes, CHARINDEX(' [', d.Notes + ' [') - 1) = LEFT(ISNULL(k.Notes, ''), CHARINDEX(' [', ISNULL(k.Notes, '') + ' [') - 1);

BEGIN TRAN;
    INSERT costs.CostReports_Removed_20261105
    SELECT d.*, r.KeepId FROM costs.CostReports d JOIN @remove r ON r.DupId = d.CostReportId
    WHERE NOT EXISTS (SELECT 1 FROM costs.CostReports_Removed_20261105 x WHERE x.CostReportId = d.CostReportId);

    DELETE d FROM costs.CostReports d JOIN @remove r ON r.DupId = d.CostReportId;
COMMIT;

SELECT (SELECT COUNT(*) FROM @pairs) AS Pairs,
       (SELECT COUNT(*) FROM @remove) AS Removed,
       (SELECT ISNULL(SUM(Amount), 0) FROM costs.CostReports_Removed_20261105) AS RemovedTotal;
GO
