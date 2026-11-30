/* =============================================================================
 * 示例数据生成器（开发辅助工具，非运行时依赖）
 *   node tools/generate-sample-data.js
 * 输出：assets/js/data/sample-data.json   （HTTP 打开时优先读取，可直接编辑）
 *       assets/js/data/sample-data.js     （file:// 直接打开时的回退副本）
 *
 * 生成 1996-10 ~ 2026-10 共 30 年、1565 周的周度序列。
 *
 * 【重要说明：数据的性质】
 *   这是一条「历史情景锚定的合成序列」：温度中枢按真实历史事件的发生时点与极端
 *   程度校准（1998 LTCM、2000 互联网顶、2002 恐慌底、2007 信贷狂热、2008 危机、
 *   2020 疫情、2021 一切泡沫、2022 熊市……），各维度在中枢附近按各自的领先/滞后
 *   关系与噪声特征波动。它可用于演示与教学，但**不是真实历史指标值**。
 *   接入真实数据时，只需替换 data 层（见 market-data-repository.js）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'assets', 'js', 'data');
const START = new Date(Date.UTC(1996, 9, 21));   // 1996-10-21（周一）
const END = new Date(Date.UTC(2026, 9, 19));     // 2026-10-19（周一）

/* --------------------------- 可复现随机数 --------------------------- */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261026);
let spare = null;
function gauss() {                       // Box–Muller
  if (spare !== null) { const v = spare; spare = null; return v; }
  let u = 0, v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  const r = Math.sqrt(-2 * Math.log(u));
  spare = r * Math.sin(2 * Math.PI * v);
  return r * Math.cos(2 * Math.PI * v);
}

/* --------------------------- 30 年温度锚点 --------------------------- */
// [日期, 温度] —— 温度中枢按真实事件时点校准
const KEYFRAMES = [
  ['1996-10', 5.6], ['1997-08', 6.4], ['1997-11', 4.3], ['1998-04', 6.2], ['1998-07', 5.3],
  ['1998-10', 2.3], ['1999-01', 4.2], ['1999-06', 6.2], ['1999-12', 8.5],
  ['2000-03', 9.3], ['2000-09', 6.8], ['2001-03', 4.6], ['2001-09', 3.0],
  ['2002-03', 3.5], ['2002-07', 1.9], ['2002-10', 1.2],
  ['2003-03', 2.6], ['2003-10', 5.0], ['2004-12', 5.6], ['2005-12', 5.4], ['2006-12', 6.4],
  ['2007-06', 7.9], ['2007-10', 8.4],
  ['2008-03', 5.6], ['2008-07', 4.2], ['2008-09', 2.9], ['2008-11', 0.7], ['2009-03', 0.4],
  ['2009-09', 4.2], ['2010-06', 4.9], ['2011-02', 6.0], ['2011-08', 3.4], ['2011-10', 3.9],
  ['2012-06', 4.6], ['2013-05', 6.1], ['2013-09', 5.4], ['2014-07', 6.0], ['2015-05', 6.4],
  ['2015-09', 4.4], ['2016-02', 2.7], ['2016-08', 5.2], ['2017-06', 6.4],
  ['2018-01', 7.3], ['2018-02', 5.5], ['2018-09', 6.6], ['2018-12', 2.7],
  ['2019-06', 5.6], ['2020-01', 7.4], ['2020-02', 6.9], ['2020-03', 0.6], ['2020-04', 1.6],
  ['2020-08', 5.4], ['2020-12', 7.2], ['2021-01', 8.1], ['2021-06', 8.4], ['2021-11', 9.2],
  ['2022-01', 7.4], ['2022-06', 3.0], ['2022-10', 2.3],
  ['2023-03', 4.0], ['2023-07', 5.8], ['2023-12', 6.6], ['2024-04', 6.2], ['2024-08', 5.2],
  ['2024-12', 7.3], ['2025-02', 6.9], ['2025-04', 3.9], ['2025-06', 5.6], ['2025-09', 6.2],
  ['2026-01', 7.4], ['2026-03', 6.6], ['2026-06', 6.8], ['2026-09', 7.2], ['2026-10', 7.0]
].map(([d, v]) => [new Date(d + '-01T00:00:00Z').getTime(), v]);

