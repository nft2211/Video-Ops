const bridge = window.api;
const state = {
  info: null,
  accounts: [],
  metrics: [],
  jobs: [],
  selected: new Set(),
  manualAccountId: null,
  creative: [],
  creativeStatus: null,
  creativeLoaded: false,
  creativeFilter: '',
  experts: [],
  expertId: 'general',
  report: null,
  chat: [],
  memory: { decisions: [] },
  aiConfig: null,
  aiModels: [],
  loginChecking: false,
  lastLoginCheckAt: 0,
  singleWindows: [],
  singleActiveId: null,
  singleRunning: false,
};

const $ = (id) => document.getElementById(id);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2600);
}

function fmt(n) {
  const v = Number(n) || 0;
  if (v >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, '') + ' 亿';
  if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
  return v.toLocaleString('zh-CN');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function latestAccountMetrics() {
  const map = {};
  for (const snap of state.metrics) {
    for (const [id, val] of Object.entries(snap.accounts || {})) {
      map[id] = { ...val, date: snap.date };
    }
  }
  return map;
}

function switchView(view) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  const titles = {
    dashboard: ['数据总览', '汇总所有平台与账号的核心数据，打开即看'],
    single: ['视频单发', '多个分发窗口并行：每个窗口独立设置视频、文案与平台，同时发送'],
    distribute: ['一键分发', '选好平台和账号，点一次全部发送'],
    creative: ['创意中心', '按已登录账号领域推送公开热点，并给出「怎么拍」'],
    assistant: ['AI 助理', '自动识别账号、生成运营日报、长期记忆与平台专家建议'],
    accounts: ['账号管理', '每个账号独立保存登录态，不用来回切换登录'],
    jobs: ['发布记录', '查看历次分发结果与失败原因'],
    settings: ['设置', '配置本地数据目录与查看目录说明'],
  };
  $('view-title').textContent = titles[view][0];
  $('view-subtitle').textContent = titles[view][1];
  if (view === 'dashboard') drawTrend();
  if (view === 'single') renderSingle();
  if (view === 'assistant') renderAssistant();
  if (view === 'settings') renderSettings();
}

async function loadAll() {
  const [info, accounts, metrics, jobs, expertData, memory, aiConfig] = await Promise.all([
    bridge.appInfo(), bridge.accountsList(), bridge.metricsList(), bridge.jobsList(),
    bridge.assistantExperts(), bridge.memoryList(), bridge.aiConfigGet(),
  ]);
  state.info = info;
  syncSilentUI();
  state.accounts = accounts;
  state.metrics = metrics.sort((a, b) => a.date.localeCompare(b.date));
  state.jobs = jobs;
  state.experts = expertData.experts || [];
  if (!state.experts.some((e) => e.id === state.expertId)) state.expertId = 'general';
  state.memory = memory;
  state.aiConfig = aiConfig;
  $('app-version').textContent = `v${info.version}`;
  $('app-version').title = `数据目录：${info.dataDir}`;
  for (const acc of accounts) if (!state.selected.has(acc.id)) state.selected.add(acc.id);
  for (const id of Array.from(state.selected)) {
    if (!accounts.some((a) => a.id === id)) state.selected.delete(id);
  }
  $('new-platform').innerHTML = info.platforms.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  renderCreativeFilter();
  renderDashboard();
  renderAccounts();
  renderPicker();
  renderJobs();
  renderAssistant();
  renderSingle();
  renderSettings();
  if (state.creativeLoaded) renderCreative();
  const loginStatuses = state.accounts.map((a) => a.login?.checkedAt ? new Date(a.login.checkedAt).getTime() : 0);
  const stale = !loginStatuses.length || loginStatuses.some((t) => !t || Date.now() - t > 5 * 60 * 1000);
  if (state.accounts.length && stale) setTimeout(() => refreshLoginStatus(false).catch(() => {}), 500);
}

function loginBadge(a) {
  const time = a.login?.checkedAt ? new Date(a.login.checkedAt).toLocaleString('zh-CN', { hour12: false }) : '';
  if (a.login && a.login.ok === true) return { cls: 'ready', text: '登录正常', title: `最近检测：${time}${a.login.reason ? ' · ' + a.login.reason : ''}` };
  if (a.login && a.login.ok === false) return { cls: 'expired', text: '登录已过期', title: `最近检测：${time}${a.login.reason ? ' · ' + a.login.reason : ''}` };
  if (state.loginChecking) return { cls: 'wait', text: '检测中…', title: '正在检测登录状态' };
  if (a.hasSession) return { cls: 'wait', text: '待检测', title: '已保存登录记录，点击「检测登录」确认登录是否有效' };
  return { cls: 'wait', text: '待登录', title: '尚未登录，请点击「打开登录」扫码登录' };
}

function renderSettings() {
  const info = state.info || {};
  if (!$('data-dir-input')) return;
  $('data-dir-input').value = info.dataDir || '';
  const isCustom = Boolean(info.dataDir && info.defaultDataDir && info.dataDir !== info.defaultDataDir);
  $('data-dir-hint').innerHTML = `当前数据目录：<b>${escapeHtml(info.dataDir || '')}</b>（${isCustom ? '自定义' : '默认'}）<br />默认路径：${escapeHtml(info.defaultDataDir || '')}`;
}

