const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const store = require('./store');

const activeContexts = new Map();
const pendingLaunches = new Map();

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
  if (existing && existing.isConnected?.()) return existing;
  if (pendingLaunches.has(account.id)) return pendingLaunches.get(account.id);

  const userDataDir = store.profileDir(account.id);
  const launch = (async () => {
    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath,
      headless: false,
      locale: 'zh-CN',
      viewport: { width: options.width || 1280, height: options.height || 860 },
      args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
    });
    activeContexts.set(account.id, context);
    store.log(`[browser] 打开账号 ${account.name} (${account.platform}) 独立浏览器配置`);
    return context;
  })().finally(() => pendingLaunches.delete(account.id));
  pendingLaunches.set(account.id, launch);
  return launch;
}

async function hasLiveCookies(accountId) {
  const context = activeContexts.get(accountId);
  if (!context || !context.isConnected?.()) return false;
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
  for (const selector of selectors) {
    try {
      const input = page.locator(selector).first();
      await input.setInputFiles(filePath, { timeout: 5000 });
      return selector;
    } catch (_) {
      // 尝试下一个候选选择器
    }
  }
  throw new Error(`未找到文件上传控件：${selectors.join(' | ')}`);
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