const MILESTONES = [
  ['1998-10-05', 'LTCM 倒闭叠加俄罗斯违约，全球去杠杆，钟摆快速摆向恐慌端。'],
  ['2000-03-20', '互联网泡沫顶点：无盈利公司 IPO 首日翻倍、全民炒股、信贷极度宽松，"这次不一样"成为共识。'],
  ['2002-10-07', '安然/世通丑闻叠加信用紧缩，股市连跌三年，情绪调查一致看空——典型的周期底部特征。'],
  ['2007-10-08', '信贷狂热顶点：cov-lite 杠杆贷款与 CDO 井喷、并购溢价高企，波动率被压到极低。'],
  ['2008-11-17', '雷曼破产后的系统性恐慌：信贷窗口彻底关闭，只有国债与现金在涨。'],
  ['2009-03-09', '恐慌最深处，也是这一轮周期中未来回报最丰厚的位置。'],
  ['2011-08-08', '美国主权评级下调 + 欧债危机，风险偏好急速回落。'],
  ['2016-02-08', '中国与油价冲击，高收益债利差跳升至 800bp 以上，信贷窗口短暂关闭。'],
  ['2018-12-24', '加息与缩表叠加，四季度暴跌，波动率飙升。'],
  ['2020-03-23', '疫情冲击下的流动性危机：史上最快的一次"从狂热摆到恐慌"，随后同样是史上最快的修复。'],
  ['2021-11-15', '一切泡沫：SPAC、加密资产、MEME 股与天量 IPO 同台，风险偏好打到历史极值。'],
  ['2022-10-10', '通胀与激进加息下的熊市底部，股债双杀。'],
  ['2025-04-07', '关税冲击引发急速避险，波动率跳升、风险偏好快速回落。'],
  ['2026-10-19', '本周温度处于贪婪区间：波动率偏低、一级市场活跃、媒体热度回升。钟摆已明显偏离中点，需警惕其继续摆向狂热端。']
].map(([d, t]) => [new Date(d + 'T00:00:00Z').getTime(), t]);

/* --------------------------- 时间序列构造 --------------------------- */

const WEEK_MS = 7 * 86400000;
const N = Math.round((END - START) / WEEK_MS) + 1;

function smoothstep(x) { return x * x * (3 - 2 * x); }

function baseAt(t) {
  if (t <= KEYFRAMES[0][0]) return KEYFRAMES[0][1];
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  if (t >= last[0]) return last[1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const [t0, v0] = KEYFRAMES[i], [t1, v1] = KEYFRAMES[i + 1];
    if (t >= t0 && t <= t1) return v0 + (v1 - v0) * smoothstep((t - t0) / (t1 - t0));
  }
  return last[1];
}

const times = [], base = [];
for (let i = 0; i < N; i++) {
  const t = START.getTime() + i * WEEK_MS;
  times.push(t);
  base.push(baseAt(t));
}
const at = (arr, i) => arr[Math.max(0, Math.min(arr.length - 1, i))];
const clamp = (v) => Math.max(0, Math.min(10, v));
const roundHalf = (v) => Math.round(clamp(v) * 2) / 2;

/* 各维度：领先/滞后周数 + 慢波(AR1) + 快波(白噪声) + 尖峰概率 + 权重 */
const DIMS = [
  { id: 'valuation', lag: 12, amp: 0.9, rho: 0.990, spike: 0, w: 18 },
  { id: 'sentiment', lag: 2, amp: 1.3, rho: 0.975, spike: 0, w: 14 },
  { id: 'credit', lag: 8, amp: 1.1, rho: 0.985, spike: 0.004, w: 14 },
  { id: 'volatility', lag: -3, amp: 1.9, rho: 0.930, spike: 0.030, w: 12 },
  { id: 'issuance', lag: 6, amp: 1.5, rho: 0.980, spike: 0.006, w: 12 },
  { id: 'flows', lag: 1, amp: 1.2, rho: 0.970, spike: 0, w: 12 },
  { id: 'media', lag: -2, amp: 1.6, rho: 0.968, spike: 0.008, w: 10 },
  { id: 'riskAppetite', lag: 0, amp: 1.3, rho: 0.965, spike: 0.005, w: 8 }
];

