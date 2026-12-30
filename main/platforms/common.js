const { waitForAny, tryFill, tryClick, tryUpload } = require('../browser');

async function openPage(context, url) {
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);
  return page;
}

async function waitForEditor(page, selectors, timeout = 90000) {
  try {
    await waitForAny(page, selectors, timeout);
  } catch (_) {
    await page.waitForTimeout(2000);
  }
  await page.waitForTimeout(800);
}

const LOGIN_URL_RE = /login|passport|signin|sign-in|sso/i;
const LOGIN_TEXT_RE = /扫码登录|验证码登录|密码登录|请先登录|请登录|登录\/注册|立即登录|账号登录/;
const LOGGED_OUT_HINTS = [/抖音创作者的一站式创作与服务平台/, /我是创作者/, /达人线上签约/];

async function isLoginPage(page) {
  const info = await page.evaluate(() => ({ url: location.href, text: document.body?.innerText || '' })).catch(() => ({ url: page.url(), text: '' }));
  const head = String(info.text || '').slice(0, 2500);
  return LOGIN_URL_RE.test(info.url) || LOGIN_TEXT_RE.test(head.slice(0, 1500)) || LOGGED_OUT_HINTS.some((re) => re.test(head));
}

async function ensureLogin(page, hint) {
  if (await isLoginPage(page)) {
    const err = new Error(`${hint}：当前账号未登录或登录已过期，请在「账号管理」中点击「打开登录」重新扫码/登录`);
    err.code = 'NEED_LOGIN';
    throw err;
  }
}

function parseNumber(text) {
  if (text == null) return null;
  const s = String(text).replace(/,/g, '').trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(亿|万|w|W|k|K)?/);
  if (!m) return null;
  const num = parseFloat(m[1]);
  const unit = m[2];
  if (unit === '亿') return Math.round(num * 100000000);
  if (unit === '万' || unit === 'w' || unit === 'W') return Math.round(num * 10000);
  if (unit === 'k' || unit === 'K') return Math.round(num * 1000);
  return Math.round(num);
}

async function extractMetrics(page, labels) {
  const text = await page.evaluate(() => document.body?.innerText || '');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const result = {};
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [key, words] of Object.entries(labels)) {
    const wordAlt = [...new Set(words)].sort((a, b) => b.length - a.length).map(esc).join('|');
    // 仅接受「标签 + 数字」的整行（或「标签」单独一行、下一行是纯数字），避免把推荐课程、活动标题里的数字误当成指标
    const sameLineRe = new RegExp(`^(?:(?:总|累计|近\\s*7\\s*天|近\\s*30\\s*天)\\s*)?(?:${wordAlt})(?:数|量|总数|总量)?[\\s:：]*([\\d][\\d,.]*\\s*(?:亿|万|w|W|k|K)?)$`);
    const labelOnlyRe = new RegExp(`^(?:${wordAlt})(?:数|量|总数|总量)?[:：]?$`);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 24) continue;
      const same = line.match(sameLineRe);
      if (same) {
        const value = parseNumber(same[1]);
        if (value !== null) { result[key] = value; break; }
        continue;
      }
      if (labelOnlyRe.test(line) && lines[i + 1]) {
        const next = lines[i + 1];
        if (/^\d[\d,.]*\s*(?:亿|万|w|W|k|K)?$/.test(next)) {
          const value = parseNumber(next);
          if (value !== null) { result[key] = value; break; }
        }
      }
    }
  }
  return result;
}

function buildDescription(payload) {
  const parts = [payload.description || ''];
  if (Array.isArray(payload.tags) && payload.tags.length) {
    parts.push(payload.tags.map((t) => (t.startsWith('#') ? t : `#${t}`)).join(' '));
  }
  return parts.filter(Boolean).join('\n').trim();
}

module.exports = {
  openPage,
  waitForEditor,
  isLoginPage,
  ensureLogin,
  waitForAny,
  tryFill,
  tryClick,
  tryUpload,
  parseNumber,
  extractMetrics,
  buildDescription,
};
