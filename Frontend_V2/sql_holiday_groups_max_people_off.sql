
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'admin')
BEGIN
    EXEC('CREATE SCHEMA admin');
END;
GO

IF OBJECT_ID('admin.HolidayGroups', 'U') IS NULL
BEGIN
    CREATE TABLE admin.HolidayGroups
    (
        HolidayGroupId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_HolidayGroups PRIMARY KEY,
        GroupName NVARCHAR(100) NOT NULL,
        MaxPeopleOff INT NOT NULL CONSTRAINT DF_HolidayGroups_MaxPeopleOff DEFAULT (1),
        IsActive BIT NOT NULL CONSTRAINT DF_HolidayGroups_IsActive DEFAULT (1),
        CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_HolidayGroups_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt DATETIME2(0) NULL
    );
END;
GO

IF NOT EXISTS
(
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_HolidayGroups_GroupName'
      AND object_id = OBJECT_ID('admin.HolidayGroups')
)
BEGIN
    CREATE UNIQUE INDEX UX_HolidayGroups_GroupName
    ON admin.HolidayGroups(GroupName);
END;
GO

IF OBJECT_ID('admin.UserHolidayGroups', 'U') IS NULL
BEGIN
    CREATE TABLE admin.UserHolidayGroups
    (
        UserHolidayGroupId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserHolidayGroups PRIMARY KEY,
        UserId INT NOT NULL,
        HolidayGroupId INT NOT NULL,
        IsActive BIT NOT NULL CONSTRAINT DF_UserHolidayGroups_IsActive DEFAULT (1),
        CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_UserHolidayGroups_CreatedAt DEFAULT (SYSUTCDATETIME()),
        UpdatedAt DATETIME2(0) NULL,
        CONSTRAINT FK_UserHolidayGroups_Users FOREIGN KEY (UserId) REFERENCES security.Users(UserId),
        CONSTRAINT FK_UserHolidayGroups_HolidayGroups FOREIGN KEY (HolidayGroupId) REFERENCES admin.HolidayGroups(HolidayGroupId)
    );
END;
GO

IF NOT EXISTS
(
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_UserHolidayGroups_OneActiveGroupPerUser'
      AND object_id = OBJECT_ID('admin.UserHolidayGroups')
)
BEGIN
    CREATE UNIQUE INDEX UX_UserHolidayGroups_OneActiveGroupPerUser
    ON admin.UserHolidayGroups(UserId)
    WHERE IsActive = 1;
END;
GO

IF NOT EXISTS (SELECT 1 FROM admin.HolidayGroups WHERE GroupName = 'Process Development')
    INSERT INTO admin.HolidayGroups (GroupName, MaxPeopleOff, IsActive) VALUES ('Process Development', 1, 1);

IF NOT EXISTS (SELECT 1 FROM admin.HolidayGroups WHERE GroupName = 'Engineering')
    INSERT INTO admin.HolidayGroups (GroupName, MaxPeopleOff, IsActive) VALUES ('Engineering', 1, 1);

IF NOT EXISTS (SELECT 1 FROM admin.HolidayGroups WHERE GroupName = 'Managers')
    INSERT INTO admin.HolidayGroups (GroupName, MaxPeopleOff, IsActive) VALUES ('Managers', 1, 1);
GO

DECLARE @DefaultHolidayGroupId INT =
(
    SELECT TOP (1) HolidayGroupId
    FROM admin.HolidayGroups
    WHERE GroupName = 'Process Development'
);

INSERT INTO admin.UserHolidayGroups (UserId, HolidayGroupId, IsActive)
SELECT u.UserId, @DefaultHolidayGroupId, 1
FROM security.Users u
WHERE u.IsActive = 1
  AND NOT EXISTS
  (
      SELECT 1
      FROM admin.UserHolidayGroups uhg
      WHERE uhg.UserId = u.UserId
        AND uhg.IsActive = 1
  );
GO