const slow = {};                                   // 每个维度一条慢波
DIMS.forEach((d) => { slow[d.id] = 0; });

const records = [];
const milestoneIdx = new Map();                    // 最近一周 -> 注释
MILESTONES.forEach(([t, text]) => {
  const i = Math.round((t - START.getTime()) / WEEK_MS);
  milestoneIdx.set(Math.max(0, Math.min(N - 1, i)), text);
});

for (let i = 0; i < N; i++) {
  const scores = {};
  DIMS.forEach((d) => {
    slow[d.id] = slow[d.id] * d.rho + gauss() * d.amp * 0.14;
    if (Math.abs(slow[d.id]) > d.amp * 2.2) slow[d.id] *= 0.85;   // 防止慢波跑飞
    let v = at(base, i - d.lag) + slow[d.id] + gauss() * d.amp * 0.30;
    if (d.spike && rnd() < d.spike) v += 1.8 + rnd() * 1.6;        // 波动率/信用尖峰
    scores[d.id] = clamp(v);
  });
  // 校准：把加权温度拉回锚点温度（保留各维度自身的离散形态，避免领先/滞后叠加成系统性偏移）
  const avg = DIMS.reduce((s, d) => s + scores[d.id] * d.w, 0) / 100;
  const shift = base[i] - avg;
  DIMS.forEach((d) => { scores[d.id] = roundHalf(scores[d.id] + shift); });
  const d = new Date(times[i]);
  records.push({
    week: d.toISOString().slice(0, 10),
    scores: scores,
    comment: milestoneIdx.get(i) || ''
  });
}

/* --------------------------- 输出（紧凑单行记录） --------------------------- */

const dimIds = DIMS.map((d) => d.id);
const recordLines = records.map((r) =>
  '    { "week": "' + r.week + '", "scores": { ' +
  dimIds.map((id) => '"' + id + '": ' + r.scores[id]).join(', ') + ' }' +
  (r.comment ? ', "comment": ' + JSON.stringify(r.comment) : '') + ' }'
);

const meta = {
  name: '市场温度钟摆 — 示例周度数据（1996-10 ~ 2026-10，30 年）',
  note: '历史情景锚定的合成序列：温度中枢按真实事件时点与极端程度校准，各维度围绕中枢波动。用于演示，不是真实历史指标值。',
  modelVersion: '1.0.0',
  frequency: 'weekly',
  generatedBy: 'tools/generate-sample-data.js',
  generatedAt: new Date().toISOString().slice(0, 10),
  range: { from: records[0].week, to: records[records.length - 1].week, weeks: records.length }
};

const jsonText = '{\n  "meta": ' + JSON.stringify(meta, null, 2).replace(/\n/g, '\n  ') +
  ',\n  "records": [\n' + recordLines.join(',\n') + '\n  ]\n}\n';

fs.writeFileSync(path.join(OUT_DIR, 'sample-data.json'), jsonText, 'utf8');
fs.writeFileSync(
  path.join(OUT_DIR, 'sample-data.js'),
  '/* 自动生成：由 sample-data.json 同步而来（file:// 直接打开时的回退数据源） */\n' +
  'window.MTP_SAMPLE_DATA = ' + jsonText + ';\n',
  'utf8'
);

console.log('已生成 ' + records.length + ' 周数据：' + records[0].week + ' ~ ' +
  records[records.length - 1].week + '（' + (jsonText.length / 1024).toFixed(0) + ' KB）');
