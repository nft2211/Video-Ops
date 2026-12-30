const c = require('./common');

module.exports = {
  id: 'xiaohongshu',
  name: '小红书创作服务平台',
  loginUrl: 'https://creator.xiaohongshu.com/',
  uploadUrl: 'https://creator.xiaohongshu.com/publish/publish?from=menu',
  dataUrl: 'https://creator.xiaohongshu.com/statistics/data-analysis',

  async publish(context, payload) {
    const page = await c.openPage(context, this.uploadUrl);
    await c.ensureLogin(page, '小红书');
    await c.waitForAny(page, ['input[type="file"]', 'text=上传视频', 'text=点击上传'], 15000).catch(() => {});
    await c.tryUpload(page, ['input[type="file"]'], payload.filePath || payload.path);
    await c.waitForEditor(page, ['input[placeholder*="标题"]', '[contenteditable="true"]'], 90000);
    await c.tryFill(page, ['input[placeholder*="标题"]', '[contenteditable="true"]'], payload.title, true);
    await c.tryFill(page, ['[contenteditable="true"]', 'textarea[placeholder*="正文"]'], c.buildDescription(payload));
    if (payload.visibility === 'private') {
      await c.tryClick(page, ['text=仅自己可见', 'text=私密']);
    }
    await c.tryClick(page, ['button:has-text("发布")', 'div:has-text("发布笔记")'], true);
    await page.waitForTimeout(2500);
    return { url: page.url(), note: '若出现弹窗确认或合规提示，请在打开的浏览器中完成最后一步' };
  },

  async scrapeMetrics(context) {
    const page = await c.openPage(context, this.dataUrl);
    await c.ensureLogin(page, '小红书');
    return c.extractMetrics(page, {
      followers: ['粉丝数', '粉丝'],
      totalPlays: ['浏览量', '观看量', '曝光'],
      likes: ['获赞', '点赞'],
      works: ['笔记数', '发布笔记'],
    });
  },
};
