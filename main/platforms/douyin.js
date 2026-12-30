const c = require('./common');

async function waitForUploadComplete(page, timeout = 120000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const txt = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    const uploading = txt.includes('上传过程中') || txt.includes('已上传：') || (txt.includes('上传中') && !txt.includes('上传成功'));
    if (txt.includes('重新上传') && !uploading) return true;
    await page.waitForTimeout(1500);
  }
  return false;
}

async function confirmPublishIfNeeded(page) {
  const selectors = ['button:text-is("确认发布")', 'button:text-is("确定发布")', 'button:text-is("确认")', 'button:text-is("确定")'];
  for (const selector of selectors) {
    try {
      const el = page.locator(selector).first();
      if (await el.isVisible({ timeout: 500 })) {
        await el.click({ timeout: 2000 });
        return selector;
      }
    } catch (_) {
      // 尝试下一个确认按钮
    }
  }
  return null;
}

module.exports = {
  id: 'douyin',
  name: '抖音创作者中心',
  loginUrl: 'https://creator.douyin.com/',
  uploadUrl: 'https://creator.douyin.com/creator-micro/content/upload',
  dataUrl: 'https://creator.douyin.com/creator-micro/data-center/operation',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '抖音');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath || payload.path);
    await c.waitForEditor(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]', '[data-e2e="post-video-title"] input', 'textarea[placeholder*="作品简介"]', '[data-e2e="post-video-desc"]'], 90000);
    await waitForUploadComplete(page, 120000);
    await c.tryFill(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]', '[data-e2e="post-video-title"] input'], payload.title, true);
    await c.tryFill(page, ['[contenteditable="true"]', 'textarea[placeholder*="作品简介"]', '[data-e2e="post-video-desc"]'], c.buildDescription(payload));
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await page.keyboard.press('Escape').catch(() => {});
    try {
      const knowBtn = page.locator('button:has-text("我知道了")').first();
      if (await knowBtn.isVisible({ timeout: 300 })) await knowBtn.click({ timeout: 1500 }).catch(() => {});
    } catch (_) {}
    await page.waitForTimeout(800);
    await c.tryClick(page, ['button:text-is("发布")', 'button:text-is("发布作品")', 'div[role="button"]:has-text("发布")', 'text=发布视频'], true);

    let confirmed = false;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1500);
      const state = await page.evaluate(() => ({
        url: location.href,
        text: document.body?.innerText || '',
        dialogs: Array.from(document.querySelectorAll('[role="dialog"], .semi-modal')).filter((e) => e.offsetParent).map((e) => e.innerText || '').join(' '),
      })).catch(() => ({ url: page.url(), text: '', dialogs: '' }));
      if (state.url.includes('/content/manage') || state.text.includes('发布成功') || state.text.includes('发布完成')) {
        return { url: state.url, note: '发布成功，平台审核进度可在创作者中心「内容管理」查看' };
      }
      if (!confirmed && /确认发布|确定发布|确认提交|确定提交/.test(state.dialogs)) {
        const clicked = await confirmPublishIfNeeded(page);
        if (clicked) confirmed = true;
      }
    }
    return { url: page.url(), note: '已点击发布，但未检测到明确成功页；若出现弹窗确认或审核提示，请在打开的浏览器中完成最后一步' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '抖音');
    // 数据中心为异步加载，等待概览指标渲染完成（最多 12 秒）
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const txt = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
      if (/总粉丝量|总播放量|总点赞量/.test(txt)) break;
      await page.waitForTimeout(700);
    }
    return c.extractMetrics(page, {
      followers: ['总粉丝量', '总粉丝数', '粉丝数', '总粉丝', '粉丝'],
      totalPlays: ['总播放量', '作品播放量', '播放量', '总播放', '播放'],
      likes: ['总点赞量', '获赞数', '总获赞', '获赞', '点赞量', '点赞'],
      works: ['投稿量', '作品总数', '作品数', '发布作品', '作品'],
    });
  },
};
