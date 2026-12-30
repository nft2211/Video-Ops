const bridge = window.api;
const state = {
  info: null,
  accounts: [],
  metrics: [],
  jobs: [],
  selected: new Set(),
  manualAccountId: null,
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
    distribute: ['一键分发', '选好平台和账号，点一次全部发送'],
    accounts: ['账号管理', '每个账号独立保存登录态，不用来回切换登录'],
    jobs: ['发布记录', '查看历次分发结果与失败原因'],
  };
  $('view-title').textContent = titles[view][0];
  $('view-subtitle').textContent = titles[view][1];
  if (view === 'dashboard') drawTrend();
}

async function loadAll() {
  const [info, accounts, metrics, jobs] = await Promise.all([
    bridge.appInfo(), bridge.accountsList(), bridge.metricsList(), bridge.jobsList(),
  ]);
  state.info = info;
  state.accounts = accounts;
  state.metrics = metrics.sort((a, b) => a.date.localeCompare(b.date));
  state.jobs = jobs;
  $('app-version').textContent = `v${info.version} · 数据目录：${info.dataDir}`;
  for (const acc of accounts) if (!state.selected.has(acc.id)) state.selected.add(acc.id);
  for (const id of Array.from(state.selected)) {
    if (!accounts.some((a) => a.id === id)) state.selected.delete(id);
  }
  $('new-platform').innerHTML = info.platforms.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  renderDashboard();
  renderAccounts();
  renderPicker();
  renderJobs();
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
      <span class="picker-meta">${a.hasSession ? '已登录' : '待登录'}</span>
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
  box.innerHTML = state.accounts.map((a) => `<div class="account-card">
    <div class="account-card-head">
      <div class="account-card-name">${escapeHtml(a.name)}</div>
      <span class="status ${a.hasSession ? 'ready' : 'wait'}">${a.hasSession ? '已保存登录态' : '待登录'}</span>
    </div>
    <div class="account-card-meta">${escapeHtml(a.platformName)}${a.note ? ' · ' + escapeHtml(a.note) : ''}</div>
    <div class="account-actions">
      <button class="mini-btn" data-act="login" data-id="${a.id}">打开登录</button>
      <button class="mini-btn" data-act="close" data-id="${a.id}">关闭窗口</button>
      <button class="mini-btn" data-act="inspect" data-id="${a.id}">页面元素诊断</button>
      <button class="mini-btn danger" data-act="remove" data-id="${a.id}">删除</button>
    </div>
  </div>`).join('');

  box.querySelectorAll('[data-act]').forEach((btn) => btn.onclick = async () => {
    const { act, id } = btn.dataset;
    try {
      if (act === 'login') {
        await bridge.accountsOpen(id, 'login');
        toast('已打开独立登录窗口，登录完成后可点「关闭窗口」');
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

function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((b) => b.onclick = () => switchView(b.dataset.view));
  $('btn-open-data').onclick = () => bridge.openDataDir();

  $('btn-add-account').onclick = async () => {
    const platform = $('new-platform').value;
    const name = $('new-name').value.trim();
    try {
      const acc = await bridge.accountsAdd({ platform, name });
      $('new-name').value = '';
      toast(`已添加账号「${acc.name}」，请点击「打开登录」完成一次登录`);
      await loadAll();
    } catch (e) { toast(e.message); }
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

  window.addEventListener('resize', () => { if ($('view-dashboard').classList.contains('active')) drawTrend(); });
}

bindEvents();
loadAll().catch((e) => toast('初始化失败：' + e.message));
