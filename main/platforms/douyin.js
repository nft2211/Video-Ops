const c = require('./common');

module.exports = {
  id: 'douyin',
  name: '抖音创作者中心',
  loginUrl: 'https://creator.douyin.com/',
  uploadUrl: 'https://creator.douyin.com/creator-micro/content/upload',
  dataUrl: 'https://creator.douyin.com/creator-micro/data/overview',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '抖音');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath);
    await c.waitForEditor(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]', '[data-e2e="post-video-title"] input', 'textarea[placeholder*="作品简介"]', '[data-e2e="post-video-desc"]'], 90000);
    await c.tryFill(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]', '[data-e2e="post-video-title"] input'], payload.title, true);
    await c.tryFill(page, ['[contenteditable="true"]', 'textarea[placeholder*="作品简介"]', '[data-e2e="post-video-desc"]'], c.buildDescription(payload));
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await c.waitForTimeout(800);
    await c.tryClick(page, ['button:has-text("发布")', 'div[role="button"]:has-text("发布")', 'text=发布视频'], true);
    await page.waitForTimeout(2500);
    return { url: page.url(), note: '若出现弹窗确认或审核提示，请在打开的浏览器中完成最后一步' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '抖音');
    return c.extractMetrics(page, {
      followers: ['粉丝数', '总粉丝', '新增粉丝'],
      totalPlays: ['播放量', '作品播放', '总播放'],
      likes: ['获赞', '点赞'],
      works: ['作品数', '发布作品'],
    });
  },
};