CREATE OR ALTER TRIGGER holidays.TR_HolidayRequests_EnforceGroupMaxPeopleOff
ON holidays.HolidayRequests
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    ;WITH ChangedBooked AS
    (
        SELECT
            i.HolidayRequestId,
            i.UserId,
            CAST(i.StartDate AS DATE) AS StartDate,
            CAST(i.EndDate AS DATE) AS EndDate
        FROM inserted i
        WHERE i.Status = N'Booked'
    ),
    RequestDates AS
    (
        SELECT
            cb.HolidayRequestId,
            cb.UserId,
            cb.StartDate AS OffDate,
            cb.EndDate
        FROM ChangedBooked cb

        UNION ALL

        SELECT
            rd.HolidayRequestId,
            rd.UserId,
            DATEADD(DAY, 1, rd.OffDate),
            rd.EndDate
        FROM RequestDates rd
        WHERE rd.OffDate < rd.EndDate
    ),
    WorkingRequestDates AS
    (
        SELECT
            rd.HolidayRequestId,
            rd.UserId,
            rd.OffDate
        FROM RequestDates rd
        WHERE ((DATEDIFF(DAY, CONVERT(DATE, '19000101'), rd.OffDate) % 7) NOT IN (5, 6))
          AND NOT EXISTS
          (
              SELECT 1
              FROM holidays.BankHolidays bh
              WHERE CAST(bh.HolidayDate AS DATE) = rd.OffDate
          )
    ),
    UserGroups AS
    (
        SELECT
            uhg.UserId,
            hg.HolidayGroupId,
            hg.GroupName,
            hg.MaxPeopleOff
        FROM admin.UserHolidayGroups uhg
        INNER JOIN admin.HolidayGroups hg
            ON hg.HolidayGroupId = uhg.HolidayGroupId
        WHERE uhg.IsActive = 1
          AND hg.IsActive = 1
    ),
    DatesToCheck AS
    (
        SELECT DISTINCT
            wrd.OffDate,
            ug.HolidayGroupId,
            ug.GroupName,
            ug.MaxPeopleOff
        FROM WorkingRequestDates wrd
        INNER JOIN UserGroups ug
            ON ug.UserId = wrd.UserId
    ),
    ExistingOff AS
    (
        SELECT
            dtc.OffDate,
            dtc.HolidayGroupId,
            dtc.GroupName,
            dtc.MaxPeopleOff,
            hr.UserId
        FROM DatesToCheck dtc
        INNER JOIN admin.UserHolidayGroups uhg
            ON uhg.HolidayGroupId = dtc.HolidayGroupId
           AND uhg.IsActive = 1
        INNER JOIN holidays.HolidayRequests hr
            ON hr.UserId = uhg.UserId
           AND hr.Status = N'Booked'
           AND CAST(hr.StartDate AS DATE) <= dtc.OffDate
           AND CAST(hr.EndDate AS DATE) >= dtc.OffDate
    ),
    Breaches AS
    (
        SELECT
            OffDate,
            GroupName,
            MaxPeopleOff,
            COUNT(DISTINCT UserId) AS PeopleOffCount
        FROM ExistingOff
        GROUP BY OffDate, GroupName, MaxPeopleOff
        HAVING COUNT(DISTINCT UserId) > MaxPeopleOff
    )
    IF EXISTS (SELECT 1 FROM Breaches)
    BEGIN
        DECLARE @Message NVARCHAR(4000);

        SELECT TOP (1)
            @Message =
                CONCAT(
                    'Holiday booking blocked. Group "',
                    GroupName,
                    '" has ',
                    PeopleOffCount,
                    ' people off on ',
                    CONVERT(NVARCHAR(10), OffDate, 103),
                    ', but the limit is ',
                    MaxPeopleOff,
                    '.'
                )
        FROM Breaches
        ORDER BY OffDate;

        THROW 51001, @Message, 1;
    END
END;
GO

SELECT
    'Holiday group setup complete' AS ResultMessage,
    COUNT(*) AS GroupCount
FROM admin.HolidayGroups;
GO
