const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let dataDir = null;
let userDataDir = null;

function appConfigPath() {
  return path.join(userDataDir, 'app-config.json');
}

function readAppConfig() {
  try {
    const raw = fs.readFileSync(appConfigPath(), 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function writeAppConfig(cfg) {
  try {
    fs.writeFileSync(appConfigPath(), JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    throw new Error(`保存应用配置失败：${err.message}`);
  }
}

function ensureDataDir(dir) {
  for (const d of [dir, path.join(dir, 'profiles'), path.join(dir, 'logs')]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

function init(app) {
  userDataDir = app.getPath('userData');
  const defaultDir = path.join(userDataDir, 'studio-data');
  const cfg = readAppConfig();
  const configured = process.env.SVO_DATA_DIR || (typeof cfg.dataDir === 'string' && cfg.dataDir.trim()) || defaultDir;
  let target = path.resolve(configured);
  try {
    ensureDataDir(target);
  } catch (_) {
    target = defaultDir;
    ensureDataDir(target);
  }
  dataDir = target;
  return dataDir;
}

function getDataDir() {
  if (!dataDir) throw new Error('store.init() 尚未调用');
  return dataDir;
}

function getDefaultDataDir() {
  if (!userDataDir) throw new Error('store.init() 尚未调用');
  return path.join(userDataDir, 'studio-data');
}

function setDataDir(dir) {
  const target = path.resolve(String(dir || '').trim());
  ensureDataDir(target);
  dataDir = target;
  const cfg = readAppConfig();
  cfg.dataDir = target === getDefaultDataDir() ? '' : target;
  writeAppConfig(cfg);
  return dataDir;
}

function file(name) {
  return path.join(getDataDir(), name);
}

function readJSON(name, fallback) {
  try {
    const raw = fs.readFileSync(file(name), 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function writeJSON(name, value) {
  const target = file(name);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

function newId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function getAccounts() {
  return readJSON('accounts.json', []);
}

function saveAccounts(accounts) {
  writeJSON('accounts.json', accounts);
}

function getMetrics() {
  return readJSON('metrics.json', []);
}

function saveMetrics(snapshots) {
  writeJSON('metrics.json', snapshots);
}

function getCreativeCache() {
  return readJSON('creative-cache.json', null);
}

function saveCreativeCache(value) {
  writeJSON('creative-cache.json', value);
}

function getJobs() {
  return readJSON('jobs.json', []);
}

function saveJobs(jobs) {
  writeJSON('jobs.json', jobs);
}

function getMemory() {
  const data = readJSON('memory.json', { decisions: [] });
  return { decisions: Array.isArray(data.decisions) ? data.decisions : [] };
}

function saveMemory(memory) {
  writeJSON('memory.json', { decisions: memory.decisions || [] });
}

function getAiConfig() {
  return readJSON('settings.json', {}).ai || {};
}

function saveAiConfig(ai) {
  const settings = readJSON('settings.json', {});
  settings.ai = ai || {};
  writeJSON('settings.json', settings);
  return settings.ai;
}

function profileDir(accountId) {
  const dir = path.join(getDataDir(), 'profiles', accountId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function hasProfileSession(accountId) {
  const dir = path.join(getDataDir(), 'profiles', accountId);
  if (!fs.existsSync(dir)) return false;
  // Chrome 120+ 将 Cookie 存放在 Default/Network/Cookies，旧版在 Default/Cookies
  const candidates = [
    path.join(dir, 'Default', 'Network', 'Cookies'),
    path.join(dir, 'Default', 'Cookies'),
  ];
  return candidates.some((p) => fs.existsSync(p) && fs.statSync(p).size > 0);
}

function getLoginState() {
  const data = readJSON('login-state.json', {});
  return data && typeof data === 'object' ? data : {};
}

function setAccountLoginState(accountId, status = {}) {
  const state = getLoginState();
  state[accountId] = {
    ok: Boolean(status.ok),
    reason: String(status.reason || '').slice(0, 200),
    checkedAt: new Date().toISOString(),
  };
  writeJSON('login-state.json', state);
  return state[accountId];
}

function removeAccountLoginState(accountId) {
  const state = getLoginState();
  if (state[accountId] !== undefined) {
    delete state[accountId];
    writeJSON('login-state.json', state);
  }
}

function log(line) {
  const day = new Date().toISOString().slice(0, 10);
  const target = path.join(getDataDir(), 'logs', `${day}.log`);
  const entry = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${line}\n`;
  if (!fs.existsSync(target)) fs.writeFileSync(target, '\uFEFF', 'utf8');
  fs.appendFileSync(target, entry, 'utf8');
  return entry.trim();
}

module.exports = {
  init,
  getDataDir,
  getDefaultDataDir,
  setDataDir,
  file,
  readJSON,
  writeJSON,
  newId,
  getAccounts,
  saveAccounts,
  getMetrics,
  saveMetrics,
  getCreativeCache,
  saveCreativeCache,
  getJobs,
  saveJobs,
  getMemory,
  saveMemory,
  getAiConfig,
  saveAiConfig,
  getLoginState,
  setAccountLoginState,
  removeAccountLoginState,
  profileDir,
  hasProfileSession,
  log,
};
