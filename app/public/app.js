const state = {
  view: 'dashboard',
  authenticated: false,
  username: '',
  connected: true,
  elderly: [],
  staff: [],
  plans: [],
  history: [],
  activeDrawerElderlyId: null
};

const VIEW_META = {
  dashboard: ['工作台概览', '辖区老年人健康档案、待办随访与历史记录总览'],
  elderly: ['老年人档案', '支持新增、修改及按姓名或档案编号快速检索'],
  plans: ['随访计划', '按状态、负责医护或日期筛选计划，随访完成前可灵活调整'],
  history: ['随访历史', '按实际随访时间倒序展示历次随访结果、血压测量与医护备注'],
  staff: ['医护人员', '社区卫生服务机构负责随访任务的医护人员名录']
};

async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const json = await res.json();
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showAuthScreen();
    throw new Error(json.error || '登录状态已失效，请重新登录');
  }
  if (!res.ok || !json.ok) {
    throw new Error(json.error || '请求失败');
  }
  return json.data;
}

function toast(msg, isError = false) {
  const box = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast${isError ? ' toast--error' : ''}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function calcAge(birthDate) {
  if (!birthDate) return '-';
  const b = new Date(birthDate);
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
  return `${age}岁`;
}

function methodBadge(method) {
  const cls = method === '上门' ? 'badge--visit' : method === '电话' ? 'badge--phone' : 'badge--clinic';
  return `<span class="badge ${cls}">${esc(method)}</span>`;
}

function bpBadge(sys, dia) {
  if (sys == null && dia == null) {
    return `<span class="bp-pill bp-pill--empty">未测量</span>`;
  }
  const s = sys ?? '-';
  const d = dia ?? '-';
  const isHigh = (sys != null && sys >= 140) || (dia != null && dia >= 90);
  const label = isHigh ? `${s} / ${d} 偏高` : `${s} / ${d}`;
  return `<span class="bp-pill ${isHigh ? 'bp-pill--high' : 'bp-pill--normal'}">${label}</span>`;
}

function chronicTags(str) {
  if (!str) return '<span class="muted-text">无记录</span>';
  const parts = str.split(/[、,，;；]/).map((s) => s.trim()).filter(Boolean);
  return `<div class="tag-list">${parts.map((p) => `<span class="chronic-tag">${esc(p)}</span>`).join('')}</div>`;
}

/* ---------- 登录与会话状态 ---------- */
function showAuthScreen() {
  state.authenticated = false;
  state.username = '';
  document.getElementById('authScreen').hidden = false;
  document.getElementById('appShell').hidden = true;
  document.getElementById('mobileTabbar').hidden = true;
  const errEl = document.getElementById('loginError');
  errEl.hidden = true;
  errEl.textContent = '';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginUsername').focus();
}

function showAppShell(username) {
  state.authenticated = true;
  state.username = username;
  document.getElementById('currentUsername').textContent = `账号：${username}`;
  document.getElementById('authScreen').hidden = true;
  document.getElementById('appShell').hidden = false;
  document.getElementById('mobileTabbar').hidden = false;
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  showAuthScreen();
  toast('已退出登录');
}

/* ---------- 原生 <dialog> 管理 + Safari closedby 降级 ---------- */
function openDialog(id) {
  const dialog = document.getElementById(id);
  if (dialog && !dialog.open) dialog.showModal();
}

function closeDialog(id) {
  const dialog = document.getElementById(id);
  if (dialog && dialog.open) dialog.close();
}

function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
    dialog.addEventListener('click', (e) => {
      if (isOutside(e, dialog)) dialog.close();
    });
  });
}

