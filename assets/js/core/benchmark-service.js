/* ==========================================================================
 * core/benchmark-service.js —— 对照基准服务（纯计算 + 数据装配）
 *
 * 职责：把「月度基准序列」（标普500 / 联邦基金利率）对齐到温度的「周度时间轴」上，
 *      输出三条可直接画图的同源序列，并给出一些便于解读的派生指标。
 *
 * 设计要点：
 *   1) 与 UI 完全解耦：本文件不碰 DOM，只接收数据、返回数组。
 *   2) 时间轴以「温度的周」为准：基准数据用线性插值补到每个周一。
 *      超出基准数据范围的部分用端点值保持（不会假造数据）。
 *   3) 标普500 同时提供「原始值」与「对数轴归一化值」，供图表选轴。
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var BENCH_JSON_URL = 'assets/js/data/benchmark-series.json';

  /* ------------------------- 工具 ------------------------- */

  function toTime(iso) {
    var p = String(iso).split('-');
    return Date.UTC(+p[0], (+p[1] || 1) - 1, +p[2] || 1);
  }

  /** 单调时间序列上的线性插值；范围外用端点保持（外推会造数据，不做） */
  function interpolate(points, key, t) {
    var n = points.length;
    if (!n) return null;
    var t0 = toTime(points[0][key]), tn = toTime(points[n - 1][key]);
    if (t <= t0) return points[0].value;
    if (t >= tn) return points[n - 1].value;
    // 二分找区间
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (toTime(points[mid][key]) <= t) lo = mid; else hi = mid;
    }
    var ta = toTime(points[lo][key]), tb = toTime(points[hi][key]);
    var va = points[lo].value, vb = points[hi].value;
    if (tb === ta) return va;
    return va + (vb - va) * ((t - ta) / (tb - ta));
  }

  function pearson(xs, ys) {
    var n = Math.min(xs.length, ys.length);
    if (n < 3) return null;
    var sx = 0, sy = 0;
    for (var i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
    var mx = sx / n, my = sy / n, num = 0, dx = 0, dy = 0;
    for (var j = 0; j < n; j++) {
      var a = xs[j] - mx, b = ys[j] - my;
      num += a * b; dx += a * a; dy += b * b;
    }
    if (!dx || !dy) return null;
    return num / Math.sqrt(dx * dy);
  }

  /* ------------------------- 加载基准数据 ------------------------- */

  var _promise = null;

  function loadMonthly() {
    if (_promise) return _promise;
    var fallback = function () {
      var fb = global.MTP_BENCHMARK_DATA;
      return (fb && fb.points) ? fb : { meta: {}, points: [] };
    };
    if (typeof global.fetch !== 'function') return (_promise = Promise.resolve(fallback()));
    _promise = fetch(BENCH_JSON_URL, { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (json) { return (json && json.points) ? json : fallback(); })
      .catch(function () { return fallback(); });
    return _promise;
  }

  /* ------------------------- 核心：对齐到周度 ------------------------- */

  /**
   * @param {Array<{week:string,temperature:number}>} tempSeries 温度周度序列（来自 ScoringEngine）
   * @returns {Promise<Object>} { weeks, temperature, spx, fedFunds, meta, stats, corr }
   */
  function alignToWeeks(tempSeries) {
    return loadMonthly().then(function (data) {
      var pts = data.points || [];
      var spxPts = pts.map(function (p) { return { month: p.month, value: p.spx }; })
        .filter(function (p) { return p.value != null && !isNaN(p.value); });
      var fedPts = pts.map(function (p) { return { month: p.month, value: p.fedFunds }; })
        .filter(function (p) { return p.value != null && !isNaN(p.value); });

      var rows = [];
      (tempSeries || []).forEach(function (s) {
        var t = toTime(s.week);
        rows.push({
          week: s.week,
          t: t,
          temperature: s.temperature,
          spx: spxPts.length ? interpolate(spxPts, 'month', t) : null,
          fedFunds: fedPts.length ? interpolate(fedPts, 'month', t) : null
        });
      });

      // 派生：标普同比涨跌幅（用于「温度 vs 市场涨幅」相关性）
      var spxYoy = rows.map(function (r) { return null; });
      var yr = 52;
      for (var i = yr; i < rows.length; i++) {
        var a = rows[i - yr].spx, b = rows[i].spx;
        spxYoy[i] = (a && b) ? (b / a - 1) * 100 : null;
      }

      // 相关系数：温度 vs 标普未来 52 周涨幅（马克斯关注的"温度预示后续回报"）
      var tmp = [], fwd = [];
      for (var k = 0; k + yr < rows.length; k++) {
        var s0 = rows[k].spx, s1 = rows[k + yr].spx;
        if (rows[k].temperature == null || !s0 || !s1) continue;
        tmp.push(rows[k].temperature);
        fwd.push((s1 / s0 - 1) * 100);
      }

      return {
        rows: rows,
        meta: data.meta || {},
        hasData: !!pts.length,
        corr: pearson(tmp, fwd)          // 预期为负：温度越高，未来一年回报越差
      };
    });
  }

  /* ------------------------- 对外 ------------------------- */

  MTP.BenchmarkService = {
    loadMonthly: loadMonthly,
    alignToWeeks: alignToWeeks,
    interpolate: interpolate,
    toTime: toTime
  };
})(typeof window !== 'undefined' ? window : this);
