const sql = require('mssql');

let poolPromise = null;

function getConfig() {
  return {
    server: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '1433', 10),
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'ElderlyFollowUpDB',
    options: {
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
      enableArithAbort: true
    },
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000
    }
  };
}

async function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(getConfig()).catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

function formatDateOnly(val) {
  if (!val) return null;
  if (typeof val === 'string') return val.slice(0, 10);
  const d = new Date(val);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateTime(val) {
  if (!val) return null;
  if (typeof val === 'string') return val.replace('T', ' ').slice(0, 19);
  const d = new Date(val);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

module.exports = {
  mode: 'sqlserver',

  async healthCheck() {
    const pool = await getPool();
    await pool.request().query('SELECT 1 AS ok');
    return {
      mode: 'sqlserver',
      host: process.env.DB_HOST || '127.0.0.1',
      database: process.env.DB_NAME || 'ElderlyFollowUpDB'
    };
  },

  async getStats() {
    const pool = await getPool();
    const res = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.Elderly) AS elderlyCount,
        (SELECT COUNT(*) FROM dbo.MedicalStaff) AS staffCount,
        (SELECT COUNT(*) FROM dbo.FollowUpPlan WHERE PlanStatus = N'待随访') AS pendingPlanCount,
        (SELECT COUNT(*) FROM dbo.FollowUpPlan WHERE PlanStatus = N'已完成') AS completedPlanCount,
        (SELECT COUNT(*) FROM dbo.FollowUpRecord) AS recordCount
    `);
    const methodRes = await pool.request().query(`
      SELECT PlannedMethod AS method, COUNT(*) AS count
      FROM dbo.FollowUpPlan
      GROUP BY PlannedMethod
    `);
    return {
      ...res.recordset[0],
      methodBreakdown: methodRes.recordset
    };
  },

  async listStaff() {
    const pool = await getPool();
    const res = await pool.request().query(`
      SELECT s.StaffID, s.FullName, s.Phone,
             (SELECT COUNT(*) FROM dbo.FollowUpPlan p WHERE p.StaffID = s.StaffID AND p.PlanStatus = N'待随访') AS PendingCount,
             (SELECT COUNT(*) FROM dbo.FollowUpPlan p WHERE p.StaffID = s.StaffID AND p.PlanStatus = N'已完成') AS CompletedCount
      FROM dbo.MedicalStaff s
      ORDER BY s.StaffID ASC
    `);
    return res.recordset;
  },

  async createStaff({ FullName, Phone }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('FullName', sql.NVarChar(30), FullName)
      .input('Phone', sql.VarChar(20), Phone || null)
      .query(`
        INSERT INTO dbo.MedicalStaff (FullName, Phone)
        OUTPUT INSERTED.*
        VALUES (@FullName, @Phone)
      `);
    return res.recordset[0];
  },

  async listElderly({ q }) {
    const pool = await getPool();
    const req = pool.request();
    let where = '';
    if (q && q.trim()) {
      const trimmed = q.trim();
      const asInt = /^\d+$/.test(trimmed) ? parseInt(trimmed, 10) : -1;
      req.input('NameLike', sql.NVarChar(60), `%${trimmed}%`);
      req.input('IdExact', sql.Int, asInt);
      where = 'WHERE e.FullName LIKE @NameLike OR e.ElderlyID = @IdExact';
    }
    const res = await req.query(`
      SELECT e.ElderlyID, e.FullName, e.Gender, e.BirthDate, e.Phone, e.Address, e.ChronicConditions,
             (SELECT COUNT(*) FROM dbo.FollowUpPlan p WHERE p.ElderlyID = e.ElderlyID AND p.PlanStatus = N'待随访') AS PendingPlans,
             (SELECT COUNT(*) FROM dbo.vw_FollowUpHistory h WHERE h.ElderlyID = e.ElderlyID) AS CompletedRecords,
             (SELECT MAX(h.ActualVisitTime) FROM dbo.vw_FollowUpHistory h WHERE h.ElderlyID = e.ElderlyID) AS LastVisitTime
      FROM dbo.Elderly e
      ${where}
      ORDER BY e.ElderlyID DESC
    `);
    return res.recordset.map((r) => ({
      ...r,
      BirthDate: formatDateOnly(r.BirthDate),
      LastVisitTime: formatDateTime(r.LastVisitTime)
    }));
  },

  async createElderly({ FullName, Gender, BirthDate, Phone, Address, ChronicConditions }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('FullName', sql.NVarChar(30), FullName)
      .input('Gender', sql.NChar(1), Gender)
      .input('BirthDate', sql.Date, BirthDate)
      .input('Phone', sql.VarChar(20), Phone || null)
      .input('Address', sql.NVarChar(200), Address || null)
      .input('ChronicConditions', sql.NVarChar(500), ChronicConditions || null)
      .query(`
        INSERT INTO dbo.Elderly (FullName, Gender, BirthDate, Phone, Address, ChronicConditions)
        OUTPUT INSERTED.*
        VALUES (@FullName, @Gender, @BirthDate, @Phone, @Address, @ChronicConditions)
      `);
    const row = res.recordset[0];
    return { ...row, BirthDate: formatDateOnly(row.BirthDate) };
  },

  async updateElderly(id, { FullName, Gender, BirthDate, Phone, Address, ChronicConditions }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('ElderlyID', sql.Int, id)
      .input('FullName', sql.NVarChar(30), FullName)
      .input('Gender', sql.NChar(1), Gender)
      .input('BirthDate', sql.Date, BirthDate)
      .input('Phone', sql.VarChar(20), Phone || null)
      .input('Address', sql.NVarChar(200), Address || null)
      .input('ChronicConditions', sql.NVarChar(500), ChronicConditions || null)
      .query(`
        UPDATE dbo.Elderly
        SET FullName = @FullName,
            Gender = @Gender,
            BirthDate = @BirthDate,
            Phone = @Phone,
            Address = @Address,
            ChronicConditions = @ChronicConditions
        OUTPUT INSERTED.*
        WHERE ElderlyID = @ElderlyID
      `);
    if (!res.recordset[0]) return null;
    const row = res.recordset[0];
    return { ...row, BirthDate: formatDateOnly(row.BirthDate) };
  },

  async listPlans({ status, staffId, dateFrom, dateTo, elderlyId }) {
    const pool = await getPool();
    const req = pool.request();
    const conditions = [];

    if (status) {
      req.input('PlanStatus', sql.NVarChar(10), status);
      conditions.push('p.PlanStatus = @PlanStatus');
    }
    if (staffId) {
      req.input('StaffID', sql.Int, parseInt(staffId, 10));
      conditions.push('p.StaffID = @StaffID');
    }
    if (elderlyId) {
      req.input('ElderlyID', sql.Int, parseInt(elderlyId, 10));
      conditions.push('p.ElderlyID = @ElderlyID');
    }
    if (dateFrom) {
      req.input('DateFrom', sql.Date, dateFrom);
      conditions.push('p.PlannedDate >= @DateFrom');
    }
    if (dateTo) {
      req.input('DateTo', sql.Date, dateTo);
      conditions.push('p.PlannedDate <= @DateTo');
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await req.query(`
      SELECT p.PlanID, p.ElderlyID, e.FullName AS ElderlyName, e.Gender AS ElderlyGender,
             e.ChronicConditions, e.Phone AS ElderlyPhone, e.Address AS ElderlyAddress,
             p.StaffID, s.FullName AS StaffName,
             p.PlannedDate, p.PlannedMethod, p.PlanStatus,
             r.RecordID, r.ActualVisitTime
      FROM dbo.FollowUpPlan p
      INNER JOIN dbo.Elderly e ON p.ElderlyID = e.ElderlyID
      INNER JOIN dbo.MedicalStaff s ON p.StaffID = s.StaffID
      LEFT JOIN dbo.FollowUpRecord r ON p.PlanID = r.PlanID
      ${where}
      ORDER BY CASE WHEN p.PlanStatus = N'待随访' THEN 0 ELSE 1 END, p.PlannedDate ASC, p.PlanID DESC
    `);

    return res.recordset.map((r) => ({
      ...r,
      PlannedDate: formatDateOnly(r.PlannedDate),
      ActualVisitTime: formatDateTime(r.ActualVisitTime)
    }));
  },

  async createPlan({ ElderlyID, StaffID, PlannedDate, PlannedMethod }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('ElderlyID', sql.Int, parseInt(ElderlyID, 10))
      .input('StaffID', sql.Int, parseInt(StaffID, 10))
      .input('PlannedDate', sql.Date, PlannedDate)
      .input('PlannedMethod', sql.NVarChar(10), PlannedMethod)
      .query(`
        INSERT INTO dbo.FollowUpPlan (ElderlyID, StaffID, PlannedDate, PlannedMethod)
        OUTPUT INSERTED.*
        VALUES (@ElderlyID, @StaffID, @PlannedDate, @PlannedMethod)
      `);
    const row = res.recordset[0];
    return { ...row, PlannedDate: formatDateOnly(row.PlannedDate) };
  },

  async updatePlan(id, { StaffID, PlannedDate, PlannedMethod }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('PlanID', sql.Int, id)
      .input('StaffID', sql.Int, parseInt(StaffID, 10))
      .input('PlannedDate', sql.Date, PlannedDate)
      .input('PlannedMethod', sql.NVarChar(10), PlannedMethod)
      .query(`
        UPDATE dbo.FollowUpPlan
        SET StaffID = @StaffID,
            PlannedDate = @PlannedDate,
            PlannedMethod = @PlannedMethod
        OUTPUT INSERTED.*
        WHERE PlanID = @PlanID
      `);
    if (!res.recordset[0]) return null;
    const row = res.recordset[0];
    return { ...row, PlannedDate: formatDateOnly(row.PlannedDate) };
  },

  async createRecord({ PlanID, ActualVisitTime, ActualMethod, HealthStatus, SystolicBP, DiastolicBP, Notes }) {
    const pool = await getPool();
    const res = await pool.request()
      .input('PlanID', sql.Int, parseInt(PlanID, 10))
      .input('ActualVisitTime', sql.DateTime2(0), new Date(ActualVisitTime))
      .input('ActualMethod', sql.NVarChar(10), ActualMethod)
      .input('HealthStatus', sql.NVarChar(500), HealthStatus)
      .input('SystolicBP', sql.SmallInt, SystolicBP !== null && SystolicBP !== '' && SystolicBP !== undefined ? parseInt(SystolicBP, 10) : null)
      .input('DiastolicBP', sql.SmallInt, DiastolicBP !== null && DiastolicBP !== '' && DiastolicBP !== undefined ? parseInt(DiastolicBP, 10) : null)
      .input('Notes', sql.NVarChar(500), Notes || null)
      .execute('dbo.sp_RegisterFollowUpRecord');
    return res.recordset[0];
  },

  async listHistory({ elderlyId, dateFrom, dateTo, q }) {
    const pool = await getPool();
    const req = pool.request();
    const conditions = [];

    if (elderlyId) {
      req.input('ElderlyID', sql.Int, parseInt(elderlyId, 10));
      conditions.push('ElderlyID = @ElderlyID');
    }
    if (dateFrom) {
      req.input('DateFrom', sql.Date, dateFrom);
      conditions.push('CAST(ActualVisitTime AS DATE) >= @DateFrom');
    }
    if (dateTo) {
      req.input('DateTo', sql.Date, dateTo);
      conditions.push('CAST(ActualVisitTime AS DATE) <= @DateTo');
    }
    if (q && q.trim()) {
      req.input('QueryLike', sql.NVarChar(100), `%${q.trim()}%`);
      conditions.push('(ElderlyName LIKE @QueryLike OR StaffName LIKE @QueryLike OR HealthStatus LIKE @QueryLike OR Notes LIKE @QueryLike)');
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await req.query(`
      SELECT *
      FROM dbo.vw_FollowUpHistory
      ${where}
      ORDER BY ActualVisitTime DESC
    `);

    return res.recordset.map((r) => ({
      ...r,
      ElderlyBirthDate: formatDateOnly(r.ElderlyBirthDate),
      PlannedDate: formatDateOnly(r.PlannedDate),
      ActualVisitTime: formatDateTime(r.ActualVisitTime)
    }));
  }
};
