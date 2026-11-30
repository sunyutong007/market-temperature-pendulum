/* =============================================================================
 * 钟摆可视化组件（UI 层 / SVG + 阻尼弹簧动画）
 * -----------------------------------------------------------------------------
 * 用法：
 *   var gauge = MTP.createPendulumGauge(document.getElementById('gauge'));
 *   gauge.setValue(6.9);            // 带钟摆摆动动画
 *   gauge.setValue(3.0, {animate:false});
 *
 * 几何：以 (CX, CY) 为悬点，向下为 0°（中性 5 分），
 *       0 分 = −78°（极左 = 恐慌 / 冷），10 分 = +78°（极右 = 狂热 / 热）。
 *
 * ⚠ 方向校准：刻度弧用「顺时针为正」的极坐标绘制（高分在右），
 *   而 SVG rotate() 的正方向是屏幕顺时针——会让向下的摆锤往左偏。
 *   因此摆臂必须使用 rotate(−angle)，指针才会和刻度同侧（高分 → 右侧热端）。
 *
 * 动画：二阶阻尼系统（弹簧 + 阻尼），松手后会来回摆动几次再停在目标位置，
 *       正好对应马克斯"钟摆从极端摆向另一个极端"的隐喻。
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var MODEL = MTP.MODEL;

  var CX = 260, CY = 76;      // 悬点
  var R = 190;                // 刻度弧半径
  var R_PROG = R + 20;        // 偏离幅度弧半径
  var ROD = 158;              // 摆杆长度
  var BOB = 26;               // 摆锤半径
  var MAX_DEG = 78;           // 最大摆角（对应 0 分 / 10 分）
  var NS = 'http://www.w3.org/2000/svg';

  function polar(r, deg) {
    var rad = deg * Math.PI / 180;
    return { x: CX + r * Math.sin(rad), y: CY + r * Math.cos(rad) };
  }
  function scoreToDeg(s) {
    return (s - MODEL.scale.neutral) / 5 * MAX_DEG;
  }
  function arcPath(r, a1, a2) {
    var p1 = polar(r, a1), p2 = polar(r, a2);
    var large = Math.abs(a2 - a1) > 180 ? 1 : 0;
    return 'M ' + p1.x.toFixed(2) + ' ' + p1.y.toFixed(2) +
      ' A ' + r + ' ' + r + ' 0 ' + large + ' 0 ' + p2.x.toFixed(2) + ' ' + p2.y.toFixed(2);
  }
  function el(name, attrs, parent) {
    var node = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }

  MTP.createPendulumGauge = function (container) {
    if (!container) throw new Error('钟摆容器不存在');

    var state = {
      angle: scoreToDeg(MODEL.scale.neutral),
      target: scoreToDeg(MODEL.scale.neutral),
      vel: 0,
      value: MODEL.scale.neutral
    };
    var raf = null;

    var svg = el('svg', {
      viewBox: '0 46 520 284',      // 裁掉顶部空白，让钟摆更贴近读数区
      class: 'pendulum-svg',
      role: 'img',
      'aria-label': '市场温度钟摆'
    });
    container.appendChild(svg);

    /* ---------------- defs：摆锤发光 ---------------- */
    var defs = el('defs', {}, svg);
    var filter = el('filter', { id: 'mtp-glow', x: '-80%', y: '-80%', width: '260%', height: '260%' }, defs);
    el('feGaussianBlur', { stdDeviation: '7', result: 'blur' }, filter);
    var merge = el('feMerge', {}, filter);
    el('feMergeNode', { in: 'blur' }, merge);
    el('feMergeNode', { in: 'SourceGraphic' }, merge);

    /* ---------------- 静态：底弧 + 区间弧 + 刻度 ---------------- */
    el('path', { d: arcPath(R, -MAX_DEG, MAX_DEG), class: 'gauge-track' }, svg);

    MODEL.bands.forEach(function (b) {
      var a1 = scoreToDeg(Math.max(0, Math.min(10, b.min)));
      var a2 = scoreToDeg(Math.max(0, Math.min(10, b.max > 10 ? 10 : b.max)));
      el('path', { d: arcPath(R, a1, a2), stroke: b.color, class: 'gauge-band' }, svg);
    });

    for (var s = 0; s <= 10; s++) {
      var deg = scoreToDeg(s);
      var outer = polar(R + 7, deg), inner = polar(R - (s % 5 === 0 ? 13 : 8), deg);
      el('line', {
        x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y,
        class: 'gauge-tick' + (s % 5 === 0 ? ' major' : '')
      }, svg);
      var lp = polar(R + 26, deg);
      var t = el('text', { x: lp.x, y: lp.y + 4, class: 'gauge-tick-label' }, svg);
      t.textContent = s;
    }

    [['恐慌', 0.8], ['中性', 5], ['狂热', 9.2]].forEach(function (item) {
      var p = polar(R + 48, scoreToDeg(item[1]));
      var t = el('text', { x: p.x, y: p.y + 4, class: 'gauge-zone-label' }, svg);
      t.textContent = item[0];
    });

    /* ---------------- 动态：偏离幅度弧 ---------------- */
    var prog = el('path', { class: 'gauge-progress', d: '' }, svg);

    /* ---------------- 动态：摆臂（杆 + 指针 + 摆锤） ---------------- */
    var group = el('g', { class: 'pendulum-arm' }, svg);
    el('line', { x1: CX, y1: CY + 10, x2: CX, y2: CY + R - 6, class: 'pendulum-needle' }, group);
    el('line', { x1: CX, y1: CY, x2: CX, y2: CY + ROD, class: 'pendulum-rod' }, group);
    var bob = el('circle', { cx: CX, cy: CY + ROD, r: BOB, class: 'pendulum-bob', filter: 'url(#mtp-glow)' }, group);
    var bobText = el('text', { x: CX, y: CY + ROD + 6, class: 'pendulum-bob-text' }, group);
    bobText.textContent = '5.0';

    // 悬点（画在摆臂之上，遮住杆的根部）
    el('circle', { cx: CX, cy: CY, r: 9, class: 'gauge-pivot-outer' }, svg);
    el('circle', { cx: CX, cy: CY, r: 4, class: 'gauge-pivot' }, svg);

    function paint() {
      // 关键：rotate 取负号，使指针与刻度同侧（高分 → 右 → 热）
      group.setAttribute('transform', 'rotate(' + (-state.angle).toFixed(2) + ' ' + CX + ' ' + CY + ')');
      // 摆锤文字反向旋转，保持水平
      bobText.setAttribute('transform', 'rotate(' + state.angle.toFixed(2) + ' ' + CX + ' ' + (CY + ROD) + ')');
    }

    function tick() {
      var k = 0.055, d = 0.90;               // 弹簧系数 / 阻尼
      state.vel = state.vel * d + (state.target - state.angle) * k;
      state.angle += state.vel;
      if (Math.abs(state.vel) < 0.02 && Math.abs(state.target - state.angle) < 0.02) {
        state.angle = state.target; state.vel = 0; paint(); raf = null; return;
      }
      paint();
      raf = requestAnimationFrame(tick);
    }

    var api = {
      setValue: function (score, opts) {
        opts = opts || {};
        score = Math.max(0, Math.min(10, score));
        state.value = score;
        state.target = scoreToDeg(score);
        var band = MTP.getBand(score);
        bob.setAttribute('fill', band.color);
        bobText.textContent = score.toFixed(1);

        // 偏离中性的幅度弧：从 5 分（正下方）画到当前位置
        var a0 = scoreToDeg(MODEL.scale.neutral), a1 = scoreToDeg(score);
        if (Math.abs(a1 - a0) < 0.4) {
          prog.setAttribute('d', '');
        } else {
          prog.setAttribute('d', arcPath(R_PROG, Math.min(a0, a1), Math.max(a0, a1)));
          prog.setAttribute('stroke', band.color);
        }

        if (opts.animate === false) {
          state.angle = state.target; state.vel = 0;
          if (raf) { cancelAnimationFrame(raf); raf = null; }
          paint();
        } else if (!raf) {
          raf = requestAnimationFrame(tick);
        }
        return api;
      },
      getValue: function () { return state.value; },
      legend: MODEL.bands.map(function (b) {
        return {
          key: b.key, name: b.name, color: b.color, soft: b.soft,
          range: b.min + '~' + (b.max > 10 ? 10 : b.max)
        };
      })
    };

    api.setValue(MODEL.scale.neutral, { animate: false });
    return api;
  };

})(window);
