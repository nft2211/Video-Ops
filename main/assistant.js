// 本地 AI 助理引擎：自动识别账号、汇总数据、诊断问题、给出行动建议并携带长期记忆。
// 默认完全离线运行；只有用户主动配置了 OpenAI 兼容接口时才联网请求模型。

const { HARD_CONSTRAINTS, getExpert, buildSystemPrompt } = require('./experts');

function fmt(n) {
  const v = Number(n) || 0;
  if (v >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, '') + ' 亿';
  if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
  return v.toLocaleString('zh-CN');
}

function daysAgo(iso, days) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && Date.now() - t <= days * 24 * 3600 * 1000;
}

function snapshotOf(snapshots, accountId, indexFromEnd = 1) {
  const hits = snapshots.filter((s) => s.accounts?.[accountId] && !s.accounts[accountId].error);
  const snap = hits[hits.length - indexFromEnd];
  return snap ? { ...snap.accounts[accountId], date: snap.date } : null;
}

function buildSnapshot(input) {
  const accounts = input.accounts || [];
  const metrics = [...(input.metrics || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const jobs = input.jobs || [];
  const creative = input.creative || [];
  const decisions = input.decisions || [];

  const rows = accounts.map((a) => {
    const last = snapshotOf(metrics, a.id, 1);
    const prev = snapshotOf(metrics, a.id, 2);
    const accountJobs = jobs.filter((j) => (j.results || []).some((r) => r.accountId === a.id));
    const results = accountJobs.flatMap((j) => j.results.filter((r) => r.accountId === a.id));
    const ok = results.filter((r) => r.status === 'success').length;
    const lastPublishedAt = results
      .map((r) => r.finishedAt)
      .filter(Boolean)
      .sort()
      .slice(-1)[0] || null;
    return {
      id: a.id,
      name: a.name,
      platform: a.platform,
      platformName: a.platformName || a.platform,
      niche: a.niche || '',
      hasSession: Boolean(a.hasSession),
      followers: Number(last?.followers) || 0,
      totalPlays: Number(last?.totalPlays) || 0,
      likes: Number(last?.likes) || 0,
      works: Number(last?.works) || 0,
      updatedAt: last?.updatedAt || null,
      dataDate: last?.date || null,
      dataSource: last?.source || null,
      hasData: Boolean(last),
      error: metrics.slice(-1)[0]?.accounts?.[a.id]?.error || null,
      deltaFollowers: last && prev ? (Number(last.followers) || 0) - (Number(prev.followers) || 0) : null,
      deltaPlays: last && prev ? (Number(last.totalPlays) || 0) - (Number(prev.totalPlays) || 0) : null,
      publishCount: results.length,
      publishSuccess: ok,
      publishFailed: results.length - ok,
      lastPublishedAt,
    };
  });

  const totals = {
    accounts: rows.length,
    followers: rows.reduce((s, r) => s + r.followers, 0),
    totalPlays: rows.reduce((s, r) => s + r.totalPlays, 0),
    likes: rows.reduce((s, r) => s + r.likes, 0),
    works: rows.reduce((s, r) => s + r.works, 0),
    jobs: jobs.length,
    publishSuccess: rows.reduce((s, r) => s + r.publishSuccess, 0),
    publishFailed: rows.reduce((s, r) => s + r.publishFailed, 0),
  };

  const allResults = jobs.flatMap((j) => j.results || []);
  const failedResults = allResults.filter((r) => r.status === 'failed');

  return {
    generatedAt: new Date().toISOString(),
    rows,
    totals,
    daysWithData: metrics.length,
    failedResults,
    hotTopics: creative.slice(0, 6).map((c) => ({
      title: c.title,
      source: c.source,
      matchedAccountNames: c.matchedAccountNames || [],
    })),
    decisions,
  };
}

function diagnose(snap) {
  const issues = [];
  const actions = [];
  const rows = snap.rows;

  if (!rows.length) {
    issues.push({ level: 'high', title: '还没有添加任何账号', detail: '助理目前没有可分析的账号，数据总览、分发和选题都无法个性化。' });
    actions.push({ title: '先添加 1–2 个主力账号并登录', detail: '到「账号管理」选择平台、填写昵称与内容领域，再点「打开登录」保存登录态。' });
    return { issues, actions };
  }

  const noSession = rows.filter((r) => !r.hasSession);
  if (noSession.length) {
    issues.push({
      level: 'high',
      title: `${noSession.length} 个账号尚未保存登录态`,
      detail: noSession.map((r) => r.name).join('、') + ' 需要先登录一次，才能自动采集数据和分发。',
    });
    actions.push({
      title: '补齐登录态',
      detail: `在「账号管理」中依次打开「${noSession[0].name}」等账号并完成一次扫码/登录；登录态按账号独立保存。`,
    });
  }

  const noData = rows.filter((r) => !r.hasData);
  if (noData.length) {
    issues.push({
      level: 'mid',
      title: `${noData.length} 个账号还没有数据快照`,
      detail: noData.map((r) => r.name).join('、') + ' 缺少粉丝/播放数据，无法判断增长趋势。',
    });
    actions.push({
      title: '采集或手动录入一次基线数据',
      detail: '点顶部「刷新全部数据」自动采集，若平台限制则对对应账号点「手动录入」，连续记 2–3 天即可看到趋势。',
    });
  }

  const stale = rows.filter((r) => r.updatedAt && !daysAgo(r.updatedAt, 7));
  if (stale.length) {
    issues.push({ level: 'mid', title: `${stale.length} 个账号数据超过 7 天未更新`, detail: stale.map((r) => r.name).join('、') + ' 的快照已过期，建议刷新后再做决策。' });
  }

  const inactive = rows.filter((r) => !daysAgo(r.lastPublishedAt, 7));
  if (inactive.length) {
    issues.push({
      level: inactive.length === rows.length ? 'high' : 'mid',
      title: `${inactive.length} 个账号近 7 天没有发布记录`,
      detail: inactive.map((r) => r.name).join('、') + ' 处于停更状态，先恢复固定发布节奏再谈优化。',
    });
    actions.push({
      title: `给「${inactive[0].name}」安排本周下一条内容`,
      detail: inactive[0].niche
        ? `围绕「${inactive[0].niche}」从创意中心选 1 条公开热点，按「怎么拍」生成脚本后一键分发。`
        : '先设置内容领域，再从创意中心挑一条匹配的热点开拍。',
    });
  }

  const recentFailures = snap.failedResults.filter((r) => daysAgo(r.finishedAt, 30));
  if (recentFailures.length) {
    const example = recentFailures.slice(-1)[0];
    issues.push({
      level: 'high',
      title: `近 30 天有 ${recentFailures.length} 次分发失败`,
      detail: `最近一次「${example.accountName || ''}」失败原因：${String(example.message || '未知').slice(0, 120)}`,
    });
    actions.push({
      title: '按失败现场截图修正选择器或完成人工确认',
      detail: '在「发布记录」查看失败详情与截图；若是页面改版，用「账号管理 → 页面元素诊断」查看新选择器后调整对应平台适配器。',
    });
  }

  const flat = rows.filter((r) => r.deltaFollowers !== null && r.deltaFollowers <= 0);
  if (flat.length) {
    issues.push({ level: 'low', title: `${flat.length} 个账号粉丝增长停滞`, detail: flat.map((r) => `${r.name}(${r.deltaFollowers >= 0 ? '+' : ''}${fmt(r.deltaFollowers)})`).join('、') + '，最近两次快照没有净增长。' });
  }

  const noNiche = rows.filter((r) => !r.niche);
  if (noNiche.length) {
    issues.push({ level: 'low', title: `${noNiche.length} 个账号未设置内容领域`, detail: noNiche.map((r) => r.name).join('、') + ' 无法在创意中心精准匹配热点。' });
    actions.push({ title: '补全账号内容领域', detail: '在「账号管理」点「设置领域」，例如「美食,探店」，创意中心会按领域重新排序热点。' });
  }

  if (!snap.hotTopics.length) {
    actions.push({ title: '刷新一次创意中心', detail: '只取白名单公开热榜、不带登录态，按账号领域给选题建议与「怎么拍」脚本。' });
  } else {
    const top = snap.hotTopics[0];
    actions.push({
      title: `本周可拍选题：${String(top.title).slice(0, 32)}`,
      detail: `来自公开来源「${top.source}」${top.matchedAccountNames.length ? `，匹配账号：${top.matchedAccountNames.join('、')}` : ''}。先按合规清单核对，再用「怎么拍」生成脚本。`,
    });
  }

  return { issues, actions };
}

function expertActions(expert, snap) {
  const focus = snap.rows.find((r) => r.hasSession && r.hasData) || snap.rows[0];
  const target = focus ? `「${focus.name}」(${focus.niche || focus.platformName})` : '你的主力账号';
  const map = {
    douyin: `对 ${target} 用「前 3 秒冲突/结果 + 25–45 秒快节奏 + 结尾评论提问」重做一版脚本，优先测完播率。`,
    xiaohongshu: `给 ${target} 做 3 张「人群 + 收益」封面备选，正文改成清单式，结尾提醒收藏备用。`,
    shipinhao: `给 ${target} 写一条 30–60 秒、语速平稳的实用建议口播，避免夸张标题，方便转发。`,
    kuaishou: `让 ${target} 用朋友聊天的口吻拍一条 30–50 秒过程记录，少转场、保留细节。`,
    bilibili: `把 ${target} 的选题扩成「背景 → 实测 → 结论」3–6 分钟结构，附数据对比与来源。`,
    script: `为 ${target} 拆一版五段式分镜：0–3 秒钩子、背景、核心演示、证据、互动收尾，一次给 3 个标题备选。`,
    hot: `按 ${target} 的领域筛 1–2 条白名单公开热榜，转成「避坑 / 实测 / 对照」切入角度，避开敏感词条。`,
    analytics: `连续记录 ${target} 的每日快照，对比粉丝与播放增量，再判断是选题问题还是发布频率问题。`,
    copy: `为 ${target} 的下一条视频准备「痛点型 / 结果型 / 避坑型」3 个标题，描述首行先给结论。`,
    general: `以 ${target} 为样板，固定每周发布节奏，每条发布后当天补录数据，形成可复盘闭环。`,
  };
  return [{ title: `${expert.name}建议`, detail: map[expert.id] || map.general }];
}

function generateReport(input = {}) {
  const expert = getExpert(input.expertId);
  const snap = buildSnapshot(input);
  const { issues, actions } = diagnose(snap);
  const decisions = (input.decisions || []).slice(0, 20);
  const expertTip = expertActions(expert, snap);
  const allActions = [...actions, ...expertTip].slice(0, 6);

  const summary = !snap.rows.length
    ? '还没有可分析的账号。先添加并登录账号，助理会自动识别账号、汇总数据并给出运营建议。'
    : `已识别 ${snap.rows.length} 个账号 · 合计粉丝 ${fmt(snap.totals.followers)} · 累计播放 ${fmt(snap.totals.totalPlays)} · 累计发布成功 ${snap.totals.publishSuccess} 次；当前 ${issues.length} 项待处理问题。`;

  return {
    generatedAt: snap.generatedAt,
    expert: { id: expert.id, name: expert.name, icon: expert.icon },
    summary,
    snapshot: snap,
    issues,
    actions: allActions,
    decisionsUsed: decisions,
    constraints: HARD_CONSTRAINTS,
    dataNote: `数据来自本机快照（${snap.daysWithData} 天）与发布记录（${snap.totals.jobs} 条），未读取任何平台私信或后台非公开数据。`,
  };
}

function contextText(input = {}, snap = null) {
  const s = snap || buildSnapshot(input);
  const lines = [
    `账号总数：${s.totals.accounts}，合计粉丝 ${s.totals.followers}，累计播放 ${s.totals.totalPlays}，累计获赞 ${s.totals.likes}`,
    `本机数据快照天数：${s.daysWithData}，发布任务数：${s.totals.jobs}（成功 ${s.totals.publishSuccess}，失败 ${s.totals.publishFailed}）`,
    '账号明细：',
    ...s.rows.map((r) => `- ${r.name}｜${r.platformName}｜领域：${r.niche || '未设置'}｜登录态：${r.hasSession ? '有' : '无'}｜粉丝 ${fmt(r.followers)}${r.deltaFollowers === null ? '' : `（较上次 ${r.deltaFollowers >= 0 ? '+' : ''}${r.deltaFollowers}）`}｜播放 ${fmt(r.totalPlays)}｜近 7 天发布：${daysAgo(r.lastPublishedAt, 7) ? '有' : '无'}｜发布成功/失败：${r.publishSuccess}/${r.publishFailed}`),
  ];
  if (s.hotTopics.length) lines.push('公开热点（前几条）：' + s.hotTopics.map((h) => `${h.title}（${h.source}）`).join('；'));
  const decisions = input.decisions || [];
  if (decisions.length) lines.push('长期记忆（用户已定下的运营决定，必须沿用）：' + decisions.map((d) => d.text).join('；'));
  return lines.join('\n');
}

function answerLocal(question, input = {}) {
  const q = String(question || '').trim();
  const expert = getExpert(input.expertId);
  const snap = buildSnapshot(input);
  const decisions = input.decisions || [];
  const { issues, actions } = diagnose(snap);
  const memoryLine = decisions.length ? `\n\n沿用你此前定下的运营决定：\n${decisions.slice(0, 5).map((d) => '· ' + d.text).join('\n')}` : '';
  const guard = '\n\n合规边界：仅依据本机已保存数据与公开热榜，不读取私信/后台非公开数据，不使用刷量或绕过风控的手段。';

  let answer = '';
  if (!snap.rows.length) {
    answer = '目前还没有识别到已添加账号。请先在「账号管理」添加账号并登录，我就能自动识别每个账号、分析数据并给出针对性建议。';
  } else if (/合规|违规|敏感|风险|限制|封号|红线/.test(q)) {
    answer = '以下是所有专家与建议都必须遵守的硬性约束：\n' + HARD_CONSTRAINTS.map((c, i) => `${i + 1}. ${c}`).join('\n');
  } else if (/记住|决定|长期记忆|记忆/.test(q)) {
    answer = decisions.length
      ? '当前长期记忆里记录了这些运营决定：\n' + decisions.map((d, i) => `${i + 1}. ${d.text}`).join('\n') + '\n\n可以在下方「长期记忆」面板新增或删除。'
      : '长期记忆目前为空。把已经定下的运营决定写进下方「长期记忆」（例如「主号每周二发实测」），之后生成日报和回答都会自动沿用。';
  } else if (/数据|粉丝|播放|获赞|账号|表现|多少|统计/.test(q)) {
    answer = `已识别 ${snap.rows.length} 个账号，合计粉丝 ${fmt(snap.totals.followers)}、累计播放 ${fmt(snap.totals.totalPlays)}、累计获赞 ${fmt(snap.totals.likes)}：\n` +
      snap.rows.map((r) => `· ${r.name}（${r.platformName}${r.niche ? ' · ' + r.niche : ''}）：粉丝 ${fmt(r.followers)}，播放 ${fmt(r.totalPlays)}，获赞 ${fmt(r.likes)}，作品 ${fmt(r.works)}${r.deltaFollowers === null ? '' : `，粉丝较上次 ${r.deltaFollowers >= 0 ? '+' : ''}${fmt(r.deltaFollowers)}`}${r.hasData ? '' : '（暂无数据快照）'}`).join('\n') +
      `\n\n数据来自本机 ${snap.daysWithData} 天快照；缺少的天数不会凭空补算。`;
  } else if (/发布|分发|失败|记录|复盘/.test(q)) {
    const recent = (input.jobs || []).slice(0, 5);
    answer = `共 ${snap.totals.jobs} 次发布任务，成功 ${snap.totals.publishSuccess} 次、失败 ${snap.totals.publishFailed} 次。\n` +
      (recent.length
        ? '最近记录：\n' + recent.map((j) => `· ${new Date(j.startedAt).toLocaleDateString('zh-CN')}「${j.video.title}」：${(j.results || []).map((r) => `${r.accountName} ${r.status === 'success' ? '成功' : '失败'}`).join('、')}`).join('\n')
        : '还没有发布记录。');
    if (snap.failedResults.length) answer += `\n\n最近一次失败原因：${String(snap.failedResults.slice(-1)[0].message || '').slice(0, 140)}，可在「发布记录」看现场截图。`;
  } else if (/选题|热点|发什么|灵感|创意|拍什么/.test(q)) {
    answer = snap.hotTopics.length
      ? '按公开热榜与账号领域，这几个方向值得先看：\n' + snap.hotTopics.slice(0, 5).map((h, i) => `${i + 1}. ${h.title}（${h.source}${h.matchedAccountNames.length ? ' · 匹配 ' + h.matchedAccountNames.join('、') : ''}）`).join('\n') + '\n\n点「创意中心 → 怎么拍」可直接拿到钩子、分镜和合规提醒。'
      : '还没有公开热点缓存，先到「创意中心」点「刷新公开热点」，我会按账号领域与专家规则帮你挑选题。';
    answer += `\n\n${expert.name}视角：` + expert.rules.slice(0, 2).map((r) => '· ' + r).join('\n');
  } else if (/标题|文案|脚本|钩子|封面|怎么写/.test(q)) {
    answer = `${expert.name}的写作要点：\n` + expert.rules.map((r, i) => `${i + 1}. ${r}`).join('\n') +
      '\n\n通用结构：0–3 秒给冲突或结果 → 背景不超过 2 镜头 → 核心演示分 2–3 步 → 证据/前后对比 → 互动收尾。';
  } else {
    answer = `以「${expert.name}」视角看完当前数据：${issues.length ? `发现 ${issues.length} 项待处理问题，最优先的是「${issues[0].title}」——${issues[0].detail}` : '账号状态稳定，暂未发现明显异常。'}\n\n建议下一步：\n` +
      actions.slice(0, 3).map((a, i) => `${i + 1}. ${a.title}：${a.detail}`).join('\n');
  }

  return { answer: answer + memoryLine + guard, source: 'local', expert: { id: expert.id, name: expert.name } };
}

async function askAssistant(question, input = {}) {
  const snap = buildSnapshot(input);
  const cfg = input.aiConfig || {};
  if (cfg.endpoint && cfg.apiKey && cfg.model) {
    try {
      const url = String(cfg.endpoint).replace(/\/+$/, '') + '/chat/completions';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.4,
          messages: [
            { role: 'system', content: buildSystemPrompt(input.expertId, contextText(input, snap)) },
            { role: 'user', content: String(question || '') },
          ],
        }),
        signal: AbortSignal.timeout(40000),
      });
      if (!res.ok) {
        let detail = '';
        try {
          const text = await res.text();
          try {
            const json = JSON.parse(text);
            detail = json?.error?.message || json?.message || json?.error || '';
          } catch (_) {
            detail = text;
          }
        } catch (_) {}
        detail = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        throw new Error(`HTTP ${res.status}${detail ? '：' + detail : ''}`);
      }
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (!text) throw new Error('模型未返回内容');
      return { answer: String(text).trim(), source: 'model', model: cfg.model, expert: { id: getExpert(input.expertId).id, name: getExpert(input.expertId).name } };
    } catch (err) {
      const local = answerLocal(question, input);
      const reason = err.name === 'TimeoutError' ? '模型请求超时' : err.message;
      return { ...local, fallbackReason: `模型请求失败（${reason}），已切换本地分析` };
    }
  }
  return answerLocal(question, input);
}

module.exports = { buildSnapshot, generateReport, answerLocal, askAssistant, contextText, fmt };
