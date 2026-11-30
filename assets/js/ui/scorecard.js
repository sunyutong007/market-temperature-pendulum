/* =============================================================================
 * 周度打分表（UI 层）
 * -----------------------------------------------------------------------------
 * 用法：
 *   var card = MTP.createScorecard(el, {
 *     onSave:   function(record){...},
 *     onDelete: function(week){...},
 *     onChange: function(record){...},   // 实时预览温度
 *     onWeekChange: function(week){...}
 *   });
 *   card.setRecord(record);      // 载入某周（不存在时按中性 5 分初始化）
 *   card.setOptions({ knownWeeks: [...] });
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var MODEL = MTP.MODEL;

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  MTP.createScorecard = function (container, options) {
    options = options || {};
    var draft = null;
    var dims = MODEL.dimensions;

    function emptyRecord(week) {
      var scores = {};
      dims.forEach(function (d) { scores[d.id] = MODEL.scale.neutral; });
      return { week: week || MTP.normalizeWeek(new Date()), scores: scores, comment: '', notes: {} };
    }

    function render() {
      var html = '';
      html += '<div class="scorecard-head">';
      html += '  <div class="field inline">' +
        '    <label for="sc-week">统计周（自动归整到周一）</label>' +
        '    <input type="date" id="sc-week" value="' + esc(draft.week) + '">' +
        '  </div>';
      html += '  <div class="scorecard-actions">' +
        '    <button class="btn ghost" data-act="prev-week">载入上周</button>' +
        '    <button class="btn ghost" data-act="neutral">全部置中性</button>' +
        '    <button class="btn ghost danger" data-act="delete">删除本周</button>' +
        '    <button class="btn primary" data-act="save">保存本周</button>' +
        '  </div>';
      html += '  <div class="scorecard-preview">预览温度 <b id="sc-preview">5.00</b> <span id="sc-preview-band" class="chip">中性</span></div>';
      html += '</div>';

      dims.forEach(function (d) {
        var v = draft.scores[d.id];
        var label = MTP.getGuideLabel(d.id, v);
        var anchors = MTP.getAnchorsNear(d.id, v);
        html += '<div class="dim-row" data-dim="' + d.id + '">';
        html += '  <div class="dim-head">';
        html += '    <div class="dim-title"><span class="dim-name">' + esc(d.name) + '</span>';
        html += '      <span class="dim-weight">权重 ' + d.weight + '%</span></div>';
        html += '    <div class="dim-value"><b>' + v.toFixed(1) + '</b><span class="dim-label">' + esc(label) + '</span></div>';
        html += '  </div>';
        html += '  <div class="dim-question">' + esc(d.question) + '</div>';
        html += '  <div class="dim-metrics">参考指标：' + d.metrics.map(esc).join(' · ') + '</div>';
        html += '  <input type="range" class="dim-slider" min="0" max="10" step="0.5" value="' + v + '" data-dim="' + d.id + '" aria-label="' + esc(d.name) + '">';
        html += '  <div class="dim-scale"><span>0 冷</span><span>5 中性</span><span>10 热</span></div>';
        html += '  <ul class="dim-anchors">';
        anchors.forEach(function (a) {
          html += '<li><b>' + a.score.toFixed(1) + '</b> ' + esc(a.desc) + '</li>';
        });
        html += '  </ul>';
        html += '  <input type="text" class="dim-note" data-dim="' + d.id + '" placeholder="本维度依据 / 备注（可选）" value="' + esc(draft.notes[d.id] || '') + '">';
        html += '</div>';
      });

      html += '<div class="field">';
      html += '  <label for="sc-comment">本周综述（可选）</label>';
      html += '  <textarea id="sc-comment" rows="3" placeholder="例如：本周波动率抬升、资金流入放缓，但情绪指标仍偏乐观……">' + esc(draft.comment) + '</textarea>';
      html += '</div>';

      container.innerHTML = html;
      bind();
      updatePreview();
    }

    function collect() {
      var weekInput = container.querySelector('#sc-week');
      draft.week = MTP.normalizeWeek(weekInput.value) || draft.week;
      draft.comment = container.querySelector('#sc-comment').value;
      container.querySelectorAll('.dim-slider').forEach(function (s) {
        draft.scores[s.getAttribute('data-dim')] = Number(s.value);
      });
      container.querySelectorAll('.dim-note').forEach(function (n) {
        var id = n.getAttribute('data-dim');
        if (n.value && n.value.trim()) draft.notes[id] = n.value.trim();
        else delete draft.notes[id];
      });
      return draft;
    }

    function updatePreview() {
      var rec = collect();
      var res = MTP.ScoringEngine.compute(rec);
      var pv = container.querySelector('#sc-preview');
      var pb = container.querySelector('#sc-preview-band');
      if (pv) pv.textContent = res.temperature.toFixed(2);
      if (pb) {
        pb.textContent = res.band.name;
        pb.style.background = res.band.soft;
        pb.style.color = res.band.color;
        pb.style.borderColor = res.band.color;
      }
      if (options.onChange) options.onChange(rec, res);
    }

    function bind() {
      container.querySelectorAll('.dim-slider').forEach(function (s) {
        s.addEventListener('input', function () {
          var id = s.getAttribute('data-dim');
          var v = Number(s.value);
          var row = container.querySelector('.dim-row[data-dim="' + id + '"]');
          row.querySelector('.dim-value b').textContent = v.toFixed(1);
          row.querySelector('.dim-label').textContent = MTP.getGuideLabel(id, v);
          var anchors = MTP.getAnchorsNear(id, v);
          var ul = row.querySelector('.dim-anchors');
          ul.innerHTML = anchors.map(function (a) {
            return '<li><b>' + a.score.toFixed(1) + '</b> ' + esc(a.desc) + '</li>';
          }).join('');
          updatePreview();
        });
      });

      container.querySelector('#sc-week').addEventListener('change', function () {
        var w = MTP.normalizeWeek(this.value);
        if (w && options.onWeekChange) options.onWeekChange(w);
      });

      container.querySelector('#sc-comment').addEventListener('input', function () { draft.comment = this.value; });

      container.querySelector('.scorecard-actions').addEventListener('click', function (e) {
        var btn = e.target.closest('button');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        var rec = collect();
        if (act === 'save' && options.onSave) options.onSave(rec);
        if (act === 'delete' && options.onDelete) {
          if (confirm('确认删除 ' + rec.week + ' 这一周的打分记录？')) options.onDelete(rec.week);
        }
        if (act === 'neutral') {
          dims.forEach(function (d) {
            draft.scores[d.id] = MODEL.scale.neutral;
            var s = container.querySelector('.dim-slider[data-dim="' + d.id + '"]');
            if (s) { s.value = MODEL.scale.neutral; s.dispatchEvent(new Event('input')); }
          });
        }
        if (act === 'prev-week' && options.onCopyPrevious) options.onCopyPrevious(rec.week);
      });
    }

    return {
      setRecord: function (record) {
        draft = {
          week: (record && record.week) || MTP.normalizeWeek(new Date()),
          scores: {},
          comment: (record && record.comment) || '',
          notes: (record && record.notes) || {}
        };
        dims.forEach(function (d) {
          var v = record && record.scores ? record.scores[d.id] : undefined;
          draft.scores[d.id] = (v === undefined || v === null || isNaN(Number(v))) ? MODEL.scale.neutral : Number(v);
        });
        render();
      },
      getDraft: collect
    };
  };

})(window);
