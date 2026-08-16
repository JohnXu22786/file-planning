// 计划模板生成器：按任务类型产出里程碑骨架与步骤依赖接线，供 createPlan 使用。
// 生成的依赖只指向同计划内更早的步骤，天然无环。

const SKELETONS = {
  // 调研型：澄清 → 收集 → 分析 → 产出
  research: [
    {
      title: '澄清问题',
      purpose: '把模糊的任务改写成可回答的问题',
      steps: [
        { title: '明确问题与目标', depends: [] },
        { title: '确定评估标准', depends: ['m1-1'] },
      ],
    },
    {
      title: '信息收集',
      purpose: '一手与二手资料并重，记录来源',
      steps: [
        { title: '收集一手资料', depends: ['m1-1'] },
        { title: '收集二手资料', depends: ['m1-1'] },
        { title: '记录来源与要点', depends: ['m2-1', 'm2-2'] },
      ],
    },
    {
      title: '分析与综合',
      purpose: '证据 → 结论的推导过程',
      steps: [
        { title: '梳理证据链', depends: ['m2-3'] },
        { title: '归纳结论', depends: ['m3-1'] },
      ],
    },
    {
      title: '产出与交付',
      purpose: '结论沉淀为可消费的文档',
      steps: [
        { title: '撰写报告', depends: ['m3-2'] },
        { title: '自我复核', depends: ['m4-1'] },
      ],
    },
  ],
  // 开发型：需求 → 设计 → 实现 → 验证收尾
  build: [
    {
      title: '需求与边界',
      purpose: '明确做什么、不做什么、如何验收',
      steps: [
        { title: '澄清需求与验收标准', depends: [] },
        { title: '明确边界与约束', depends: ['m1-1'] },
      ],
    },
    {
      title: '方案设计',
      purpose: '先定结构再动手',
      steps: [
        { title: '确定整体方案与接口', depends: ['m1-2'] },
        { title: '评估风险与备选', depends: ['m2-1'] },
      ],
    },
    {
      title: '实现',
      purpose: '按设计落地，边写边自测',
      steps: [
        { title: '搭建骨架', depends: ['m2-1'] },
        { title: '填充核心功能', depends: ['m3-1'] },
        { title: '自测与修正', depends: ['m3-2'] },
      ],
    },
    {
      title: '验证与收尾',
      purpose: '整体回归并沉淀过程',
      steps: [
        { title: '整体回归', depends: ['m3-3'] },
        { title: '复盘与交付', depends: ['m4-1'] },
      ],
    },
  ],
  // 文档型：大纲 → 草稿 → 修订 → 定稿
  deliverable: [
    { title: '大纲', purpose: '先搭结构', steps: [{ title: '确定文档结构', depends: [] }] },
    { title: '草稿', purpose: '快速产出初稿', steps: [{ title: '撰写初稿', depends: ['m1-1'] }] },
    { title: '修订', purpose: '收集反馈并打磨', steps: [{ title: '收集反馈并修改', depends: ['m2-1'] }] },
    { title: '定稿', purpose: '校对并交付', steps: [{ title: '定稿与发布', depends: ['m3-1'] }] },
  ],
  // 空白型：只有最小占位
  blank: [{ title: '里程碑', purpose: '自行规划', steps: [{ title: '首个步骤', depends: [] }] }],
}

/** 返回骨架（不含 id，id 由 createPlan 统一分配）。 */
export function buildSkeleton(kind) {
  const src = SKELETONS[kind]
  if (!src) return []
  return src.map((m) => ({
    title: m.title,
    purpose: m.purpose ?? null,
    steps: m.steps.map((s) => ({ title: s.title, depends: [...s.depends] })),
  }))
}

export const TEMPLATE_KINDS = Object.keys(SKELETONS)

/** 描述各模板种类，用于 init --kind 帮助。 */
export const KIND_DESCRIPTIONS = {
  research: '调研型：澄清问题 → 信息收集 → 分析综合 → 产出交付',
  build: '开发型：需求边界 → 方案设计 → 实现 → 验证收尾',
  deliverable: '文档型：大纲 → 草稿 → 修订 → 定稿',
  blank: '空白型：仅最小占位，自行规划',
}
