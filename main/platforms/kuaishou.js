const c = require('./common');

module.exports = {
  id: 'kuaishou',
  name: '快手创作者中心',
  loginUrl: 'https://cp.kuaishou.com/',
  uploadUrl: 'https://cp.kuaishou.com/article/publish/video',
  dataUrl: 'https://cp.kuaishou.com/profile',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '快手');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath);
    await c.waitForEditor(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="描述"]', '[contenteditable="true"]'], 90000);
    await c.tryFill(page, ['input[placeholder*="标题"]', 'textarea[placeholder*="描述"]', '[contenteditable="true"]'], payload.title);
    await c.tryFill(page, ['textarea[placeholder*="描述"]', 'textarea[placeholder*="简介"]', '[contenteditable="true"]'], c.buildDescription(payload));
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await c.tryClick(page, ['button:has-text("发布")', 'div:has-text("发布") >> nth=-1'], true);
    await page.waitForTimeout(2500);
    return { url: page.url(), note: '若出现弹窗确认，请在打开的浏览器中完成最后一步' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '快手');
    return c.extractMetrics(page, {
      followers: ['粉丝'],
      totalPlays: ['播放', '观看'],
      likes: ['获赞', '喜欢'],
      works: ['作品'],
    });
  },
};
