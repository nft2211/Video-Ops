const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const browser = require('./browser');
const { adapters, byId } = require('./platforms');
const common = require('./platforms/common');
const { fetchPublicHotLists, SOURCES } = require('./sources/publicHot');
const { buildIdea, rankAndSuggest } = require('./ideas');
const { listExperts, recommendExperts } = require('./experts');
const { generateReport, askAssistant } = require('./assistant');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    title: 'Video Ops',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('console-message', (_, level, message, line, sourceId) => {
    store.log(`[renderer console:${level}] ${sourceId}:${line} ${message}`);
  });
  mainWindow.webContents.on('preload-error', (_, preloadPath, error) => {
    store.log(`[preload-error] ${preloadPath} ${error.message}`);
  });
  mainWindow.webContents.on('did-fail-load', (_, code, description, url) => {
    store.log(`[did-fail-load] ${code} ${description} ${url}`);
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  store.init(app);
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', async () => {
  await browser.closeAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function notify(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

const accountLocks = new Map();

// 同一账号的浏览器配置目录只能被一个发布任务占用，避免多个分发窗口同时争抢同一 profile。
function withAccountLock(accountId, fn) {
  const prev = accountLocks.get(accountId) || Promise.resolve();
  const run = prev.then(fn, fn);
  accountLocks.set(accountId, run.then(() => {}, () => {}));
  return run;
}

function normalizeVideoPayload(payload, windowName = '') {
  if (!payload?.filePath || !fs.existsSync(payload.filePath)) {
    throw new Error(`${windowName ? `「${windowName}」` : ''}视频文件不存在`);
  }
  return {
    path: payload.filePath,
    filePath: payload.filePath,
    name: path.basename(payload.filePath),
    title: payload.title || path.basename(payload.filePath, path.extname(payload.filePath)),
    description: payload.description || '',
    tags: Array.isArray(payload.tags) ? payload.tags : String(payload.tags || '').split(/[,，\s]+/).filter(Boolean),
    visibility: payload.visibility || 'public',
  };
}

async function performPublish(video, accounts, onEvent) {
  const job = { id: store.newId('job'), startedAt: new Date().toISOString(), video, results: [] };
  for (const account of accounts) {
    onEvent({ jobId: job.id, accountId: account.id, status: 'running', message: '正在打开发布页…' });
    const item = await withAccountLock(account.id, async () => {
      try {
        const adapter = byId[account.platform];
        if (!adapter) throw new Error('平台适配器不存在');
        const context = await browser.openContext(account);
        const result = await adapter.publish(context, video);
        const okItem = {
          accountId: account.id,
          accountName: account.name,
          platform: account.platform,
          status: 'success',
          message: result.note || '已执行发布流程',
          url: result.url,
          finishedAt: new Date().toISOString(),
        };
        store.log(`[publish] OK ${job.id} ${account.name}: ${result.note || ''}`);
        try { store.setAccountLoginState(account.id, { ok: true, reason: '登录有效' }); } catch (_) {}
        return okItem;
      } catch (err) {
        let shot = null;
        try {
          const ctx = await browser.openContext(account);
          shot = await browser.screenshot(ctx.pages()[0], account.platform);
        } catch (_) {}
        if (store.readJSON('settings.json', {}).silentPublish) {
          try { await browser.closeContext(account.id); } catch (_) {}
        }
        store.log(`[publish] FAIL ${job.id} ${account.name}: ${err.message}`);
        if (err.code === 'NEED_LOGIN' || /未登录或登录已过期|请先登录/.test(err.message || '')) {
          try { store.setAccountLoginState(account.id, { ok: false, reason: '登录已过期，需要重新扫码登录' }); } catch (_) {}
        }
        return {
          accountId: account.id,
          accountName: account.name,
          platform: account.platform,
          status: 'failed',
          message: err.message,
          screenshot: shot,
          finishedAt: new Date().toISOString(),
        };
      }
    });
    job.results.push(item);
    onEvent({ jobId: job.id, result: item });
  }
  job.finishedAt = new Date().toISOString();
  return job;
}

const NON_CHAT_MODEL_RE = /(embed|rerank|ocr|asr|whisper|speech|tts|voice|audio|image|video|kolors|cosyvoice|sensevoice|moderation)/i;
const AUTO_MODEL_PREFERENCE = [
  /deepseek.*flash/i,
  /(glm|z-ai|zhipu).*flash/i,
  /(hunyuan|hy).*flash/i,
  /qwen.*flash/i,
  /(qwen|glm|deepseek|llama).*(8b|9b|7b|4b)/i,
  /(flash|mini|small|lite|turbo|air)/i,
];

function normalizeEndpoint(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function autoPickModel(models = []) {
  const list = models.filter((id) => typeof id === 'string' && id.trim());
  const pool = list.filter((id) => !/^(Pro|LoRA)\//i.test(id) && !NON_CHAT_MODEL_RE.test(id));
  for (const re of AUTO_MODEL_PREFERENCE) {
    const hit = pool.find((id) => re.test(id));
    if (hit) return hit;
  }
  return pool[0] || list[0] || '';
}

async function readErrorDetail(res) {
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      const d = json?.error?.message || json?.message || json?.error;
      if (d) return String(d).slice(0, 120);
    } catch (_) {}
    return String(text || '').slice(0, 120);
  } catch (_) {
    return '';
  }
}

async function fetchProviderModels(endpoint, apiKey) {
  const base = normalizeEndpoint(endpoint);
  if (!/^https?:\/\//.test(base)) throw new Error('接口地址需以 http:// 或 https:// 开头');
  let res;
  try {
    res = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new Error(`无法连接模型接口（${err.name === 'TimeoutError' ? '请求超时' : err.message}）`);
  }
  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new Error(`获取模型列表失败（HTTP ${res.status}${detail ? '：' + detail : ''}）`);
  }
  const data = await res.json();
  const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : Array.isArray(data) ? data : [];
  const ids = [...new Set(raw.map((x) => (typeof x === 'string' ? x : x?.id || x?.name)).filter((x) => typeof x === 'string' && x.trim()))];
  if (!ids.length) throw new Error('接口未返回可用模型列表');
  const chat = ids.filter((id) => !NON_CHAT_MODEL_RE.test(id));
  return chat.length ? chat : ids;
}

async function checkAccountLogin(account) {
  const adapter = byId[account.platform];
  if (!adapter) return { ok: false, reason: '不支持的平台' };
  const active = browser.getActiveContextInfo(account.id);
  let created = false;
  try {
    if (active && !active.headless) {
      // 可见窗口可能正在扫码登录，不跳转页面，只读取当前页面判断
      const page = active.context.pages()[0] || (await active.context.newPage());
      const inLogin = await common.isLoginPage(page);
      return { ok: !inLogin, reason: inLogin ? '当前停留在登录页面，尚未登录' : '登录有效' };
    }
    let context = active ? active.context : null;
    if (!context) {
      context = await browser.openContext(account, { headless: true });
      created = true;
    }
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(adapter.dataUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3000);
    const inLogin = await common.isLoginPage(page);
    return inLogin ? { ok: false, reason: '登录已过期，需要重新扫码登录' } : { ok: true, reason: '登录有效' };
  } catch (err) {
    const msg = String(err?.message || err || '').split('\n')[0].slice(0, 150);
    return { ok: false, reason: `检测失败：${msg}` };
  } finally {
    if (created) { try { await browser.closeContext(account.id); } catch (_) {} }
  }
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    name: 'Video Ops',
    version: app.getVersion(),
    dataDir: store.getDataDir(),
    defaultDataDir: store.getDefaultDataDir(),
    isCustomDataDir: store.getDataDir() !== store.getDefaultDataDir(),
    chromePath: browser.findChrome(),
    platforms: adapters.map((a) => ({ id: a.id, name: a.name, loginUrl: a.loginUrl })),
    experts: listExperts(),
    aiConfigured: Boolean(store.getAiConfig().apiKey && store.getAiConfig().endpoint && store.getAiConfig().model),
    silentPublish: Boolean(store.readJSON('settings.json', {}).silentPublish),
  }));

  ipcMain.handle('accounts:list', () => {
    const loginMap = store.getLoginState();
    return store.getAccounts().map((a) => ({
      ...a,
      platformName: byId[a.platform]?.name || a.platform,
      hasSession: store.hasProfileSession(a.id),
      login: loginMap[a.id] || null,
    }));
  });

  ipcMain.handle('accounts:check', async (_, { id } = {}) => {
    const accounts = store.getAccounts().filter((a) => !id || a.id === id);
    const result = {};
    for (const account of accounts) {
      const status = await checkAccountLogin(account);
      result[account.id] = store.setAccountLoginState(account.id, status);
      store.log(`[login] ${account.name}: ${status.ok ? '登录有效' : '登录失效'}${status.reason ? '（' + status.reason + '）' : ''}`);
    }
    return result;
  });

  ipcMain.handle('accounts:status', async () => {
    const list = await Promise.all(store.getAccounts().map(async (a) => ({
      id: a.id,
      hasSession: store.hasProfileSession(a.id) || (await browser.hasLiveCookies(a.id)),
    })));
    return Object.fromEntries(list.map((x) => [x.id, x.hasSession]));
  });

  ipcMain.handle('accounts:add', (_, input) => {
    if (!byId[input.platform]) throw new Error('不支持的平台');
    const accounts = store.getAccounts();
    const account = {
      id: store.newId('acc'),
      platform: input.platform,
      name: String(input.name || '').trim() || byId[input.platform].name,
      niche: String(input.niche || '').trim(),
      note: String(input.note || '').trim(),
      createdAt: new Date().toISOString(),
    };
    accounts.push(account);
    store.saveAccounts(accounts);
    store.profileDir(account.id);
    store.log(`[account] 新增账号 ${account.name} (${account.platform})`);
    return account;
  });

  ipcMain.handle('accounts:update', (_, { id, niche }) => {
    const accounts = store.getAccounts();
    const account = accounts.find((a) => a.id === id);
    if (!account) throw new Error('账号不存在');
    account.niche = String(niche || '').trim();
    store.saveAccounts(accounts);
    return account;
  });

  ipcMain.handle('accounts:remove', async (_, { id }) => {
    await browser.closeContext(id);
    const accounts = store.getAccounts().filter((a) => a.id !== id);
    store.saveAccounts(accounts);
    const dir = path.join(store.getDataDir(), 'profiles', id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    store.removeAccountLoginState(id);
    store.log(`[account] 删除账号 ${id}`);
    return { ok: true };
  });

  ipcMain.handle('accounts:open', async (_, { id, target = 'login' }) => {
    const account = store.getAccounts().find((a) => a.id === id);
    if (!account) throw new Error('账号不存在');
    const adapter = byId[account.platform];
    if (!adapter) throw new Error('平台适配器不存在');
    const url = target === 'upload' ? adapter.uploadUrl : target === 'data' ? adapter.dataUrl : adapter.loginUrl;
    // 打开登录必须弹出可见窗口，不受「后台静默上传」影响，否则用户看不到扫码页面
    const context = await browser.openContext(account, { headless: false });
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    store.log(`[account] 打开 ${account.name} -> ${url}`);
    return { url, hasSession: store.hasProfileSession(account.id) };
  });

  ipcMain.handle('accounts:inspect', async (_, { id }) => {
    const account = store.getAccounts().find((a) => a.id === id);
    if (!account) throw new Error('账号不存在');
    return browser.inspectSelectors(account);
  });

  ipcMain.handle('accounts:close', async (_, { id }) => {
    await browser.closeContext(id);
    return { ok: true };
  });

  ipcMain.handle('dialog:video', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择要分发的视频',
      properties: ['openFile'],
      filters: [{ name: '视频文件', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi'] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('publish:run', async (_, { accountIds, payload }) => {
    if (!accountIds?.length) throw new Error('请至少选择一个要分发的账号');
    const accounts = store.getAccounts().filter((a) => accountIds.includes(a.id));
    if (!accounts.length) throw new Error('所选账号不存在');
    const video = normalizeVideoPayload(payload);
    const job = await performPublish(video, accounts, (evt) => notify('publish:progress', evt));
    const jobs = store.getJobs();
    jobs.unshift(job);
    store.saveJobs(jobs.slice(0, 200));
    notify('publish:done', job);
    return job;
  });

  ipcMain.handle('publish:runBatch', async (_, { tasks } = {}) => {
    if (!Array.isArray(tasks) || !tasks.length) throw new Error('请至少创建一个分发窗口');
    const normalized = tasks.map((t, idx) => {
      const name = String(t?.windowName || `分发窗口 ${idx + 1}`).trim();
      if (!t?.accountIds?.length) throw new Error(`「${name}」请至少选择一个要分发的账号`);
      const video = normalizeVideoPayload(t.payload, name);
      const accounts = store.getAccounts().filter((a) => t.accountIds.includes(a.id));
      if (!accounts.length) throw new Error(`「${name}」所选账号不存在`);
      return {
        taskId: t.taskId || `task_${idx}`,
        windowId: t.windowId || `win_${idx}`,
        windowName: name,
        video,
        accounts,
      };
    });

    // 各分发窗口并行执行：不同账号各自使用独立浏览器配置目录；同一账号被多个窗口选到时由账号锁串行排队。
    const results = await Promise.all(normalized.map(async (task) => {
      notify('publish:batch-progress', {
        taskId: task.taskId,
        windowId: task.windowId,
        windowName: task.windowName,
        status: 'window-start',
        message: `窗口「${task.windowName}」开始分发（${task.accounts.length} 个账号）`,
      });
      const job = await performPublish(task.video, task.accounts, (evt) => notify('publish:batch-progress', {
        taskId: task.taskId,
        windowId: task.windowId,
        windowName: task.windowName,
        ...evt,
      }));
      const enriched = { ...job, windowName: task.windowName, windowId: task.windowId };
      notify('publish:batch-progress', {
        taskId: task.taskId,
        windowId: task.windowId,
        windowName: task.windowName,
        status: 'window-done',
        job: enriched,
      });
      return { taskId: task.taskId, windowId: task.windowId, windowName: task.windowName, job: enriched };
    }));

    const jobs = store.getJobs();
    for (const r of results) jobs.unshift(r.job);
    store.saveJobs(jobs.slice(0, 200));
    notify('publish:batch-done', results);
    return results;
  });

  ipcMain.handle('jobs:list', () => store.getJobs());

  ipcMain.handle('metrics:refresh', async (_, { accountIds } = {}) => {
    const accounts = store.getAccounts().filter((a) => !accountIds || accountIds.includes(a.id));
    const date = new Date().toISOString().slice(0, 10);
    const snapshots = store.getMetrics();
    let today = snapshots.find((s) => s.date === date);
    if (!today) {
      today = { date, accounts: {} };
      snapshots.push(today);
    }

    for (const account of accounts) {
      notify('metrics:progress', { accountId: account.id, status: 'running' });
      try {
        const adapter = byId[account.platform];
        const context = await browser.openContext(account);
        const values = await adapter.scrapeMetrics(context);
        const clean = {};
        for (const key of ['followers', 'totalPlays', 'likes', 'works']) {
          if (typeof values?.[key] === 'number' && Number.isFinite(values[key])) clean[key] = values[key];
        }
        if (!Object.keys(clean).length) {
          const msg = '未能从页面识别到有效的粉丝/播放数据，请打开后台确认或点「手动录入」';
          today.accounts[account.id] = { error: msg, updatedAt: new Date().toISOString(), source: 'auto' };
          store.setAccountLoginState(account.id, { ok: true, reason: '登录有效（页面未识别到指标）' });
          store.log(`[metrics] EMPTY ${account.name}: ${msg}`);
          notify('metrics:progress', { accountId: account.id, status: 'failed', message: msg });
        } else {
          today.accounts[account.id] = { ...clean, updatedAt: new Date().toISOString(), source: 'auto' };
          store.setAccountLoginState(account.id, { ok: true, reason: '登录有效' });
          store.log(`[metrics] OK ${account.name}: ${JSON.stringify(clean)}`);
          notify('metrics:progress', { accountId: account.id, status: 'success', values: clean });
        }
      } catch (err) {
        today.accounts[account.id] = { error: err.message, updatedAt: new Date().toISOString(), source: 'auto' };
        if (err.code === 'NEED_LOGIN' || /未登录或登录已过期|请先登录/.test(err.message || '')) {
          store.setAccountLoginState(account.id, { ok: false, reason: '登录已过期，需要重新扫码登录' });
        }
        store.log(`[metrics] FAIL ${account.name}: ${err.message}`);
        notify('metrics:progress', { accountId: account.id, status: 'failed', message: err.message });
      }
      store.saveMetrics(snapshots);
    }
    return snapshots;
  });

  ipcMain.handle('metrics:set', (_, { accountId, values }) => {
    const date = new Date().toISOString().slice(0, 10);
    const snapshots = store.getMetrics();
    let today = snapshots.find((s) => s.date === date);
    if (!today) {
      today = { date, accounts: {} };
      snapshots.push(today);
    }
    today.accounts[accountId] = {
      followers: Number(values.followers) || 0,
      totalPlays: Number(values.totalPlays) || 0,
      likes: Number(values.likes) || 0,
      works: Number(values.works) || 0,
      updatedAt: new Date().toISOString(),
      source: 'manual',
    };
    store.saveMetrics(snapshots);
    return snapshots;
  });

  ipcMain.handle('metrics:list', () => store.getMetrics());

  ipcMain.handle('creative:sources', () => ({
    sources: SOURCES.map((s) => ({ id: s.id, label: s.label, url: s.url })),
    policy: '仅访问白名单内的公开热榜页面/接口，不携带 Cookie、不使用账号登录态、不读取私信或非公开数据，不绕过平台风控。',
  }));

  ipcMain.handle('creative:fetch', async (_, { force = false } = {}) => {
    let cache = store.getCreativeCache();
    const fresh = cache && Date.now() - new Date(cache.fetchedAt).getTime() < 10 * 60 * 1000;
    if (force || !fresh) {
      store.log('[creative] 采集公开热榜');
      cache = await fetchPublicHotLists();
      store.saveCreativeCache(cache);
    }
    const accounts = store.getAccounts();
    return {
      ...cache,
      fromCache: !force && fresh,
      items: rankAndSuggest(cache.items, accounts),
    };
  });

  ipcMain.handle('creative:idea', (_, { item, accountId }) => {
    const account = store.getAccounts().find((a) => a.id === accountId) || {};
    return buildIdea(item, account);
  });

  ipcMain.handle('open:external', (_, { url }) => {
    if (!/^https?:\/\//.test(String(url || ''))) throw new Error('仅允许打开 http/https 链接');
    return shell.openExternal(url);
  });

  ipcMain.handle('logs:open', () => shell.openPath(store.getDataDir()));

  ipcMain.handle('settings:dataDir:get', () => ({
    dataDir: store.getDataDir(),
    defaultDataDir: store.getDefaultDataDir(),
    isCustom: store.getDataDir() !== store.getDefaultDataDir(),
  }));

  ipcMain.handle('settings:dataDir:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择数据目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('settings:dataDir:set', async (_, { dir, migrate = true } = {}) => {
    const raw = String(dir || '').trim();
    if (!raw) throw new Error('请填写数据目录路径');
    if (!path.isAbsolute(raw)) throw new Error('请填写完整的绝对路径，例如 D:\\VideoOpsData');
    const target = path.resolve(raw);
    const current = store.getDataDir();
    const defaultDataDir = store.getDefaultDataDir();
    const result = (copied, unchanged = false) => ({
      dataDir: store.getDataDir(),
      defaultDataDir,
      isCustom: store.getDataDir() !== defaultDataDir,
      copied,
      unchanged,
    });
    if (target === current) return result(false, true);
    try {
      fs.mkdirSync(target, { recursive: true });
      const probe = path.join(target, `.write-test-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
    } catch (err) {
      throw new Error(`目标目录不可用或不可写：${err.message}`);
    }
    const inside = (parent, child) => {
      const rel = path.relative(parent, child);
      return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
    };
    if (inside(target, current) || inside(current, target)) {
      throw new Error('新目录不能位于当前数据目录内部，也不能包含当前数据目录');
    }
    let copied = false;
    if (migrate) {
      try {
        fs.cpSync(current, target, { recursive: true, force: true, errorOnExist: false });
        copied = true;
      } catch (err) {
        throw new Error(`复制现有数据失败（请先关闭正在使用的浏览器窗口后重试）：${err.message}`);
      }
    }
    store.setDataDir(target);
    store.log(`[settings] 数据目录已切换为 ${store.getDataDir()}（${copied ? '已复制现有数据' : '未复制旧数据'}）`);
    return result(copied);
  });

  ipcMain.handle('settings:set', (_, { chromePath }) => {
    const settings = store.readJSON('settings.json', {});
    settings.chromePath = chromePath;
    store.writeJSON('settings.json', settings);
    return { chromePath: browser.findChrome() };
  });

  ipcMain.handle('settings:silent', (_, { silentPublish } = {}) => {
    const settings = store.readJSON('settings.json', {});
    settings.silentPublish = Boolean(silentPublish);
    store.writeJSON('settings.json', settings);
    store.log(`[settings] 发布模式：${settings.silentPublish ? '后台静默（不弹出浏览器窗口）' : '可见窗口'}`);
    return { silentPublish: settings.silentPublish };
  });

  function assistantContext(expertId) {
    const accounts = store.getAccounts().map((a) => ({
      ...a,
      platformName: byId[a.platform]?.name || a.platform,
      hasSession: store.hasProfileSession(a.id),
    }));
    const cache = store.getCreativeCache();
    return {
      expertId,
      accounts,
      metrics: store.getMetrics(),
      jobs: store.getJobs(),
      creative: cache?.items ? rankAndSuggest(cache.items, accounts) : [],
      decisions: store.getMemory().decisions,
      aiConfig: store.getAiConfig(),
    };
  }

  ipcMain.handle('assistant:experts', () => {
    const accounts = store.getAccounts();
    return {
      experts: listExperts(),
      recommended: recommendExperts(accounts.map((a) => a.platform)),
    };
  });

  ipcMain.handle('assistant:report', (_, { expertId } = {}) => generateReport(assistantContext(expertId)));

  ipcMain.handle('assistant:ask', async (_, { question, expertId } = {}) => {
    if (!String(question || '').trim()) throw new Error('请输入要问的问题');
    return askAssistant(question, assistantContext(expertId));
  });

  ipcMain.handle('memory:list', () => store.getMemory());

  ipcMain.handle('memory:add', (_, { text }) => {
    const value = String(text || '').trim().slice(0, 300);
    if (!value) throw new Error('请输入要记住的运营决定');
    const memory = store.getMemory();
    memory.decisions.unshift({ id: store.newId('mem'), text: value, createdAt: new Date().toISOString() });
    store.saveMemory(memory);
    return memory;
  });

  ipcMain.handle('memory:remove', (_, { id }) => {
    const memory = store.getMemory();
    memory.decisions = memory.decisions.filter((d) => d.id !== id);
    store.saveMemory(memory);
    return memory;
  });

  const maskAiConfig = (cfg) => ({ endpoint: cfg.endpoint || '', model: cfg.model || '', hasKey: Boolean(cfg.apiKey) });

  ipcMain.handle('settings:ai:get', () => maskAiConfig(store.getAiConfig()));

  ipcMain.handle('settings:ai:models', async (_, input = {}) => {
    const prev = store.getAiConfig();
    const endpoint = normalizeEndpoint(input.endpoint ?? prev.endpoint ?? '');
    const apiKey = String(input.apiKey || prev.apiKey || '').trim();
    if (!endpoint) throw new Error('请先填写接口地址（Base URL）');
    if (!apiKey) throw new Error('请先填写 API Key');
    const models = await fetchProviderModels(endpoint, apiKey);
    return { models, autoModel: autoPickModel(models) };
  });

  ipcMain.handle('settings:ai:set', async (_, input = {}) => {
    const prev = store.getAiConfig();
    const endpoint = normalizeEndpoint(input.endpoint ?? prev.endpoint ?? '');
    let model = String(input.model ?? prev.model ?? '').trim();
    const prevKey = String(prev.apiKey || '').trim();
    const apiKey = input.clearKey ? '' : (String(input.apiKey || '').trim() || prevKey);
    if (endpoint && !/^https?:\/\//.test(endpoint)) throw new Error('接口地址需以 http:// 或 https:// 开头');
    if (!input.clearKey && (!model || model === '__auto__') && endpoint && apiKey) {
      try {
        const models = await fetchProviderModels(endpoint, apiKey);
        model = autoPickModel(models);
      } catch (err) {
        throw new Error(`自动选择模型失败：${err.message}`);
      }
    }
    if (model === '__auto__') model = '';
    const next = input.clearKey ? { endpoint, model, apiKey: '' } : { endpoint, model, apiKey };
    store.saveAiConfig(next);
    store.log(`[settings] 更新 AI 模型配置 endpoint=${endpoint || '(未设置)'} model=${model || '(未设置)'} hasKey=${Boolean(apiKey)}`);
    return maskAiConfig(next);
  });
}
