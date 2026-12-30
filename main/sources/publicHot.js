const https = require('https');

// 仅允许访问下列公开热榜地址；不携带任何 Cookie、登录态或账号凭据。
const ALLOWED_HOSTS = new Set([
  'api.bilibili.com',
  'weibo.com',
  'top.baidu.com',
  'www.iesdouyin.com',
  'www.zhihu.com',
]);

const SOURCES = [
  {
    id: 'bilibili',
    platform: 'bilibili',
    label: 'B站热门（公开）',
    url: 'https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1',
    parse(body) {
      const json = JSON.parse(body);
      return (json.data?.list || []).map((x) => ({
        title: x.title || '',
        heat: Number(x.stat?.view) || 0,
        heatUnit: '播放',
        category: x.tname || '',
        author: x.owner?.name || '',
        summary: (x.desc || '').slice(0, 120),
        url: `https://www.bilibili.com/video/${x.bvid || ''}`,
      }));
    },
  },
  {
    id: 'weibo',
    platform: 'weibo',
    label: '微博热搜（公开）',
    url: 'https://weibo.com/ajax/side/hotSearch',
    parse(body) {
      const json = JSON.parse(body);
      return (json.data?.realtime || []).map((x) => ({
        title: x.word || x.note || '',
        heat: Number(x.num || x.raw_hot) || 0,
        heatUnit: '热度',
        category: x.label_name || '',
        author: '',
        summary: '',
        url: `https://s.weibo.com/weibo?q=${encodeURIComponent(x.word || '')}`,
      }));
    },
  },
  {
    id: 'baidu',
    platform: 'baidu',
    label: '百度热搜（公开）',
    url: 'https://top.baidu.com/board?tab=realtime',
    parse(body) {
      const match = body.match(/<!--s-data:([\s\S]*?)-->/);
      if (!match) return [];
      const json = JSON.parse(match[1]);
      const cards = json.data?.cards || [];
      return cards.flatMap((c) => c.content || []).map((x) => ({
        title: x.word || x.query || '',
        heat: Number(String(x.hotScore || '0').replace(/[^\d]/g, '')) || 0,
        heatUnit: '热度',
        category: '',
        author: '',
        summary: (x.desc || '').slice(0, 120),
        url: x.url || `https://www.baidu.com/s?wd=${encodeURIComponent(x.word || '')}`,
      }));
    },
  },
  {
    id: 'douyin',
    platform: 'douyin',
    label: '抖音热榜词（公开）',
    url: 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/',
    parse(body) {
      const json = JSON.parse(body);
      return (json.word_list || []).map((x) => ({
        title: x.word || '',
        heat: Number(x.hot_value) || 0,
        heatUnit: '热度',
        category: '',
        author: '',
        summary: '',
        url: `https://www.douyin.com/search/${encodeURIComponent(x.word || '')}`,
      }));
    },
  },
  {
    id: 'zhihu',
    platform: 'zhihu',
    label: '知乎热榜（公开）',
    url: 'https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=20',
    parse(body) {
      const json = JSON.parse(body);
      return (json.data || []).map((x) => ({
        title: x.target?.title || '',
        heat: Number(String(x.detail_text || '').replace(/[^\d]/g, '')) || 0,
        heatUnit: '热度',
        category: '',
        author: x.target?.author?.name || '',
        summary: (x.target?.excerpt || '').slice(0, 120),
        url: x.target?.url || 'https://www.zhihu.com/hot',
      }));
    },
  },
];

// 合规过滤：跳过涉及政治敏感、违法违规、暴力色情等不宜作为运营选题的公开词条
const BLOCKED_PATTERNS = [
  /主席|总书记|总理|常委|政治局|国务院|中央纪委|党政|党史|政协|人大|选举|政权|制裁|战争|导弹|冲突|军演|台海|南海|领土|外交|抗议|示威|游行|罢工|禁令|政策发布|官方通报|问责|落马|受贿|贪腐|中方|美方|俄方|总统|首脑|峰会|古巴|委内瑞拉|乌克兰|以色列|伊朗|朝鲜|巴以|加沙|军事|部队|国防|主权|国际局势/i,
  /色情|裸聊|约炮|成人|赌博|博彩|彩票|毒品|吸毒|贩毒|诈骗|洗钱|黑客|入侵|枪支|弹药|爆炸|自杀|凶杀|命案|血案|恐怖|暴恐/i,
];

function isCompliantTitle(title) {
  return !BLOCKED_PATTERNS.some((re) => re.test(title));
}

function getPublic(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (!ALLOWED_HOSTS.has(parsed.hostname)) {
      return reject(new Error(`不在公开白名单内：${parsed.hostname}`));
    }
    const req = https.get(url, {
      timeout: 9000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        Accept: 'application/json, text/html;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 1) {
        res.resume();
        return getPublic(new URL(res.headers.location, url).href, redirects + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
        if (data.length > 4 * 1024 * 1024) req.destroy(new Error('响应过大'));
      });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
  });
}

async function fetchPublicHotLists() {
  const items = [];
  const status = [];
  await Promise.all(SOURCES.map(async (source) => {
    try {
      const raw = await getPublic(source.url);
      const parsed = source.parse(raw).filter((x) => x.title && x.title.length >= 2 && isCompliantTitle(x.title));
      for (const item of parsed) {
        items.push({
          ...item,
          id: `${source.id}_${Buffer.from(item.title).toString('base64url').slice(0, 16)}`,
          source: source.label,
          sourceId: source.id,
          originPlatform: source.platform,
          fetchedAt: new Date().toISOString(),
          compliance: 'public',
        });
      }
      status.push({ source: source.label, ok: true, count: parsed.length });
    } catch (err) {
      status.push({ source: source.label, ok: false, message: err.message });
    }
  }));
  return { items, status, fetchedAt: new Date().toISOString() };
}

module.exports = { fetchPublicHotLists, ALLOWED_HOSTS, SOURCES };