async function applyDataDir(dir, migrate) {
  const btn = $('btn-data-dir-save');
  btn.disabled = true;
  try {
    const res = await bridge.dataDirSet({ dir, migrate });
    toast(res.copied ? '数据目录已切换，现有数据已复制到新目录' : res.unchanged ? '数据目录没有变化' : '数据目录已切换');
    await loadAll();
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
}

function renderCreativeFilter() {
  const sel = $('creative-account');
  const prev = state.creativeFilter || sel.value || '';
  sel.innerHTML = '<option value="">全部账号（综合匹配）</option>' + state.accounts
    .map((a) => `<option value="${a.id}">${escapeHtml(a.name)} · ${escapeHtml(a.niche || '未设领域')}</option>`).join('');
  sel.value = state.accounts.some((a) => a.id === prev) ? prev : '';
  state.creativeFilter = sel.value;
}

function renderCreative() {
  const box = $('creative-list');
  const status = $('creative-status');
  if (!state.creativeLoaded) {
    box.innerHTML = '<div class="empty">点击右上角「刷新公开热点」，即可看到按你的账号领域排好序的热门内容与拍摄建议。</div>';
    return;
  }
  const filterId = state.creativeFilter;
  const account = state.accounts.find((a) => a.id === filterId);
  const failed = (state.creativeStatus?.status || []).filter((s) => !s.ok);
  const okCount = (state.creativeStatus?.status || []).filter((s) => s.ok).length;
  status.innerHTML = `公开来源成功 ${okCount} 个${failed.length ? `，失败 ${failed.length} 个（${failed.map((f) => escapeHtml(f.source)).join('、')}）` : ''} · 共 ${state.creative.length} 条${account ? ` · 当前视角：${escapeHtml(account.name)}（${escapeHtml(account.niche || '未设领域')}）` : ''}`;

  const items = filterId
    ? [...state.creative].sort((a, b) => {
        const am = a.matchedAccountIds.includes(filterId) ? 1 : 0;
        const bm = b.matchedAccountIds.includes(filterId) ? 1 : 0;
        return bm - am || b.score - a.score;
      })
    : state.creative;

  if (!items.length) {
    box.innerHTML = '<div class="empty">暂无公开热点数据，可检查网络后重试。</div>';
    return;
  }

  box.innerHTML = items.slice(0, 40).map((item, idx) => {
    const idea = item.idea;
    const heat = item.heat >= 10000 ? (item.heat / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(item.heat || '-');
    return `<div class="hot-card" data-index="${idx}">
      <div class="hot-head">
        <div style="flex:1">
          <div class="hot-title">${escapeHtml(item.title)}</div>
          <div class="hot-meta">
            <span class="tag">${escapeHtml(item.source)}</span>
            <span class="hot-heat">${heat} ${escapeHtml(item.heatUnit || '热度')}</span>
            ${item.category ? `<span class="hint">${escapeHtml(item.category)}</span>` : ''}
            ${item.matchedAccountNames.length ? `<span class="status ready">匹配：${escapeHtml(item.matchedAccountNames.join('、'))}</span>` : '<span class="status wait">跨界可借</span>'}
          </div>
        </div>
        <div class="hot-actions">
          <button class="mini-btn sel" data-idea="${idx}">怎么拍</button>
          <button class="mini-btn" data-send="${idx}">去分发</button>
          ${item.url ? `<button class="mini-btn" data-src="${idx}">查看来源</button>` : ''}
        </div>
      </div>
      <div class="idea-box" id="idea-${idx}" style="display:none"></div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-idea]').forEach((btn) => btn.onclick = () => {
    const target = $(`idea-${btn.dataset.idea}`);
    if (target.style.display !== 'none') { target.style.display = 'none'; return; }
    target.style.display = 'block';
    const item = items[Number(btn.dataset.idea)];
    target.innerHTML = renderIdeaHtml(item.idea, item);
  });
  box.querySelectorAll('[data-src]').forEach((btn) => btn.onclick = () => {
    const item = items[Number(btn.dataset.src)];
    bridge.openExternal(item.url).catch((e) => toast(e.message));
  });
  box.querySelectorAll('[data-send]').forEach((btn) => btn.onclick = () => {
    const item = items[Number(btn.dataset.send)];
    switchView('distribute');
    $('video-title').value = item.idea.titles[0];
    $('video-desc').value = `灵感来自公开热点：${item.title}\n切入角度：${item.idea.angles[0].name} — ${item.idea.angles[0].desc}`;
    $('video-tags').value = item.idea.tags.join(' ');
    toast('已把选题文案带到「一键分发」，选好视频即可发送');
  });
}

function renderIdeaHtml(idea, item) {
  return `
    <div class="idea-block"><h4>匹配理由</h4><p>${escapeHtml(idea.matchReason)}</p></div>
    <div class="idea-block"><h4>3 个切入角度</h4><ul>${idea.angles.map((a) => `<li><b>${escapeHtml(a.name)}</b>：${escapeHtml(a.desc)}</li>`).join('')}</ul></div>
    <div class="idea-block"><h4>开头 3 秒钩子（可直接念）</h4><ul>${idea.hooks.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul></div>
    <div class="idea-block"><h4>分镜脚本</h4><div class="idea-steps">${idea.storyboard.map((s) => `<div class="idea-step"><b>${escapeHtml(s.scene)}</b><span>${escapeHtml(s.visual)}</span><span>「${escapeHtml(s.line)}」</span></div>`).join('')}</div></div>
    <div class="idea-block"><h4>标题备选</h4><ul>${idea.titles.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul></div>
    <div class="idea-block"><h4>标签建议</h4><div class="idea-tags">${idea.tags.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div></div>
    <div class="idea-block"><h4>拍摄清单</h4><ul>
      <li>场景：${escapeHtml(idea.checklist.scene)} ｜ 道具：${escapeHtml(idea.checklist.props)}</li>
      <li>时长：${escapeHtml(idea.checklist.duration)} ｜ 节奏：${escapeHtml(idea.checklist.pace)}</li>
      <li>封面：${escapeHtml(idea.checklist.cover)}</li>
    </ul></div>
    <div class="idea-block"><h4>合规提醒</h4><ul class="compliance-list">${idea.compliance.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul></div>`;
}

function renderDashboard() {
  const latest = latestAccountMetrics();
  const sum = (key) => state.accounts.reduce((acc, a) => acc + (Number(latest[a.id]?.[key]) || 0), 0);
  $('kpi-accounts').textContent = state.accounts.length;
  $('kpi-followers').textContent = fmt(sum('followers'));
  $('kpi-plays').textContent = fmt(sum('totalPlays'));
  $('kpi-likes').textContent = fmt(sum('likes'));

  const tbody = $('metrics-tbody');
  if (!state.accounts.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty">还没有账号，请先到「账号管理」添加并登录</td></tr>';
    return;
  }
  tbody.innerHTML = state.accounts.map((a) => {
    const m = latest[a.id] || {};
    const time = m.updatedAt ? new Date(m.updatedAt).toLocaleString('zh-CN', { hour12: false }).slice(5, 16) : '未采集';
    return `<tr>
      <td><b>${escapeHtml(a.name)}</b></td>
      <td><span class="tag">${escapeHtml(a.platformName)}</span></td>
      <td>${m.error ? '<span style="color:var(--warn)" title="' + escapeHtml(m.error) + '">需手动录入</span>' : fmt(m.followers)}</td>
      <td>${fmt(m.totalPlays)}</td>
      <td>${fmt(m.likes)}</td>
      <td>${fmt(m.works)}</td>
      <td class="hint">${time}</td>
      <td><button class="mini-btn" data-manual="${a.id}">手动录入</button><button class="mini-btn" data-open-data="${a.id}">打开后台</button></td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-manual]').forEach((btn) => btn.onclick = () => openMetricModal(btn.dataset.manual));
  tbody.querySelectorAll('[data-open-data]').forEach((btn) => btn.onclick = () => bridge.accountsOpen(btn.dataset.openData, 'data').catch((e) => toast(e.message)));
  drawTrend();
}

function drawTrend() {
  const canvas = $('trend-chart');
  const ctx = canvas.getContext('2d');
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = Math.max(400, rect.width);
  const w = canvas.width;
  const h = 180;
  ctx.clearRect(0, 0, w, h);

  const snapshots = state.metrics.slice(-14);
  const values = snapshots.map((s) => Object.values(s.accounts || {}).reduce((sum, a) => sum + (Number(a.followers) || 0), 0));
  if (snapshots.length < 2 || values.every((v) => v === 0)) {
    ctx.fillStyle = '#8b97a8';
    ctx.font = '13px Microsoft YaHei';
    ctx.textAlign = 'center';
    ctx.fillText('采集至少 2 天数据后，这里会显示粉丝增长曲线', w / 2, h / 2);
    $('trend-hint').textContent = '按每日快照汇总';
    return;
  }
  const max = Math.max(...values) * 1.1 || 1;
  const min = Math.min(...values) * 0.9;
  const pad = { l: 56, r: 20, t: 18, b: 28 };
  const pts = values.map((v, i) => ({
    x: pad.l + (i / (values.length - 1)) * (w - pad.l - pad.r),
    y: h - pad.b - ((v - min) / (max - min || 1)) * (h - pad.t - pad.b),
  }));

  ctx.strokeStyle = '#273041';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#8b97a8';
  ctx.font = '11px Microsoft YaHei';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 3; i++) {
    const y = pad.t + (i / 3) * (h - pad.t - pad.b);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillText(fmt(Math.round(max - (i / 3) * (max - min))), pad.l - 8, y + 4);
  }

  const grad = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
  grad.addColorStop(0, 'rgba(110,123,255,.35)');
  grad.addColorStop(1, 'rgba(110,123,255,0)');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, h - pad.b);
  pts.forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.lineTo(pts[pts.length - 1].x, h - pad.b);
  ctx.closePath(); ctx.fillStyle = grad; ctx.fill();

  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.strokeStyle = '#7784ff'; ctx.lineWidth = 2.5; ctx.stroke();
  pts.forEach((p) => { ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#7784ff'; ctx.lineWidth = 2; ctx.stroke(); });

  ctx.textAlign = 'center';
  snapshots.forEach((s, i) => ctx.fillText(s.date.slice(5), pts[i].x, h - 8));
  $('trend-hint').textContent = `最近 ${snapshots.length} 天 · 合计粉丝 ${fmt(values[values.length - 1])}`;
}

function renderPicker() {
  const box = $('account-picker');
  if (!state.accounts.length) {
    box.innerHTML = '<div class="empty">还没有账号，请先到「账号管理」添加</div>';
  } else {
    box.innerHTML = state.accounts.map((a) => `<label class="picker-item ${state.selected.has(a.id) ? 'checked' : ''}">
      <input type="checkbox" value="${a.id}" ${state.selected.has(a.id) ? 'checked' : ''} />
      <span class="picker-name">${escapeHtml(a.name)}</span>
      <span class="tag">${escapeHtml(a.platformName)}</span>
      ${(() => { const b = loginBadge(a); return `<span class="picker-meta ${b.cls}" title="${escapeHtml(b.title)}">${b.text}</span>`; })()}
    </label>`).join('');
    box.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.onchange = () => {
      cb.checked ? state.selected.add(cb.value) : state.selected.delete(cb.value);
      cb.closest('.picker-item').classList.toggle('checked', cb.checked);
      updateSelectedCount();
    });
  }
  updateSelectedCount();
}

function updateSelectedCount() {
  $('selected-count').textContent = `已选 ${state.selected.size} 个账号`;
}

function renderAccounts() {
  const box = $('account-list');
  if (!state.accounts.length) {
    box.innerHTML = '<div class="panel empty">还没有添加账号。选择平台、填写昵称后点「添加账号」，再点「打开登录」扫码一次即可。</div>';
    return;
  }
  box.innerHTML = state.accounts.map((a) => {
    const badge = loginBadge(a);
    return `<div class="account-card">
    <div class="account-card-head">
      <div class="account-card-name">${escapeHtml(a.name)}</div>
      <span class="status ${badge.cls}" title="${escapeHtml(badge.title)}">${badge.text}</span>
    </div>
    <div class="account-card-meta">${escapeHtml(a.platformName)}${a.niche ? ' · 领域：' + escapeHtml(a.niche) : ' · 未设置内容领域'}${a.note ? ' · ' + escapeHtml(a.note) : ''}</div>
    <div class="account-card-meta hint">${escapeHtml(badge.title)}</div>
    <div class="account-actions">
      <button class="mini-btn" data-act="status" data-id="${a.id}">检测登录</button>
      <button class="mini-btn" data-act="niche" data-id="${a.id}">设置领域</button>
      <button class="mini-btn" data-act="login" data-id="${a.id}">打开登录</button>
      <button class="mini-btn" data-act="close" data-id="${a.id}">关闭窗口</button>
      <button class="mini-btn" data-act="inspect" data-id="${a.id}">页面元素诊断</button>
      <button class="mini-btn danger" data-act="remove" data-id="${a.id}">删除</button>
    </div>
  </div>`;
  }).join('');

  box.querySelectorAll('[data-act]').forEach((btn) => btn.onclick = async () => {
    const { act, id } = btn.dataset;
    try {
      if (act === 'status') {
        await refreshLoginStatus(true, id);
      } else if (act === 'niche') {
        const acc = state.accounts.find((x) => x.id === id);
        const niche = prompt('输入该账号的内容领域（逗号分隔，用于创意中心匹配热点）', acc?.niche || '');
        if (niche === null) return;
        await bridge.accountsUpdate(id, niche);
        toast('领域已更新，刷新公开热点后会按新领域排序');
        await loadAll();
      } else if (act === 'login') {
        await bridge.accountsOpen(id, 'login');
        toast('已打开可见登录窗口，请扫码登录；登录完成后点「检测登录」或切回本窗口自动检测');
      } else if (act === 'close') {
        await bridge.accountsClose(id);
        toast('已关闭该账号浏览器窗口');
        await loadAll();
      } else if (act === 'remove') {
        if (!confirm('确定删除该账号及其本地登录态吗？')) return;
        await bridge.accountsRemove(id);
        toast('账号已删除');
        await loadAll();
      } else if (act === 'inspect') {
        await bridge.accountsOpen(id, 'upload');
        const info = await bridge.accountsInspect(id);
        alert(`当前页面：${info.title}\nURL：${info.url}\n\n输入框样本：\n${info.inputs.map((x) => `[${x.tag}${x.type ? ' ' + x.type : ''}] ${x.placeholder || x.name || x.id || x.text}`).slice(0, 15).join('\n')}\n\n按钮样本：\n${info.buttons.map((x) => x.text || x.cls).filter(Boolean).slice(0, 20).join('\n')}`);
      }
    } catch (e) { toast(e.message); }
  });
}

function renderJobs() {
  const box = $('jobs-list');
  if (!state.jobs.length) {
    box.innerHTML = '<div class="empty">暂无发布记录</div>';
    return;
  }
  box.innerHTML = state.jobs.map((j) => `
    <div class="job-card">
      <div class="job-head"><span>${escapeHtml(j.video.title)}</span><span class="hint">${new Date(j.startedAt).toLocaleString('zh-CN', { hour12: false })}</span></div>
      <div class="hint" style="margin-bottom:8px">文件：${escapeHtml(j.video.name)} · 可见范围：${j.video.visibility === 'private' ? '私密' : '公开'}</div>
      ${j.results.map((r) => `<div class="job-result"><span class="${r.status === 'success' ? 'ok' : 'fail'}">${r.status === 'success' ? '✓' : '✗'} ${escapeHtml(r.accountName)}</span><span class="hint">${escapeHtml(r.message)}</span></div>`).join('')}
    </div>`).join('');
}

function openMetricModal(id) {
  const acc = state.accounts.find((a) => a.id === id);
  if (!acc) return;
  const m = latestAccountMetrics()[id] || {};
  state.manualAccountId = id;
  $('metric-modal-title').textContent = `手动录入 · ${acc.name}`;
  $('m-followers').value = m.followers || '';
  $('m-plays').value = m.totalPlays || '';
  $('m-likes').value = m.likes || '';
  $('m-works').value = m.works || '';
  $('metric-modal').classList.add('show');
}

function appendLog(text, cls = '') {
  const box = $('publish-log');
  if (box.textContent === '选择账号和视频后，点「一键全部发送」开始分发。') box.textContent = '';
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${text}`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function renderExperts() {
  const box = $('expert-list');
  if (!state.experts.length) return;
  box.innerHTML = state.experts.map((e) => `<button class="expert-card ${e.id === state.expertId ? 'active' : ''}" data-expert="${e.id}">
    <span class="expert-ico">${escapeHtml(e.icon)}</span>
    <span class="expert-info"><b>${escapeHtml(e.name)}</b><span class="hint">${escapeHtml(e.specialty)}</span></span>
  </button>`).join('');
  box.querySelectorAll('[data-expert]').forEach((btn) => btn.onclick = async () => {
    state.expertId = btn.dataset.expert;
    renderExperts();
    if (state.report) await generateReport(true);
  });
}

function renderReport() {
  const box = $('report-box');
  const r = state.report;
  if (!r) return;
  const s = r.snapshot;
  const levelText = { high: '高优先', mid: '中优先', low: '提示' };
  const delta = (v) => v === null || v === undefined ? '—' : `${v >= 0 ? '+' : ''}${fmt(v)}`;
  box.innerHTML = `
    <div class="report-summary"><b>${escapeHtml(r.expert.name)}视角</b><p>${escapeHtml(r.summary)}</p></div>
    <div class="report-kpis">
      <div><span>识别账号</span><b>${s.totals.accounts}</b></div>
      <div><span>总粉丝</span><b>${fmt(s.totals.followers)}</b></div>
      <div><span>累计播放</span><b>${fmt(s.totals.totalPlays)}</b></div>
      <div><span>发布成功 / 失败</span><b>${s.totals.publishSuccess} / ${s.totals.publishFailed}</b></div>
    </div>
    <div class="report-section"><h4>自动识别的账号</h4>
      ${s.rows.length ? `<div class="table-wrap"><table><thead><tr><th>账号</th><th>平台 / 领域</th><th>粉丝</th><th>较上次</th><th>播放</th><th>近 7 天发布</th></tr></thead><tbody>
      ${s.rows.map((row) => `<tr>
        <td><b>${escapeHtml(row.name)}</b>${row.hasSession ? '' : ' <span class="issue-badge high">未登录</span>'}</td>
        <td>${escapeHtml(row.platformName)}${row.niche ? ' · ' + escapeHtml(row.niche) : ''}</td>
        <td>${row.hasData ? fmt(row.followers) : '<span class="hint">暂无数据</span>'}</td>
        <td>${delta(row.deltaFollowers)}</td>
        <td>${row.hasData ? fmt(row.totalPlays) : '—'}</td>
        <td>${row.lastPublishedAt ? new Date(row.lastPublishedAt).toLocaleDateString('zh-CN') + (daysAgoLocal(row.lastPublishedAt, 7) ? '（近期）' : '（较久）') : '<span class="hint">未发布</span>'}</td>
      </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">尚未添加账号</div>'}
    </div>
    <div class="report-section"><h4>关键问题（${r.issues.length}）</h4>
      ${r.issues.length ? r.issues.map((i) => `<div class="issue-item"><span class="issue-badge ${i.level}">${levelText[i.level]}</span><div><b>${escapeHtml(i.title)}</b><p class="hint">${escapeHtml(i.detail)}</p></div></div>`).join('') : '<div class="hint">暂未发现明显异常，保持当前节奏即可。</div>'}
    </div>
    <div class="report-section"><h4>下一步建议</h4>
      ${r.actions.map((a, idx) => `<div class="action-item"><span class="action-no">${idx + 1}</span><div><b>${escapeHtml(a.title)}</b><p class="hint">${escapeHtml(a.detail)}</p></div></div>`).join('')}
    </div>
    ${r.decisionsUsed.length ? `<div class="report-section"><h4>已沿用的长期记忆</h4><ul class="plain-list">${r.decisionsUsed.map((d) => `<li>${escapeHtml(d.text)}</li>`).join('')}</ul></div>` : ''}
    <details class="report-guard"><summary>合规硬约束（${r.constraints.length} 条）</summary><ul class="plain-list">${r.constraints.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul></details>
    <p class="hint" style="margin-top:10px">${escapeHtml(r.dataNote)}</p>`;
  $('report-meta').textContent = `生成于 ${new Date(r.generatedAt).toLocaleString('zh-CN', { hour12: false })} · 当前专家：${r.expert.name}`;
}

function daysAgoLocal(iso, days) {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && Date.now() - t <= days * 24 * 3600 * 1000;
}

function formatChatText(text) {
  const inline = (s) => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const lines = escapeHtml(text).split(/\r?\n/);
  let html = '';
  let inList = false;
  const closeList = () => { if (inList) { html += '</ul>'; inList = false; } };
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('|') && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
      closeList();
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(cells(lines[i].trim()));
        i++;
      }
      i--;
      html += `<table class="md-table"><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const numbered = line.match(/^\d+[.、)]\s+(.*)$/);
    if (bullet || numbered) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${inline((bullet || numbered)[1])}</li>`;
      continue;
    }
    closeList();
    if (!line) html += '<div class="md-gap"></div>';
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) html += '<div class="md-hr"></div>';
    else if (/^#{1,4}\s+/.test(line)) html += `<div class="md-h">${inline(line.replace(/^#{1,4}\s+/, ''))}</div>`;
    else if (/^>\s?/.test(line)) html += `<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`;
    else html += `<p>${inline(line)}</p>`;
  }
  closeList();
  return html;
}

function renderChat() {
  const box = $('chat-box');
  if (!state.chat.length) {
    box.innerHTML = '<div class="empty">可以问「哪个账号表现最好」「下周发什么」「为什么有发布失败」，回答会带上当前专家视角与长期记忆。</div>';
    return;
  }
  box.innerHTML = state.chat.map((m) => `<div class="chat-msg ${m.role}">
    <div class="chat-bubble">${m.role === 'user' ? escapeHtml(m.text).replace(/\n/g, '<br>') : formatChatText(m.text)}</div>
    ${m.meta ? `<div class="chat-meta">${escapeHtml(m.meta)}</div>` : ''}
  </div>`).join('');
  box.scrollTop = box.scrollHeight;
}

function renderMemory() {
  const box = $('memory-list');
  const list = state.memory?.decisions || [];
  if (!list.length) {
    box.innerHTML = '<div class="empty">还没有长期记忆。把已定下的运营决定记下来，之后就不用反复交代。</div>';
    return;
  }
  box.innerHTML = list.map((d) => `<div class="memory-item">
    <span>${escapeHtml(d.text)}</span>
    <button class="mini-btn danger" data-mem-del="${d.id}">删除</button>
  </div>`).join('');
  box.querySelectorAll('[data-mem-del]').forEach((btn) => btn.onclick = async () => {
    state.memory = await bridge.memoryRemove(btn.dataset.memDel);
    renderMemory();
    toast('已移除该条记忆');
    if (state.report) await generateReport(true);
  });
}

function populateAiModels(preferred) {
  const sel = $('ai-model');
  if (!sel) return;
  const models = state.aiModels || [];
  const cur = preferred || sel.value || '';
  sel.innerHTML = '<option value="__auto__">自动选择（推荐）</option>' +
    models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
  if (cur === '__auto__' || !cur) sel.value = '__auto__';
  else if (models.includes(cur)) sel.value = cur;
  else if (models.length) sel.value = '__auto__';
  else {
    sel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(cur)}">${escapeHtml(cur)}（当前配置）</option>`);
    sel.value = cur;
  }
}

function updateAiStatus() {
  const cfg = state.aiConfig || {};
  const active = Boolean(cfg.endpoint && cfg.model && cfg.hasKey);
  $('ai-status').textContent = active ? `已接入自配模型：${cfg.model}（问答将使用该接口）` : '当前为纯本地规则引擎，不联网、不上传数据';
  $('assistant-source').textContent = active ? `已接入模型 ${cfg.model} · 可随时清除` : '本地规则引擎 · 默认不联网';
}

function renderAiConfig() {
  const cfg = state.aiConfig || {};
  $('ai-endpoint').value = cfg.endpoint || '';
  populateAiModels(cfg.model || '__auto__');
  updateAiStatus();
  if (cfg.endpoint && cfg.hasKey && !state.aiModels.length) loadAiModels(true);
}

let aiModelsLoading = false;

async function loadAiModels(quiet = false) {
  if (aiModelsLoading) return;
  const endpoint = $('ai-endpoint').value.trim();
  const apiKey = $('ai-key').value.trim();
  if (!endpoint) { if (!quiet) toast('请先填写接口地址（Base URL）'); return; }
  if (!apiKey && !state.aiConfig?.hasKey) { if (!quiet) toast('请先填写 API Key'); return; }
  aiModelsLoading = true;
  const status = $('ai-status');
  const prevStatus = status.textContent;
  status.textContent = '正在获取模型列表...';
  try {
    const res = await bridge.aiModels({ endpoint, apiKey });
    state.aiModels = Array.isArray(res.models) ? res.models : [];
    populateAiModels($('ai-model').value);
    status.textContent = `已获取 ${state.aiModels.length} 个模型${res.autoModel ? '，自动推荐：' + res.autoModel : ''}`;
    if (!quiet) toast(`已获取 ${state.aiModels.length} 个模型`);
  } catch (e) {
    status.textContent = prevStatus;
    if (!quiet) toast(e.message);
  } finally {
    aiModelsLoading = false;
  }
}

function renderAssistant() {
  renderExperts();
  renderReport();
  renderChat();
  renderMemory();
  renderAiConfig();
}

async function generateReport(quiet = false) {
  const btn = $('btn-gen-report');
  btn.disabled = true;
  try {
    state.report = await bridge.assistantReport(state.expertId);
    renderReport();
    if (!quiet) toast('运营日报已生成');
  } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}

function autoResizeQuestion() {
  const ta = $('assistant-question');
  if (!ta) return;
  ta.style.height = 'auto';
  const next = Math.min(Math.max(ta.scrollHeight, 108), 260);
  ta.style.height = `${next}px`;
  ta.style.overflowY = ta.scrollHeight > 260 ? 'auto' : 'hidden';
}

async function askQuestion(question) {
  const q = String(question || '').trim();
  if (!q) return;
  state.chat.push({ role: 'user', text: q });
  renderChat();
  const input = $('assistant-question');
  const askBtn = $('btn-ask');
  input.value = '';
  autoResizeQuestion();
  input.disabled = true;
  askBtn.disabled = true;
  askBtn.textContent = '思考中…';
  try {
    const res = await bridge.assistantAsk(q, state.expertId);
    const metaParts = [res.expert?.name, res.source === 'model' ? `模型 ${res.model}` : '本地分析'];
    if (res.fallbackReason) metaParts.push(res.fallbackReason);
    state.chat.push({ role: 'assistant', text: res.answer, meta: metaParts.filter(Boolean).join(' · ') });
  } catch (e) {
    state.chat.push({ role: 'assistant', text: `回答失败：${e.message}`, meta: '错误' });
  } finally {
    input.disabled = false;
    askBtn.disabled = false;
    askBtn.textContent = '发送';
    renderChat();
    input.focus();
  }
}

function syncSilentUI() {
  const checked = Boolean(state.info?.silentPublish);
  if ($('single-silent')) $('single-silent').checked = checked;
  if ($('distribute-silent')) $('distribute-silent').checked = checked;
}

function newSingleWindow(index) {
  return {
    id: `win_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `分发窗口 ${index}`,
    videoPath: '',
    title: '',
    desc: '',
    tags: '',
    visibility: 'public',
    platforms: [],
    accountIds: state.accounts.map((a) => a.id),
  };
}

function ensureSingleWindows() {
  if (!state.singleWindows.length) {
    state.singleWindows.push(newSingleWindow(1));
    state.singleActiveId = state.singleWindows[0].id;
  }
  if (!state.singleWindows.some((w) => w.id === state.singleActiveId)) {
    state.singleActiveId = state.singleWindows[0].id;
  }
}

function activeSingleWindow() {
  ensureSingleWindows();
  return state.singleWindows.find((w) => w.id === state.singleActiveId);
}

function singleAccountsFor(win) {
  return state.accounts.filter((a) => !win.platforms.length || win.platforms.includes(a.platform));
}

function selectedSingleAccounts(win) {
  return singleAccountsFor(win).filter((a) => win.accountIds.includes(a.id));
}

function renderSingle() {
  ensureSingleWindows();
  const win = activeSingleWindow();

  $('single-tabs').innerHTML = state.singleWindows.map((w) => `<span class="window-tab ${w.id === win.id ? 'active' : ''}" data-win="${w.id}" title="双击重命名">
    <span class="window-tab-name">${escapeHtml(w.name)}</span>
    <span class="window-tab-count">${selectedSingleAccounts(w).length} 个账号</span>
    ${state.singleWindows.length > 1 ? `<button class="window-tab-del" data-win-del="${w.id}" title="删除窗口">×</button>` : ''}
  </span>`).join('');

  $('single-tabs').querySelectorAll('[data-win]').forEach((tab) => {
    tab.onclick = (e) => {
      if (e.target?.dataset?.winDel) return;
      if (state.singleActiveId !== tab.dataset.win) {
        state.singleActiveId = tab.dataset.win;
        renderSingle();
      }
    };
    tab.ondblclick = (e) => {
      if (e.target?.dataset?.winDel) return;
      const target = state.singleWindows.find((w) => w.id === tab.dataset.win);
      if (!target) return;
      const next = prompt('重命名分发窗口', target.name);
      if (next === null) return;
      const trimmed = next.trim();
      if (trimmed) target.name = trimmed.slice(0, 30);
      renderSingle();
    };
  });
  $('single-tabs').querySelectorAll('[data-win-del]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      if (state.singleWindows.length <= 1) return toast('至少保留一个分发窗口');
      state.singleWindows = state.singleWindows.filter((w) => w.id !== btn.dataset.winDel);
      if (state.singleActiveId === btn.dataset.winDel) state.singleActiveId = state.singleWindows[0].id;
      renderSingle();
      toast('已删除该分发窗口');
    };
  });

  $('single-window-label').textContent = `当前窗口：${win.name}`;
  $('single-video-path').value = win.videoPath;
  $('single-video-title').value = win.title;
  $('single-video-desc').value = win.desc;
  $('single-video-tags').value = win.tags;
  $('single-video-visibility').value = win.visibility;

  const platforms = state.info?.platforms || [];
  $('single-platforms').innerHTML = `<button class="platform-chip ${!win.platforms.length ? 'active' : ''}" data-platform="all">全部平台</button>` +
    platforms.map((p) => `<button class="platform-chip ${win.platforms.includes(p.id) ? 'active' : ''}" data-platform="${p.id}">${win.platforms.includes(p.id) ? '✓ ' : ''}${escapeHtml(p.name)}</button>`).join('');
  $('single-platforms').querySelectorAll('[data-platform]').forEach((btn) => {
    btn.onclick = () => {
      const pid = btn.dataset.platform;
      if (pid === 'all') {
        win.platforms = [];
      } else if (win.platforms.includes(pid)) {
        win.platforms = win.platforms.filter((p) => p !== pid);
        const ids = state.accounts.filter((a) => a.platform === pid).map((a) => a.id);
        win.accountIds = win.accountIds.filter((id) => !ids.includes(id));
      } else {
        win.platforms = [...win.platforms, pid];
        const ids = state.accounts.filter((a) => a.platform === pid).map((a) => a.id);
        win.accountIds = Array.from(new Set([...win.accountIds, ...ids]));
      }
      renderSingle();
    };
  });

  const picker = $('single-account-picker');
  const accounts = singleAccountsFor(win);
  if (!state.accounts.length) {
    picker.innerHTML = '<div class="empty">还没有账号，请先到「账号管理」添加</div>';
  } else if (!accounts.length) {
    picker.innerHTML = '<div class="empty">所选平台下还没有账号，请到「账号管理」添加，或切换其他平台</div>';
  } else {
    picker.innerHTML = accounts.map((a) => `<label class="picker-item ${win.accountIds.includes(a.id) ? 'checked' : ''}">
      <input type="checkbox" value="${a.id}" ${win.accountIds.includes(a.id) ? 'checked' : ''} />
      <span class="picker-name">${escapeHtml(a.name)}</span>
      <span class="tag">${escapeHtml(a.platformName)}</span>
      ${(() => { const b = loginBadge(a); return `<span class="picker-meta ${b.cls}" title="${escapeHtml(b.title)}">${b.text}</span>`; })()}
    </label>`).join('');
    picker.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.onchange = () => {
      if (cb.checked) {
        if (!win.accountIds.includes(cb.value)) win.accountIds.push(cb.value);
      } else {
        win.accountIds = win.accountIds.filter((id) => id !== cb.value);
      }
      cb.closest('.picker-item').classList.toggle('checked', cb.checked);
      updateSingleCount(win);
      renderSingleTabs(win);
    });
  }
  updateSingleCount(win);
  syncSilentUI();
  setSingleBusy(state.singleRunning);
}

function renderSingleTabs(win) {
  $('single-tabs').querySelectorAll('[data-win]').forEach((tab) => {
    const w = state.singleWindows.find((x) => x.id === tab.dataset.win);
    const countEl = tab.querySelector('.window-tab-count');
    if (w && countEl) countEl.textContent = `${selectedSingleAccounts(w).length} 个账号`;
  });
}

function updateSingleCount(win) {
  const selected = selectedSingleAccounts(win);
  const total = singleAccountsFor(win).length;
  $('single-selected-count').textContent = `已选 ${selected.length} 个账号（当前平台可选 ${total} 个）`;
}

function setSingleBusy(busy) {
  const runBtn = $('btn-single-run');
  const runAllBtn = $('btn-single-run-all');
  if (runBtn) runBtn.disabled = busy;
  if (runAllBtn) runAllBtn.disabled = busy;
}

function appendSingleLog(text, cls = '') {
  const box = $('single-log');
  if (box.textContent.startsWith('新增分发窗口')) box.textContent = '';
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${text}`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function buildSingleTask(win) {
  const selected = selectedSingleAccounts(win);
  return {
    taskId: win.id,
    windowId: win.id,
    windowName: win.name,
    accountIds: selected.map((a) => a.id),
    payload: {
      filePath: win.videoPath,
      title: win.title.trim(),
      description: win.desc.trim(),
      tags: win.tags.split(/[,，\s]+/).filter(Boolean),
      visibility: win.visibility,
    },
  };
}

function validateSingleWindows(windows) {
  for (const win of windows) {
    if (!win.videoPath) return `「${win.name}」请先选择视频文件`;
    if (!selectedSingleAccounts(win).length) return `「${win.name}」请至少选择一个要分发的账号`;
  }
  return null;
}

async function runSingleWindows(windows) {
  if (state.singleRunning) return;
  const err = validateSingleWindows(windows);
  if (err) return toast(err);
  state.singleRunning = true;
  setSingleBusy(true);
  try {
    appendSingleLog(`开始并行分发：${windows.length} 个窗口，共 ${windows.reduce((s, w) => s + selectedSingleAccounts(w).length, 0)} 个账号`);
    const results = await bridge.publishRunBatch(windows.map(buildSingleTask));
    let totalOk = 0;
    let totalAll = 0;
    for (const r of results) {
      const ok = (r.job.results || []).filter((x) => x.status === 'success').length;
      const all = (r.job.results || []).length;
      totalOk += ok;
      totalAll += all;
      appendSingleLog(`窗口「${r.windowName}」完成：成功 ${ok} / ${all}`, ok === all ? 'log-ok' : 'log-err');
    }
    appendSingleLog(`全部分发窗口执行完成：成功 ${totalOk} / ${totalAll}`, totalOk === totalAll ? 'log-ok' : 'log-err');
    toast(`并行分发完成：成功 ${totalOk} / ${totalAll}`);
    await loadAll();
  } catch (e) {
    appendSingleLog(`分发失败：${e.message}`, 'log-err');
    toast(e.message);
  } finally {
    state.singleRunning = false;
    setSingleBusy(false);
  }
}

function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((b) => b.onclick = () => switchView(b.dataset.view));
  $('btn-open-data').onclick = () => bridge.openDataDir();

  if ($('btn-data-dir-choose')) {
    $('btn-data-dir-choose').onclick = async () => {
      try {
        const dir = await bridge.dataDirChoose();
        if (dir) $('data-dir-input').value = dir;
      } catch (e) { toast(e.message); }
    };
    $('btn-data-dir-save').onclick = () => {
      const dir = $('data-dir-input').value.trim();
      if (!dir) return toast('请先选择或填写数据目录');
      applyDataDir(dir, $('data-dir-migrate').checked);
    };
    $('btn-data-dir-reset').onclick = () => {
      const def = state.info?.defaultDataDir;
      if (!def) return;
      $('data-dir-input').value = def;
      applyDataDir(def, $('data-dir-migrate').checked);
    };
    $('btn-data-dir-open').onclick = () => bridge.openDataDir();
  }
  $('btn-clear-single-log').onclick = () => {
    const box = $('single-log');
    box.textContent = '';
    box.scrollTop = 0;
    toast('已清除执行日志');
  };
  $('btn-clear-publish-log').onclick = () => {
    const box = $('publish-log');
    box.textContent = '';
    box.scrollTop = 0;
    toast('已清除执行日志');
  };

  $('btn-add-account').onclick = async () => {
    const platform = $('new-platform').value;
    const name = $('new-name').value.trim();
    const niche = $('new-niche').value.trim();
    try {
      const acc = await bridge.accountsAdd({ platform, name, niche });
      $('new-name').value = '';
      $('new-niche').value = '';
      toast(`已添加账号「${acc.name}」，请点击「打开登录」完成一次登录`);
      await loadAll();
    } catch (e) { toast(e.message); }
  };

  $('creative-account').onchange = (e) => {
    state.creativeFilter = e.target.value;
    if (state.creativeLoaded) renderCreative();
  };

  $('btn-fetch-creative').onclick = async () => {
    const btn = $('btn-fetch-creative');
    btn.disabled = true;
    $('creative-status').textContent = '正在获取公开热榜（不带登录态、仅白名单公开来源）…';
    try {
      const data = await bridge.creativeFetch(true);
      state.creative = data.items;
      state.creativeStatus = data;
      state.creativeLoaded = true;
      renderCreative();
      toast(`已获取 ${data.items.length} 条公开热点并生成拍摄建议`);
    } catch (e) {
      $('creative-status').textContent = `获取失败：${e.message}`;
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  };

  $('btn-select-all').onclick = () => {
    if (state.selected.size === state.accounts.length) state.selected.clear();
    else state.accounts.forEach((a) => state.selected.add(a.id));
    renderPicker();
  };

  $('btn-choose-video').onclick = async () => {
    const p = await bridge.chooseVideo();
    if (p) {
      $('video-path').value = p;
      if (!$('video-title').value) $('video-title').value = p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    }
  };

  $('btn-publish').onclick = async () => {
    const filePath = $('video-path').value;
    if (!filePath) return toast('请先选择视频文件');
    if (!state.selected.size) return toast('请至少选择一个账号');
    const payload = {
      filePath,
      title: $('video-title').value.trim(),
      description: $('video-desc').value.trim(),
      tags: $('video-tags').value.split(/[,，\s]+/).filter(Boolean),
      visibility: $('video-visibility').value,
    };
    const btn = $('btn-publish');
    btn.disabled = true;
    $('publish-log').textContent = '';
    appendLog(`开始分发：${state.selected.size} 个账号，视频 ${payload.title}`);
    try {
      const job = await bridge.publishRun(Array.from(state.selected), payload);
      const ok = job.results.filter((r) => r.status === 'success').length;
      appendLog(`分发完成：成功 ${ok} / ${job.results.length}`, ok === job.results.length ? 'log-ok' : 'log-err');
      await loadAll();
    } catch (e) {
      appendLog(`分发失败：${e.message}`, 'log-err');
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  };

  bridge.on('publish:progress', (p) => {
    if (p.status === 'running') appendLog(p.message);
    else if (p.result) appendLog(`${p.result.status === 'success' ? '✓' : '✗'} ${p.result.accountName}：${p.result.message}`, p.result.status === 'success' ? 'log-ok' : 'log-err');
  });

  $('btn-refresh-metrics').onclick = async () => {
    if (!state.accounts.length) return toast('请先添加账号');
    const btn = $('btn-refresh-metrics');
    btn.disabled = true;
    toast('正在逐个打开各账号后台采集数据…');
    try {
      await bridge.metricsRefresh();
      await loadAll();
      toast('数据汇总已更新');
    } catch (e) { toast(e.message); } finally { btn.disabled = false; }
  };

  bridge.on('metrics:progress', (p) => {
    if (p.status === 'success') appendLog(`数据已更新：${p.accountId}`, 'log-ok');
    else if (p.status === 'failed') appendLog(`数据采集失败：${p.accountId} ${p.message}`, 'log-err');
  });

  $('btn-metric-cancel').onclick = () => $('metric-modal').classList.remove('show');
  $('btn-metric-save').onclick = async () => {
    await bridge.metricsSet(state.manualAccountId, {
      followers: $('m-followers').value,
      totalPlays: $('m-plays').value,
      likes: $('m-likes').value,
      works: $('m-works').value,
    });
    $('metric-modal').classList.remove('show');
    toast('数据已保存');
    await loadAll();
  };

  $('btn-gen-report').onclick = () => generateReport();
  $('btn-dashboard-report').onclick = () => { switchView('assistant'); generateReport(true); };
  $('btn-jobs-review').onclick = () => { switchView('assistant'); askQuestion('复盘最近的发布记录与失败原因，并给出下一步建议'); };

  $('btn-ask').onclick = () => askQuestion($('assistant-question').value);
  $('assistant-question').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      askQuestion($('assistant-question').value);
    }
  };
  $('assistant-question').oninput = autoResizeQuestion;
  document.querySelectorAll('[data-q]').forEach((btn) => btn.onclick = () => askQuestion(btn.dataset.q));
  $('btn-chat-clear').onclick = () => { state.chat = []; renderChat(); };

  $('btn-memory-add').onclick = async () => {
    const input = $('memory-input');
    const text = input.value.trim();
    if (!text) return toast('请输入要记住的运营决定');
    try {
      state.memory = await bridge.memoryAdd(text);
      input.value = '';
      renderMemory();
      toast('已写入长期记忆，日报与回答会自动沿用');
      if (state.report) await generateReport(true);
    } catch (e) { toast(e.message); }
  };

  $('btn-ai-save').onclick = async () => {
    const btn = $('btn-ai-save');
    const endpoint = $('ai-endpoint').value.trim();
    const selected = $('ai-model').value;
    const apiKey = $('ai-key').value.trim();
    if (!endpoint) return toast('请填写接口地址（Base URL）');
    if (!apiKey && !state.aiConfig?.hasKey) return toast('请填写 API Key');
    btn.disabled = true;
    try {
      state.aiConfig = await bridge.aiConfigSet({
        endpoint,
        model: selected === '__auto__' ? '' : selected,
        apiKey,
      });
      $('ai-key').value = '';
      renderAiConfig();
      toast(state.aiConfig.model ? `模型配置已保存：${state.aiConfig.model}` : '模型配置已保存到本机');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  };

  $('btn-ai-refresh').onclick = () => loadAiModels(false);

  $('btn-ai-clear').onclick = async () => {
    try {
      state.aiConfig = await bridge.aiConfigSet({ clearKey: true });
      state.aiModels = [];
      $('ai-key').value = '';
      renderAiConfig();
      toast('已清除 API Key，恢复纯本地分析');
    } catch (e) { toast(e.message); }
  };

  const onSilentChange = async (e) => {
    const checked = e.target.checked;
    try {
      const res = await bridge.setSilentPublish(checked);
      state.info.silentPublish = res.silentPublish;
      syncSilentUI();
      toast(res.silentPublish ? '已开启后台静默上传：不再弹出浏览器窗口' : '已关闭后台静默上传：发布时会显示浏览器窗口，便于人工确认');
    } catch (err) {
      e.target.checked = !checked;
      toast(err.message);
    }
  };
  $('single-silent').onchange = onSilentChange;
  $('distribute-silent').onchange = onSilentChange;

  $('btn-single-add').onclick = () => {
    const win = newSingleWindow(state.singleWindows.length + 1);
    state.singleWindows.push(win);
    state.singleActiveId = win.id;
    renderSingle();
    toast(`已新增「${win.name}」，可单独设置视频、文案与平台`);
  };
  $('btn-single-choose-video').onclick = async () => {
    const p = await bridge.chooseVideo();
    if (!p) return;
    const win = activeSingleWindow();
    win.videoPath = p;
    $('single-video-path').value = p;
    if (!win.title) {
      win.title = p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
      $('single-video-title').value = win.title;
    }
  };
  $('single-video-title').oninput = (e) => { activeSingleWindow().title = e.target.value; };
  $('single-video-desc').oninput = (e) => { activeSingleWindow().desc = e.target.value; };
  $('single-video-tags').oninput = (e) => { activeSingleWindow().tags = e.target.value; };
  $('single-video-visibility').onchange = (e) => { activeSingleWindow().visibility = e.target.value; };
  $('btn-single-select-all').onclick = () => {
    const win = activeSingleWindow();
    const accounts = singleAccountsFor(win);
    if (accounts.length && accounts.every((a) => win.accountIds.includes(a.id))) {
      win.accountIds = win.accountIds.filter((id) => !accounts.some((a) => a.id === id));
    } else {
      win.accountIds = Array.from(new Set([...win.accountIds, ...accounts.map((a) => a.id)]));
    }
    renderSingle();
  };
  $('btn-single-run').onclick = () => runSingleWindows([activeSingleWindow()]);
  $('btn-single-run-all').onclick = () => runSingleWindows(state.singleWindows);

  bridge.on('publish:batch-progress', (p) => {
    const tag = p.windowName ? `[${p.windowName}] ` : '';
    if (p.status === 'window-start') appendSingleLog(`${tag}${p.message || '开始分发'}`);
    else if (p.status === 'running') appendSingleLog(`${tag}${p.message}`);
    else if (p.result) appendSingleLog(`${tag}${p.result.status === 'success' ? '✓' : '✗'} ${p.result.accountName}：${p.result.message}`, p.result.status === 'success' ? 'log-ok' : 'log-err');
  });

  window.addEventListener('resize', () => { if ($('view-dashboard').classList.contains('active')) drawTrend(); });
  window.addEventListener('focus', () => { refreshLoginStatus(false).catch(() => {}); });
}

async function refreshLoginStatus(manual = false, onlyId = null) {
  if (!manual && Date.now() - state.lastLoginCheckAt < 8000) return;
  if (state.loginChecking) {
    if (manual) toast('正在检测登录状态，请稍候…');
    return;
  }
  if (!state.accounts.length) {
    if (manual) toast('还没有账号可检测');
    return;
  }
  state.lastLoginCheckAt = Date.now();
  state.loginChecking = true;
  renderAccounts();
  renderPicker();
  renderSingle();
  try {
    const res = await bridge.accountsCheck(onlyId || undefined);
    for (const acc of state.accounts) {
      if (res && res[acc.id]) acc.login = res[acc.id];
    }
    const expired = state.accounts.filter((a) => a.login && a.login.ok === false);
    if (manual) {
      if (onlyId) {
        const target = state.accounts.find((a) => a.id === onlyId);
        const ok = target?.login?.ok;
        toast(ok ? `「${target.name}」登录状态正常` : `「${target?.name || '账号'}」登录已失效：${target?.login?.reason || '请重新扫码登录'}`);
      } else {
        toast(expired.length ? `检测完成：${expired.length} 个账号登录已过期，请点「打开登录」重新扫码` : '检测完成：全部账号登录正常');
      }
    } else if (expired.length) {
      toast(`检测到 ${expired.length} 个账号登录已过期，请到「账号管理」点「打开登录」重新扫码`);
    }
  } catch (e) {
    if (manual) toast(`检测失败：${e.message}`);
  } finally {
    state.loginChecking = false;
    renderAccounts();
    renderPicker();
    renderSingle();
  }
}

bindEvents();
loadAll().catch((e) => toast('初始化失败：' + e.message));
