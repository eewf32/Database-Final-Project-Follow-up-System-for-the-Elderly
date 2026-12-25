require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db/sqlserver');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 单账号登录凭证（支持通过 .env 覆盖）
const AUTH_USER = process.env.AUTH_USER || '11111111';
const AUTH_PASS = process.env.AUTH_PASS || '11111111';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const sessions = new Map();

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function getSession(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (Date.now() - sess.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  return { token, ...sess };
}

function requireAuth(req, res, next) {
  const sess = getSession(req);
  if (!sess) {
    return res.status(401).json({ ok: false, error: '请先登录系统' });
  }
  req.user = sess;
  next();
}

const wrap = (fn) => async (req, res) => {
  try {
    const data = await fn(req, res);
    if (!res.headersSent) res.json({ ok: true, data });
  } catch (err) {
    const message = err.originalError?.info?.message || err.message || '服务器内部错误';
    res.status(400).json({ ok: false, error: message });
  }
};

// 认证接口
app.get('/api/auth/me', (req, res) => {
  const sess = getSession(req);
  if (!sess) {
    return res.json({ ok: true, data: { authenticated: false } });
  }
  return res.json({ ok: true, data: { authenticated: true, username: sess.username } });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!safeEqual(username, AUTH_USER) || !safeEqual(password, AUTH_PASS)) {
    return res.status(401).json({ ok: false, error: '用户名或密码不正确' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username: AUTH_USER, createdAt: Date.now() });
  res.setHeader(
    'Set-Cookie',
    `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  );
  return res.json({ ok: true, data: { username: AUTH_USER } });
});

app.post('/api/auth/logout', (req, res) => {
  const sess = getSession(req);
  if (sess) sessions.delete(sess.token);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  return res.json({ ok: true, data: { loggedOut: true } });
});

// 以下所有业务接口均需登录后访问
app.use('/api', requireAuth);

// 系统状态与统计
app.get('/api/health', wrap(() => db.healthCheck()));
app.get('/api/stats', wrap(() => db.getStats()));

// 医护人员管理
app.get('/api/staff', wrap(() => db.listStaff()));
app.post('/api/staff', wrap((req) => db.createStaff(req.body)));

// 老年人档案管理
app.get('/api/elderly', wrap((req) => db.listElderly({ q: req.query.q })));
app.post('/api/elderly', wrap((req) => db.createElderly(req.body)));
app.put('/api/elderly/:id', wrap(async (req, res) => {
  const updated = await db.updateElderly(parseInt(req.params.id, 10), req.body);
  if (!updated) return res.status(404).json({ ok: false, error: '未找到该老年人档案' });
  return updated;
}));
app.get('/api/elderly/:id/history', wrap((req) => db.listHistory({ elderlyId: req.params.id })));

// 随访计划管理
app.get('/api/plans', wrap((req) => db.listPlans({
  status: req.query.status,
  staffId: req.query.staffId,
  dateFrom: req.query.dateFrom,
  dateTo: req.query.dateTo,
  elderlyId: req.query.elderlyId
})));
app.post('/api/plans', wrap((req) => db.createPlan(req.body)));
app.put('/api/plans/:id', wrap(async (req, res) => {
  const updated = await db.updatePlan(parseInt(req.params.id, 10), req.body);
  if (!updated) return res.status(404).json({ ok: false, error: '未找到该随访计划' });
  return updated;
}));

// 随访记录登记与历史查询
app.post('/api/records', wrap((req) => db.createRecord(req.body)));
app.get('/api/records', wrap((req) => db.listHistory({
  elderlyId: req.query.elderlyId,
  dateFrom: req.query.dateFrom,
  dateTo: req.query.dateTo,
  q: req.query.q
})));

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`[社区老年人健康随访管理系统] 服务已启动: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`[SQL Server] ${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || '1433'} / ${process.env.DB_NAME || 'ElderlyFollowUpDB'}`);
});
