
IF OBJECT_ID(N'dbo.sp_RegisterFollowUpRecord', N'P') IS NOT NULL DROP PROCEDURE dbo.sp_RegisterFollowUpRecord;
IF OBJECT_ID(N'dbo.sp_GetFollowUpHistory', N'P') IS NOT NULL DROP PROCEDURE dbo.sp_GetFollowUpHistory;
IF OBJECT_ID(N'dbo.vw_FollowUpHistory', N'V') IS NOT NULL DROP VIEW dbo.vw_FollowUpHistory;
IF OBJECT_ID(N'dbo.FollowUpRecord', N'U') IS NOT NULL DROP TABLE dbo.FollowUpRecord;
IF OBJECT_ID(N'dbo.FollowUpPlan', N'U') IS NOT NULL DROP TABLE dbo.FollowUpPlan;
IF OBJECT_ID(N'dbo.MedicalStaff', N'U') IS NOT NULL DROP TABLE dbo.MedicalStaff;
IF OBJECT_ID(N'dbo.Elderly', N'U') IS NOT NULL DROP TABLE dbo.Elderly;
GO

-- 1. 老年人
CREATE TABLE dbo.Elderly (
    ElderlyID INT IDENTITY(1, 1) PRIMARY KEY,
    FullName NVARCHAR(30) NOT NULL,
    Gender NCHAR(1) NOT NULL,
    BirthDate DATE NOT NULL,
    Phone VARCHAR(20) NULL,
    Address NVARCHAR(200) NULL,
    ChronicConditions NVARCHAR(500) NULL,

    CONSTRAINT CK_Elderly_Gender CHECK (Gender IN (N'男', N'女'))
);
GO

-- 2. 医护
CREATE TABLE dbo.MedicalStaff (
    StaffID INT IDENTITY(1, 1) PRIMARY KEY,
    FullName NVARCHAR(30) NOT NULL,
    Phone VARCHAR(20) NULL
);
GO

-- 3. 随访
CREATE TABLE dbo.FollowUpPlan (
    PlanID INT IDENTITY(1, 1) PRIMARY KEY,
    ElderlyID INT NOT NULL,
    StaffID INT NOT NULL,
    PlannedDate DATE NOT NULL,
    PlannedMethod NVARCHAR(10) NOT NULL,
    PlanStatus NVARCHAR(10) NOT NULL CONSTRAINT DF_FollowUpPlan_Status DEFAULT N'待随访',

    CONSTRAINT FK_FollowUpPlan_Elderly FOREIGN KEY (ElderlyID) REFERENCES dbo.Elderly(ElderlyID),
    CONSTRAINT FK_FollowUpPlan_Staff FOREIGN KEY (StaffID) REFERENCES dbo.MedicalStaff(StaffID),
    CONSTRAINT CK_FollowUpPlan_Method CHECK (PlannedMethod IN (N'电话', N'上门', N'到站')),
    CONSTRAINT CK_FollowUpPlan_Status CHECK (PlanStatus IN (N'待随访', N'已完成'))
);
GO

-- 4. 实际随访
CREATE TABLE dbo.FollowUpRecord (
    RecordID INT IDENTITY(1, 1) PRIMARY KEY,
    PlanID INT NOT NULL CONSTRAINT UQ_FollowUpRecord_PlanID UNIQUE,
    ActualVisitTime DATETIME2(0) NOT NULL,
    ActualMethod NVARCHAR(10) NOT NULL,
    HealthStatus NVARCHAR(500) NOT NULL,
    SystolicBP SMALLINT NULL,
    DiastolicBP SMALLINT NULL,
    Notes NVARCHAR(500) NULL,

    CONSTRAINT FK_FollowUpRecord_Plan FOREIGN KEY (PlanID) REFERENCES dbo.FollowUpPlan(PlanID),
    CONSTRAINT CK_FollowUpRecord_Method CHECK (ActualMethod IN (N'电话', N'上门', N'到站')),
    CONSTRAINT CK_FollowUpRecord_SystolicBP CHECK (SystolicBP > 0),
    CONSTRAINT CK_FollowUpRecord_DiastolicBP CHECK (DiastolicBP > 0),
    CONSTRAINT CK_FollowUpRecord_BPRange CHECK (
        SystolicBP IS NULL OR DiastolicBP IS NULL OR SystolicBP > DiastolicBP
    )
);
GO


CREATE INDEX IX_Elderly_FullName ON dbo.Elderly(FullName);
CREATE INDEX IX_FollowUpPlan_StatusDateStaff ON dbo.FollowUpPlan(PlanStatus, PlannedDate, StaffID);
CREATE INDEX IX_FollowUpPlan_ElderlyID ON dbo.FollowUpPlan(ElderlyID);
CREATE INDEX IX_FollowUpRecord_ActualVisitTime ON dbo.FollowUpRecord(ActualVisitTime DESC);
GO