/* ---------- 视图切换 ---------- */
function switchView(view) {
  state.view = view;
  document.querySelectorAll('[data-view]').forEach((btn) => {
    if (btn.dataset.view === view) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${view}`);
  });
  const [title, sub] = VIEW_META[view];
  document.getElementById('pageTitle').textContent = title;
  document.getElementById('pageSubtitle').textContent = sub;

  refreshCurrentView();
}

async function refreshCurrentView() {
  if (!state.authenticated) return;
  if (!state.connected) {
    renderDisconnectedState();
    return;
  }
  try {
    if (state.view === 'dashboard') await loadDashboard();
    if (state.view === 'elderly') await loadElderly();
    if (state.view === 'plans') await loadPlans();
    if (state.view === 'history') await loadHistory();
    if (state.view === 'staff') await loadStaff();
  } catch (err) {
    if (!state.authenticated) return;
    setConnectionState(false, err.message);
    renderDisconnectedState();
  }
}

/* ---------- SQL Server 连接状态 ---------- */
function setConnectionState(connected, detail = '', dbLabel = '') {
  state.connected = connected;
  const pill = document.getElementById('dbStatusBadge');
  const meta = document.getElementById('dbStatusMeta');
  const banner = document.getElementById('connectionBanner');

  if (connected) {
    pill.className = 'status-pill';
    pill.querySelector('.status-text').textContent = 'SQL Server 已连接';
    if (dbLabel) meta.textContent = dbLabel;
    banner.hidden = true;
  } else {
    pill.className = 'status-pill is-error';
    pill.querySelector('.status-text').textContent = 'SQL Server 未连接';
    document.getElementById('connectionBannerTitle').textContent = '无法连接到 SQL Server 数据库';
    document.getElementById('connectionBannerDesc').textContent =
      detail || '请确认 SQL Server 服务已启动且 .env 配置正确。';
    banner.hidden = false;
  }
}

async function checkHealth() {
  try {
    const info = await api('/api/health');
    const label = `${info.host} / ${info.database}`;
    setConnectionState(true, '', label);
    return true;
  } catch (err) {
    if (state.authenticated) {
      setConnectionState(false, err.message);
    }
    return false;
  }
}

function renderDisconnectedState() {
  ['statElderly', 'statPending', 'statCompleted', 'statStaff'].forEach((id) => {
    document.getElementById(id).textContent = '-';
  });
  document.getElementById('navPendingBadge').textContent = '0';

  const msg = `
    <div class="empty-state">
      <div class="empty-state-title">当前未连接到 SQL Server</div>
      <div class="empty-state-desc">请检查数据库服务状态后点击上方“重试连接”。</div>
    </div>
  `;
  document.getElementById('dashboardPendingList').innerHTML = msg;
  document.getElementById('dashboardRecentList').innerHTML = msg;
  document.getElementById('methodBars').innerHTML = '<div class="muted-text">连接数据库后自动统计</div>';
  document.getElementById('elderlyTableBody').innerHTML = `<tr><td colspan="8">${msg}</td></tr>`;
  document.getElementById('plansTableBody').innerHTML = `<tr><td colspan="7">${msg}</td></tr>`;
  document.getElementById('historyTableBody').innerHTML = `<tr><td colspan="6">${msg}</td></tr>`;
  document.getElementById('staffGrid').innerHTML = msg;
}

/* ---------- 下拉选项同步 ---------- */
async function loadSelectOptions() {
  if (!state.connected || !state.authenticated) return;
  const [elderly, staff] = await Promise.all([api('/api/elderly'), api('/api/staff')]);
  state.elderly = elderly;
  state.staff = staff;

  const planStaffFilter = document.getElementById('planStaffFilter');
  const prevStaff = planStaffFilter.value;
  planStaffFilter.innerHTML = `<option value="">全部负责医护</option>` +
    staff.map((s) => `<option value="${s.StaffID}">${esc(s.FullName)}</option>`).join('');
  planStaffFilter.value = prevStaff;

  const historyElderlyFilter = document.getElementById('historyElderlyFilter');
  const prevElderly = historyElderlyFilter.value;
  historyElderlyFilter.innerHTML = `<option value="">全部老年人</option>` +
    elderly.map((e) => `<option value="${e.ElderlyID}">#${e.ElderlyID} ${esc(e.FullName)}</option>`).join('');
  historyElderlyFilter.value = prevElderly;

  document.getElementById('planElderlySelect').innerHTML = elderly.length
    ? elderly.map((e) => `<option value="${e.ElderlyID}">#${e.ElderlyID} ${esc(e.FullName)}（${e.Gender} · ${calcAge(e.BirthDate)}）</option>`).join('')
    : '<option value="">请先新增老年人档案</option>';

  document.getElementById('planStaffSelect').innerHTML = staff.length
    ? staff.map((s) => `<option value="${s.StaffID}">${esc(s.FullName)}（${esc(s.Phone || '无电话')}）</option>`).join('')
    : '<option value="">请先新增医护人员</option>';
}

/* ---------- 1. 工作台概览 ---------- */
async function loadDashboard() {
  const [stats, pendingPlans, recentHistory] = await Promise.all([
    api('/api/stats'),
    api('/api/plans?status=' + encodeURIComponent('待随访')),
    api('/api/records')
  ]);

  document.getElementById('statElderly').textContent = stats.elderlyCount;
  document.getElementById('statPending').textContent = stats.pendingPlanCount;
  document.getElementById('statCompleted').textContent = stats.completedPlanCount;
  document.getElementById('statStaff').textContent = stats.staffCount;
  document.getElementById('navPendingBadge').textContent = stats.pendingPlanCount;

  const pendingBox = document.getElementById('dashboardPendingList');
  if (!pendingPlans.length) {
    const isEmpty = stats.elderlyCount === 0 && stats.staffCount === 0;
    pendingBox.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-title">${isEmpty ? '尚未录入基础档案' : '暂无待随访任务'}</div>
        <div class="empty-state-desc">${
          isEmpty
            ? '请先新增老年人档案和医护人员，再制定随访计划。'
            : '所有已安排的随访均已完成，或尚未创建新的随访计划。'
        }</div>
        <div class="empty-state-actions">
          ${isEmpty ? '<button type="button" class="btn btn--tinted btn--compact" onclick="openAddElderly()">新增老年人档案</button><button type="button" class="btn btn--tinted btn--compact" onclick="openAddStaff()">新增医护人员</button>' : '<button type="button" class="btn btn--tinted btn--compact" onclick="openAddPlan()">新建随访计划</button>'}
        </div>
      </div>
    `;
  } else {
    pendingBox.innerHTML = pendingPlans.slice(0, 6).map((p) => `
      <div class="list-item">
        <div class="list-item-main">
          <div class="list-item-top">
            <span class="list-item-title">${esc(p.ElderlyName)}</span>
            ${methodBadge(p.PlannedMethod)}
            <span class="muted-text tabular">${esc(p.PlannedDate)}</span>
          </div>
          <div class="list-item-meta">负责医护：${esc(p.StaffName)} · 慢病：${esc(p.ChronicConditions || '无')}</div>
        </div>
        <button type="button" class="btn btn--tinted btn--compact" onclick="openRecordModalByPlan(${p.PlanID})">登记结果</button>
      </div>
    `).join('');
  }

  const totalPlans = stats.pendingPlanCount + stats.completedPlanCount;
  const methodMap = new Map((stats.methodBreakdown || []).map((x) => [x.method, x.count]));
  const methods = ['上门', '电话', '到站'];
  document.getElementById('methodBars').innerHTML = methods.map((m) => {
    const count = methodMap.get(m) || 0;
    const pct = totalPlans > 0 ? Math.round((count / totalPlans) * 100) : 0;
    return `
      <div>
        <div class="method-row-head">
          <span class="method-row-label">${m}随访</span>
          <span class="method-row-val tabular">${count} 次（${pct}%）</span>
        </div>
        <div class="method-track"><div class="method-fill" style="width:${pct}%"></div></div>
      </div>
    `;
  }).join('');

  const recentBox = document.getElementById('dashboardRecentList');
  if (!recentHistory.length) {
    recentBox.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-title">暂无已完成记录</div>
        <div class="empty-state-desc">完成随访登记后，最新结果与血压数据会显示在这里。</div>
      </div>
    `;
  } else {
    recentBox.innerHTML = recentHistory.slice(0, 4).map((r) => `
      <div class="list-item">
        <div class="list-item-main">
          <div class="list-item-top">
            <span class="list-item-title">${esc(r.ElderlyName)}</span>
            ${methodBadge(r.ActualMethod)}
            ${bpBadge(r.SystolicBP, r.DiastolicBP)}
          </div>
          <div class="list-item-meta">${esc(r.HealthStatus)} · <span class="tabular">${esc(r.ActualVisitTime.slice(0, 16))}</span></div>
        </div>
      </div>
    `).join('');
  }
}

/* ---------- 2. 老年人档案 ---------- */
async function loadElderly() {
  const q = document.getElementById('elderlySearchInput').value.trim();
  const list = await api(`/api/elderly${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  state.elderly = list;
  const tbody = document.getElementById('elderlyTableBody');
  if (!list.length) {
    tbody.innerHTML = `
      <tr><td colspan="8">
        <div class="empty-state">
          <div class="empty-state-title">${q ? '未找到匹配的老年人档案' : '暂无老年人档案'}</div>
          <div class="empty-state-desc">${q ? '请尝试更换姓名或档案编号关键词。' : '点击右上角“新增老年人档案”录入第一位居民信息。'}</div>
        </div>
      </td></tr>
    `;
    return;
  }
  tbody.innerHTML = list.map((e) => `
    <tr>
      <td class="tabular">#${e.ElderlyID}</td>
      <td><strong>${esc(e.FullName)}</strong> <span class="muted-text">${esc(e.Gender)}</span></td>
      <td class="tabular">${esc(e.BirthDate)} <span class="muted-text">(${calcAge(e.BirthDate)})</span></td>
      <td class="tabular">${esc(e.Phone || '-')}</td>
      <td>${esc(e.Address || '-')}</td>
      <td>${chronicTags(e.ChronicConditions)}</td>
      <td class="muted-text">待办 <strong class="tabular">${e.PendingPlans}</strong> · 已随访 <strong class="tabular">${e.CompletedRecords}</strong></td>
      <td class="col-actions">
        <div class="action-group">
          <button type="button" class="btn btn--plain btn--compact" onclick="openElderlyDrawer(${e.ElderlyID})">随访历史</button>
          <button type="button" class="btn btn--tinted btn--compact" onclick="openEditElderly(${e.ElderlyID})">编辑</button>
        </div>
      </td>
    </tr>
  `).join('');
}

/* ---------- 3. 随访计划 ---------- */
async function loadPlans() {
  const params = new URLSearchParams();
  const status = document.getElementById('planStatusFilter').value;
  const staffId = document.getElementById('planStaffFilter').value;
  const dateFrom = document.getElementById('planDateFrom').value;
  const dateTo = document.getElementById('planDateTo').value;
  if (status) params.set('status', status);
  if (staffId) params.set('staffId', staffId);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  const list = await api(`/api/plans?${params.toString()}`);
  state.plans = list;
  const tbody = document.getElementById('plansTableBody');
  if (!list.length) {
    tbody.innerHTML = `
      <tr><td colspan="7">
        <div class="empty-state">
          <div class="empty-state-title">暂无随访计划</div>
          <div class="empty-state-desc">可在添加老年人档案与医护人员后，点击“新建随访计划”进行排期。</div>
        </div>
      </td></tr>
    `;
    return;
  }
  tbody.innerHTML = list.map((p) => {
    const isPending = p.PlanStatus === '待随访';
    return `
      <tr>
        <td class="tabular">#${p.PlanID}</td>
        <td><strong>${esc(p.ElderlyName)}</strong> <span class="muted-text tabular">#${p.ElderlyID}</span></td>
        <td>${esc(p.StaffName)}</td>
        <td class="tabular">${esc(p.PlannedDate)}</td>
        <td>${methodBadge(p.PlannedMethod)}</td>
        <td><span class="badge ${isPending ? 'badge--pending' : 'badge--done'}">${esc(p.PlanStatus)}</span></td>
        <td class="col-actions">
          <div class="action-group">
            ${isPending
              ? `<button type="button" class="btn btn--plain btn--compact" onclick="openEditPlan(${p.PlanID})">调整安排</button>
                 <button type="button" class="btn btn--tinted btn--compact" onclick="openRecordModalByPlan(${p.PlanID})">登记结果</button>`
              : `<button type="button" class="btn btn--plain btn--compact" onclick="openElderlyDrawer(${p.ElderlyID})">查看记录</button>`}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

/* ---------- 4. 随访历史 ---------- */
async function loadHistory() {
  const params = new URLSearchParams();
  const elderlyId = document.getElementById('historyElderlyFilter').value;
  const dateFrom = document.getElementById('historyDateFrom').value;
  const dateTo = document.getElementById('historyDateTo').value;
  const q = document.getElementById('historySearchInput').value.trim();
  if (elderlyId) params.set('elderlyId', elderlyId);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (q) params.set('q', q);

  const list = await api(`/api/records?${params.toString()}`);
  state.history = list;
  const tbody = document.getElementById('historyTableBody');
  if (!list.length) {
    tbody.innerHTML = `
      <tr><td colspan="6">
        <div class="empty-state">
          <div class="empty-state-title">暂无随访历史记录</div>
          <div class="empty-state-desc">在待办计划中登记随访结果后，将在此按时间倒序归档展示。</div>
        </div>
      </td></tr>
    `;
    return;
  }
  tbody.innerHTML = list.map((r) => `
    <tr>
      <td class="tabular" style="white-space:nowrap">${esc(r.ActualVisitTime)}</td>
      <td><button type="button" class="btn btn--plain btn--compact" onclick="openElderlyDrawer(${r.ElderlyID})">${esc(r.ElderlyName)}</button></td>
      <td>${esc(r.StaffName)}</td>
      <td>${methodBadge(r.ActualMethod)}</td>
      <td>${bpBadge(r.SystolicBP, r.DiastolicBP)}</td>
      <td>
        <div>${esc(r.HealthStatus)}</div>
        ${r.Notes ? `<div class="muted-text" style="margin-top:3px">备注：${esc(r.Notes)}</div>` : ''}
      </td>
    </tr>
  `).join('');
}

/* ---------- 5. 医护人员 ---------- */
async function loadStaff() {
  const list = await api('/api/staff');
  state.staff = list;
  const grid = document.getElementById('staffGrid');
  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <div class="empty-state-title">暂无医护人员</div>
        <div class="empty-state-desc">点击右上角“新增医护人员”添加负责随访的社区医生或护士。</div>
      </div>
    `;
    return;
  }
  grid.innerHTML = list.map((s) => `
    <article class="staff-card">
      <div class="staff-head">
        <div class="staff-avatar" aria-hidden="true">${esc(s.FullName.slice(0, 1))}</div>
        <div>
          <div class="staff-name">${esc(s.FullName)}</div>
          <div class="staff-meta tabular">编号 #${s.StaffID} · ${esc(s.Phone || '未登记电话')}</div>
        </div>
      </div>
      <div class="staff-stats">
        <span>待随访：<strong class="tabular">${s.PendingCount}</strong></span>
        <span>已完成：<strong class="tabular">${s.CompletedCount}</strong></span>
      </div>
    </article>
  `).join('');
}

/* ---------- 弹窗与检查器操作 ---------- */
function openAddElderly() {
  if (!state.connected) return toast('请先确认 SQL Server 已连接', true);
  document.getElementById('elderlyModalTitle').textContent = '新增老年人档案';
  document.getElementById('elderlyForm').reset();
  document.getElementById('elderlyIdInput').value = '';
  openDialog('elderlyModal');
}

function openEditElderly(id) {
  const e = state.elderly.find((x) => x.ElderlyID === id);
  if (!e) return;
  document.getElementById('elderlyModalTitle').textContent = `编辑档案 #${e.ElderlyID}`;
  document.getElementById('elderlyIdInput').value = e.ElderlyID;
  document.getElementById('elderlyName').value = e.FullName;
  document.getElementById('elderlyGender').value = e.Gender;
  document.getElementById('elderlyBirthDate').value = e.BirthDate;
  document.getElementById('elderlyPhone').value = e.Phone || '';
  document.getElementById('elderlyAddress').value = e.Address || '';
  document.getElementById('elderlyChronic').value = e.ChronicConditions || '';
  openDialog('elderlyModal');
}

function openAddStaff() {
  if (!state.connected) return toast('请先确认 SQL Server 已连接', true);
  document.getElementById('staffForm').reset();
  openDialog('staffModal');
}

async function openAddPlan(preselectElderlyId = null) {
  if (!state.connected) return toast('请先确认 SQL Server 已连接', true);
  await loadSelectOptions();
  if (!state.elderly.length) {
    toast('请先新增至少一位老年人档案，再创建随访计划', true);
    return;
  }
  if (!state.staff.length) {
    toast('请先新增至少一位医护人员，再创建随访计划', true);
    return;
  }
  document.getElementById('planModalTitle').textContent = '新建随访计划';
  document.getElementById('planForm').reset();
  document.getElementById('planIdInput').value = '';
  document.getElementById('planElderlySelect').disabled = false;
  if (preselectElderlyId) document.getElementById('planElderlySelect').value = String(preselectElderlyId);
  document.getElementById('planDateInput').value = new Date().toISOString().slice(0, 10);
  openDialog('planModal');
}

async function openEditPlan(id) {
  await loadSelectOptions();
  const p = state.plans.find((x) => x.PlanID === id);
  if (!p) return;
  document.getElementById('planModalTitle').textContent = `调整随访计划 #${p.PlanID}`;
  document.getElementById('planIdInput').value = p.PlanID;
  document.getElementById('planElderlySelect').value = String(p.ElderlyID);
  document.getElementById('planElderlySelect').disabled = true;
  document.getElementById('planStaffSelect').value = String(p.StaffID);
  document.getElementById('planDateInput').value = p.PlannedDate;
  document.getElementById('planMethodSelect').value = p.PlannedMethod;
  openDialog('planModal');
}

async function openRecordModalByPlan(planId) {
  let plan = state.plans.find((x) => x.PlanID === planId);
  if (!plan) {
    const all = await api('/api/plans');
    plan = all.find((x) => x.PlanID === planId);
  }
  if (!plan) return toast('未找到对应随访计划', true);

  document.getElementById('recordForm').reset();
  document.getElementById('recordPlanId').value = plan.PlanID;
  document.getElementById('recordMethod').value = plan.PlannedMethod;

  const now = new Date();
  const localISO = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  document.getElementById('recordVisitTime').value = localISO;
  const hint = document.getElementById('bpHint');
  hint.textContent = '';
  hint.className = 'bp-hint';

  document.getElementById('recordPlanSummary').innerHTML = `
    <strong>随访对象：</strong>${esc(plan.ElderlyName)}（档案 #${plan.ElderlyID}） ·
    <strong>负责医护：</strong>${esc(plan.StaffName)} ·
    <strong>原定计划：</strong>${esc(plan.PlannedDate)} ${esc(plan.PlannedMethod)}
  `;
  openDialog('recordModal');
}

function updateBpHint() {
  const sysVal = document.getElementById('recordSysBP').value;
  const diaVal = document.getElementById('recordDiaBP').value;
  const hint = document.getElementById('bpHint');
  hint.className = 'bp-hint';
  if (!sysVal && !diaVal) {
    hint.textContent = '';
    return;
  }
  const sys = Number(sysVal);
  const dia = Number(diaVal);
  if (sysVal && diaVal && sys <= dia) {
    hint.classList.add('bp-hint--error');
    hint.textContent = '校验提示：收缩压应大于舒张压，请检查输入数值。';
  } else if ((sysVal && sys >= 140) || (diaVal && dia >= 90)) {
    hint.classList.add('bp-hint--warn');
    hint.textContent = '参考提示：血压读数偏高（≥ 140/90 mmHg），建议在备注中记录复测或干预建议。';
  } else if (sysVal && diaVal) {
    hint.classList.add('bp-hint--normal');
    hint.textContent = '参考提示：本次血压处于正常参考范围。';
  } else {
    hint.textContent = '';
  }
}

async function openElderlyDrawer(elderlyId) {
  if (!state.elderly.length) await loadSelectOptions();
  let elderly = state.elderly.find((x) => x.ElderlyID === elderlyId);
  if (!elderly) {
    const list = await api('/api/elderly');
    state.elderly = list;
    elderly = list.find((x) => x.ElderlyID === elderlyId);
  }
  if (!elderly) return;

  state.activeDrawerElderlyId = elderlyId;
  document.getElementById('drawerElderlyName').textContent = `${elderly.FullName}（档案 #${elderly.ElderlyID}）`;
  document.getElementById('drawerElderlyMeta').textContent = `${elderly.Gender} · ${elderly.BirthDate}（${calcAge(elderly.BirthDate)}）`;
  document.getElementById('drawerElderlyInfo').innerHTML = `
    <div><div class="info-label">联系电话</div><div class="tabular">${esc(elderly.Phone || '未登记')}</div></div>
    <div><div class="info-label">累计完成随访</div><div class="tabular">${elderly.CompletedRecords ?? 0} 次</div></div>
    <div class="full"><div class="info-label">居住地址</div><div>${esc(elderly.Address || '未登记')}</div></div>
    <div class="full"><div class="info-label">已知慢病情况</div><div style="margin-top:4px">${chronicTags(elderly.ChronicConditions)}</div></div>
  `;

  const history = await api(`/api/elderly/${elderlyId}/history`);
  const tl = document.getElementById('drawerTimeline');
  if (!history.length) {
    tl.innerHTML = `<div class="empty-state"><div class="empty-state-title">暂无随访记录</div><div class="empty-state-desc">可点击右上角“安排随访”为其创建计划。</div></div>`;
  } else {
    tl.innerHTML = history.map((r) => `
      <div class="timeline-card">
        <div class="timeline-top">
          <strong class="tabular">${esc(r.ActualVisitTime)}</strong>
          <div>${methodBadge(r.ActualMethod)} ${bpBadge(r.SystolicBP, r.DiastolicBP)}</div>
        </div>
        <div class="muted-text" style="margin-bottom:6px">负责医护：${esc(r.StaffName)} · 计划 #${r.PlanID}</div>
        <div>${esc(r.HealthStatus)}</div>
        ${r.Notes ? `<div class="muted-text" style="margin-top:5px">备注：${esc(r.Notes)}</div>` : ''}
      </div>
    `).join('');
  }

  openDialog('elderlyDrawer');
}

async function enterApp(username) {
  showAppShell(username);
  const ok = await checkHealth();
  if (ok) {
    await loadSelectOptions();
    await loadDashboard();
  } else {
    renderDisconnectedState();
  }
}

/* ---------- 事件绑定 ---------- */
function bindEvents() {
  installDialogLightDismissFallback();

  // 登录表单
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errEl = document.getElementById('loginError');
    const submitBtn = document.getElementById('loginSubmitBtn');

    if (!username || !password) {
      errEl.textContent = '请输入用户名和密码';
      errEl.hidden = false;
      return;
    }

    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '正在登录…';
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });
      await enterApp(data.username);
    } catch (err) {
      errEl.textContent = err.message || '用户名或密码不正确';
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '登录';
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', handleLogout);
  document.getElementById('mobileLogoutBtn').addEventListener('click', handleLogout);

  document.getElementById('retryConnectBtn').addEventListener('click', async () => {
    const ok = await checkHealth();
    if (ok) {
      await loadSelectOptions();
      await refreshCurrentView();
      toast('已重新连接 SQL Server');
    }
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.jump));
  });
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialog(btn.dataset.closeDialog));
  });

  document.getElementById('drawerCreatePlanBtn').addEventListener('click', () => {
    closeDialog('elderlyDrawer');
    openAddPlan(state.activeDrawerElderlyId);
  });

  document.getElementById('quickAddElderlyBtn').addEventListener('click', openAddElderly);
  document.getElementById('addElderlyBtn').addEventListener('click', openAddElderly);
  document.getElementById('quickAddPlanBtn').addEventListener('click', () => openAddPlan());
  document.getElementById('addPlanBtn').addEventListener('click', () => openAddPlan());
  document.getElementById('addStaffBtn').addEventListener('click', openAddStaff);

  // 搜索与筛选
  let searchTimer;
  document.getElementById('elderlySearchInput').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadElderly, 200);
  });

  ['planStatusFilter', 'planStaffFilter', 'planDateFrom', 'planDateTo'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadPlans);
  });
  document.getElementById('planResetBtn').addEventListener('click', () => {
    document.getElementById('planStatusFilter').value = '';
    document.getElementById('planStaffFilter').value = '';
    document.getElementById('planDateFrom').value = '';
    document.getElementById('planDateTo').value = '';
    loadPlans();
  });

  ['historyElderlyFilter', 'historyDateFrom', 'historyDateTo'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadHistory);
  });
  document.getElementById('historySearchInput').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadHistory, 200);
  });
  document.getElementById('historyResetBtn').addEventListener('click', () => {
    document.getElementById('historyElderlyFilter').value = '';
    document.getElementById('historyDateFrom').value = '';
    document.getElementById('historyDateTo').value = '';
    document.getElementById('historySearchInput').value = '';
    loadHistory();
  });

  document.getElementById('recordSysBP').addEventListener('input', updateBpHint);
  document.getElementById('recordDiaBP').addEventListener('input', updateBpHint);

  // 表单提交：老年人档案
  document.getElementById('elderlyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('elderlyIdInput').value;
    const payload = {
      FullName: document.getElementById('elderlyName').value.trim(),
      Gender: document.getElementById('elderlyGender').value,
      BirthDate: document.getElementById('elderlyBirthDate').value,
      Phone: document.getElementById('elderlyPhone').value.trim() || null,
      Address: document.getElementById('elderlyAddress').value.trim() || null,
      ChronicConditions: document.getElementById('elderlyChronic').value.trim() || null
    };
    try {
      if (id) {
        await api(`/api/elderly/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('老年人档案已更新');
      } else {
        await api('/api/elderly', { method: 'POST', body: JSON.stringify(payload) });
        toast('已新增老年人档案');
      }
      closeDialog('elderlyModal');
      await loadSelectOptions();
      await refreshCurrentView();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // 表单提交：随访计划
  document.getElementById('planForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('planIdInput').value;
    const payload = {
      ElderlyID: Number(document.getElementById('planElderlySelect').value),
      StaffID: Number(document.getElementById('planStaffSelect').value),
      PlannedDate: document.getElementById('planDateInput').value,
      PlannedMethod: document.getElementById('planMethodSelect').value
    };
    try {
      if (id) {
        await api(`/api/plans/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('随访计划已调整');
      } else {
        await api('/api/plans', { method: 'POST', body: JSON.stringify(payload) });
        toast('已新建随访计划');
      }
      closeDialog('planModal');
      await refreshCurrentView();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // 表单提交：随访记录
  document.getElementById('recordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sys = document.getElementById('recordSysBP').value;
    const dia = document.getElementById('recordDiaBP').value;
    const payload = {
      PlanID: Number(document.getElementById('recordPlanId').value),
      ActualVisitTime: document.getElementById('recordVisitTime').value,
      ActualMethod: document.getElementById('recordMethod').value,
      HealthStatus: document.getElementById('recordHealthStatus').value.trim(),
      SystolicBP: sys !== '' ? Number(sys) : null,
      DiastolicBP: dia !== '' ? Number(dia) : null,
      Notes: document.getElementById('recordNotes').value.trim() || null
    };
    try {
      await api('/api/records', { method: 'POST', body: JSON.stringify(payload) });
      toast('随访记录已登记，计划状态已自动更新为“已完成”');
      closeDialog('recordModal');
      await refreshCurrentView();
    } catch (err) {
      toast(err.message, true);
    }
  });

  // 表单提交：医护人员
  document.getElementById('staffForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      FullName: document.getElementById('staffName').value.trim(),
      Phone: document.getElementById('staffPhone').value.trim() || null
    };
    try {
      await api('/api/staff', { method: 'POST', body: JSON.stringify(payload) });
      toast('已新增医护人员');
      closeDialog('staffModal');
      await loadSelectOptions();
      await refreshCurrentView();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

/* ---------- 启动初始化 ---------- */
(async function init() {
  bindEvents();
  try {
    const me = await api('/api/auth/me');
    if (me.authenticated) {
      await enterApp(me.username);
    } else {
      showAuthScreen();
    }
  } catch (_) {
    showAuthScreen();
  }
})();
