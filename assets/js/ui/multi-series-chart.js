/* ==========================================================================
 * ui/multi-series-chart.js —— 三指标对照图（市场温度 / 标普500 / 美联储基准利率）
 *
 * 为什么用「分层 lanes」而不是三条线挤在一个坐标系：
 *   三个指标量纲完全不同（0~10 分、700~7700 点、0~7%），
 *   挤在一起要么互相压扁、要么必须双轴导致读数歧义。
 *   分层（small multiples）共用一条时间轴，各自保留自己的纵轴，
 *   平移对比不会错位，也不会互相遮挡 —— 这是"三条线不叠在一起"的最稳解法。
 *   同时提供「叠加对比」模式（归一化到 0~100）用于看形态上的同步/背离。
 *
 * 对外 API：
 *   var c = MTP.createMultiSeriesChart(container, { onSelectWeek: fn });
 *   c.setData({ rows: [...], corr: -0.42 }, { selectedWeek: '2026-10-19' });
 *   c.setMode('lanes' | 'overlay');
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var NS = 'http://www.w3.org/2000/svg';

  var W = 980;                       // viewBox 宽度（高度按模式变化）
  var PAD = { l: 66, r: 74, t: 26 };
  var LANE = { h: 118, gap: 26 };    // 每层高度与层间距
  var AXIS_H = 34;                   // 底部年份轴高度

  var EVENTS = [
    { week: '2000-03-27', label: '互联网泡沫顶' },
    { week: '2007-10-08', label: '信贷狂热顶' },
    { week: '2009-03-09', label: '危机底' },
    { week: '2020-03-23', label: '疫情底' }
  ];

  function el(name, attrs, text) {
    var n = document.createElementNS(NS, name);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function fmt(v, d) { return v == null ? '—' : Number(v).toFixed(d == null ? 2 : d); }
  function fmtIdx(v) {
    if (v == null) return '—';
    return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function bandOf(score) {
    var bands = MTP.MODEL.bands;
    for (var i = 0; i < bands.length; i++) {
      if (score >= bands[i].min && score < bands[i].max) return bands[i];
    }
    return bands[bands.length - 1];
  }

  /** "nice" 刻度：给定 min/max 与目标段数，返回好看的刻度值 */
  function niceTicks(min, max, count) {
    if (min === max) return [min];
    var span = max - min;
    var step = Math.pow(10, Math.floor(Math.log(span / count) / Math.LN10));
    var err = span / count / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var out = [];
    for (var v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
  }

  /** 对数轴刻度（1/2/5 × 10^k） */
  function logTicks(min, max) {
    var out = [];
    var e0 = Math.floor(Math.log10(min)), e1 = Math.ceil(Math.log10(max));
    for (var e = e0; e <= e1; e++) {
      [1, 2, 5].forEach(function (m) {
        var v = m * Math.pow(10, e);
        if (v >= min && v <= max) out.push(v);
      });
    }
    return out;
  }

  function createMultiSeriesChart(container, options) {
    options = options || {};
    var root = container;
    root.innerHTML = '';
    root.classList.add('msc');

    var tip = document.createElement('div');
    tip.className = 'msc-tip';
    tip.hidden = true;
    root.appendChild(tip);

    var svg = el('svg', { class: 'msc-svg', viewBox: '0 0 ' + W + ' 400', preserveAspectRatio: 'xMidYMid meet', role: 'img' });
    svg.appendChild(el('title', null, '市场温度、标普500 与美联储基准利率的三十年对照图'));
    root.appendChild(svg);

    var state = { rows: [], corr: null, mode: 'lanes', selectedWeek: null, geom: null };

    /* ---------------------------- 绘制 ---------------------------- */

    function render() {
      var rows = state.rows;
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + totalHeight());
      while (svg.childNodes.length > 1) svg.removeChild(svg.lastChild);

      if (!rows.length) {
        svg.appendChild(el('text', { x: W / 2, y: 80, class: 'msc-empty', 'text-anchor': 'middle' }, '暂无对照数据'));
        return;
      }
      state.mode === 'overlay' ? renderOverlay() : renderLanes();
    }

    function totalHeight() {
      if (state.mode === 'overlay') return PAD.t + LANE.h + 40 + AXIS_H;
      return PAD.t + LANE.h * 3 + LANE.gap * 2 + AXIS_H + 8;
    }

    function timeScale() {
      var rows = state.rows;
      var t0 = rows[0].t, t1 = rows[rows.length - 1].t;
      var innerW = W - PAD.l - PAD.r;
      return {
        t0: t0, t1: t1, innerW: innerW,
        x: function (t) { return PAD.l + (t - t0) / (t1 - t0 || 1) * innerW; },
        inv: function (x) { return t0 + (x - PAD.l) / innerW * (t1 - t0 || 1); }
      };
    }

    /* ---------- 模式一：分层三栏 ---------- */

    function renderLanes() {
      var rows = state.rows, sc = timeScale();
      var lanes = [
        { key: 'temperature', title: '市场温度（本项目打分，0~10）', y: PAD.t, h: LANE.h, color: '#e4572e', scale: 'linear' },
        { key: 'spx', title: '标普 500 指数（点，对数轴）', y: PAD.t + LANE.h + LANE.gap, h: LANE.h, color: '#2f6fd0', scale: 'log' },
        { key: 'fedFunds', title: '美联储基准利率 FEDFUNDS（%）', y: PAD.t + (LANE.h + LANE.gap) * 2, h: LANE.h, color: '#8a5cf6', scale: 'linear' }
      ];
      var geo = { sc: sc, lanes: [] };

      // 年份轴（最底部）
      drawYearAxis(sc, PAD.t + (LANE.h + LANE.gap) * 2 + LANE.h + 6);
      // 事件标记（贯穿三层）
      drawEvents(sc, PAD.t, PAD.t + (LANE.h + LANE.gap) * 2 + LANE.h);

      lanes.forEach(function (L) {
        var vals = rows.map(function (r) { return r[L.key]; }).filter(function (v) { return v != null && !isNaN(v); });
        var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
        if (L.key === 'temperature') { min = 0; max = 10; }
        if (L.key === 'fedFunds') { min = 0; max = Math.max(1, Math.ceil(max * 2) / 2); }
        var ys = makeY(L.scale, min, max, L.y + L.h, L.y);
        geo.lanes.push({ key: L.key, top: L.y, bottom: L.y + L.h, ys: ys, color: L.color });

        // 层底板
        svg.appendChild(el('rect', {
          x: PAD.l, y: L.y, width: W - PAD.l - PAD.r, height: L.h, rx: 10, class: 'msc-lane-bg'
        }));

        // 横向网格 + 刻度标签
        var ticks = L.scale === 'log' ? logTicks(min, max) : niceTicks(min, max, 3);
        ticks.forEach(function (tv) {
          var y = ys(tv);
          if (y < L.y - 1 || y > L.y + L.h + 1) return;
          svg.appendChild(el('line', { x1: PAD.l, x2: W - PAD.r, y1: y, y2: y, class: 'msc-grid' }));
          svg.appendChild(el('text', {
            x: PAD.l - 9, y: y + 3.5, class: 'msc-tick', 'text-anchor': 'end'
          }, L.key === 'spx' ? fmtIdx(tv) : (L.key === 'fedFunds' ? fmt(tv, 1) : fmt(tv, 0))));
        });

        // 层标题（色块 + 文字）
        svg.appendChild(el('rect', { x: PAD.l, y: L.y - 4.5, width: 9, height: 9, rx: 2.5, fill: L.color }));
        svg.appendChild(el('text', { x: PAD.l + 14, y: L.y - 8, class: 'msc-lane-title' }, L.title));

        // 曲线
        if (L.key === 'temperature') drawTemperature(rows, sc, ys, L);
        else drawSeries(rows, sc, ys, L, min, max);

        // 右端最新值标签
        var last = rows[rows.length - 1];
        var lastV = last[L.key];
        if (lastV != null) {
          var ly = ys(lastV);
          var c = L.key === 'temperature' ? bandOf(lastV).color : L.color;
          svg.appendChild(el('circle', { cx: sc.x(last.t), cy: ly, r: 3.2, fill: c }));
          svg.appendChild(el('text', {
            x: sc.x(last.t) + 9, y: ly + 4, class: 'msc-last', fill: c
          }, L.key === 'spx' ? fmtIdx(lastV) : (L.key === 'fedFunds' ? fmt(lastV, 2) + '%' : fmt(lastV, 2))));
        }
      });

      // 悬停层
      var hoverG = el('g', { class: 'msc-hover' });
      svg.appendChild(hoverG);
      var cline = el('line', { y1: PAD.t, y2: PAD.t + (LANE.h + LANE.gap) * 2 + LANE.h, class: 'msc-cross', x1: -99, x2: -99 });
      hoverG.appendChild(cline);
      var dots = lanes.map(function (L) {
        var c = el('circle', { r: 4, fill: L.color, stroke: '#fff', 'stroke-width': 1.6, cx: -99, cy: -99 });
        hoverG.appendChild(c);
        return c;
      });
      // 选中周标记
      if (state.selectedWeek) {
        var sel = rows.filter(function (r) { return r.week === state.selectedWeek; })[0];
        if (sel) svg.appendChild(el('line', {
          x1: sc.x(sel.t), x2: sc.x(sel.t), y1: PAD.t, y2: PAD.t + (LANE.h + LANE.gap) * 2 + LANE.h,
          class: 'msc-selected'
        }));
      }

      state.geom = { sc: sc, lanes: geo.lanes, dots: dots, cline: cline, clip: { top: PAD.t, bottom: PAD.t + (LANE.h + LANE.gap) * 2 + LANE.h } };
      bindHover();
    }

    function makeY(scale, min, max, yLow, yHigh) {
      if (scale === 'log') {
        var l0 = Math.log(min), l1 = Math.log(max);
        return function (v) { return yLow - (Math.log(v) - l0) / ((l1 - l0) || 1) * (yLow - yHigh); };
      }
      return function (v) { return yLow - (v - min) / ((max - min) || 1) * (yLow - yHigh); };
    }

    function pathFrom(rows, sc, ys, key) {
      var d = '', started = false;
      for (var i = 0; i < rows.length; i++) {
        var v = rows[i][key];
        if (v == null || isNaN(v)) continue;
        var x = sc.x(rows[i].t), y = ys(v);
        d += (started ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
        started = true;
      }
      return d;
    }

    /** 温度层：按区间分色画带（一眼看出冷热），再叠一条主线 */
    function drawTemperature(rows, sc, ys, L) {
      var bands = MTP.MODEL.bands;
      var areaD = pathFrom(rows, sc, ys, 'temperature');
      if (areaD) {
        var base = L.y + L.h;
        svg.appendChild(el('path', {
          d: areaD + 'L' + sc.x(rows[rows.length - 1].t).toFixed(1) + ' ' + base + 'L' + sc.x(rows[0].t).toFixed(1) + ' ' + base + 'Z',
          class: 'msc-area-temp'
        }));
      }
      // 分段着色
      bands.forEach(function (b) {
        var d = '', open = false;
        rows.forEach(function (r) {
          var v = r.temperature;
          var inBand = v != null && v >= b.min && v < b.max;
          if (inBand) {
            var x = sc.x(r.t), y = ys(v);
            if (!open) { d += 'M' + x.toFixed(1) + ' ' + y.toFixed(1); open = true; }
            else d += 'L' + x.toFixed(1) + ' ' + y.toFixed(1);
          } else if (open) { d += 'L' + sc.x(r.t).toFixed(1) + ' ' + ys(r.temperature).toFixed(1); open = false; }
        });
        if (d) svg.appendChild(el('path', { d: d, fill: 'none', stroke: b.color, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
      });
      // 中性参考线 5
      svg.appendChild(el('line', { x1: PAD.l, x2: W - PAD.r, y1: ys(5), y2: ys(5), class: 'msc-mid' }));
      svg.appendChild(el('text', { x: W - PAD.r + 6, y: ys(5) + 3.5, class: 'msc-mid-label' }, '中性 5'));
    }

    function drawSeries(rows, sc, ys, L, min, max) {
      var d = pathFrom(rows, sc, ys, L.key);
      if (!d) return;
      var base = L.y + L.h;
      svg.appendChild(el('path', {
        d: d + 'L' + sc.x(rows[rows.length - 1].t).toFixed(1) + ' ' + base + 'L' + sc.x(rows[0].t).toFixed(1) + ' ' + base + 'Z',
        class: 'msc-area-' + L.key
      }));
      svg.appendChild(el('path', { d: d, fill: 'none', stroke: L.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    }

    /* ---------- 模式二：叠加对比（归一化 0~100） ---------- */

    function renderOverlay() {
      var rows = state.rows, sc = timeScale();
      var top = PAD.t, bottom = PAD.t + LANE.h;
      var series = [
        { key: 'temperature', label: '市场温度', color: '#e4572e' },
        { key: 'spx', label: '标普 500', color: '#2f6fd0' },
        { key: 'fedFunds', label: '美联储基准利率', color: '#8a5cf6' }
      ];
      svg.appendChild(el('rect', { x: PAD.l, y: top, width: W - PAD.l - PAD.r, height: LANE.h, rx: 10, class: 'msc-lane-bg' }));
      var ticks = [0, 25, 50, 75, 100];
      ticks.forEach(function (tv) {
        var y = bottom - tv / 100 * (bottom - top);
        svg.appendChild(el('line', { x1: PAD.l, x2: W - PAD.r, y1: y, y2: y, class: 'msc-grid' }));
        svg.appendChild(el('text', { x: PAD.l - 9, y: y + 3.5, class: 'msc-tick', 'text-anchor': 'end' }, tv));
      });
      svg.appendChild(el('text', { x: PAD.l, y: top - 8, class: 'msc-lane-title' }, '叠加对比：三条线各自归一化到 0~100（仅看形态与背离，不代表量纲）'));

      var norm = {};
      series.forEach(function (s) {
        var vals = rows.map(function (r) { return r[s.key]; }).filter(function (v) { return v != null && !isNaN(v); });
        var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
        norm[s.key] = function (v) { return v == null ? null : (v - mn) / ((mx - mn) || 1) * 100; };
      });

      var dots = [];
      series.forEach(function (s) {
        var d = '';
        for (var i = 0; i < rows.length; i++) {
          var nv = norm[s.key](rows[i][s.key]);
          if (nv == null) continue;
          var x = sc.x(rows[i].t), y = bottom - nv / 100 * (bottom - top);
          d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
        }
        svg.appendChild(el('path', { d: d, fill: 'none', stroke: s.color, 'stroke-width': 1.9, 'stroke-linejoin': 'round' }));
        var c = el('circle', { r: 4, fill: s.color, stroke: '#fff', 'stroke-width': 1.6, cx: -99, cy: -99 });
        svg.appendChild(c); dots.push(c);
      });
      drawEvents(sc, top, bottom);
      drawYearAxis(sc, bottom + 6);

      var cline = el('line', { y1: top, y2: bottom, class: 'msc-cross', x1: -99, x2: -99 });
      svg.appendChild(cline);
      state.geom = {
        sc: sc, dots: dots, cline: cline, overlay: true, norm: norm,
        lanes: series.map(function (s) {
          return { key: s.key, top: top, bottom: bottom, ys: function (v) { return bottom - norm[s.key](v) / 100 * (bottom - top); } };
        }),
        clip: { top: top, bottom: bottom }
      };
      bindHover();
    }

    /* ---------- 公共：年份轴 / 事件线 ---------- */

    function drawYearAxis(sc, y) {
      var startYear = new Date(sc.t0).getUTCFullYear();
      var endYear = new Date(sc.t1).getUTCFullYear();
      var step = (endYear - startYear) > 24 ? 4 : ((endYear - startYear) > 12 ? 2 : 1);
      svg.appendChild(el('line', { x1: PAD.l, x2: W - PAD.r, y1: y, y2: y, class: 'msc-axis' }));
      for (var yy = startYear; yy <= endYear; yy += step) {
        var x = sc.x(Date.UTC(yy, 0, 1));
        if (x < PAD.l - 1 || x > W - PAD.r + 1) continue;
        svg.appendChild(el('line', { x1: x, x2: x, y1: y, y2: y + 4, class: 'msc-axis' }));
        svg.appendChild(el('text', { x: x, y: y + 17, class: 'msc-year', 'text-anchor': 'middle' }, yy));
      }
    }

    function drawEvents(sc, top, bottom) {
      EVENTS.forEach(function (e) {
        var t = new Date(e.week + 'T00:00:00Z').getTime();
        var x = sc.x(t);
        if (x < PAD.l || x > W - PAD.r) return;
        svg.appendChild(el('line', { x1: x, x2: x, y1: top, y2: bottom, class: 'msc-event' }));
      });
    }

    /* ---------- 交互：悬停 / 点击 ---------- */

    function indexAtTime(t) {
      var rows = state.rows, lo = 0, hi = rows.length - 1;
      if (t <= rows[0].t) return 0;
      if (t >= rows[hi].t) return hi;
      while (hi - lo > 1) {
        var mid = (lo + hi) >> 1;
        if (rows[mid].t <= t) lo = mid; else hi = mid;
      }
      return (t - rows[lo].t) < (rows[hi].t - t) ? lo : hi;
    }

    function bindHover() {
      var geom = state.geom;
      if (!geom) return;

      function move(evt) {
        var rect = svg.getBoundingClientRect();
        var px = (evt.clientX - rect.left) / rect.width * W;      // 换算到 viewBox 坐标
        var t = geom.sc.inv(px);
        var i = indexAtTime(t);
        var r = state.rows[i];
        if (!r) return;
        var x = geom.sc.x(r.t);
        geom.cline.setAttribute('x1', x); geom.cline.setAttribute('x2', x);
        geom.dots.forEach(function (c, k) {
          var L = geom.lanes[k];
          var v = r[L.key];
          if (v == null) { c.setAttribute('cx', -99); return; }
          c.setAttribute('cx', x); c.setAttribute('cy', L.ys(v));
        });
        showTip(r, x);
      }

      function showTip(r, x) {
        var b = r.temperature != null ? bandOf(r.temperature) : null;
        tip.hidden = false;
        tip.innerHTML =
          '<div class="msc-tip-week">' + r.week + '</div>' +
          '<div class="msc-tip-row"><i style="background:#e4572e"></i>市场温度<b>' + fmt(r.temperature, 2) + '</b>' +
          (b ? '<span class="msc-tip-band" style="color:' + b.color + '">' + b.name + '</span>' : '') + '</div>' +
          '<div class="msc-tip-row"><i style="background:#2f6fd0"></i>标普 500<b>' + fmtIdx(r.spx) + '</b></div>' +
          '<div class="msc-tip-row"><i style="background:#8a5cf6"></i>联邦基金利率<b>' + fmt(r.fedFunds, 2) + '%</b></div>';
        var rect = svg.getBoundingClientRect();
        var scale = rect.width / W;
        var left = x * scale;
        tip.style.left = Math.min(Math.max(left + 14, 8), rect.width - tip.offsetWidth - 8) + 'px';
        tip.style.top = '10px';
      }

      function leave() {
        tip.hidden = true;
        geom.cline.setAttribute('x1', -99); geom.cline.setAttribute('x2', -99);
        geom.dots.forEach(function (c) { c.setAttribute('cx', -99); });
      }

      svg.addEventListener('mousemove', move);
      svg.addEventListener('mouseleave', leave);
      svg.addEventListener('touchmove', function (e) {
        if (e.touches && e.touches[0]) move(e.touches[0]);
      }, { passive: true });
      svg.addEventListener('touchend', leave);

      svg.addEventListener('click', function (evt) {
        var rect = svg.getBoundingClientRect();
        var px = (evt.clientX - rect.left) / rect.width * W;
        var r = state.rows[indexAtTime(geom.sc.inv(px))];
        if (r && options.onSelectWeek) options.onSelectWeek(r.week);
      });
    }

    /* ---------------------------- 对外方法 ---------------------------- */

    return {
      setData: function (payload, opts) {
        state.rows = (payload && payload.rows) || [];
        state.corr = payload ? payload.corr : null;
        opts = opts || {};
        state.selectedWeek = opts.selectedWeek || null;
        render();
        return this;
      },
      setMode: function (mode) {
        state.mode = (mode === 'overlay') ? 'overlay' : 'lanes';
        render();
        return this;
      },
      getMode: function () { return state.mode; },
      highlight: function (week) { state.selectedWeek = week; render(); return this; },
      lastRow: function () { return state.rows[state.rows.length - 1] || null; },
      getRows: function () { return state.rows; }
    };
  }

  MTP.createMultiSeriesChart = createMultiSeriesChart;
})(window);
