#!/usr/bin/env node
/**
 * 构建「对照指标」月度序列：市场温度（本项目打分，周度）之外的两条外部基准
 *   - 标普 500 指数（^GSPC，月度收盘）
 *   - 美联储联邦基金有效利率（FEDFUNDS，月度均值）
 *
 * 用法：
 *   1) 联网刷新原始数据（默认）：   node tools/build-benchmark-series.js --fetch
 *      数据源：
 *        https://fred.stlouisfed.org/graph/fredgraph.csv?id=FEDFUNDS&cosd=1996-10-01
 *        https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?period1=...&interval=1mo
 *   2) 用 tools/raw/ 下已保存的原始文件离线重建： node tools/build-benchmark-series.js
 *
 * 输出：assets/js/data/benchmark-series.json（+ 同内容 JS 副本，供 file:// 直接打开时兜底）
 * 口径：月份取每月 1 号（YYYY-MM），缺失月份用线性插值/端点保持补齐。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const RAW = path.join(ROOT, 'tools', 'raw');
const OUT_JSON = path.join(ROOT, 'assets', 'js', 'data', 'benchmark-series.json');
const OUT_JS = path.join(ROOT, 'assets', 'js', 'data', 'benchmark-series.js');

const FED_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=FEDFUNDS&cosd=1996-10-01';
const SPX_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?period1=845337600&period2=1900000000&interval=1mo';

/* ------------------------------ 原始数据读取 ------------------------------ */

function readFedFromRaw() {
  const f = path.join(RAW, 'fedfunds-monthly.csv');
  if (!fs.existsSync(f)) return null;
  const txt = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).slice(1);
  const map = {};
  txt.forEach((line) => {
    const [d, v] = line.split(',');
    if (!d || v === undefined || v === '' || v === '.') return;
    map[d.slice(0, 7)] = parseFloat(v);
  });
  return map;
}

function readSpxFromRaw() {
  const f = path.join(RAW, 'yahoo-spx-monthly.json');
  const f2 = path.join(RAW, 'fred-sp500-daily.csv');
  if (fs.existsSync(f)) {
    const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
    const map = {};
    arr.forEach(([d, v]) => { if (v != null) map[d.slice(0, 7)] = parseFloat(v); });
    return map;
  }
  if (fs.existsSync(f2)) {              // 备用：FRED 日频 SP500（2016 年至今）
    const lines = fs.readFileSync(f2, 'utf8').trim().split(/\r?\n/).slice(1);
    const byMonth = {};
    lines.forEach((line) => {
      const [d, v] = line.split(',');
      if (!d || v === undefined || v === '' || v === '.') return;
      byMonth[d.slice(0, 7)] = parseFloat(v);   // 同月取最后一条 = 月末收盘
    });
    return byMonth;
  }
  return null;
}

async function fetchFed() {
  const res = await fetch(FED_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const txt = await res.text();
  fs.writeFileSync(path.join(RAW, 'fedfunds-monthly.csv'), txt);
  return readFedFromRaw();
}

async function fetchSpx() {
  const res = await fetch(SPX_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const json = await res.json();
  const r = json.chart && json.chart.result && json.chart.result[0];
  if (!r) throw new Error('Yahoo 返回结构异常');
  const arr = r.timestamp.map((t, i) => [
    new Date(t * 1000).toISOString().slice(0, 10),
    (r.indicators.adjclose && r.indicators.adjclose[0].adjclose[i]) != null
      ? r.indicators.adjclose[0].adjclose[i]
      : r.indicators.quote[0].close[i]
  ]);
  fs.writeFileSync(path.join(RAW, 'yahoo-spx-monthly.json'), JSON.stringify(arr));
  return readSpxFromRaw();
}

/* ------------------------------ 组装 ------------------------------ */

function monthKeys(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(String(y) + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/** 对缺失月份做线性插值；两端用最近的有效值保持 */
function fillGaps(keys, map) {
  const idx = [];
  keys.forEach((k, i) => { if (map[k] != null && !isNaN(map[k])) idx.push(i); });
  if (!idx.length) return keys.map(() => null);
  const out = keys.map((k) => (map[k] != null && !isNaN(map[k]) ? map[k] : null));
  for (let i = 0; i < idx.length - 1; i++) {
    const a = idx[i], b = idx[i + 1];
    for (let j = a + 1; j < b; j++) {
      out[j] = out[a] + (out[b] - out[a]) * ((j - a) / (b - a));
    }
  }
  for (let j = 0; j < idx[0]; j++) out[j] = out[idx[0]];
  for (let j = idx[idx.length - 1] + 1; j < out.length; j++) out[j] = out[idx[idx.length - 1]];
  return out;
}

function round(v, d) { return v == null ? null : Math.round(v * Math.pow(10, d)) / Math.pow(10, d); }

/** 用日频快照补出「比月度序列更新」的月份（Yahoo 月度接口当月尚未收盘时会有缺口） */
function appendFreshMonths(points, dailyPath) {
  if (!fs.existsSync(dailyPath)) return points;
  let daily;
  try {
    const j = JSON.parse(fs.readFileSync(dailyPath, 'utf8'));
    const r = j.chart.result[0];
    daily = r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), v: r.indicators.quote[0].close[i] }))
      .filter((x) => x.v != null);
  } catch (e) { return points; }
  if (!daily.length) return points;
  const lastMonth = points[points.length - 1].month;
  const byMonth = {};
  daily.forEach((p) => {
    const m = p.date.slice(0, 7);
    if (m > lastMonth) byMonth[m] = p.v;       // 同月后来的覆盖前面的 = 月末值
  });
  Object.keys(byMonth).sort().forEach((m) => {
    const prev = points[points.length - 1];
    points.push({ month: m, spx: round(byMonth[m], 2), fedFunds: prev.fedFunds });
  });
  return points;
}

