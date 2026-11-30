/* =============================================================================
 * 应用编排层（唯一接触 DOM 事件与页面结构的胶水层）
 *   数据：repo（可替换）  →  计算：ScoringEngine  →  展示：UI 组件
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP;
  var MODEL = MTP.MODEL;
  var Engine = MTP.ScoringEngine;

  var repo = MTP.createRepository();
  var gauge = null, chart = null, scorecard = null, compareChart = null;

  var state = {
    records: [],
    summary: null,
    selectedWeek: null,
    view: 'dashboard',
    shownScore: null       // 大号数字当前显示值（用于滚动动画）
  };

  var TABLE_LIMIT = 104;   // 数据表最多渲染最近多少周

  /* ------------------------------ 小工具 ------------------------------ */

  function $(sel) { return document.querySelector(sel); }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function hexToRgba(hex, a) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function signed(v, digits) {
    if (v === null || v === undefined) return '—';
    var n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 2 : digits);
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { t.hidden = true; }, 220);
    }, 2200);
  }
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 0);
  }

  /* 数字滚动动画 */
  var countRaf = null;
  function countTo(el, target) {
    var from = state.shownScore === null ? target : state.shownScore;
    var start = performance.now(), dur = 620;
    if (countRaf) cancelAnimationFrame(countRaf);
    function step(now) {
      var p = Math.min(1, (now - start) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = (from + (target - from) * e).toFixed(2);
      if (p < 1) countRaf = requestAnimationFrame(step);
      else { el.textContent = target.toFixed(2); countRaf = null; }
    }
    state.shownScore = target;
    if (Math.abs(target - from) < 0.005) { el.textContent = target.toFixed(2); return; }
    countRaf = requestAnimationFrame(step);
  }

  /* ------------------------------ 渲染：仪表盘 ------------------------------ */

  function renderWeekSelect() {
    var sel = $('#week-select');
    var cur = state.selectedWeek;
    sel.innerHTML = state.summary.series.slice().reverse().map(function (s) {
      var rec = repo.get(s.week);
      var mark = rec && rec.auto ? (rec.provisional ? '（自动·进行中）' : '（自动）') : '';
      return '<option value="' + s.week + '"' + (s.week === cur ? ' selected' : '') + '>' +
        s.week + '　' + s.temperature.toFixed(2) + ' · ' + s.band.name + mark + '</option>';
    }).join('');
  }

  function renderGauge(cur) {
    gauge.setValue(cur.temperature);
    $('#hero-week').textContent = cur.week + '　·　第 ' + (cur.index + 1) + ' / ' + state.summary.count + ' 周';

    countTo($('#readout-score'), cur.temperature);

    var chip = $('#readout-band');
    chip.textContent = cur.band.name;
    chip.style.background = cur.band.soft;
    chip.style.color = cur.band.color;
    chip.style.borderColor = cur.band.color;

    // 舞台氛围光跟随当前区间颜色
    var hero = $('#hero');
    hero.style.setProperty('--amb', cur.band.color);
    hero.style.setProperty('--amb-soft', hexToRgba(cur.band.color, 0.30));
    hero.style.setProperty('--amb-faint', hexToRgba(cur.band.color, 0.12));

    var d = $('#readout-delta');
    d.textContent = cur.delta === null ? '首周无对比' : '较上周 ' + signed(cur.delta);
    d.className = 'readout-delta ' + (cur.delta === null ? 'muted' : (cur.delta >= 0 ? 'up' : 'down'));

    var fill = $('#swing-fill'), dot = $('#swing-dot');
    fill.style.width = (cur.temperature / 10 * 100).toFixed(1) + '%';
    fill.style.background = cur.band.color;
    dot.style.left = (cur.temperature / 10 * 100).toFixed(1) + '%';
    dot.style.background = cur.band.color;
    $('#swing-text').textContent = '偏离中性 ' + signed(cur.deviation) + '（摆幅 ' + Math.round(cur.swing * 100) + '%）';
  }

  function renderInsight(cur) {
    var b = cur.band;
    var chip = $('#insight-chip');
    chip.textContent = b.name;
    chip.style.background = b.soft; chip.style.color = b.color; chip.style.borderColor = b.color;
    $('#insight-reading').innerHTML = '<b>' + esc(b.subtitle) + '。</b>' + esc(b.reading);
    $('#insight-risk').textContent = b.risk;
    $('#insight-stance').textContent = b.stance;
    var cm = $('#week-comment');
    if (cur.comment) { cm.textContent = '本周综述：' + cur.comment; cm.hidden = false; }
    else cm.hidden = true;
  }

  function renderStats(cur, summary) {
    var pct = cur.percentile;
    $('#pct-value').textContent = pct.toFixed(0) + '%';
    $('#pct-explain').textContent = '历史 ' + summary.count + ' 周中，有 ' + pct.toFixed(0) + '% 的观测比现在更冷';
    $('#pct-fill').style.width = pct + '%';
    $('#pct-dot').style.left = pct + '%';

    var s = summary.stats;
    var streakTxt = cur.streak === 0 ? '走平'
      : (cur.streak > 0 ? '连续升温 ' + cur.streak + ' 周' : '连续降温 ' + Math.abs(cur.streak) + ' 周');
    var items = [
      { k: '历史均值', v: s.mean.toFixed(2), sub: '标准差 ' + s.stdev.toFixed(2) },
      { k: 'Z 值', v: signed(cur.zscore), sub: '相对历史均值' },
      { k: '历史最高', v: s.max.toFixed(2), sub: s.maxWeek ? s.maxWeek.week : '—' },
      { k: '历史最低', v: s.min.toFixed(2), sub: s.minWeek ? s.minWeek.week : '—' },
      { k: '近期趋势', v: streakTxt, sub: '对比上一周' }
    ];
    $('#stat-grid').innerHTML = items.map(function (i) {
      return '<div class="stat-item"><span class="stat-k">' + esc(i.k) + '</span>' +
        '<b class="stat-v">' + esc(i.v) + '</b><span class="stat-sub">' + esc(i.sub) + '</span></div>';
    }).join('');
  }

  function renderContrib(cur) {
    var html = '<div class="ct-head"><span>维度</span><span>分数（0~10）</span><span>冷热贡献</span></div>';
    cur.contributions.forEach(function (c) {
      var pctv = (c.score / 10 * 100).toFixed(1);
      var maxDev = c.weight / 100 * 5;
      var devPct = c.deviation / maxDev * 50;
      var devColor = c.deviation >= 0 ? '#d92b2b' : '#0b7a43';
      html += '<div class="ct-row">';
      html += '  <div class="ct-name"><b>' + esc(c.name) + '</b><span class="ct-weight">' + c.weight + '%</span>' +
        '<span class="ct-label">' + esc(c.label) + '</span></div>';
      html += '  <div class="ct-bar"><i style="width:' + pctv + '%;background:' + MTP.getBand(c.score).color + '"></i>' +
        '<b style="left:' + pctv + '%"></b></div>';
      html += '  <div class="ct-dev"><span class="dev-bar"><i style="left:50%;width:' + Math.abs(devPct).toFixed(1) +
        '%;' + (c.deviation >= 0 ? '' : 'margin-left:-' + Math.abs(devPct).toFixed(1) + '%;') + 'background:' + devColor + '"></i></span>' +
        '<b style="color:' + devColor + '">' + signed(c.deviation) + '</b></div>';
      html += '</div>';
    });
    $('#contrib-table').innerHTML = html;
  }

  function renderDashboard() {
    var summary = state.summary;
    if (!summary.latest) return;
    var cur = summary.series.filter(function (s) { return s.week === state.selectedWeek; })[0] || summary.latest;
    var latest = summary.latest;
    var first = summary.series[0];

    var isLatest = cur.week === latest.week;
    var flag = $('#week-flag');
    var curRec = repo.get(cur.week);
    var autoTag = curRec && curRec.auto ? (curRec.provisional ? '· 本周进行中（自动估算）' : '· 自动估算') : '';
    flag.textContent = (isLatest ? '最新一周' : '历史回顾') + (autoTag ? ' ' + autoTag : '');
    flag.className = 'chip ' + (isLatest ? (curRec && curRec.auto ? 'chip-auto' : 'chip-outline') : 'chip-warn');
    $('#btn-back-latest').hidden = isLatest;

    var years = ((new Date(latest.week) - new Date(first.week)) / (365.25 * 86400000)).toFixed(1);
    var autoWeeks = state.records.filter(function (r) { return r.auto; }).length;
    $('#data-range').textContent = '共 ' + summary.count + ' 周 · 跨度约 ' + years + ' 年 · 数据截至 ' + latest.week +
      (autoWeeks ? '（其中 ' + autoWeeks + ' 周为自动估算）' : '');
    $('#chart-span').textContent = first.week + ' ~ ' + latest.week + ' · 约 ' + years + ' 年 · ' + summary.count + ' 周';

    renderFreshness(latest.week, autoWeeks);

    renderWeekSelect();
    renderGauge(cur);
    renderInsight(cur);
    renderStats(cur, summary);
    renderContrib(cur);
    chart.setData(summary.series, { selectedWeek: cur.week, mean: summary.stats.mean });
    renderCompare(cur);
  }

  /* ------------------------------ 渲染：数据新鲜度 ------------------------------ */

  function isoOf(d) {
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + dd;
  }

  function currentMonday() {
    var d = new Date();
    var day = d.getDay();
    d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
    return isoOf(d);
  }

  /** 顶部小胶囊：本周是否已更新 / 数据停在哪一周、怎么刷新 */
  function renderFreshness(lastWeek, autoWeeks) {
    var el = $('#data-fresh');
    if (!el) return;
    var cw = currentMonday();
    el.hidden = false;
    if (lastWeek >= cw) {
      el.className = 'chip chip-ok';
      el.textContent = '本周已更新' + (autoWeeks ? ' · ' + autoWeeks + ' 周自动估算' : '');
      el.title = '数据覆盖到 ' + lastWeek + '（本周）';
    } else {
      var days = Math.round((new Date(cw) - new Date(lastWeek)) / 86400000) / 7;
      el.className = 'chip chip-warn';
      el.textContent = '落后 ' + days + ' 周 · 点此看如何刷新';
      el.title = '最新数据停在 ' + lastWeek + '，本周一是 ' + cw;
      el.onclick = function () {
        toast('在项目目录运行：node tools/auto-update-records.js 即可补到本周（?seed=1 可强制重载数据）');
      };
    }
  }

  /** 数据与模型页：一行说明自动补录的来源、标定与刷新方式 */
  function renderFreshLine() {
    var el = $('#fresh-line');
    if (!el || !repo.peekSeed) return;
    repo.peekSeed().then(function (seed) {
      var m = seed.meta || {};
      var cal = m.calibration;
      var parts = [];
      parts.push('数据覆盖 <b>' + seed.from + ' ~ ' + seed.to + '</b>（' + seed.count + ' 周）');
      if (m.autoWeeks) parts.push('其中 <b>' + m.autoWeeks + ' 周</b>由代理指标自动补录');
      if (m.autoUpdatedAt) parts.push('自动补录于 ' + m.autoUpdatedAt);
      if (cal) parts.push('量表标定 a=' + cal.a + ' / b=' + cal.b + '，重叠 ' + cal.overlapWeeks + ' 周，R²=' + (cal.r2 == null ? '—' : cal.r2));
      el.innerHTML = '<p>' + parts.join(' · ') + '</p>' +
        (m.autoSource ? '<p class="muted">代理来源：' + esc(m.autoSource) + '</p>' : '') +
        '<p class="muted">手动刷新：在项目目录运行 <code>node tools/auto-update-records.js</code>（<code>--dry-run</code> 只预览、<code>--offline</code> 用缓存）。' +
        '浏览器端无法直连行情接口（跨域限制），所以"自动更新"由这个脚本负责，页面只负责读取最新文件。</p>';
    });
  }

  /* ------------------------------ 渲染：三指标对照 ------------------------------ */

  /** 温度（周度）+ 标普500（月度）+ 联邦基金利率（月度）→ 同一条时间轴的三层对照图 */
  function renderCompare(cur) {
    if (!compareChart) return;
    MTP.BenchmarkService.alignToWeeks(state.summary.series).then(function (payload) {
      compareChart.setData(payload, { selectedWeek: cur.week });
      var last = payload.rows[payload.rows.length - 1];
      var span = $('#compare-span'), foot = $('#compare-foot');
      if (!last) { span.textContent = '对照数据缺失'; return; }

      var yrs = ((last.t - payload.rows[0].t) / (365.25 * 86400000)).toFixed(1);
      span.textContent = payload.rows[0].week + ' ~ ' + last.week + ' · 约 ' + yrs + ' 年 · ' + payload.rows.length + ' 周';

      var meta = payload.meta || {};
      var rg = meta.range;
      $('#bench-range').textContent = rg ? ('月度基准覆盖 ' + rg.from + ' ~ ' + rg.to) : '';

      // 顶部图例读数
      var b = MTP.getBand(last.temperature);
      $('#lg-temp').textContent = last.temperature.toFixed(2);
      $('#lg-temp').style.color = b.color;
      var bt = $('#lg-temp-band'); bt.textContent = b.name; bt.style.color = b.color;
      $('#lg-spx').textContent = last.spx != null
        ? Number(last.spx).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—';
      $('#lg-fed').textContent = last.fedFunds != null ? last.fedFunds.toFixed(2) + '%' : '—';

      // 脚注：温度与未来一年标普涨幅的相关性（马克斯的核心命题）
      if (!payload.corr) { foot.textContent = '样本不足，暂不计算相关性。'; return; }
      var r = payload.corr;
      var strength = Math.abs(r) < 0.2 ? '弱' : (Math.abs(r) < 0.45 ? '中等' : '较强');
      var dir = r < 0 ? '负相关：温度越高，其后 52 周的标普 500 涨幅往往越差' :
        '正相关：温度越高，其后 52 周的标普 500 涨幅反而越好（与周期理论相反，需检查打分口径）';
      foot.innerHTML = '样本内「本周温度 → 未来 52 周标普 500 涨幅」相关系数 <b>' + r.toFixed(2) +
        '</b>（' + strength + '）— ' + dir +
        '。相关不等于因果，且温度序列为示例打分，仅用于演示对照图的读法。';
    }).catch(function (err) {
      console.warn('[MTP] 对照基准加载失败', err);
      $('#compare-foot').textContent = '对照基准数据未能加载：' + err.message;
    });
  }

  /* ------------------------------ 渲染：数据表 / 模型表 ------------------------------ */

  function renderDataTable() {
    var tbody = $('#data-table').querySelector('tbody');
    var all = state.summary.series.slice().reverse();
    var shown = all.slice(0, TABLE_LIMIT);
    $('#data-note').textContent = '（表格显示最近 ' + shown.length + ' 周，共 ' + all.length + ' 周；导出可获取全部）';
    renderSeedHint(all.length);
    renderFreshLine();
    tbody.innerHTML = shown.map(function (s) {
      var rec = repo.get(s.week);
      var autoBadge = rec && rec.auto
        ? '<span class="mini-tag" title="由 tools/auto-update-records.js 按真实价格/信用条件代理估算">' +
          (rec.provisional ? '自动·进行中' : '自动') + '</span>' : '';
      return '<tr' + (rec && rec.auto ? ' class="row-auto"' : '') + '>' +
        '<td>' + s.week + autoBadge + '</td>' +
        '<td><b>' + s.temperature.toFixed(2) + '</b></td>' +
        '<td><span class="chip" style="background:' + s.band.soft + ';color:' + s.band.color + ';border-color:' + s.band.color + '">' + s.band.name + '</span></td>' +
        '<td class="' + (s.delta === null ? 'muted' : (s.delta >= 0 ? 'up' : 'down')) + '">' + (s.delta === null ? '—' : signed(s.delta)) + '</td>' +
        '<td class="col-comment">' + esc(s.comment) + '</td>' +
        '<td><button class="btn tiny" data-load="' + s.week + '">载入</button> ' +
        '<button class="btn tiny danger" data-del="' + s.week + '">删除</button></td>' +
        '</tr>';
    }).join('');
  }

  function renderModelTable() {
    var tbody = $('#model-table').querySelector('tbody');
    tbody.innerHTML = MODEL.dimensions.map(function (d) {
      var anchors = d.anchors.slice().sort(function (a, b) { return b.score - a.score; })
        .map(function (a) { return '<li><b>' + a.score.toFixed(1) + '</b> ' + esc(a.desc) + '</li>'; }).join('');
      return '<tr>' +
        '<td><b>' + esc(d.name) + '</b><div class="muted small">' + esc(d.metrics.join(' · ')) + '</div></td>' +
        '<td><b>' + d.weight + '%</b></td>' +
        '<td>' + esc(d.question) + '</td>' +
        '<td><ul class="anchor-list">' + anchors + '</ul></td>' +
        '</tr>';
    }).join('');
    $('#model-version').textContent = MODEL.version;
  }

  /* ------------------------------ 刷新 ------------------------------ */

  function refresh(keepWeek) {
    state.summary = Engine.summarize(state.records);
    var latest = state.summary.latest ? state.summary.latest.week : null;
    if (!keepWeek || !state.selectedWeek ||
      !state.summary.series.some(function (s) { return s.week === state.selectedWeek; })) {
      state.selectedWeek = latest;
    }
    renderDashboard();
    renderDataTable();
    if (scorecard && state.view === 'entry') {
      scorecard.setRecord(repo.get(state.selectedWeek) || { week: state.selectedWeek });
    }
  }

  /* ------------------------------ 示例数据一致性提示 ------------------------------ */

  /** 当前数据比内置示例短时，给出一键切换入口（避免"示例已更新但你还在看旧缓存"） */
  function renderSeedHint(count) {
    var box = $('#seed-hint');
    if (!box || !repo.peekSeed) return;
    repo.peekSeed().then(function (seed) {
      if (!seed.count || seed.count <= count) { box.hidden = true; box.innerHTML = ''; return; }
      box.hidden = false;
      box.innerHTML =
        '<div class="notice-body">' +
        '<b>当前只有 ' + count + ' 周数据</b>，内置示例数据更长：<b>' + seed.count + ' 周（' +
        seed.from + ' ~ ' + seed.to + '）</b>。' +
        '这通常是因为你曾手动保存/导入过数据，本地副本被标记为「已修改」而未被示例覆盖。' +
        '</div>' +
        '<button class="btn" id="btn-use-seed">切换到完整示例数据（' + seed.count + ' 周）</button>';
      var btn = $('#btn-use-seed');
      if (btn) btn.addEventListener('click', function () {
        if (!confirm('将丢弃当前本地修改，载入完整示例数据（' + seed.count + ' 周），确认继续？')) return;
        repo.resetToSample().then(function (list) {
          state.records = list; refresh(false); toast('已载入 ' + list.length + ' 周示例数据');
        });
      });
    });
  }

  /* ------------------------------ 主题 ------------------------------ */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('mtp.theme', theme); } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------ 事件绑定 ------------------------------ */

  function switchView(view) {
    state.view = view;
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('is-active', t.getAttribute('data-view') === view);
    });
    document.querySelectorAll('.view').forEach(function (v) {
      v.classList.toggle('is-active', v.id === 'view-' + view);
    });
    if (view === 'entry' && scorecard) {
      var entryRec = repo.get(state.selectedWeek) || { week: state.selectedWeek };
      scorecard.setRecord(entryRec);
      if (entryRec.auto) {
        toast('该周为自动估算（' + (entryRec.provisional ? '本周进行中' : '代理指标') + '），保存即转为人工打分');
      }
    }
    if (view === 'dashboard') renderDashboard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bind() {
    $('#tabs').addEventListener('click', function (e) {
      var btn = e.target.closest('.tab');
      if (btn) switchView(btn.getAttribute('data-view'));
    });

    $('#btn-theme').addEventListener('click', function () {
      var now = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(now);
      if (state.summary) renderDashboard();     // 重绘图表以套用配色
    });

    $('#week-select').addEventListener('change', function () {
      state.selectedWeek = this.value;
      renderDashboard();
    });

    $('#btn-back-latest').addEventListener('click', function () {
      state.selectedWeek = state.summary.latest.week;
      renderDashboard();
    });

    $('#data-table').querySelector('tbody').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var load = btn.getAttribute('data-load'), del = btn.getAttribute('data-del');
      if (load) {
        state.selectedWeek = load;
        scorecard.setRecord(repo.get(load) || { week: load });
        switchView('entry');
      }
      if (del) {
        if (!confirm('确认删除 ' + del + ' 这一周的打分记录？')) return;
        repo.remove(del).then(function (list) { state.records = list; refresh(true); toast('已删除 ' + del); });
      }
    });

    $('#btn-export-json').addEventListener('click', function () {
      download('market-temperature-' + new Date().toISOString().slice(0, 10) + '.json', repo.toJSON(), 'application/json');
    });
    $('#btn-export-csv').addEventListener('click', function () {
      download('market-temperature-' + new Date().toISOString().slice(0, 10) + '.csv', repo.toCSV(), 'text/csv;charset=utf-8');
    });
    $('#btn-import').addEventListener('click', function () { $('#file-input').click(); });
    $('#file-input').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      var isCsv = /\.csv$/i.test(file.name);
      reader.onload = function () {
        var p = isCsv ? repo.importCSV(reader.result) : repo.importJSON(reader.result);
        p.then(function (list) {
          state.records = list; refresh(false); toast('已导入 ' + list.length + ' 周数据');
        }).catch(function (err) { toast('导入失败：' + err.message); });
      };
      reader.readAsText(file, 'utf-8');
      this.value = '';
    });
    $('#btn-reset').addEventListener('click', function () {
      if (!confirm('将丢弃当前所有本地修改，恢复为内置示例数据，确认继续？')) return;
      repo.resetToSample().then(function (list) {
        state.records = list; refresh(false); toast('已恢复示例数据');
      });
    });
  }

  /* ------------------------------ 启动 ------------------------------ */

  function init() {
    var saved = null;
    try { saved = localStorage.getItem('mtp.theme'); } catch (e) { /* 忽略 */ }
    applyTheme(saved || 'light');

    gauge = MTP.createPendulumGauge($('#pendulum'));
    $('#gauge-legend').innerHTML = gauge.legend.map(function (l) {
      return '<li><i style="background:' + l.color + '"></i>' + esc(l.name) +
        '<span class="muted">' + l.range + '</span></li>';
    }).join('');

    chart = MTP.createHistoryChart($('#history-chart'), {
      onSelect: function (week) {
        state.selectedWeek = week;
        renderDashboard();
        toast('已切换到 ' + week);
      }
    });

    compareChart = MTP.createMultiSeriesChart($('#compare-chart'), {
      onSelectWeek: function (week) {
        state.selectedWeek = week;
        renderDashboard();
        toast('已切换到 ' + week);
      }
    });

    $('#compare-mode').addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      this.querySelectorAll('.seg-btn').forEach(function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      compareChart.setMode(btn.getAttribute('data-mode'));
    });

    scorecard = MTP.createScorecard($('#scorecard'), {
      onSave: function (rec) {
        repo.upsert(rec).then(function (list) {
          state.records = list;
          state.selectedWeek = rec.week;
          refresh(true);
          toast('已保存 ' + rec.week + '，温度 ' + Engine.compute(rec).temperature.toFixed(2));
        });
      },
      onDelete: function (week) {
        repo.remove(week).then(function (list) {
          state.records = list; refresh(true); toast('已删除 ' + week);
        });
      },
      onWeekChange: function (week) {
        state.selectedWeek = week;
        scorecard.setRecord(repo.get(week) || { week: week });
        renderDashboard();
      },
      onCopyPrevious: function (week) {
        var idx = -1;
        for (var i = 0; i < state.records.length; i++) if (state.records[i].week === week) { idx = i; break; }
        var prev = idx > 0 ? state.records[idx - 1] : state.records[state.records.length - 2];
        if (!prev) { toast('没有可复制的上周记录'); return; }
        var copy = { week: week, scores: {}, notes: prev.notes || {}, comment: '' };
        Object.keys(prev.scores).forEach(function (k) { copy.scores[k] = prev.scores[k]; });
        scorecard.setRecord(copy);
        toast('已载入 ' + prev.week + ' 的打分作为起点');
      }
    });

    renderModelTable();
    bind();

    // 保底入口：index.html?seed=1 强制丢弃本地缓存、重新载入内置示例数据
    var forceSeed = /[?&](seed|reset)=1\b/.test(global.location.search || '');
    (forceSeed ? repo.resetToSample() : repo.load()).then(function (list) {
      state.records = list;
      refresh(false);
      if (forceSeed) toast('已强制载入内置示例数据（' + list.length + ' 周）');
      else if (repo.loadInfo && repo.loadInfo().appended) {
        var info = repo.loadInfo();
        toast('已自动补入 ' + info.appended + ' 周数据（至 ' + info.appendedTo + '）');
      }
      var latest = state.summary.latest;
      if (latest) setTimeout(function () { gauge.setValue(latest.temperature); }, 150);
    }).catch(function (err) {
      console.error(err);
      toast('数据加载失败：' + err.message);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})(window);
