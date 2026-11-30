/* =============================================================================
 * 市场温度钟摆 — 评分模型（模型层 / 纯配置，不含计算逻辑）
 * -----------------------------------------------------------------------------
 * 灵感来源：霍华德·马克斯《周期》(Mastering the Market Cycle) 的钟摆隐喻，
 *          以及橡树资本 (Oaktree) 备忘录中的「市场温度」打分表。
 *
 * 设计原则：
 *   1. 每个维度统一使用 0~10 分，且统一方向 —— 高分 = 市场更热(乐观/宽松/自满)，
 *      低分 = 市场更冷(悲观/紧张/恐惧)。这样加权后可直接得到单一温度分值。
 *   2. 每个维度都给出「可观察的客观锚点」，尽量减少主观随意性。
 *   3. 权重之和 = 100，便于按百分比解释贡献。
 *   4. 模型与数据彻底分离：这里只定义「怎么打分」，不存放任何具体某周的分数。
 * ========================================================================== */
(function (global) {
  'use strict';

  var MTP = global.MTP || (global.MTP = {});

  var MODEL = {
    version: '1.0.0',
    updatedAt: '2026-10-26',

    // 统一标尺：0 最冷 —— 5 中性 —— 10 最热
    scale: { min: 0, max: 10, neutral: 5, step: 0.5 },

    /* ---------------------------------------------------------------------
     * 维度定义
     *   weight   : 权重（百分比，全部相加 = 100）
     *   question : 打分时要回答的问题
     *   anchors  : 关键分数档位的客观参照（用于打分表提示）
     *   guide    : 分数区间 -> 定性标签（用于 slider 实时提示）
     * ------------------------------------------------------------------- */
    dimensions: [
      {
        id: 'valuation',
        name: '估值水平',
        short: '估值',
        weight: 18,
        question: '当前主要股指的绝对/相对估值处在历史什么位置？',
        metrics: ['席勒 CAPE', '前瞻市盈率', 'EV/EBITDA', '股债收益率差', '巴菲特指标(市值/GDP)'],
        anchors: [
          { score: 9.5, desc: '历史 90 分位以上，"这次不一样"式重估' },
          { score: 7.5, desc: '历史 70~90 分位，显著高于中枢' },
          { score: 6.0, desc: '历史 55~70 分位，略偏贵' },
          { score: 5.0, desc: '历史 45~55 分位，中枢附近' },
          { score: 3.5, desc: '历史 25~45 分位，略便宜' },
          { score: 1.5, desc: '历史 10~25 分位，显著低估' },
          { score: 0.5, desc: '历史 10 分位以下，危机级定价' }
        ],
        guide: [
          { min: 8.5, max: 10, label: '历史极值高估' },
          { min: 6.5, max: 8.5, label: '显著高估' },
          { min: 5.5, max: 6.5, label: '略高于中枢' },
          { min: 4.5, max: 5.5, label: '中枢附近' },
          { min: 3.0, max: 4.5, label: '略低于中枢' },
          { min: 1.5, max: 3.0, label: '显著低估' },
          { min: 0, max: 1.5, label: '历史极值低估' }
        ]
      },
      {
        id: 'sentiment',
        name: '投资者情绪与调查结果',
        short: '情绪',
        weight: 14,
        question: '投资者调查与情绪指标显示乐观还是悲观？',
        metrics: ['AAII 牛市/熊市比例', '美银基金经理调查(FMS)现金比例', 'II 情绪指数', 'CNN 恐惧贪婪指数'],
        anchors: [
          { score: 9.5, desc: '牛市比 >60%、熊市比 <15%，调查现金比例创历史新低' },
          { score: 7.5, desc: '牛市比 45~60%，情绪明显偏高' },
          { score: 5.0, desc: '牛熊比接近长期均值，情绪中性' },
          { score: 2.5, desc: '熊市比 45~60%，情绪明显低落' },
          { score: 0.5, desc: '熊市比 >60%、现金比例极高，一致看空' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '极度乐观' },
          { min: 6.5, max: 8.0, label: '乐观' },
          { min: 4.5, max: 6.5, label: '中性' },
          { min: 3.0, max: 4.5, label: '谨慎悲观' },
          { min: 0, max: 3.0, label: '极度悲观' }
        ]
      },
      {
        id: 'credit',
        name: '信贷与融资环境',
        short: '信贷',
        weight: 14,
        question: '借钱容易吗？信贷窗口是敞开还是关闭？',
        metrics: ['高收益债信用利差', '杠杆贷款/CLO 发行量', '契约条款强度(cov-lite 占比)', '银行信贷标准调查'],
        anchors: [
          { score: 9.5, desc: '利差 <300bp、条款极度宽松、人人都能融到钱' },
          { score: 7.5, desc: '利差 300~450bp，一级市场活跃' },
          { score: 5.0, desc: '利差 450~600bp，融资条件正常' },
          { score: 2.5, desc: '利差 600~800bp，弱资质主体被拒之门外' },
          { score: 0.5, desc: '利差 >800bp，信贷窗口基本关闭、再融资困难' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '信贷极度宽松' },
          { min: 6.5, max: 8.0, label: '宽松' },
          { min: 4.5, max: 6.5, label: '正常' },
          { min: 3.0, max: 4.5, label: '收紧' },
          { min: 0, max: 3.0, label: '信贷紧缩' }
        ]
      },
      {
        id: 'volatility',
        name: '市场波动率',
        short: '波动',
        weight: 12,
        question: '波动率显示市场是自满还是恐慌？（VIX 越低 = 温度越高）',
        metrics: ['VIX 指数', '实现波动率', '日内反转频率', 'MOVE(债市波动)'],
        anchors: [
          { score: 9.5, desc: 'VIX <12，极度自满、风险被系统性低估' },
          { score: 7.5, desc: 'VIX 12~16，平静' },
          { score: 6.0, desc: 'VIX 16~20，偏安静' },
          { score: 5.0, desc: 'VIX 20~25，长期均值区' },
          { score: 3.0, desc: 'VIX 25~35，压力显现' },
          { score: 1.0, desc: 'VIX 35~45，恐慌' },
          { score: 0.0, desc: 'VIX >45，崩塌式恐慌' }
        ],
        guide: [
          { min: 8.5, max: 10, label: '极度自满' },
          { min: 6.5, max: 8.5, label: '平静' },
          { min: 4.5, max: 6.5, label: '正常波动' },
          { min: 3.0, max: 4.5, label: '波动抬升' },
          { min: 1.5, max: 3.0, label: '恐慌' },
          { min: 0, max: 1.5, label: '崩塌式恐慌' }
        ]
      },
      {
        id: 'issuance',
        name: 'IPO / 并购与发行活跃度',
        short: '发行',
        weight: 12,
        question: '一级市场是在疯狂发行还是完全停摆？',
        metrics: ['IPO 数量与首日涨幅', '增发/可转债规模', 'SPAC 与壳资源', '并购交易额与溢价率'],
        anchors: [
          { score: 9.5, desc: 'IPO 窗口大开、首日翻倍频现、无盈利公司也能上市、并购溢价高企' },
          { score: 7.5, desc: '发行活跃、定价激进' },
          { score: 5.0, desc: '发行正常、优劣公司区别定价' },
          { score: 2.5, desc: '发行稀少、破发常见' },
          { score: 0.5, desc: '发行窗口关闭、并购停摆' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '发行狂热' },
          { min: 6.5, max: 8.0, label: '活跃' },
          { min: 4.5, max: 6.5, label: '正常' },
          { min: 3.0, max: 4.5, label: '清淡' },
          { min: 0, max: 3.0, label: '窗口关闭' }
        ]
      },
      {
        id: 'flows',
        name: '资金流向与仓位',
        short: '资金',
        weight: 12,
        question: '钱在往风险资产里冲，还是在往外逃？',
        metrics: ['股票基金净流入(EPFR)', '基金现金比例', '融资余额/保证金杠杆', '货基规模'],
        anchors: [
          { score: 9.5, desc: '持续巨额净流入、基金现金比例历史低位、杠杆高企' },
          { score: 7.5, desc: '稳定净流入、现金比例偏低' },
          { score: 5.0, desc: '流入流出大体平衡' },
          { score: 2.5, desc: '持续净赎回、现金比例抬升' },
          { score: 0.5, desc: '恐慌性赎回、现金与货基创纪录' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '大举流入' },
          { min: 6.5, max: 8.0, label: '净流入' },
          { min: 4.5, max: 6.5, label: '平衡' },
          { min: 3.0, max: 4.5, label: '净流出' },
          { min: 0, max: 3.0, label: '恐慌性流出' }
        ]
      },
      {
        id: 'media',
        name: '媒体与散户热度',
        short: '热度',
        weight: 10,
        question: '街头巷尾在谈股票吗？封面故事是暴富还是崩盘？',
        metrics: ['财经媒体头条基调', '新增开户数', '搜索指数(股票/开户)', '社交平台讨论量'],
        anchors: [
          { score: 9.5, desc: '全民炒股、开户排队、头条全是暴富故事、出租车司机荐股' },
          { score: 7.5, desc: '热度很高、正面报道为主' },
          { score: 5.0, desc: '关注度正常' },
          { score: 2.5, desc: '关注度低、负面报道为主' },
          { score: 0.5, desc: '无人问津、谈股色变' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '全民狂热' },
          { min: 6.5, max: 8.0, label: '热度偏高' },
          { min: 4.5, max: 6.5, label: '中性' },
          { min: 3.0, max: 4.5, label: '冷清' },
          { min: 0, max: 3.0, label: '无人问津' }
        ]
      },
      {
        id: 'riskAppetite',
        name: '风险偏好与避险资产相对表现',
        short: '风险偏好',
        weight: 8,
        question: '高风险资产相对避险资产是被追捧还是被抛弃？',
        metrics: ['高贝塔 vs 低波动因子', '垃圾债 vs 国债', '小盘 vs 大盘', '比特币/主题股 vs 黄金'],
        anchors: [
          { score: 9.5, desc: '垃圾债、小盘股、高贝塔大幅跑赢，黄金国债被抛弃' },
          { score: 7.5, desc: '风险资产明显跑赢' },
          { score: 5.0, desc: '与历史上风险偏好均值相当' },
          { score: 2.5, desc: '避险资产跑赢、高贝塔被抛售' },
          { score: 0.5, desc: 'flight to quality，只有国债/黄金/现金在涨' }
        ],
        guide: [
          { min: 8.0, max: 10, label: '极度追逐风险' },
          { min: 6.5, max: 8.0, label: '偏好风险' },
          { min: 4.5, max: 6.5, label: '中性' },
          { min: 3.0, max: 4.5, label: '偏好避险' },
          { min: 0, max: 3.0, label: '极度避险' }
        ]
      }
    ],

    /* ---------------------------------------------------------------------
     * 温度区间（钟摆摆幅区间）—— 每个区间给出文字解读、风险提示与姿态建议
     * ------------------------------------------------------------------- */
    bands: [
      {
        key: 'panic',
        min: 0, max: 2,
        name: '极度悲观 / 恐慌',
        color: '#0b7a43',
        soft: '#e3f3e9',
        subtitle: '钟摆停在恐惧的极端',
        reading: '市场已经被坏消息淹没：卖方被迫卖出、买家消失、"再也不碰股票"成为主流表态。资产价格中计入了大量悲观预期，而这恰恰是未来回报最丰厚的位置。',
        risk: '极端恐慌不等于立刻见底。流动性枯竭、强制去杠杆与赎回压力可以让价格继续超跌；同时要区分"情绪超跌"与"基本面真的在恶化"。',
        stance: '战略性进攻：分批建仓、把风险敞口从基准提高到超额；优先买被错杀的优质资产与便宜的困境债；但仍需保留应急现金与能扛住继续下跌的心理准备。'
      },
      {
        key: 'pessimistic',
        min: 2, max: 3.5,
        name: '悲观 / 谨慎',
        color: '#3f9e5a',
        soft: '#e9f5ec',
        subtitle: '情绪仍偏冷',
        reading: '市场对坏消息极度敏感、对好消息反应迟钝。估值通常已经具备吸引力，但没人愿意第一个动手。',
        risk: '情绪可以长期低迷（价值陷阱），"便宜"之后还可以更便宜，复苏可能要等很久。',
        stance: '温和进攻：逐步加仓、拉长建仓周期；优先资产负债表稳健、现金流可验证的标的。'
      },
      {
        key: 'coolish',
        min: 3.5, max: 4.5,
        name: '略偏冷',
        color: '#7cb342',
        soft: '#f0f7e6',
        subtitle: '悲观正在消退但未反转',
        reading: '钟摆从极端往回走的路上。恐惧还没散去，但最坏的定价大概率已经出现。',
        risk: '犹豫阶段容易被二次探底打乱节奏；不要因为错过了最低点就一次性 All in。',
        stance: '保持高于基准的风险敞口，继续分批，开始为"情绪反转"预留仓位。'
      },
      {
        key: 'neutral',
        min: 4.5, max: 5.5,
        name: '中性',
        color: '#8a8f98',
        soft: '#eef0f2',
        subtitle: '钟摆经过中点',
        reading: '多空力量大致均衡，估值与情绪都在长期均值附近。马克斯提醒：钟摆停留在中点的时间极短，中性往往只是两个极端之间的过渡。',
        risk: '中性是最难操作的区间 —— 它不告诉你方向，只告诉你"当下没有明显错误定价"。警惕把中性误读成安全。',
        stance: '均衡配置、不做极端押注；把精力放在挑选资产与结构，而不是押注市场方向。'
      },
      {
        key: 'warmish',
        min: 5.5, max: 6.5,
        name: '略偏热',
        color: '#f0a02a',
        soft: '#fdf3e2',
        subtitle: '乐观正在积累',
        reading: '好消息开始被放大，风险溢价被压缩，估值略高于中枢，但还没有出现明显的非理性。',
        risk: '从"略偏热"到"狂热"往往只需要几个月；此时最容易在不知不觉中把仓位加满。',
        stance: '维持基准附近的敞口，开始检查组合的流动性与杠杆，减少最脆弱的头寸。'
      },
      {
        key: 'optimistic',
        min: 6.5, max: 8,
        name: '乐观 / 贪婪',
        color: '#ee7b39',
        soft: '#fdeee5',
        subtitle: '贪婪开始主导',
        reading: '投资者更愿意为"故事"付费，风险溢价被压得很薄，估值偏高，融资便利，发行活跃。历史上的多数回撤都是从这里开始的。',
        risk: '最大的风险不是"一定会跌"，而是"下跌时你没有缓冲"；此阶段的低估波动率会让人低估真实风险。',
        stance: '转向防御：提高持仓质量、降低杠杆、拉长久期以外的安全垫；为新项目/新交易要求更高的回报门槛。'
      },
      {
        key: 'euphoric',
        min: 8, max: 10.01,
        name: '极度乐观 / 狂热',
        color: '#d92b2b',
        soft: '#fdeaea',
        subtitle: '钟摆停在贪婪的极端',
        reading: '"这次不一样"成为共识；风险控制被嘲笑为保守，估值方法被抛弃，杠杆、发行与媒体热度同时冲顶。这是未来回报最差的位置。',
        risk: '狂热可以持续很久（"市场保持非理性的时间可以长过你保持偿付能力的时间"），但均值回归最终会发生，且往往是剧烈的。',
        stance: '战略性防御：降低风险敞口、提高质量与流动性、减配高估值与契约保护弱的品种；宁可少赚，不可在场内没有退路。'
      }
    ]
  };

  MODEL.totalWeight = MODEL.dimensions.reduce(function (s, d) { return s + d.weight; }, 0);

  MTP.MODEL = MODEL;

  /* 工具：按分值取区间 */
  MTP.getBand = function (score) {
    var bands = MODEL.bands;
    for (var i = 0; i < bands.length; i++) {
      if (score >= bands[i].min && score < bands[i].max) return bands[i];
    }
    return score >= 10 ? bands[bands.length - 1] : bands[0];
  };

  /* 工具：按维度分数取定性标签 */
  MTP.getGuideLabel = function (dimensionId, score) {
    var dim = MODEL.dimensions.filter(function (d) { return d.id === dimensionId; })[0];
    if (!dim) return '';
    for (var i = 0; i < dim.guide.length; i++) {
      if (score >= dim.guide[i].min && score < dim.guide[i].max) return dim.guide[i].label;
    }
    return score >= 10 ? dim.guide[0].label : dim.guide[dim.guide.length - 1].label;
  };

  /* 工具：取维度的客观锚点（用于打分表下拉提示，取相邻两档） */
  MTP.getAnchorsNear = function (dimensionId, score) {
    var dim = MODEL.dimensions.filter(function (d) { return d.id === dimensionId; })[0];
    if (!dim) return [];
    var sorted = dim.anchors.slice().sort(function (a, b) { return b.score - a.score; });
    var idx = 0, best = Infinity;
    sorted.forEach(function (a, i) {
      var d = Math.abs(a.score - score);
      if (d < best) { best = d; idx = i; }
    });
    return sorted.slice(Math.max(0, idx - 1), idx + 2);
  };

})(window);
