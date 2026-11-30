/* =============================================================================
 * 历史温度时间序列图（UI 层 / 纯 SVG，无第三方依赖）
 * -----------------------------------------------------------------------------
 * 用法：
 *   var chart = MTP.createHistoryChart(el, { onSelect: function(week){...} });
 *   chart.setData(series, { selectedWeek: '2026-10-19', mean: 5.33 });
 *
 * 组成：
 *   1) 背景色带：7 个温度区间（上=恐慌绿 … 下=狂热红）
 *   2) 历史温度折线（X 轴按真实时间比例，支持 1500+ 个观测点）
 *   3) 均值虚线
 *   4) 底部变化柱：红=升温，绿=降温（点太多时自动聚合，遵循国内涨红跌绿习惯）
 *
 * 大序列优化：>120 点不逐点画圆点（只画选中点与最新点），
 *             悬停用单个覆盖层 + 二分查找最近点，避免上千个 DOM 节点。
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var MODEL = MTP.MODEL;
  var NS = 'http://www.w3.org/2000/svg';

  var W = 900, H = 320;
  var PAD = { l: 42, r: 16, t: 14 };
  var PLOT_H = 200;
  var BAR_TOP = 240, BAR_H = 40;
  var X_AXIS_Y = 304;
  var MAX_DOTS = 120;      // 超过则不逐点画圆
  var MAX_BARS = 260;      // 超过则按桶聚合
  var BUCKETS = 130;

  function el(name, attrs, parent) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function timeOf(week) { return new Date(week + 'T00:00:00Z').getTime(); }

  MTP.createHistoryChart = function (container, options) {
    options = options || {};
    container.innerHTML = '';
    container.classList.add('chart-wrap');

    var svg = el('svg', {
      viewBox: '0 0 ' + W + ' ' + H, class: 'history-svg', preserveAspectRatio: 'xMidYMid meet'
    }, container);
    var tip = document.createElement('div');
    tip.className = 'chart-tooltip';
    tip.style.display = 'none';
    container.appendChild(tip);

    var layers = {
      bands: el('g', {}, svg), grid: el('g', {}, svg), delta: el('g', {}, svg),
      line: el('g', {}, svg), dots: el('g', {}, svg), axis: el('g', {}, svg), hover: el('g', {}, svg)
    };
    var xs = [];           // 缓存每个点的像素 x，供命中测试
    var current = null;

    function y(v) { return PAD.t + (10 - v) / 10 * PLOT_H; }

    function showTip(s, i) {
      tip.style.display = 'block';
      tip.innerHTML =
        '<div class="tip-week">' + s.week + '</div>' +
        '<div class="tip-row"><span class="tip-dot" style="background:' + s.band.color + '"></span>' +
        '<b>' + s.temperature.toFixed(2) + '</b> · ' + s.band.name + '</div>' +
        '<div class="tip-row muted">周度变化：' + (s.delta === null ? '—' : (s.delta >= 0 ? '+' : '') + s.delta.toFixed(2)) +
        (s.percentile !== undefined ? ' · 分位 ' + s.percentile.toFixed(0) + '%' : '') + '</div>' +
        (s.comment ? '<div class="tip-note">' + s.comment + '</div>' : '');
      var box = container.getBoundingClientRect();
      var px = xs[i] / W * box.width, py = y(s.temperature) / H * box.height;
      tip.style.left = Math.max(4, Math.min(box.width - 200, px + 14)) + 'px';
      tip.style.top = Math.max(4, Math.min(box.height - 90, py - 12)) + 'px';
    }

    function render(series, opts) {
      opts = opts || {};
      Object.keys(layers).forEach(function (k) { layers[k].innerHTML = ''; });
      if (!series || !series.length) return;
      current = series;
      xs = [];

      var n = series.length;
      var plotW = W - PAD.l - PAD.r;
      var t0 = timeOf(series[0].week), t1 = timeOf(series[n - 1].week);
      var span = Math.max(1, t1 - t0);
      var xTime = function (t) { return PAD.l + (t - t0) / span * plotW; };
      for (var i = 0; i < n; i++) xs.push(xTime(timeOf(series[i].week)));

      /* 1) 区间色带 */
      MODEL.bands.forEach(function (b) {
        var hi = Math.min(10, b.max), lo = Math.max(0, b.min);
        el('rect', {
          x: PAD.l, y: y(hi), width: plotW, height: Math.max(0, y(lo) - y(hi)),
          fill: b.soft, opacity: 0.9
        }, layers.bands);
      });

      /* 2) Y 网格 + 年份网格 */
      for (var v = 0; v <= 10; v += 2) {
        el('line', { x1: PAD.l, y1: y(v), x2: W - PAD.r, y2: y(v), class: 'grid-line' }, layers.grid);
        var t = el('text', { x: PAD.l - 8, y: y(v) + 4, class: 'axis-label', 'text-anchor': 'end' }, layers.grid);
        t.textContent = v;
      }
      var d0 = new Date(t0), d1 = new Date(t1);
      var y0 = d0.getUTCFullYear(), y1 = d1.getUTCFullYear();
      var years = y1 - y0;
      var step = years > 24 ? 4 : (years > 12 ? 2 : 1);
      for (var yy = y0; yy <= y1; yy += step) {
        var xt = xTime(Date.UTC(yy, 0, 1));
        if (xt < PAD.l - 1 || xt > W - PAD.r + 1) continue;
        el('line', { x1: xt, y1: PAD.t, x2: xt, y2: PAD.t + PLOT_H, class: 'grid-line-v' }, layers.grid);
        var yl = el('text', { x: xt, y: X_AXIS_Y, class: 'axis-label', 'text-anchor': 'middle' }, layers.axis);
        yl.textContent = yy;
      }

      /* 3) 均值线 */
      if (opts.mean !== undefined && opts.mean !== null) {
        el('line', { x1: PAD.l, y1: y(opts.mean), x2: W - PAD.r, y2: y(opts.mean), class: 'mean-line' }, layers.grid);
        var mt = el('text', { x: W - PAD.r, y: y(opts.mean) - 6, class: 'mean-label', 'text-anchor': 'end' }, layers.grid);
        mt.textContent = '历史均值 ' + opts.mean.toFixed(2);
      }

      /* 4) 变化柱（点太多时按桶聚合） */
      var zero = BAR_TOP + BAR_H / 2;
      el('line', { x1: PAD.l, y1: zero, x2: W - PAD.r, y2: zero, class: 'zero-line' }, layers.delta);
      var drawBar = function (cx, delta, maxAbs, bw) {
        var h = Math.abs(delta) / maxAbs * (BAR_H / 2 - 2);
        el('rect', {
          x: cx - bw / 2, y: delta >= 0 ? zero - h : zero,
          width: bw, height: Math.max(1, h), rx: 1,
          fill: delta >= 0 ? '#d92b2b' : '#0b7a43', opacity: 0.75
        }, layers.delta);
      };
      if (n <= MAX_BARS) {
        var maxAbs = 0.6;
        series.forEach(function (s) { if (s.delta !== null) maxAbs = Math.max(maxAbs, Math.abs(s.delta)); });
        var bw = Math.max(1.5, Math.min(9, plotW / n * 0.6));
        series.forEach(function (s, i) {
          if (s.delta === null || s.delta === undefined) return;
          drawBar(xs[i], s.delta, maxAbs, bw);
        });
      } else {
        var size = Math.ceil(n / BUCKETS), sums = [], cnts = [];
        for (var b = 0; b * size < n; b++) { sums.push(0); cnts.push(0); }
        series.forEach(function (s, i) { var bi = Math.floor(i / size); sums[bi] += s.temperature; cnts[bi]++; });
        var avgs = sums.map(function (s2, bi) { return s2 / cnts[bi]; });
        var mAbs = 0.2;
        for (var j = 1; j < avgs.length; j++) mAbs = Math.max(mAbs, Math.abs(avgs[j] - avgs[j - 1]));
        var bwB = Math.max(1.5, plotW / avgs.length * 0.6);
        for (var k2 = 1; k2 < avgs.length; k2++) {
          var cx = (xs[Math.min(n - 1, (k2 - 1) * size)] + xs[Math.min(n - 1, k2 * size)]) / 2;
          drawBar(cx, avgs[k2] - avgs[k2 - 1], mAbs, bwB);
        }
      }

      /* 5) 折线 */
      var pts = series.map(function (s, i) { return xs[i].toFixed(1) + ',' + y(s.temperature).toFixed(1); });
      el('polyline', { points: pts.join(' '), class: 'history-line' }, layers.line);

      /* 6) 数据点 */
      var selected = opts.selectedWeek;
      if (n <= MAX_DOTS) {
        series.forEach(function (s, i) {
          var isSel = s.week === selected;
          var c = el('circle', {
            cx: xs[i], cy: y(s.temperature), r: isSel ? 5.5 : 2.6,
            fill: isSel ? s.band.color : '#ffffff', stroke: s.band.color,
            'stroke-width': isSel ? 3 : 1.6, class: 'history-dot'
          }, layers.dots);
          c.setAttribute('data-i', i);
        });
      }
      // 选中点 + 最新点始终高亮
      series.forEach(function (s, i) {
        if (s.week === selected || i === n - 1) {
          el('circle', {
            cx: xs[i], cy: y(s.temperature), r: 5.5,
            fill: s.band.color, stroke: '#fff', 'stroke-width': 2.5, class: 'history-dot-key'
          }, layers.dots);
        }
      });

      /* 7) 悬停：单个覆盖层 + 最近点命中 */
      var overlay = el('rect', {
        x: PAD.l, y: PAD.t, width: plotW, height: PLOT_H, fill: 'transparent', class: 'hit'
      }, layers.hover);
      overlay.style.cursor = 'crosshair';
      function nearest(clientX) {
        var box = container.getBoundingClientRect();
        var px = (clientX - box.left) / box.width * W;
        var lo = 0, hi = xs.length - 1;
        while (lo < hi) {
          var mid = (lo + hi) >> 1;
          if (xs[mid] < px) lo = mid + 1; else hi = mid;
        }
        if (lo > 0 && Math.abs(xs[lo - 1] - px) < Math.abs(xs[lo] - px)) lo--;
        return lo;
      }
      overlay.addEventListener('mousemove', function (e) { showTip(series[nearest(e.clientX)], nearest(e.clientX)); });
      overlay.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
      overlay.addEventListener('click', function (e) {
        if (options.onSelect) options.onSelect(series[nearest(e.clientX)].week);
      });
    }

    return {
      setData: function (series, opts) { render(series, opts); },
      clear: function () { Object.keys(layers).forEach(function (k) { layers[k].innerHTML = ''; }); }
    };
  };

})(window);
