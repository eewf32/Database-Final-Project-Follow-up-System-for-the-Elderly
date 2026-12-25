一、项目整体构思
    系统面向社区卫生服务机构 解决老年人慢病随访中不好排版 数据不方便整理的问题
    业务逻辑如下
    1. 基础建档：录入老年人基本信息与慢病史、维护社区医护团队
    2. 制定计划：为老人分配负责医护、计划日期与随访方式，生成“待随访”任务
    3. 执行与登记：随访完成前可调整排期；实际随访后登记健康评估与血压数据，系统自动将对应计划置为“已完成”并锁定不可篡改。
    4. 追溯与统计：按老人维度形成历次随访时间轴，并在工作台实时统计待办数、完成数及随访方式分布。
二、功能目标
    1. 基础档案数字化管理：支持社区老年人健康档案≠≠（姓名、性别、出生日期、联系方式、住址、慢病史）的录入、编辑及按姓名/档案编号快速检索；支持医护人员名录维护，并实时统计每位医护名下的待办与已完成随访量。
    2. 随访计划灵活排期与筛选：支持为已建档老人指定负责医护、计划日期和随访方式（上门/电话/到站）；支持按计划状态、负责医护、计划日期区间组合筛选；随访完成前允许灵活调整排期、负责医护或方式。
    3. 随访结果闭环登记与状态联动：随访完成后，医护人员登记实际随访时间、方式、血压（支持电话随访时留空）、健康状况评估与备注；系统自动将对应计划状态从“待随访”流转为“已完成”，无需人工二次修改状态。
    4. 严格的数据完整性与防篡改：从底层杜绝同一随访计划被重复登记、杜绝已完成的随访计划被修改安排或回退状态、杜绝非法随访方式及逻辑错误的血压值（如收缩压小于等于舒张压）入库。
    5. 多维度随访历史追溯：支持按老人、日期区间、健康状况/备注关键词倒序检索历次随访记录；点击任意老人可展开个人详情抽屉，以时间轴形式查看其历次随访演变与血压异常标记。
    6. 工作台态势总览与基础安全：登录后在首页直观展示在管老人数、待随访数、已完成数、医护人数、待办快捷入口与随访方式占比；所有业务接口受登录会话保护，防止未授权访问。

三、实现方案
    技术栈：Microsoft SQL Server、Node.js、Express、mssql、原生 HTML5 / CSS3 / Vanilla JS

