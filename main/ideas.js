// 本地规则引擎：根据公开热点、账号领域与平台生成可执行的拍摄方案。
// 不调用外部 AI 接口、不读取任何非公开数据。

const NICHE_STYLES = {
  美食: { props: '食材、餐盘、灶台特写、成品俯拍', scene: '厨房或餐桌，光线明亮', hook: '别再这样做这道菜了，90% 的人都踩了这个坑' },
  美妆: { props: '产品、上脸前后对比、自然光补光灯', scene: '梳妆台或窗边自然光', hook: '这个做法我试了 7 天，结果有点意外' },
  数码: { props: '设备本体、屏幕录制、对比演示', scene: '桌面简洁背景，侧逆光', hook: '花一分钟看完，能帮你省下几千块' },
  穿搭: { props: '三套搭配、全身镜、同场景切换', scene: '自然光街拍或纯色墙面', hook: '同样的单品，换个穿法差别有多大？' },
  职场: { props: '笔记本、白板、聊天记录打码示意', scene: '书桌或办公室', hook: '刚入行时没人告诉我这件事，走了两年弯路' },
  健身: { props: '动作示范、计时器、前后对比', scene: '客厅垫子或健身房', hook: '不用器械，每天 5 分钟，先坚持一周看看' },
  亲子: { props: '互动道具、孩子视角镜头（注意肖像授权）', scene: '客厅或公园', hook: '陪孩子做这件事，比刷短视频有用多了' },
  旅行: { props: '交通票、街景空镜、路线地图', scene: '目的地实景 + 室内整理素材', hook: '这条路线我替你先走了一遍，避坑点全在这' },
  汽车: { props: '车辆外观、内饰细节、实测路况', scene: '停车场、测试路段', hook: '买之前一定要试这一项，不然提车就后悔' },
};

const PLATFORM_STYLES = {
  douyin: { pace: '前 3 秒给冲突或结果，全程 25–45 秒，节奏快、字幕大而清晰', ending: '结尾抛一个评论区问题引导互动' },
  kuaishou: { pace: '真实感优先，30–50 秒，口播像跟朋友聊天，少用复杂转场', ending: '结尾说一句「觉得有用点个关注」' },
  bilibili: { pace: '可做成 3–6 分钟深度内容：背景 → 实测 → 结论，适当加数据对比', ending: '结尾放总结卡片并引导三连' },
  xiaohongshu: { pace: '20–40 秒竖屏，封面写清「人群 + 收益」，正文用清单式排版', ending: '结尾提醒「收藏备用，别到用时找不到」' },
  shipinhao: { pace: '30–60 秒，语速平稳、信息明确，避免夸张标题和强刺激画面', ending: '结尾用一句朴素的实用建议收束' },
};

const ANGLES = [
  { name: '新手避坑', desc: '把热点里最容易出错的点拆成 3 条，用「我踩过的坑」口吻讲，降低说教感' },
  { name: '实测验证', desc: '亲自试一次并给出可量化结果（时间/花费/效果），用前后对比做证据' },
  { name: '反差清单', desc: '同一件事的「常见做法 vs 更省事做法」并排对照，让观众一眼看到差别' },
  { name: '一镜到底', desc: '不剪辑讲清一个完整过程，靠真实感和细节建立信任' },
  { name: '成本拆解', desc: '把时间、金钱、门槛算给观众看，回答「到底值不值得」' },
];

function pickAngleSet(seed) {
  const start = Math.abs(seed) % ANGLES.length;
  return [0, 1, 2].map((i) => ANGLES[(start + i) % ANGLES.length]);
}

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

function matchNiche(niche, title) {
  if (!niche) return false;
  const words = String(niche).split(/[,，、\s/]+/).filter(Boolean);
  return words.some((w) => title.includes(w));
}

