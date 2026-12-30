const douyin = require('./douyin');
const kuaishou = require('./kuaishou');
const bilibili = require('./bilibili');
const xiaohongshu = require('./xiaohongshu');
const shipinhao = require('./shipinhao');

const adapters = [douyin, kuaishou, bilibili, xiaohongshu, shipinhao];
const byId = Object.fromEntries(adapters.map((a) => [a.id, a]));

module.exports = { adapters, byId };