*数据库实现方案
    共四张表格 表格记录 老年人 医生 随访记录 以及实际随访等级 内容和结构如下
    dbo.Elderly
        ElderlyID *
        FullName
        Gender
        BirthDate
        Phone
        Address
        ChronicConditions

    dbo.MedicalStaff
        StaffID *
        FullName
        Phone

    dbo.FollowUpPlan
        PlanID *
        ElderlyID
        StaffID
        PlannedDate
        PlannedMethod
        PlanStatus
    dbo.FollowUpRecord
        RecordID *  自增主键列 插入完成后给后端调用
        PlanID
        ActualVisitTime
        ActualMethod
        HealthStatus
        SystolicBP
        DiastolicBP
        Notes
    
    标星号四个主键确定完整性 

    PlanID INT NOT NULL CONSTRAINT UQ_FollowUpRecord_PlanID UNIQUE, 从存储层面确认计划唯一性

    PlanStatus NVARCHAR(10) NOT NULL CONSTRAINT DF_FollowUpPlan_Status DEFAULT N'待随访', 确保默认值为待随访 减少bug风险

    check约束 如SystolicBP IS NULL OR DiastolicBP IS NULL OR SystolicBP > DiastolicBP 防止出现收缩压小于舒张压的错误情况等 确保数据合理规范

    四个索引 
        IX_Elderly_FullName 检索Elderly(FullName) 按老人姓名检索

        IX_FollowUpPlan_StatusDateStaff 检索FollowUpPlan(PlanStatus, PlannedDate, StaffID) 既覆盖工作台“查待随访并按计划日期升序”，也覆盖计划页按状态 + 日期区间 + 负责医护的组合筛选

        IX_FollowUpPlan_ElderlyID 检索FollowUpPlan(ElderlyID) 老人列表页统计每位老人的待办计划数、按老人查计划
    
         IX_FollowUpRecord_ActualVisitTime 检索FollowUpRecord(ActualVisitTime DESC) 搜索实际随访时间
    两个触发器 确保程序安全运行 
        1.trg_FollowUpRecord_AfterInsert 在实际随访记录插入后触发 部分代码如下
            BEGIN
            SET NOCOUNT ON;

            UPDATE p
            SET p.PlanStatus = N'已完成'--计划状态更新
            FROM dbo.FollowUpPlan p
            INNER JOIN inserted i ON p.PlanID = i.PlanID
            WHERE p.PlanStatus <> N'已完成';
            END;
        使用刚插入的planid去计划表里寻找planID 把他的状态改为已完成 

        2.trg_FollowUpPlan_PreventModifyCompleted 随访记录更新后触发 部分代码如下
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
                    RAISERROR(N'已完成的随访计划不允许修改安排或回退状态。  ', 16, 1);
                     ROLLBACK TRANSACTION;
                    RETURN;
                END;
            END;
        作用于随访计划表 在更新之后触发 注意WHERE d.PlanStatus = N'已完成' 只拦截修改前就已经是已完成的数据 通过对比基础数据有没有变化来是否判定违规 如违规则前端返回'已完成的随访计划不允许修改安排或回退状态。' 而后触发rollback回滚 把这次违规update撤销
    视图与存储封装
        1.视图
            建立vw_FollowUpHistory 展示所有基础数据
                通过三个inner函数
                        FROM dbo.FollowUpRecord r
                        INNER JOIN dbo.FollowUpPlan p ON r.PlanID = p.PlanID
                        INNER JOIN dbo.Elderly e ON p.ElderlyID = e.ElderlyID
                        INNER JOIN dbo.MedicalStaff s ON p.StaffID = s.StaffID;
                建立整个表格的联系
        2.存储过程函数 dbo.sp_RegisterFollowUpRecord
            定义参数@PlanID @ActualVisitTime @ActualMethod @HealthStatus @SystolicBP @DiastolicBP @Notes
            函数中检查计划存不存在 如不存在 回滚 提示计划不存在
            函数中检查随访记录是否完成 如重复登记 回滚 提示不可重复登记 
            最后没问题则inser到随访记录表格中 通过SELECT @NewRecordID AS RecordID 返还给后端
        3.查询随访历史函数dbo.sp_GetFollowUpHistor
            可灵活查询 如下
                查全部
                    EXEC dbo.sp_GetFollowUpHistory;
                查1号
                    EXEC dbo.sp_GetFollowUpHistory @ElderlyID = 1;
                查12月
                    EXEC dbo.sp_GetFollowUpHistory @StartDate = '2026-12-01', @EndDate = '2026-12-31';
                查1号老人12月
                    EXEC dbo.sp_GetFollowUpHistory @ElderlyID = 1, @StartDate = '2026-12-01', @EndDate = '2026-12-15';
            具体部分函数实现
                BEGIN
                SET NOCOUNT ON;

                SELECT *
                FROM dbo.vw_FollowUpHistory
                WHERE (@ElderlyID IS NULL OR ElderlyID = @ElderlyID)
                 AND (@StartDate IS NULL OR CAST(ActualVisitTime AS DATE) >= @StartDate)
                 AND (@EndDate IS NULL OR CAST(ActualVisitTime AS DATE) <= @EndDate)
                ORDER BY ActualVisitTime DESC;
END;

后端实现方案 采用轻量级Express服务 分为路由鉴权和数据访问层
    1.数据访问层 所有查询均使用.input()防止SQL注入。新增档案 计划使用OUTPUT INSERTED.* 单次数据库往返即可返回最新数据。登记随访记录直接调用后端.execute('dbo.     sp_RegisterFollowUpRecord')函数 不需要node.js手写
    2.鉴权、路由和错误处理 
    轻量化的登录认证 密码存储在env文件中 密码校验部分见crypto.timingSafeEqual有效防止时序攻击 
    3.核心 REST API：
        认证：GET /api/auth/me、POST /api/auth/login、POST /api/auth/logout
        状态与统计：GET /api/health、GET /api/stats
        医护管理：GET/POST /api/staff
        老人档案：GET/POST /api/elderly、PUT /api/elderly/:id、GET /api/elderly/:id/history
        随访计划：GET/POST /api/plans、PUT /api/plans/:id
        随访记录：GET/POST /api/records

四、前端表现层实现方案 位于 app/public/
    五大业务视图
        工作台：展示概览
        老年人档案：直观展示数据
        随访计划：支持多条件组合筛查
        随访历史：支持区间 关键词搜索 血压异常高亮
        医护人员：有清晰的医护档案卡
    ui设计和网页细节
        采用 Apple HIG 风格两层材质设计 参考https://github.com/dickwu/apple-design-skill.git 对网页美观度进行优化
        所有渲染经过esc（）转译防止xss

五、服务器端部署
    具体操作：
    1.将打包文件SQL-VPS-Deploy.zip上传到服务器中并解压
    2.而后以管理员身份在powershell中运行
     .\deploy-winvps.ps1 -SaPassword "YourStrong@Passw0rd" -AppPort 3000 
    此次试验网站由于域名需要审核直接用的是ip+端口
六、ai使用情况
    AI模型为Gemini Neon
    数据库结构设计和核心代码编写手工完成 而后由ai审核纠错
    网页前后端在ai辅助下完成 使用skill https://github.com/dickwu/apple-design-skill.git https://github.com/full-stack-skills/nodejs-skills

