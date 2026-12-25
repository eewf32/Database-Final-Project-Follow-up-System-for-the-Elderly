-- ============================================================
-- 社区老年人健康随访管理系统 - 演示数据与功能验证脚本
-- 请在执行 schema.sql 之后运行本脚本
-- ============================================================

-- 1. 初始化医护人员
INSERT INTO dbo.MedicalStaff (FullName, Phone) VALUES
(N'林婉清', '13805712201'),
(N'陈志远', '13905713302'),
(N'周明慧', '13705714403'),
(N'赵建国', '13605715504');
GO

-- 2. 初始化老年人健康档案
INSERT INTO dbo.Elderly (FullName, Gender, BirthDate, Phone, Address, ChronicConditions) VALUES
(N'张桂兰', N'女', '1948-03-14', '13588011001', N'翠苑一区3幢2单元402室', N'原发性高血压、骨质疏松'),
(N'李德福', N'男', '1945-09-22', '13588011002', N'翠苑二区7幢1单元101室', N'2型糖尿病、冠心病'),
(N'王秀英', N'女', '1952-11-05', '13588011003', N'文新街道桂花城5幢3单元501室', N'原发性高血压'),
(N'刘国强', N'男', '1949-06-18', '13588011004', N'古荡新村12幢4单元203室', N'慢性阻塞性肺疾病、高血压'),
(N'陈玉珍', N'女', '1955-01-29', '13588011005', N'翠苑三区1幢2单元304室', N'2型糖尿病'),
(N'孙永安', N'男', '1943-07-09', '13588011006', N'文苑小区9幢1单元602室', N'冠心病、高脂血症、脑卒中恢复期');
GO

-- 3. 创建随访计划（默认 PlanStatus 为 '待随访'）
INSERT INTO dbo.FollowUpPlan (ElderlyID, StaffID, PlannedDate, PlannedMethod) VALUES
(1, 1, '2026-12-02', N'上门'),
(2, 2, '2026-12-05', N'到站'),
(3, 1, '2026-12-08', N'电话'),
(4, 3, '2026-12-10', N'上门'),
(1, 1, '2026-12-15', N'电话'),
(6, 4, '2026-12-18', N'上门'),
-- 以下为待办计划
(2, 2, '2026-12-21', N'上门'),
(3, 1, '2026-12-22', N'到站'),
(5, 3, '2026-12-23', N'电话'),
(4, 4, '2026-12-25', N'上门');
GO

-- 4. 登记已完成的随访记录（通过存储过程，触发器会自动将对应计划更新为 '已完成'）
EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 1, @ActualVisitTime = '2026-12-02 09:30:00', @ActualMethod = N'上门',
    @HealthStatus = N'精神状态良好，规律服用氨氯地平，偶有晨起轻微头晕。',
    @SystolicBP = 136, @DiastolicBP = 82, @Notes = N'叮嘱减少盐分摄入，两周后电话复访。';

EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 2, @ActualVisitTime = '2026-12-05 10:15:00', @ActualMethod = N'到站',
    @HealthStatus = N'空腹血糖控制尚可，近期无胸闷心悸，食欲正常。',
    @SystolicBP = 128, @DiastolicBP = 76, @Notes = N'已预约下月社区医院糖化血红蛋白复查。';

EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 3, @ActualVisitTime = '2026-12-08 14:20:00', @ActualMethod = N'电话',
    @HealthStatus = N'自述血压平稳，每日散步半小时，睡眠质量改善。',
    @SystolicBP = NULL, @DiastolicBP = NULL, @Notes = N'电话随访未现场测量血压，建议下次到站复测。';

EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 4, @ActualVisitTime = '2026-12-10 15:40:00', @ActualMethod = N'上门',
    @HealthStatus = N'冬季气温下降有轻微咳嗽，无明显气促，吸入剂使用规范。',
    @SystolicBP = 142, @DiastolicBP = 88, @Notes = N'收缩压偏高，提醒注意保暖并监测早晚血压。';

EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 5, @ActualVisitTime = '2026-12-15 11:00:00', @ActualMethod = N'电话',
    @HealthStatus = N'头晕症状已缓解，自测家用血压计数值平稳。',
    @SystolicBP = 130, @DiastolicBP = 80, @Notes = N'继续维持当前用药方案。';

EXEC dbo.sp_RegisterFollowUpRecord
    @PlanID = 6, @ActualVisitTime = '2026-12-18 09:50:00', @ActualMethod = N'上门',
    @HealthStatus = N'肢体康复训练坚持良好，语言清晰，家属照护到位。',
    @SystolicBP = 138, @DiastolicBP = 84, @Notes = N'指导家属冬季防跌倒注意事项。';
GO

-- ============================================================
-- 5. 正向功能验证查询
-- ============================================================
-- 5.1 按姓名或档案编号查询老人档案
SELECT * FROM dbo.Elderly WHERE FullName LIKE N'%张%' OR ElderlyID = 1;

-- 5.2 按状态/负责人员/日期查询待办随访计划
SELECT p.PlanID, e.FullName AS ElderlyName, s.FullName AS StaffName,
       p.PlannedDate, p.PlannedMethod, p.PlanStatus
FROM dbo.FollowUpPlan p
JOIN dbo.Elderly e ON p.ElderlyID = e.ElderlyID
JOIN dbo.MedicalStaff s ON p.StaffID = s.StaffID
WHERE p.PlanStatus = N'待随访'
ORDER BY p.PlannedDate ASC;

-- 5.3 查询老人(ElderlyID = 1)的历次随访历史（按实际随访时间倒序）
EXEC dbo.sp_GetFollowUpHistory @ElderlyID = 1;

-- 5.4 按日期范围查询随访历史（倒序）
EXEC dbo.sp_GetFollowUpHistory @StartDate = '2026-12-01', @EndDate = '2026-12-31';
GO

-- ============================================================
-- 6. 反向约束验证（使用 TRY...CATCH 演示异常拦截）
-- ============================================================
PRINT N'--- 开始反向约束验证 ---';

-- 6.1 重复登记同一计划（应触发 UNIQUE / 存储过程校验）
BEGIN TRY
    EXEC dbo.sp_RegisterFollowUpRecord
        @PlanID = 1, @ActualVisitTime = '2026-12-19 10:00:00', @ActualMethod = N'电话',
        @HealthStatus = N'重复测试', @SystolicBP = 120, @DiastolicBP = 80;
END TRY
BEGIN CATCH
    PRINT N'[通过] 成功拦截重复登记: ' + ERROR_MESSAGE();
END CATCH;

-- 6.2 尝试修改已完成计划的日期（应触发触发器拦截）
BEGIN TRY
    UPDATE dbo.FollowUpPlan SET PlannedDate = '2026-12-30' WHERE PlanID = 1;
END TRY
BEGIN CATCH
    PRINT N'[通过] 成功拦截修改已完成计划: ' + ERROR_MESSAGE();
END CATCH;

-- 6.3 尝试插入非法随访方式（应触发 CHECK 约束）
BEGIN TRY
    INSERT INTO dbo.FollowUpPlan (ElderlyID, StaffID, PlannedDate, PlannedMethod)
    VALUES (1, 1, '2026-12-28', N'微信');
END TRY
BEGIN CATCH
    PRINT N'[通过] 成功拦截非法随访方式: ' + ERROR_MESSAGE();
END CATCH;

-- 6.4 尝试插入非法血压（收缩压 <= 舒张压）
BEGIN TRY
    INSERT INTO dbo.FollowUpRecord (PlanID, ActualVisitTime, ActualMethod, HealthStatus, SystolicBP, DiastolicBP)
    VALUES (7, '2026-12-21 10:00:00', N'上门', N'血压逻辑错误测试', 80, 120);
END TRY
BEGIN CATCH
    PRINT N'[通过] 成功拦截非法血压值: ' + ERROR_MESSAGE();
END CATCH;
GO
