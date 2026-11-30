#!/usr/bin/env node
/**
 * auto-update-records.js —— 把周度记录自动补到「最新一周」
 *
 * 背景：温度本来靠人工八维打分，无法凭空自动更新。这个脚本用**真实市场数据 +
 *      公开的绝对锚点映射**把缺失的周补上，并打 `auto: true`，UI 会区分显示。
 *
 * 数据源（全部真实、公开）：
 *   - 标普 500        Yahoo Finance ^GSPC 日频
 *   - VIX             Yahoo Finance ^VIX  日频
 *   - 高收益信用利差   FRED BAMLH0A0HYM2（ICE BofA US High Yield OAS，%）
 *   - 联邦基金利率     FRED FEDFUNDS（月度，仅作参考）
 *
 * 两步走：
 *  ① 绝对锚点映射（不用"3 年分位"，因为分位窗口里如果全是牛市，估值永远显示中位）：
 *     valuation  = f(标普相对 200 周均线偏离)       -35% → 0.5 ; 0% → 5 ; +38% → 9
 *     volatility = f(VIX)                          9 → 9.6 ; 16 → 6.1 ; 35 → 1.6 ; 80 → 0.3
 *     credit     = f(高收益利差 bp)                220bp → 9.5 ; 350bp → 7.5 ; 750bp → 2.9
 *     momentum   = f(标普 13 周涨幅)               -25% → 0.5 ; 0% → 5.4 ; +25% → 9.3
 *     attention  = f(|4 周涨幅|)                   0.5% → 2.5 ; 7% → 7.6
 *     sentiment  = 0.55×volatility + 0.45×momentum
 *     issuance   = 0.45×credit + 0.55×momentum
 *     flows      = 0.60×momentum + 0.40×volatility
 *     media      = 0.50×attention + 0.50×momentum
 *     riskAppetite = 0.50×momentum + 0.50×credit
 *  ② 量表标定：把代理温度与「已有人工打分周」做均值/标准差对齐（仿射变换），
 *     让自动补录的周与历史序列同一把尺子，避免出现 6.9 → 5.2 的断崖。
 *     标定系数与相关系数会写进 meta.calibration，可复查。
 *
 * 边界与诚实说明：
 *   - 代理只反映「价格 + 信用条件隐含的温度」，不含 AAII / IPO / 资金流等一手情绪数据，
 *     因此不会给出极端值：分数裁剪在 1.0 ~ 9.0，并标注 auto。
 *   - 当周五还没走完的周标记 provisional: true，UI 显示为「本周·进行中」。
 *   - 已存在的人工打分记录**永不覆盖**（只补空缺周）。
 *
 * 用法：
 *   node tools/auto-update-records.js             # 联网抓最新数据并补周
 *   node tools/auto-update-records.js --offline   # 只用 tools/raw/auto 下的缓存
 *   node tools/auto-update-records.js --dry-run   # 只打印，不写文件
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'tools', 'raw', 'auto');
const DATA_JSON = path.join(ROOT, 'assets', 'js', 'data', 'sample-data.json');
const DATA_JS = path.join(ROOT, 'assets', 'js', 'data', 'sample-data.js');

const ARGS = process.argv.slice(2);
const OFFLINE = ARGS.includes('--offline');
const DRY = ARGS.includes('--dry-run');

const URLS = {
  spx: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=6y&interval=1d',
  vix: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?range=6y&interval=1d',
  hy: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=2015-01-01'
};

/* ---------- 复用模型层权重（保证与打分表同一套权重） ---------- */
global.window = global;
require(path.join(ROOT, 'assets', 'js', 'core', 'utils.js'));
require(path.join(ROOT, 'assets', 'js', 'model', 'scoring-model.js'));
const MODEL = global.MTP.MODEL;
const DIMS = MODEL.dimensions.map((d) => d.id);
const WEIGHT = {};
MODEL.dimensions.forEach((d) => { WEIGHT[d.id] = d.weight; });

/* ============================== 抓取 / 缓存 ============================== */

function cachePath(key) { return path.join(RAW_DIR, key + (key === 'hy' ? '.csv' : '.json')); }

