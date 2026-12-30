const c = require('./common');

module.exports = {
  id: 'shipinhao',
  name: '微信视频号助手',
  loginUrl: 'https://channels.weixin.qq.com/platform',
  uploadUrl: 'https://channels.weixin.qq.com/platform/post/create',
  dataUrl: 'https://channels.weixin.qq.com/platform/analytics/overview',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '微信视频号');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath || payload.path);
    await c.waitForEditor(page, ['input[placeholder*="标题"]', '[contenteditable="true"]'], 90000);
    await c.tryFill(page, ['input[placeholder*="标题"]', '[contenteditable="true"]'], payload.title);
    await c.tryFill(page, ['[contenteditable="true"]', 'textarea[placeholder*="描述"]'], c.buildDescription(payload));
    await c.tryClick(page, ['button:has-text("发表")', 'button:has-text("发布")'], true);
    await page.waitForTimeout(2500);
    return { url: page.url(), note: '视频号发表前有确认弹窗，请在打开的浏览器中点「发表」' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '微信视频号');
    return c.extractMetrics(page, {
      followers: ['粉丝数', '新增关注', '关注'],
      totalPlays: ['播放量', '播放次数'],
      likes: ['点赞', '红心'],
      works: ['发表视频', '作品数'],
    });
  },
};