function build(fedMap, spxMap) {
  const fedMonths = Object.keys(fedMap || {}).sort();
  const spxMonths = Object.keys(spxMap || {}).sort();
  if (!fedMonths.length || !spxMonths.length) throw new Error('原始数据为空');
  const from = '1996-10';
  const to = spxMonths[spxMonths.length - 1] > fedMonths[fedMonths.length - 1]
    ? spxMonths[spxMonths.length - 1] : fedMonths[fedMonths.length - 1];
  const keys = monthKeys(from, to);
  const fed = fillGaps(keys, fedMap);
  const spx = fillGaps(keys, spxMap);

  const points = keys.map((k, i) => ({
    month: k,
    spx: round(spx[i], 2),
    fedFunds: round(fed[i], 2)
  })).filter((p) => p.spx != null && p.fedFunds != null);

  // 补齐 Yahoo 月度接口还没收录的最近月份（用日频快照推导）
  appendFreshMonths(points, path.join(RAW, 'auto', 'spx.json'));

  const spxVals = points.map((p) => p.spx);
  const fedVals = points.map((p) => p.fedFunds);

  return {
    meta: {
      name: '对照基准序列（标普500 / 美联储联邦基金利率）',
      note: '真实市场数据：标普500为 ^GSPC 月度收盘价，联邦基金利率为 FRED FEDFUNDS 月度均值。'
        + '市场温度为本项目的周度打分序列（示例数据），三者仅用于同屏对照，不构成投资建议。',
      frequency: 'monthly',
      range: { from: points[0].month, to: points[points.length - 1].month, months: points.length },
      sources: [
        { id: 'spx', label: '标普 500 指数（^GSPC 月度收盘）', source: 'Yahoo Finance' },
        { id: 'fedFunds', label: '美联储联邦基金有效利率（FEDFUNDS 月度均值）', source: 'FRED · Federal Reserve Bank of St. Louis' }
      ],
      generatedBy: 'tools/build-benchmark-series.js',
      generatedAt: new Date().toISOString().slice(0, 10)
    },
    stats: {
      spx: { min: Math.min.apply(null, spxVals), max: Math.max.apply(null, spxVals) },
      fedFunds: { min: Math.min.apply(null, fedVals), max: Math.max.apply(null, fedVals) }
    },
    points: points
  };
}

/* ------------------------------ 主流程 ------------------------------ */

(async function main() {
  const doFetch = process.argv.includes('--fetch');
  let fedMap = readFedFromRaw(), spxMap = readSpxFromRaw();
  if (doFetch || !fedMap || !spxMap) {
    try {
      if (doFetch || !fedMap) fedMap = await fetchFed();
      if (doFetch || !spxMap) spxMap = await fetchSpx();
      console.log('已刷新原始数据');
    } catch (e) {
      console.warn('联网获取失败（' + e.message + '），改用 tools/raw/ 下的本地副本');
      fedMap = fedMap || readFedFromRaw();
      spxMap = spxMap || readSpxFromRaw();
    }
  }
  const data = build(fedMap, spxMap);
  const text = JSON.stringify(data);
  fs.writeFileSync(OUT_JSON, text + '\n');
  fs.writeFileSync(OUT_JS,
    '/* 自动生成，请勿手改 —— 由 tools/build-benchmark-series.js 生成 */\n' +
    '(function (g) { g.MTP_BENCHMARK_DATA = ' + text + '; })(typeof window !== "undefined" ? window : this);\n');
  console.log('已生成 %d 个月度观测：%s ~ %s（%s KB）',
    data.points.length, data.meta.range.from, data.meta.range.to, (text.length / 1024).toFixed(1));
  console.log('  标普500 %s ~ %s | 联邦基金利率 %s%% ~ %s%%',
    data.stats.spx.min, data.stats.spx.max, data.stats.fedFunds.min, data.stats.fedFunds.max);
})().catch((e) => { console.error(e); process.exit(1); });
