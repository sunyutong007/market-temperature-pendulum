/* =============================================================================
 * 通用工具（无依赖，最先加载）
 * ========================================================================== */
(function (global) {
  'use strict';
  var MTP = global.MTP || (global.MTP = {});

  /** 把任意日期归整到所在周的周一（ISO yyyy-mm-dd） */
  MTP.normalizeWeek = function (input) {
    if (!input) return '';
    var d = new Date(input);
    if (isNaN(d.getTime())) return '';
    var day = d.getDay(); // 0=周日
    d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + dd;
  };

  /** 按周升序排序（不修改入参） */
  MTP.sortByWeek = function (list) {
    return list.slice().sort(function (a, b) {
      return a.week < b.week ? -1 : a.week > b.week ? 1 : 0;
    });
  };

  /** 记录清洗：归整周、裁剪分数到 0~10、按周去重 */
  MTP.sanitizeRecords = function (list) {
    var ids = MTP.MODEL.dimensions.map(function (d) { return d.id; });
    var out = [];
    (list || []).forEach(function (r) {
      if (!r || !r.week) return;
      var week = MTP.normalizeWeek(r.week);
      if (!week) return;
      var scores = {};
      ids.forEach(function (id) {
        var v = Number(r.scores ? r.scores[id] : NaN);
        if (!isNaN(v)) scores[id] = Math.max(0, Math.min(10, v));
      });
      var notes = {};
      if (r.notes) {
        Object.keys(r.notes).forEach(function (k) { if (r.notes[k]) notes[k] = String(r.notes[k]); });
      }
      var rec = { week: week, scores: scores, notes: notes, comment: r.comment || '' };
      // 自动补录标记：由 tools/auto-update-records.js 生成，UI 上要能区分"人工打分"与"代理估算"
      if (r.auto) {
        rec.auto = true;
        if (r.provisional) rec.provisional = true;
        if (r.autoSource) rec.autoSource = String(r.autoSource);
        if (r.autoBasis) rec.autoBasis = String(r.autoBasis);
      }
      out.push(rec);
    });
    var map = {};
    out.forEach(function (r) { map[r.week] = r; });
    return MTP.sortByWeek(Object.keys(map).map(function (k) { return map[k]; }));
  };

})(window);
