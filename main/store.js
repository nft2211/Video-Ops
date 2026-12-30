const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let dataDir = null;

function init(app) {
  const base = process.env.SVO_DATA_DIR || path.join(app.getPath('userData'), 'studio-data');
  dataDir = base;
  for (const dir of [dataDir, path.join(dataDir, 'profiles'), path.join(dataDir, 'logs')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dataDir;
}

function getDataDir() {
  if (!dataDir) throw new Error('store.init() 尚未调用');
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
  profileDir,
  hasProfileSession,
  log,
};