async function grab(key) {
  const p = cachePath(key);
  if (OFFLINE) {
    if (!fs.existsSync(p)) throw new Error('离线模式下缺少缓存：' + p);
    return fs.readFileSync(p, 'utf8');
  }
  try {
    const res = await fetch(URLS[key], { headers: { 'User-Agent': 'Mozilla/5.0 (market-temperature-pendulum)' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const txt = await res.text();
    if (!txt || txt.length < 50) throw new Error('响应过短');
    fs.mkdirSync(RAW_DIR, { recursive: true });
    fs.writeFileSync(p, txt);
    return txt;
  } catch (e) {
    if (fs.existsSync(p)) {
      console.warn('  ! ' + key + ' 抓取失败（' + e.message + '），改用本地缓存');
      return fs.readFileSync(p, 'utf8');
    }
    throw e;
  }
}

/* ============================== 解析 ============================== */

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

function parseYahoo(txt) {
  const r = JSON.parse(txt).chart.result[0];
  const q = r.indicators.quote[0];
  const out = [];
  r.timestamp.forEach((t, i) => {
    const v = q.close[i];
    if (v != null && !isNaN(v)) out.push({ date: isoDay(t * 1000), value: v });
  });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

function parseFred(txt) {
  const out = [];
  txt.trim().split(/\r?\n/).slice(1).forEach((line) => {
    const [d, v] = line.split(',');
    if (!d || v === undefined || v === '' || v === '.') return;
    const n = parseFloat(v);
    if (!isNaN(n)) out.push({ date: d, value: n });
  });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/* ============================== 周度聚合 ============================== */

function mondayOf(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return d.toISOString().slice(0, 10);
}

function toWeekly(daily) {
  const map = {};
  daily.forEach((p) => {
    const w = mondayOf(p.date);
    if (!map[w]) map[w] = { sum: 0, n: 0, last: null, lastDate: '' };
    map[w].sum += p.value; map[w].n++;
    if (p.date >= map[w].lastDate) { map[w].last = p.value; map[w].lastDate = p.date; }
  });
  const out = {};
  Object.keys(map).sort().forEach((w) => {
    out[w] = { avg: map[w].sum / map[w].n, last: map[w].last, n: map[w].n, lastDate: map[w].lastDate };
  });
  return out;
}

/* ============================== 锚点映射 ============================== */

/** 分段线性：points 为 [[x, y], ...]，x 升序；超界取端点 */
function piecewise(x, points) {
  if (x == null || isNaN(x)) return null;
  if (x <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[i + 1];
    if (x >= x0 && x <= x1) return y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
  }
  return last[1];
}

const ANCHOR = {
  valuation: [[-0.35, 0.5], [-0.20, 2.0], [-0.08, 3.8], [0, 5.0], [0.12, 6.6], [0.25, 8.0], [0.38, 9.0], [0.55, 9.6]],
  volatility: [[9, 9.6], [11, 8.9], [13, 7.7], [16, 6.1], [19, 4.9], [23, 3.6], [28, 2.6], [35, 1.6], [50, 0.7], [80, 0.3]],
  credit: [[220, 9.5], [260, 9.0], [300, 8.4], [350, 7.5], [420, 6.4], [500, 5.2], [600, 4.0], [750, 2.9], [900, 2.0], [1200, 0.8]],
  momentum: [[-0.25, 0.5], [-0.12, 2.2], [-0.03, 4.0], [0.02, 5.4], [0.08, 6.8], [0.15, 8.2], [0.25, 9.3], [0.40, 9.7]],
  attention: [[0.005, 2.5], [0.02, 4.5], [0.04, 6.0], [0.07, 7.6], [0.12, 8.8]]
};

const roundHalf = (v) => Math.round(v * 2) / 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 逐周计算代理八维（未标定） */
function proxyWeeks(spxW, vixW, hyW) {
  const weeks = Object.keys(spxW).sort();
  const spx = weeks.map((w) => spxW[w].last);
  const ma200 = weeks.map((w, i) => {
    if (i < 199) return null;
    let s = 0;
    for (let k = i - 199; k <= i; k++) s += spx[k];
    return s / 200;
  });
  const out = {};
  weeks.forEach((w, i) => {
    if (ma200[i] == null) return;
    const vix = vixW[w] ? vixW[w].avg : null;
    const hy = hyW[w] ? hyW[w].avg : null;
    const ret13 = i >= 13 && spx[i - 13] ? spx[i] / spx[i - 13] - 1 : null;
    const ret4 = i >= 4 && spx[i - 4] ? spx[i] / spx[i - 4] - 1 : null;
    if (vix == null || hy == null || ret13 == null || ret4 == null) return;

    const dev = spx[i] / ma200[i] - 1;
    const V = piecewise(dev, ANCHOR.valuation);
    const VOL = piecewise(vix, ANCHOR.volatility);
    const C = piecewise(hy * 100, ANCHOR.credit);
    const MOM = piecewise(ret13, ANCHOR.momentum);
    const ATT = piecewise(Math.abs(ret4), ANCHOR.attention);

    out[w] = {
      dims: {
        valuation: V,
        sentiment: 0.55 * VOL + 0.45 * MOM,
        credit: C,
        volatility: VOL,
        issuance: 0.45 * C + 0.55 * MOM,
        flows: 0.60 * MOM + 0.40 * VOL,
        media: 0.50 * ATT + 0.50 * MOM,
        riskAppetite: 0.50 * MOM + 0.50 * C
      },
      basis: { spx: Math.round(spx[i]), dev: dev * 100, vix: vix, hyBp: hy * 100, ret13: ret13 * 100, ret4: ret4 * 100 }
    };
  });
  return out;
}

const tempOf = (scores) => DIMS.reduce((a, d) => a + scores[d] * WEIGHT[d], 0) / 100;

/* ============================== 主流程 ============================== */

(async function main() {
  console.log('== 自动补录周度记录 ==');
  const [spxTxt, vixTxt, hyTxt] = await Promise.all(['spx', 'vix', 'hy'].map(grab));
  const spxDaily = parseYahoo(spxTxt), vixDaily = parseYahoo(vixTxt), hyDaily = parseFred(hyTxt);

  const lastDataDate = [spxDaily[spxDaily.length - 1].date, hyDaily[hyDaily.length - 1].date].sort()[0];
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentWeek = mondayOf(todayIso);
  console.log('  数据截至：标普 ' + spxDaily[spxDaily.length - 1].date +
    '｜VIX ' + vixDaily[vixDaily.length - 1].date + '｜高收益利差 ' + hyDaily[hyDaily.length - 1].date);
  console.log('  今天 ' + todayIso + '，本周一 ' + currentWeek + '，完整数据截至 ' + lastDataDate);

  const data = JSON.parse(fs.readFileSync(DATA_JSON, 'utf8'));
  const records = data.records || [];
  const existing = new Set(records.map((r) => r.week));
  const lastWeek = records.length ? records[records.length - 1].week : '';
  console.log('  现有 ' + records.length + ' 周，最后一周 ' + lastWeek);

  const proxy = proxyWeeks(toWeekly(spxDaily), toWeekly(vixDaily), toWeekly(hyDaily));

  /* ---- 量表标定：用重叠周把代理温度仿射对齐到人工打分的标尺 ---- */
  const ovP = [], ovM = [];
  records.forEach((r) => {
    const p = proxy[r.week];
    if (!p) return;
    const scores = {};
    DIMS.forEach((d) => { if (r.scores && r.scores[d] != null) scores[d] = r.scores[d]; });
    if (Object.keys(scores).length < DIMS.length) return;
    ovP.push(tempOf(p.dims));
    ovM.push(tempOf(scores));
  });

  let a = 1, b = 0, r2 = null;
  if (ovP.length >= 20) {
    const mean = (v) => v.reduce((x, y) => x + y, 0) / v.length;
    const sd = (v, m) => Math.sqrt(v.reduce((x, y) => x + (y - m) * (y - m), 0) / v.length);
    const mp = mean(ovP), mm = mean(ovM);
    const sp = sd(ovP, mp), sm = sd(ovM, mm);
    if (sp > 0.01) { a = sm / sp; b = mm - a * mp; }
    // 相关系数（报告用）
    let num = 0, dp = 0, dm = 0;
    for (let i = 0; i < ovP.length; i++) {
      const u = ovP[i] - mp, v = ovM[i] - mm;
      num += u * v; dp += u * u; dm += v * v;
    }
    const r = (dp && dm) ? num / Math.sqrt(dp * dm) : null;
    r2 = r == null ? null : r * r;
    console.log('  标定：重叠 ' + ovP.length + ' 周，代理均值 ' + mp.toFixed(2) + ' → 人工均值 ' + mm.toFixed(2) +
      '，a=' + a.toFixed(3) + ' b=' + b.toFixed(3) + '，r=' + (r == null ? '—' : r.toFixed(2)));
  } else {
    console.log('  ! 重叠周不足（' + ovP.length + '），跳过标定，直接使用代理分数');
  }

  /* ---- 找出待补的周 ---- */
  const toAdd = [];
  const cursor = new Date(lastWeek + 'T00:00:00Z');
  for (;;) {
    cursor.setUTCDate(cursor.getUTCDate() + 7);
    const wk = cursor.toISOString().slice(0, 10);
    if (wk > currentWeek) break;
    if (!proxy[wk] || existing.has(wk)) continue;
    const fri = new Date(wk + 'T00:00:00Z');
    fri.setUTCDate(fri.getUTCDate() + 4);
    toAdd.push({ week: wk, provisional: fri.toISOString().slice(0, 10) > lastDataDate, p: proxy[wk] });
  }

  if (!toAdd.length) {
    console.log('  已是最新（最后一周 ' + lastWeek + '），无需补录');
    return;
  }

  console.log('  将补录 ' + toAdd.length + ' 周：');
  const newRecords = toAdd.map((it) => {
    const scores = {};
    DIMS.forEach((d) => {
      const cal = clamp(a * it.p.dims[d] + b, 1, 9);
      scores[d] = roundHalf(cal);
    });
    const bs = it.p.basis;
    const rec = {
      week: it.week,
      scores: scores,
      comment: (it.provisional ? '本周（进行中）自动估算' : '自动补录（代理估算）') +
        '：标普 ' + bs.spx + '（较 200 周均线 ' + (bs.dev >= 0 ? '+' : '') + bs.dev.toFixed(1) + '%）、VIX ' +
        bs.vix.toFixed(1) + '、高收益利差 ' + Math.round(bs.hyBp) + 'bp、13 周涨幅 ' +
        (bs.ret13 >= 0 ? '+' : '') + bs.ret13.toFixed(1) + '%。价格与信用条件隐含的温度，非一手情绪调查。',
      auto: true,
      autoSource: 'proxy-v1',
      autoBasis: 'spx=' + bs.spx + ';dev=' + bs.dev.toFixed(1) + '%;vix=' + bs.vix.toFixed(1) +
        ';hyBp=' + Math.round(bs.hyBp) + ';ret13=' + bs.ret13.toFixed(1) + '%'
    };
    if (it.provisional) rec.provisional = true;
    console.log('    ' + it.week + (it.provisional ? '（进行中）' : '') +
      ' 温度 ' + tempOf(scores).toFixed(2) + '｜' + DIMS.map((d) => d.slice(0, 4) + ' ' + scores[d]).join(' '));
    return rec;
  });

  if (DRY) { console.log('  --dry-run：未写入文件'); return; }

  const merged = records.concat(newRecords).sort((x, y) => (x.week < y.week ? -1 : 1));
  const first = merged[0].week, last = merged[merged.length - 1].week;

  data.records = merged;
  data.meta = Object.assign({}, data.meta, {
    range: { from: first, to: last, weeks: merged.length },
    generatedAt: todayIso,
    autoUpdatedAt: todayIso,
    autoWeeks: merged.filter((r) => r.auto).length,
    autoSource: 'Yahoo Finance ^GSPC / ^VIX + FRED BAMLH0A0HYM2（代理映射 + 量表标定，见 tools/auto-update-records.js 头部注释）',
    calibration: ovP.length >= 20 ? { a: +a.toFixed(4), b: +b.toFixed(4), overlapWeeks: ovP.length, r2: r2 == null ? null : +r2.toFixed(3) } : null,
    note: (data.meta.note || '').split('｜带 auto 标记')[0] +
      '｜带 auto 标记的周由 tools/auto-update-records.js 按真实价格/信用利差代理估算并对齐到人工打分标尺，非一手情绪调查。'
  });

  const text = JSON.stringify(data, null, 1);
  fs.writeFileSync(DATA_JSON, text + '\n');
  fs.writeFileSync(DATA_JS,
    '/* 自动生成：由 sample-data.json 同步而来（file:// 直接打开时的回退数据源） */\n' +
    'window.MTP_SAMPLE_DATA = ' + text + ';\n');

  console.log('  已写入：' + merged.length + ' 周（' + first + ' ~ ' + last + '），自动补录 ' + data.meta.autoWeeks + ' 周');
})().catch((e) => { console.error('自动补录失败：', e.message); process.exit(1); });
