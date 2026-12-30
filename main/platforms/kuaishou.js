const c = require('./common');

async function ensureNoVerifyModal(page) {
  try {
    const modal = page.locator('text=手机号码验证').first();
    if (await modal.isVisible({ timeout: 500 })) {
      throw new Error('快手要求手机号验证码验证：请取消勾选「后台静默上传」后重试，并在弹出的浏览器窗口完成验证');
    }
  } catch (err) {
    if (/手机号验证码/.test(err.message)) throw err;
  }
}

async function waitForUploadOrVerify(page, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await ensureNoVerifyModal(page);
    const txt = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    if (!/上传中/.test(txt) && /\d+%/.test(txt)) return true;
    await page.waitForTimeout(1500);
  }
  return false;
}

module.exports = {
  id: 'kuaishou',
  name: '快手创作者中心',
  loginUrl: 'https://cp.kuaishou.com/',
  uploadUrl: 'https://cp.kuaishou.com/article/publish/video',
  dataUrl: 'https://cp.kuaishou.com/profile',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '快手');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 25000).catch(() => {});
    await ensureNoVerifyModal(page);
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath || payload.path);
    await c.waitForEditor(page, ['#work-description-edit', '[contenteditable="true"]', 'div[class*="_button-primary"]:has-text("发布")'], 90000);
    await waitForUploadOrVerify(page, 90000);
    const desc = [payload.title, c.buildDescription(payload)].filter(Boolean).join('\n');
    await c.tryFill(page, ['#work-description-edit', '[contenteditable="true"]'], desc, true);
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(800);
    await ensureNoVerifyModal(page);
    await c.tryClick(page, ['div[class*="_button-primary"]:has-text("发布")', 'button:has-text("发布")', 'text="发布"'], true);

    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1500);
      await ensureNoVerifyModal(page);
      const state = await page.evaluate(() => ({ url: location.href, text: document.body?.innerText || '' })).catch(() => ({ url: page.url(), text: '' }));
      if (!state.url.includes('/article/publish/video') || /发布成功|投稿成功/.test(state.text)) {
        return { url: state.url, note: '已提交发布，平台审核进度可在快手创作者服务平台「内容管理」查看' };
      }
    }
    return { url: page.url(), note: '已点击发布，但未检测到明确成功页；若出现弹窗确认或验证提示，请在打开的浏览器中完成最后一步' };
  },

  async scrapeMetrics(context) {
    const page = context.pages()[0] || (await context.newPage());
    const captured = { info: null, works: null, overview: null };
    const handler = (res) => {
      const url = res.url();
      if (!/\/rest\//.test(url)) return;
      const take = async (key) => {
        try {
          if (res.status() !== 200) return;
          const json = await res.json();
          captured[key] = json?.data ?? json;
        } catch (_) {}
      };
      if (url.includes('/rest/cp/creator/pc/home/infoV2')) return take('info');
      if (url.includes('/rest/cp/works/v2/video/pc/home/photo/list')) return take('works');
      if (url.includes('/rest/cp/creator/analysis/pc/home/author/overview')) return take('overview');
    };
    page.on('response', handler);
    try {
      await page.goto(this.dataUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await c.ensureLogin(page, '快手');
      // 等首页接口返回账号数据（粉丝数/获赞数），最多 10 秒
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline && !captured.info) await page.waitForTimeout(400);
      // 再等一下作品数量接口
      if (captured.info) {
        const d2 = Date.now() + 2500;
        while (Date.now() < d2 && !captured.works) await page.waitForTimeout(300);
      }
    } finally {
      page.off('response', handler);
    }
    const data = {};
    if (captured.info) {
      if (typeof captured.info.fansCnt === 'number') data.followers = captured.info.fansCnt;
      if (typeof captured.info.likeCnt === 'number') data.likes = captured.info.likeCnt;
    }
    if (captured.works && typeof captured.works.total === 'number') {
      data.works = captured.works.total;
      // 无作品的账号累计播放为 0；有作品时若概览接口未开通则保持未识别
      if (captured.works.total === 0) data.totalPlays = 0;
    }
    if (!Object.keys(data).length) {
      return c.extractMetrics(page, {
        followers: ['粉丝数', '总粉丝', '粉丝'],
        totalPlays: ['作品播放量', '总播放量', '播放量', '总播放', '播放'],
        likes: ['获赞数', '总获赞', '获赞', '喜欢'],
        works: ['作品总数', '作品数', '发布作品', '作品'],
      });
    }
    return data;
  },
};
