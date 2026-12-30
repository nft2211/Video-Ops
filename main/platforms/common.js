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

async function ensureLogin(page, hint) {
  const body = await page.evaluate(() => document.body?.innerText || '');
  const inLogin = /login|passport|signin/i.test(page.url()) || /扫码登录|验证码登录|密码登录|请先登录|登录后/.test(body.slice(0, 1500));
  if (inLogin) {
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
  for (const [key, words] of Object.entries(labels)) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!words.some((w) => line.includes(w))) continue;
      const candidate = line.match(/\d[\d,.]*\s*(?:亿|万|w|W|k|K)?/);
      if (candidate) {
        result[key] = parseNumber(candidate[0]);
        break;
      }
      if (lines[i + 1]) {
        const next = lines[i + 1].match(/^\d[\d,.]*\s*(?:亿|万|w|W|k|K)?$/);
        if (next) {
          result[key] = parseNumber(next[0]);
          break;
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
  ensureLogin,
  waitForAny,
  tryFill,
  tryClick,
  tryUpload,
  parseNumber,
  extractMetrics,
  buildDescription,
};
