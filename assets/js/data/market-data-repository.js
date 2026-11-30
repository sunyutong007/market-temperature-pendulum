/* =============================================================================
 * 数据层（Repository）
 * -----------------------------------------------------------------------------
 * 职责：只负责「周度记录的读写与持久化」，不参与任何评分计算。
 * 上层（ScoringEngine / UI）只依赖下列接口，因此换成真实数据源时只需替换本文件：
 *
 *    repo.load()            -> Promise<Record[]>   按周升序
 *    repo.upsert(record)    -> Promise<Record[]>
 *    repo.remove(week)      -> Promise<Record[]>
 *    repo.get(week)         -> Record | undefined
 *    repo.resetToSample()   -> Promise<Record[]>
 *    repo.replaceAll(list)  -> Promise<Record[]>
 *    repo.toJSON() / toCSV()
 *    repo.importJSON(text) / importCSV(text)
 *
 * 当前实现：LocalStorageRepository（种子数据来自内置示例 JSON / JS）
 * 未来实现：HttpRepository（把 seedLoader 换成 fetch('/api/market-temperature')，
 *          把 persist() 换成 PUT 请求即可，UI 与计算层无需改动）
 *
 * Record 结构：
 *   {
 *     "week": "2026-10-19",              // 周一日期（ISO，作为主键）
 *     "scores": { "<dimensionId>": 0~10 },
 *     "notes":  { "<dimensionId>": "该维度打分依据（可选）" },
 *     "comment": "本周综述（可选）"
 *   }
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});
  var STORAGE_KEY = 'mtp.weekly-records.v2';   // v2：带数据指纹，种子更新会自动失效重建
  var LEGACY_KEYS = ['mtp.weekly-records.v1']; // 旧格式（裸数组）自动迁移/作废
  var SEED_JSON_URL = 'assets/js/data/sample-data.json';

  /* ------------------------- 工具函数（复用 core/utils.js） ------------------------- */

  var normalizeWeek = MTP.normalizeWeek;
  var sortByWeek = MTP.sortByWeek;
  var sanitize = MTP.sanitizeRecords;

  /* --------------------- 种子数据加载器 --------------------- */

  function fallbackSeed() {
    var fb = global.MTP_SAMPLE_DATA;
    return fb && fb.records ? sanitize(fb.records) : [];
  }

  /** 种子指纹：种子数据一变（周数/区间/模型版本），指纹就变，本地缓存自动失效 */
  function seedStamp(json) {
    var recs = (json && json.records) || json || [];
    var meta = (json && json.meta) || {};
    var rng = meta.range || {};
    var head = recs.length ? recs[0].week : '';
    var tail = recs.length ? recs[recs.length - 1].week : '';
    return [MTP.MODEL.version, meta.modelVersion, recs.length, rng.from || head, rng.to || tail].join('|');
  }

  var _seedPromise = null;

  function loadSeed() {
    if (_seedPromise) return _seedPromise;
    var p;
    // 1) 优先从可编辑的 JSON 读取（需通过 HTTP 打开）
    if (typeof global.fetch !== 'function') {
      p = Promise.resolve({
        records: fallbackSeed(),
        stamp: seedStamp(global.MTP_SAMPLE_DATA),
        meta: (global.MTP_SAMPLE_DATA && global.MTP_SAMPLE_DATA.meta) || {}
      });
    } else {
      p = fetch(SEED_JSON_URL, { cache: 'no-store' })
        .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(function (json) {
          return {
            records: sanitize((json && json.records) || json),
            stamp: seedStamp(json),
            meta: (json && json.meta) || {}
          };
        })
        .catch(function () {
          // 2) 回退：内置 JS 副本（file:// 双击打开场景 / 无法 fetch 时）
          return {
            records: fallbackSeed(),
            stamp: seedStamp(global.MTP_SAMPLE_DATA),
            meta: (global.MTP_SAMPLE_DATA && global.MTP_SAMPLE_DATA.meta) || {}
          };
        });
    }
    _seedPromise = p;
    return p;
  }

  /* ------------------------- Repository ------------------------- */

  function LocalStorageRepository() {
    this._cache = null;
    this._stamp = '';
    // 清理旧版本遗留的缓存（v1 为 53 周旧示例，必须作废）
    try {
      LEGACY_KEYS.forEach(function (k) { global.localStorage.removeItem(k); });
    } catch (e) { /* 隐私模式忽略 */ }
  }

  LocalStorageRepository.prototype._readStore = function () {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;                       // 无 v2 缓存（含首次访问）
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return null;      // 极旧的裸数组格式，作废重建
      if (!parsed || !Array.isArray(parsed.records)) return null;
      return { records: sanitize(parsed.records), stamp: parsed.stamp || '', dirty: !!parsed.dirty };
    } catch (e) {
      console.warn('[MTP] 本地存储读取失败，将回退到示例数据', e);
      return null;
    }
  };

  LocalStorageRepository.prototype._writeStore = function (list) {
    var dirty = arguments.length > 1 ? !!arguments[1] : true;
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        stamp: this._stamp || '', dirty: dirty, records: list
      }));
    } catch (e) {
      console.warn('[MTP] 本地存储写入失败（可能是隐私模式 / 超出配额）', e);
    }
    this._cache = list;
  };

  /** 把种子里"比本地更新"的周追加进来（只追加更晚的周，绝不改已有记录） */
  LocalStorageRepository.prototype._mergeNewer = function (base, seedRecords, dirty) {
    var last = base.length ? base[base.length - 1].week : '';
    var add = (seedRecords || []).filter(function (r) { return r.week > last; });
    if (!add.length) { this._cache = base; return base; }
    var merged = sortByWeek(base.concat(add));
    this._appended = add.length;
    this._appendedTo = add[add.length - 1].week;
    this._writeStore(merged, dirty);
    console.info('[MTP] 已自动补入 ' + add.length + ' 周新数据（至 ' + this._appendedTo + '）');
    return merged;
  };

  LocalStorageRepository.prototype.load = function () {
    var self = this;
    if (this._cache) return Promise.resolve(this._cache);

    var stored = this._readStore();
    return loadSeed().then(function (seed) {
      self._stamp = seed.stamp;
      // 情况 1：种子为空（已接入真实数据源但暂无数据）→ 用本地记录
      if (!seed.records.length) {
        self._cache = (stored && stored.records) || [];
        return self._cache;
      }
      // 情况 2：用户手动改过数据 → 尊重用户数据，但把更晚的新周补进来
      if (stored && stored.dirty) {
        return self._mergeNewer(stored.records, seed.records, true);
      }
      // 情况 3：缓存与当前种子指纹一致 → 复用（同样补新周）
      if (stored && stored.stamp && stored.stamp === seed.stamp) {
        return self._mergeNewer(stored.records, seed.records, false);
      }
      // 情况 4：无缓存 / 指纹不匹配（种子更新过）→ 用新种子重建
      if (stored) console.info('[MTP] 检测到示例数据已更新，已自动刷新本地副本（旧指纹：' + (stored.stamp || '无') + '）');
      self._cache = seed.records;
      self._writeStore(seed.records, false);
      return self._cache;
    });
  };

  LocalStorageRepository.prototype.get = function (week) {
    var w = normalizeWeek(week);
    var list = this._cache || [];
    for (var i = 0; i < list.length; i++) if (list[i].week === w) return list[i];
    return undefined;
  };

  LocalStorageRepository.prototype.upsert = function (record) {
    var list = this._cache || [];
    var clean = sanitize([record])[0];
    if (!clean) return Promise.reject(new Error('记录无效'));
    var next = list.filter(function (r) { return r.week !== clean.week; });
    next.push(clean);
    next = sortByWeek(next);
    this._writeStore(next);
    return Promise.resolve(next);
  };

  LocalStorageRepository.prototype.remove = function (week) {
    var w = normalizeWeek(week);
    var next = (this._cache || []).filter(function (r) { return r.week !== w; });
    this._writeStore(next);
    return Promise.resolve(next);
  };

  LocalStorageRepository.prototype.replaceAll = function (list) {
    var next = sanitize(list);
    this._writeStore(next);
    return Promise.resolve(next);
  };

  LocalStorageRepository.prototype.resetToSample = function () {
    var self = this;
    return loadSeed().then(function (seed) {
      self._stamp = seed.stamp;
      self._writeStore(seed.records, false);   // 回到干净的示例数据：清除 dirty 标记
      return seed.records;
    });
  };

  /** 只读地窥一眼内置示例数据（不改本地数据），用于提示"示例比你现在的数据更长" */
  LocalStorageRepository.prototype.peekSeed = function () {
    return loadSeed().then(function (seed) {
      var r = seed.records;
      return {
        count: r.length,
        from: r.length ? r[0].week : '',
        to: r.length ? r[r.length - 1].week : '',
        stamp: seed.stamp,
        meta: seed.meta || {}
      };
    });
  };

  /** 上一次 load() 的补录信息（前端据此提示"已自动补入 N 周"） */
  LocalStorageRepository.prototype.loadInfo = function () {
    return { appended: this._appended || 0, appendedTo: this._appendedTo || '' };
  };

  /* ------------------------- 导入导出 ------------------------- */

  LocalStorageRepository.prototype.toJSON = function () {
    var list = this._cache || [];
    return JSON.stringify({
      meta: {
        name: '市场温度钟摆 — 周度打分导出',
        modelVersion: MTP.MODEL.version,
        exportedAt: new Date().toISOString(),
        weeks: list.length
      },
      records: list
    }, null, 2);
  };

  LocalStorageRepository.prototype.toCSV = function () {
    var dims = MTP.MODEL.dimensions;
    var head = ['week', 'temperature'].concat(dims.map(function (d) { return d.id; })).concat(['comment']);
    var esc = function (v) {
      v = String(v === undefined || v === null ? '' : v);
      return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    var rows = [head.join(',')];
    (this._cache || []).forEach(function (r) {
      var t = MTP.ScoringEngine.compute(r).temperature.toFixed(2);
      var row = [r.week, t].concat(dims.map(function (d) {
        return r.scores[d.id] === undefined ? '' : r.scores[d.id];
      }));
      row.push(r.comment || '');
      rows.push(row.map(esc).join(','));
    });
    return rows.join('\n');
  };

  LocalStorageRepository.prototype.importJSON = function (text) {
    var parsed = JSON.parse(text);
    var list = Array.isArray(parsed) ? parsed : (parsed.records || []);
    return this.replaceAll(list);
  };

  LocalStorageRepository.prototype.importCSV = function (text) {
    var lines = text.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim().length; });
    if (!lines.length) return Promise.reject(new Error('CSV 为空'));
    var parseRow = function (line) {
      var out = [], cur = '', q = false;
      for (var i = 0; i < line.length; i++) {
        var c = line[i];
        if (q) {
          if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
          else cur += c;
        } else if (c === '"') q = true;
        else if (c === ',') { out.push(cur); cur = ''; }
        else cur += c;
      }
      out.push(cur);
      return out;
    };
    var head = parseRow(lines[0]).map(function (h) { return h.trim(); });
    var idxWeek = head.indexOf('week');
    var idxComment = head.indexOf('comment');
    if (idxWeek < 0) return Promise.reject(new Error('CSV 缺少 week 列'));
    var ids = MTP.MODEL.dimensions.map(function (d) { return d.id; });
    var records = lines.slice(1).map(function (line) {
      var cells = parseRow(line);
      var rec = { week: cells[idxWeek], scores: {}, comment: idxComment >= 0 ? cells[idxComment] : '' };
      ids.forEach(function (id) {
        var i = head.indexOf(id);
        if (i >= 0 && cells[i] !== '' && cells[i] !== undefined) rec.scores[id] = Number(cells[i]);
      });
      return rec;
    });
    return this.replaceAll(records);
  };

  /* ------------------------- 对外工厂 ------------------------- */

  MTP.createRepository = function () { return new LocalStorageRepository(); };

})(window);
