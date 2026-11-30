/* =============================================================================
 * 评分计算逻辑（计算层 / 纯函数）
 * -----------------------------------------------------------------------------
 * 输入：周度记录（仅分数）  输出：温度分值、所处区间、各维度贡献、历史统计
 * 本文件不接触 DOM、不接触存储，可单独在 Node 中做单测。
 *
 * 核心公式：
 *   温度 T = Σ ( score_i × weight_i ) / Σ weight_i       （权重为百分比，Σw=100）
 *   单个维度贡献点 = score_i × weight_i / 100            （所有贡献之和 = T）
 *   偏离度 D = T − 5                                     （正=偏热，负=偏冷）
 *   摆幅比  = |D| / 5                                    （0=中点，1=极端）
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var MODEL = MTP.MODEL;

  var Engine = {};

  /* ---------------- 单周计算 ---------------- */

  Engine.compute = function (record) {
    var dims = MODEL.dimensions;
    var totalW = MODEL.totalWeight || 100;
    var contributions = [];
    var sum = 0, covered = 0;

    dims.forEach(function (d) {
      var raw = record && record.scores ? record.scores[d.id] : undefined;
      var score = (raw === undefined || raw === null || isNaN(Number(raw))) ? null : Number(raw);
      var weighted = score === null ? null : score * d.weight / totalW;
      if (score !== null) { sum += weighted; covered += d.weight; }
      contributions.push({
        id: d.id,
        name: d.name,
        short: d.short,
        weight: d.weight,
        score: score,
        weighted: weighted,                                   // 对温度的贡献点
        deviation: score === null ? null : (score - MODEL.scale.neutral) * d.weight / totalW, // 冷热贡献(+热/-冷)
        label: score === null ? '未打分' : MTP.getGuideLabel(d.id, score)
      });
    });

    // 若只有部分维度打分，按已覆盖权重还原到 0~10 标尺，避免"漏打=偏冷"的偏差
    var temperature = covered > 0 ? (sum * totalW / covered) : MODEL.scale.neutral;
    temperature = Math.max(0, Math.min(10, temperature));
    temperature = Math.round(temperature * 100) / 100;

    var band = MTP.getBand(temperature);
    var deviation = Math.round((temperature - MODEL.scale.neutral) * 100) / 100;

    return {
      week: record ? record.week : '',
      comment: record ? (record.comment || '') : '',
      temperature: temperature,
      deviation: deviation,
      swing: Math.abs(deviation) / 5,          // 0~1
      band: band,
      contributions: contributions,
      completeness: Math.round(covered / totalW * 100)
    };
  };

  /* ---------------- 统计工具 ---------------- */

  function mean(arr) {
    if (!arr.length) return 0;
    return arr.reduce(function (s, v) { return s + v; }, 0) / arr.length;
  }

  function stdev(arr) {
    if (arr.length < 2) return 0;
    var m = mean(arr);
    var v = arr.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (arr.length - 1);
    return Math.sqrt(v);
  }

  function percentileRank(sortedValues, value) {
    // 处在历史分位：有多少比例的历史观测 <= 当前值（0~100）
    if (!sortedValues.length) return 50;
    // 二分：第一个 >= value 的位置 = 严格小于 value 的个数
    var lo = 0, hi = sortedValues.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (sortedValues[mid] < value) lo = mid + 1; else hi = mid;
    }
    var below = lo;
    var equal = 0;
    while (lo < sortedValues.length && Math.abs(sortedValues[lo] - value) < 1e-9) { equal++; lo++; }
    return Math.round((below + equal / 2) / sortedValues.length * 1000) / 10;
  }

  /* ---------------- 全量序列汇总 ---------------- */

  Engine.summarize = function (records) {
    var list = MTP.sortByWeek(records || []);
    var series = list.map(function (r, i) {
      var c = Engine.compute(r);
      var prev = i > 0 ? Engine.compute(list[i - 1]).temperature : null;
      c.delta = prev === null ? null : Math.round((c.temperature - prev) * 100) / 100;
      c.index = i;
      return c;
    });

    var values = series.map(function (s) { return s.temperature; });
    var sorted = values.slice().sort(function (a, b) { return a - b; });

    var result = {
      series: series,
      count: series.length,
      latest: series.length ? series[series.length - 1] : null,
      previous: series.length > 1 ? series[series.length - 2] : null,
      stats: {
        mean: Math.round(mean(values) * 100) / 100,
        stdev: Math.round(stdev(values) * 100) / 100,
        min: values.length ? sorted[0] : 0,
        max: values.length ? sorted[sorted.length - 1] : 0,
        median: values.length ? sorted[Math.floor(sorted.length / 2)] : 0
      }
    };

    if (result.latest) {
      // 为每个观测点都算一次历史分位（供悬停提示使用；二分查找，成本 O(n log n)）
      series.forEach(function (s) { s.percentile = percentileRank(sorted, s.temperature); });

      var t = result.latest.temperature;
      result.latest.percentile = percentileRank(sorted, t);
      var sd = result.stats.stdev || 1;
      result.latest.zscore = Math.round((t - result.stats.mean) / sd * 100) / 100;
      // 连续升温 / 降温周数
      var streak = 0;
      for (var i = series.length - 1; i > 0; i--) {
        var d = series[i].temperature - series[i - 1].temperature;
        if (Math.abs(d) < 1e-9) break;
        var dir = d > 0 ? 1 : -1;
        if (streak === 0) { streak = dir; }
        else if ((streak > 0 ? 1 : -1) === dir) { streak += dir; }
        else break;
      }
      result.latest.streak = streak;
      // 历史极值出现时间
      result.stats.minWeek = series.filter(function (s) { return s.temperature === result.stats.min; }).slice(-1)[0];
      result.stats.maxWeek = series.filter(function (s) { return s.temperature === result.stats.max; }).slice(-1)[0];
    }
    return result;
  };

  /* ---------------- 给一条新记录算"预览" ---------------- */

  Engine.preview = function (record) { return Engine.compute(record); };

  MTP.ScoringEngine = Engine;

})(window);