-- ============================================================
-- 触发器 1：新增随访记录后自动将对应计划状态更新为“已完成”
-- ============================================================
CREATE TRIGGER dbo.trg_FollowUpRecord_AfterInsert
ON dbo.FollowUpRecord
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE p
    SET p.PlanStatus = N'已完成'
    FROM dbo.FollowUpPlan p
    INNER JOIN inserted i ON p.PlanID = i.PlanID
    WHERE p.PlanStatus <> N'已完成';
END;
GO


CREATE TRIGGER dbo.trg_FollowUpPlan_PreventModifyCompleted
ON dbo.FollowUpPlan
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM deleted d
        INNER JOIN inserted i ON d.PlanID = i.PlanID
        WHERE d.PlanStatus = N'已完成'
          AND (
              d.ElderlyID <> i.ElderlyID
              OR d.StaffID <> i.StaffID
              OR d.PlannedDate <> i.PlannedDate
              OR d.PlannedMethod <> i.PlannedMethod
              OR i.PlanStatus <> N'已完成'
          )
    )
    BEGIN
        RAISERROR(N'已完成的随访计划不允许修改安排或回退状态。', 16, 1);
        ROLLBACK TRANSACTION;
        RETURN;
    END;
END;
GO


CREATE VIEW dbo.vw_FollowUpHistory
AS
SELECT
    r.RecordID,
    r.PlanID,
    p.ElderlyID,
    e.FullName AS ElderlyName,
    e.Gender AS ElderlyGender,
    e.BirthDate AS ElderlyBirthDate,
    e.Phone AS ElderlyPhone,
    e.ChronicConditions,
    p.StaffID,
    s.FullName AS StaffName,
    s.Phone AS StaffPhone,
    p.PlannedDate,
    p.PlannedMethod,
    p.PlanStatus,
    r.ActualVisitTime,
    r.ActualMethod,
    r.HealthStatus,
    r.SystolicBP,
    r.DiastolicBP,
    r.Notes
FROM dbo.FollowUpRecord r
INNER JOIN dbo.FollowUpPlan p ON r.PlanID = p.PlanID
INNER JOIN dbo.Elderly e ON p.ElderlyID = e.ElderlyID
INNER JOIN dbo.MedicalStaff s ON p.StaffID = s.StaffID;
GO


CREATE PROCEDURE dbo.sp_RegisterFollowUpRecord
    @PlanID INT,
    @ActualVisitTime DATETIME2(0),
    @ActualMethod NVARCHAR(10),
    @HealthStatus NVARCHAR(500),
    @SystolicBP SMALLINT = NULL,
    @DiastolicBP SMALLINT = NULL,
    @Notes NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    IF NOT EXISTS (SELECT 1 FROM dbo.FollowUpPlan WHERE PlanID = @PlanID)
    BEGIN
        ROLLBACK TRANSACTION;
        RAISERROR(N'指定的随访计划不存在。', 16, 1);
        RETURN;
    END;

    IF EXISTS (SELECT 1 FROM dbo.FollowUpPlan WHERE PlanID = @PlanID AND PlanStatus = N'已完成')
    BEGIN
        ROLLBACK TRANSACTION;
        RAISERROR(N'该随访计划已完成，不能重复登记记录。', 16, 1);
        RETURN;
    END;

    INSERT INTO dbo.FollowUpRecord (
        PlanID, ActualVisitTime, ActualMethod, HealthStatus, SystolicBP, DiastolicBP, Notes
    )
    VALUES (
        @PlanID, @ActualVisitTime, @ActualMethod, @HealthStatus, @SystolicBP, @DiastolicBP, @Notes
    );

    DECLARE @NewRecordID INT = SCOPE_IDENTITY();

    
    COMMIT TRANSACTION;

    SELECT @NewRecordID AS RecordID;
END;
GO


CREATE PROCEDURE dbo.sp_GetFollowUpHistory
    @ElderlyID INT = NULL,
    @StartDate DATE = NULL,
    @EndDate DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT *
    FROM dbo.vw_FollowUpHistory
    WHERE (@ElderlyID IS NULL OR ElderlyID = @ElderlyID)
      AND (@StartDate IS NULL OR CAST(ActualVisitTime AS DATE) >= @StartDate)
      AND (@EndDate IS NULL OR CAST(ActualVisitTime AS DATE) <= @EndDate)
    ORDER BY ActualVisitTime DESC;
END;
GO
