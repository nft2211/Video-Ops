const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const store = require('./store');

const activeContexts = new Map();
const pendingLaunches = new Map();
const closedContexts = new WeakSet();
const contextMeta = new WeakMap();

function findChrome() {
  const configured = store.readJSON('settings.json', {}).chromePath;
  if (configured && fs.existsSync(configured)) return configured;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

async function openContext(account, options = {}) {
  const executablePath = findChrome();
  if (!executablePath) {
    throw new Error('未找到本机 Chrome/Edge，请在「设置」中指定浏览器可执行文件路径');
  }
  const existing = activeContexts.get(account.id);
  const wantHeadless = options.headless !== undefined ? Boolean(options.headless) : null;
  if (existing && !closedContexts.has(existing)) {
    const meta = contextMeta.get(existing);
    // 后台静默模式下打开的是无窗口浏览器；需要弹出可见窗口（例如扫码登录）时先关闭后台实例再重新打开
    if (wantHeadless === false && meta && meta.headless) {
      await closeContext(account.id);
    } else {
      return existing;
    }
  }
  activeContexts.delete(account.id);
  if (pendingLaunches.has(account.id)) {
    const pending = await pendingLaunches.get(account.id);
    if (!(wantHeadless === false && contextMeta.get(pending)?.headless)) return pending;
    await closeContext(account.id);
  }

  const settings = store.readJSON('settings.json', {});
  const silent = wantHeadless !== null ? wantHeadless : Boolean(settings.silentPublish);
  const userDataDir = store.profileDir(account.id);
  const launch = (async () => {
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const context = await chromium.launchPersistentContext(userDataDir, {
          executablePath,
          headless: silent,
          locale: 'zh-CN',
          viewport: { width: options.width || 1280, height: options.height || 860 },
          args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
        });
        context.on('close', () => {
          closedContexts.add(context);
          if (activeContexts.get(account.id) === context) activeContexts.delete(account.id);
        });
        contextMeta.set(context, { headless: silent });
        activeContexts.set(account.id, context);
        store.log(`[browser] 打开账号 ${account.name} (${account.platform}) 独立浏览器配置（${silent ? '后台静默' : '可见窗口'}）`);
        return context;
      } catch (err) {
        lastErr = err;
        if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 900));
      }
    }
    const reason = String(lastErr?.message || '').split('\n')[0];
    throw new Error(`无法打开「${account.name}」的浏览器配置：该账号的 Chrome 窗口可能仍未关闭，请先关闭它（或到「账号管理」点「关闭窗口」）后重试。${reason ? `（${reason}）` : ''}`);
  })().finally(() => pendingLaunches.delete(account.id));
  pendingLaunches.set(account.id, launch);
  return launch;
}

function getActiveContextInfo(accountId) {
  const context = activeContexts.get(accountId);
  if (!context || closedContexts.has(context)) return null;
  return { context, headless: Boolean(contextMeta.get(context)?.headless) };
}

async function hasLiveCookies(accountId) {
  const context = activeContexts.get(accountId);
  if (!context || closedContexts.has(context)) return false;
  try {
    const cookies = await context.cookies();
    return cookies.length > 0;
  } catch (_) {
    return false;
  }
}

async function closeContext(accountId) {
  const context = activeContexts.get(accountId);
  activeContexts.delete(accountId);
  if (context) {
    try {
      await context.close();
    } catch (_) {
      // 浏览器可能已关闭
    }
  }
}

async function closeAll() {
  for (const id of Array.from(activeContexts.keys())) {
    await closeContext(id);
  }
}

async function waitForAny(page, selectors, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    for (const selector of selectors) {
      try {
        const el = page.locator(selector).first();
        if (await el.isVisible({ timeout: 300 })) return { selector, locator: el };
      } catch (err) {
        lastError = err;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`未找到元素：${selectors.join(' | ')}${lastError ? ` (${lastError.message.split('\n')[0]})` : ''}`);
}

async function tryFill(page, selectors, value, required = false) {
  for (const selector of selectors) {
    try {
      const el = page.locator(selector).first();
      if (await el.isVisible({ timeout: 800 })) {
        await el.fill(String(value ?? ''));
        return selector;
      }
    } catch (_) {
      // 尝试下一个候选选择器
    }
  }
  if (required) throw new Error(`未找到可填写的输入框：${selectors.join(' | ')}`);
  return null;
}

async function tryClick(page, selectors, required = false) {
  for (const selector of selectors) {
    try {
      const el = page.locator(selector).first();
      if (await el.isVisible({ timeout: 800 })) {
        await el.click();
        return selector;
      }
    } catch (_) {
      // 尝试下一个候选选择器
    }
  }
  if (required) throw new Error(`未找到可点击的按钮：${selectors.join(' | ')}`);
  return null;
}

async function tryUpload(page, selectors, filePath) {
  if (!filePath || typeof filePath !== 'string') throw new Error('未提供有效的视频文件路径');
  let lastError = null;
  const candidates = [...new Set([...selectors, 'input[type="file"]', 'input[accept*="video"]'])];

  // 1) 直接注入已存在的文件输入框（含隐藏的 input）
  for (let i = 0; i < candidates.length; i++) {
    const selector = candidates[i];
    try {
      const input = page.locator(selector).first();
      await input.waitFor({ state: 'attached', timeout: i === 0 ? 6000 : 1500 });
      await input.setInputFiles(filePath, { timeout: 8000 });
      return selector;
    } catch (err) {
      lastError = err;
    }
  }

  // 2) 点击「上传视频」类按钮并捕获文件选择事件，兼容动态创建 input 的页面
  const triggers = [
    'button:has-text("上传视频")',
    'text=上传视频',
    'button:has-text("点击上传")',
    'text=点击上传',
    'button:has-text("选择文件")',
    'button:has-text("上传")',
  ];
  for (const selector of triggers) {
    try {
      const el = page.locator(selector).first();
      if (!(await el.isVisible({ timeout: 500 }).catch(() => false))) continue;
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 5000 }),
        el.click({ timeout: 2000 }),
      ]);
      await chooser.setFiles(filePath);
      return `filechooser:${selector}`;
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(`未找到文件上传控件：${candidates.join(' | ')}${lastError ? ` (${String(lastError.message || lastError).split('\n')[0]})` : ''}`);
}

async function screenshot(page, tag) {
  const name = `${Date.now()}_${tag.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
  const target = path.join(store.getDataDir(), 'logs', name);
  try {
    await page.screenshot({ path: target, fullPage: false });
    return target;
  } catch (_) {
    return null;
  }
}

async function inspectSelectors(account) {
  const context = await openContext(account);
  const page = context.pages()[0] || (await context.newPage());
  const info = await page.evaluate(() => {
    const describe = (el) => ({
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      placeholder: el.getAttribute('placeholder') || '',
      text: (el.innerText || el.value || '').trim().slice(0, 60),
      id: el.id || '',
      name: el.getAttribute('name') || '',
      cls: (typeof el.className === 'string' ? el.className : '').slice(0, 120),
    });
    return {
      url: location.href,
      title: document.title,
      inputs: Array.from(document.querySelectorAll('input, textarea')).slice(0, 40).map(describe),
      buttons: Array.from(document.querySelectorAll('button, [role="button"]')).slice(0, 60).map(describe),
    };
  });
  return info;
}

module.exports = {
  findChrome,
  openContext,
  getActiveContextInfo,
  hasLiveCookies,
  closeContext,
  closeAll,
  waitForAny,
  tryFill,
  tryClick,
  tryUpload,
  screenshot,
  inspectSelectors,
};