function buildIdea(item, account = {}) {
  const seed = hash(item.title + (account.niche || '') + (account.platform || ''));
  const niche = account.niche || '通用';
  const nicheStyle = NICHE_STYLES[niche] || Object.entries(NICHE_STYLES).find(([k]) => (account.niche || '').includes(k))?.[1]
    || { props: '主题相关实物、手部特写、结果对比画面', scene: '干净背景 + 自然光', hook: '这件事最近很火，但我发现大多数人理解错了' };
  const pStyle = PLATFORM_STYLES[account.platform] || PLATFORM_STYLES.douyin;
  const angles = pickAngleSet(seed);
  const topic = item.title.replace(/[【】\[\]「」]/g, '').slice(0, 40);
  const tagWords = [niche === '通用' ? '热点拆解' : niche, '实用干货', '避坑指南', topic.slice(0, 8)].filter(Boolean);

  return {
    matchReason: matchNiche(account.niche, item.title)
      ? `命中账号领域「${account.niche}」，且来自公开热榜「${item.source}」`
      : `来自公开热榜「${item.source}」，可作为「${account.niche || '通用'}」方向的跨界选题`,
    angles,
    hooks: [
      `${nicheStyle.hook}——今天用这条「${topic.slice(0, 18)}」来拆给你看。`,
      `先别急着跟风「${topic.slice(0, 18)}」，看完这 3 点再决定要不要做。`,
    ],
    storyboard: [
      { scene: '0–3 秒｜钩子', visual: '直接给结果或冲突画面，大字标题压屏', line: angles[0].name === '新手避坑' ? '这一步别做错，我替你试过了' : `关于「${topic.slice(0, 16)}」，先说结论` },
      { scene: '3–10 秒｜背景', visual: `${nicheStyle.scene}，交代问题来源，不超过 2 个镜头`, line: '最近这个话题很热，很多人问到底该怎么看' },
      { scene: '10–25 秒｜核心演示', visual: `${nicheStyle.props}，分 2–3 步展示关键动作，配步骤字幕`, line: '第一步先看关键点，第二步对比差异，第三步给结论' },
      { scene: '25–38 秒｜结论与证据', visual: '前后对比 / 数据卡片 / 实物结果特写', line: '实测下来最值得记住的是这一条' },
      { scene: '38–45 秒｜互动收尾', visual: '正脸或结果定格，配一句引导字幕', line: pStyle.ending },
    ],
    titles: [
      `「${topic.slice(0, 20)}」到底值不值得跟？我替你实测了`,
      `别再瞎跟风「${topic.slice(0, 18)}」，3 个要点讲明白`,
      `${niche === '通用' ? '新手必看' : niche + '新手必看'}：关于「${topic.slice(0, 16)}」的避坑清单`,
    ],
    tags: tagWords.map((t) => `#${t}`),
    checklist: {
      scene: nicheStyle.scene,
      props: nicheStyle.props,
      duration: account.platform === 'bilibili' ? '3–6 分钟' : '30–50 秒',
      pace: pStyle.pace,
      cover: '封面只写「人群 + 收益」，例如：新手 / 3 步避坑，不堆满文字',
    },
    compliance: [
      '仅基于公开热榜信息选题，不引用未公开、未证实或涉及他人隐私的内容',
      '不搬运他人视频/图片/音乐素材，画面与口播需自己拍摄或使用已授权素材',
      '涉及人物出镜、商品品牌或数据结论时，需自行核实并保留来源，避免夸大宣传',
      `原始公开来源：${item.source}${item.url ? ' · ' + item.url : ''}`,
    ],
  };
}

function rankAndSuggest(items, accounts) {
  const enriched = items.map((item) => {
    const matched = accounts.filter((a) => matchNiche(a.niche, item.title));
    const account = matched[0] || accounts[0] || {};
    // 公开热度 + 账号领域命中加分，排序用于展示，不代表平台推荐算法
    const score = Math.log10(item.heat + 10) * 10 + (matched.length ? 18 : 0);
    return {
      ...item,
      matchedAccountIds: matched.map((a) => a.id),
      matchedAccountNames: matched.map((a) => a.name),
      score: Math.round(score * 10) / 10,
      idea: buildIdea(item, account),
      ideaAccount: account,
    };
  }).sort((a, b) => b.score - a.score);
  return enriched;
}

module.exports = { buildIdea, rankAndSuggest, matchNiche };
