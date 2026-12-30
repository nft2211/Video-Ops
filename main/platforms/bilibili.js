const c = require('./common');

module.exports = {
  id: 'bilibili',
  name: '哔哩哔哩创作中心',
  loginUrl: 'https://member.bilibili.com/platform/home',
  uploadUrl: 'https://member.bilibili.com/platform/upload/video/frame',
  dataUrl: 'https://member.bilibili.com/platform/data-center',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '哔哩哔哩');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath || payload.path);
    await c.waitForEditor(page, ['#video-title', 'input[placeholder*="标题"]', '[data-placeholder*="简介"]', 'textarea[placeholder*="简介"]'], 90000);
    await c.tryFill(page, ['#video-title', 'input[placeholder*="标题"]'], payload.title, true);
    await c.tryFill(page, ['[data-placeholder*="简介"]', 'textarea[placeholder*="简介"]', '.ql-editor'], c.buildDescription(payload));
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await c.tryClick(page, ['.submit-add', 'button:has-text("立即投稿")', 'button:has-text("提交")'], true);
    await page.waitForTimeout(2500);
    return { url: page.url(), note: 'B 站投稿可能还需要选择分区/填写简介后在打开的浏览器中确认提交' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '哔哩哔哩');
    return c.extractMetrics(page, {
      followers: ['粉丝数', '粉丝'],
      totalPlays: ['播放量', '总播放'],
      likes: ['获赞', '点赞'],
      works: ['投稿数', '视频数'],
    });
  },
};
