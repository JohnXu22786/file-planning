// 操作层：把状态机、存储、渲染组装成完整操作。CLI 与 dsh 工具插件共用此层。
// 所有操作遵循同一惯例：变更 map.json → 重新渲染 map.md 视图。
import path from 'node:path'
import { TrailError, E } from './errors.js'
import * as machine from './machine.js'
import { buildSkeleton, TEMPLATE_KINDS } from './templates.js'
import * as store from './store.js'
import {
  PLAN_FILE,
  PLAN_VIEW,
  NOTES_FILE,
  JOURNAL_FILE,
  DEBRIEF_FILE,
  MAX_EVENT_DETAIL,
} from './constants.js'
import {
  renderView,
  renderDebrief,
  extractReview,
  fmtTs,
} from './render.js'

const { createPlan, transition, derive, checkCompletion, validatePlan, amendAddStep, amendRemoveStep, amendAddMilestone, amendRetitleStep, amendRetitleMilestone } = machine

const clip = (s) => (s.length > MAX_EVENT_DETAIL ? s.slice(0, MAX_EVENT_DETAIL) + '…' : s)

/** name 未显式指定时按 .active 指针解析（指针为空 → 根计划）。 */
function effName(workspace, name) {
  if (name) return name
  const active = store.readActive(workspace)
  if (!active) return undefined
  // 指针指向的计划已不存在（如目录被删）或内容非法（如手工编辑）时，
  // 回退根计划并清理指针，而不是让后续操作误报“没有计划”。
  try {
    if (store.hasPlan(store.resolvePlanDir(workspace, active))) return active
  } catch {
    // 指针内容非法（含路径分隔符等），按失效处理
  }
  store.writeActive(workspace, null)
  return undefined
}

function mustPlan(workspace, name) {
  const planDir = store.resolvePlanDir(workspace, name)
  if (!store.hasPlan(planDir)) {
    throw new TrailError(E.NO_PLAN, `该工作区还没有计划（${path.join(planDir, PLAN_FILE)} 不存在），请先执行 init`)
  }
  return planDir
}

/** 结构守卫：严重结构问题（milestones/steps 缺失、非对象、schema 不符）→ CORRUPT_PLAN。 */
function guardStructure(planDir, plan) {
  const issues = validatePlan(plan)
  if (issues.length > 0) {
    const structural = issues.filter((i) => /milestones 必须是数组|schema 版本|steps 必须是数组|不是对象/.test(i))
    if (structural.length > 0) {
      throw new TrailError(E.CORRUPT_PLAN, `计划文件结构损坏：${structural.join('；')}（文件：${path.join(planDir, PLAN_FILE)}）`)
    }
  }
  return issues
}

/** 加载计划：结构守卫 + events 字段归一化（手工编辑缺 events 时兜底），再派生展示态。 */
function loadDerived(workspace, name) {
  const planDir = mustPlan(workspace, name)
  const plan = store.loadPlan(planDir)
  guardStructure(planDir, plan)
  plan.events ??= []
  return { planDir, plan, d: derive(plan) }
}

/** 保存计划并同步渲染视图。 */
function persist(planDir, plan) {
  store.savePlan(planDir, plan)
  store.writeFile(path.join(planDir, PLAN_VIEW), renderView(plan, derive(plan)))
}

// ---------- 计划创建 ----------

export function opInit({ workspace, goal, title = null, kind = 'build', name = null, now = new Date() }) {
  if (!goal || !String(goal).trim()) {
    throw new TrailError(E.INVALID_ARG, 'init 需要一个目标描述（goal）')
  }
  const planDir = store.resolvePlanDir(workspace, name)
  if (store.hasPlan(planDir)) {
    throw new TrailError(E.EXISTS, `计划已存在：${path.join(planDir, PLAN_FILE)}（如需重建请先删除该目录）`)
  }
  const skeleton = buildSkeleton(kind)
  const plan = createPlan({
    title: title && String(title).trim() ? String(title).trim() : String(goal).trim().slice(0, 60),
    goal: String(goal).trim(),
    kind,
    milestones: skeleton,
    now,
  })
  // 根计划新建后：活动指针非法或指向不存在的计划时清除（根计划即默认）
  const active = store.readActive(workspace)
  if (active && !name) {
    let valid = true
    try {
      valid = store.hasPlan(store.resolvePlanDir(workspace, active))
    } catch {
      valid = false
    }
    if (!valid) store.writeActive(workspace, null)
  }
  persist(planDir, plan)
  if (name) {
    store.writeActive(workspace, name)
  }
  const stepCount = plan.milestones.reduce((n, m) => n + m.steps.length, 0)
  return {
    ok: true,
    planId: plan.id,
    planDir,
    title: plan.title,
    kind,
    milestones: plan.milestones.map((m) => ({ id: m.id, title: m.title, steps: m.steps.map((s) => ({ id: s.id, title: s.title })) })),
    steps: stepCount,
    hint: `计划已创建：${path.join(planDir, PLAN_FILE)}（视图：${path.join(planDir, PLAN_VIEW)}）`,
  }
}

// ---------- 查询 ----------

export function opStatus({ workspace, name, history = false, json = false }) {
  name = effName(workspace, name)
  const planDir = store.resolvePlanDir(workspace, name)
  if (!store.hasPlan(planDir)) {
    return { exists: false, planDir, hint: `该工作区还没有计划，请先执行 init（目录：${planDir}）` }
  }
  const plan = store.loadPlan(planDir)
  const issues = guardStructure(planDir, plan)
  plan.events ??= []
  const d = derive(plan)
  return {
    exists: true,
    planDir,
    planId: plan.id,
    title: plan.title,
    goal: plan.goal,
    kind: plan.kind,
    planStatus: d.planStatus,
    counts: d.counts,
    percent: d.percent,
    milestones: d.milestones,
    steps: d.steps,
    cycles: d.cycles,
    issues,
    events: history ? plan.events.slice(-8) : [],
    updatedAt: plan.updatedAt,
  }
}

// ---------- 步骤动作 ----------

export function opStep({ workspace, name, stepId, action, reason = null, force = false, now = new Date() }) {
  name = effName(workspace, name)
  const { planDir, plan } = loadDerived(workspace, name)
  const from = plan.milestones.flatMap((m) => m.steps).find((s) => s.id === stepId)?.status ?? null
  const next = transition(plan, stepId, action, { reason, force, now })
  persist(planDir, next)
  return {
    ok: true,
    stepId,
    action,
    from,
    to: next.milestones.flatMap((m) => m.steps).find((s) => s.id === stepId).status,
    planStatus: derive(next).planStatus,
  }
}

// ---------- 中途修正 ----------

export function opAmend({ workspace, name, action, milestoneId = null, stepId = null, title = null, depends = null, purpose = null, now = new Date() }) {
  name = effName(workspace, name)
  const { planDir, plan } = loadDerived(workspace, name)
  let next
  const args = { now }
  switch (action) {
    case 'add-step':
      if (!milestoneId) throw new TrailError(E.INVALID_ARG, 'add-step 需要里程碑 ID（位置参数或 --milestone）')
      next = amendAddStep(plan, milestoneId, { title, depends: Array.isArray(depends) ? depends : [], ...args })
      break
    case 'remove-step':
      if (!stepId) throw new TrailError(E.INVALID_ARG, 'remove-step 需要步骤 ID（位置参数或 --step）')
      next = amendRemoveStep(plan, stepId, args)
      break
    case 'add-milestone':
      next = amendAddMilestone(plan, { title, purpose, ...args })
      break
    case 'retitle-step':
      if (!stepId) throw new TrailError(E.INVALID_ARG, 'retitle-step 需要步骤 ID（位置参数或 --step）')
      next = amendRetitleStep(plan, stepId, { title, ...args })
      break
    case 'retitle-milestone':
      if (!milestoneId) throw new TrailError(E.INVALID_ARG, 'retitle-milestone 需要里程碑 ID（位置参数或 --milestone）')
      next = amendRetitleMilestone(plan, milestoneId, { title, ...args })
      break
    default:
      throw new TrailError(E.INVALID_ARG, `未知 amend 动作：${action}（可选：add-step/remove-step/add-milestone/retitle-step/retitle-milestone）`)
  }
  persist(planDir, next)
  return { ok: true, action, planStatus: derive(next).planStatus }
}

// ---------- 笔记与日志 ----------

function record(workspace, name, file, text, evType, section = null, now = new Date()) {
  name = effName(workspace, name)
  if (!text || !String(text).trim()) throw new TrailError(E.INVALID_ARG, '内容不能为空')
  const { planDir, plan } = loadDerived(workspace, name)
  const target = path.join(planDir, file)
  if (section) store.ensureSection(target, `## ${String(section).trim()}`)
  store.appendLine(target, `- [${fmtTs(now instanceof Date ? now.toISOString() : now)}] ${String(text).trim()}`)
  const next = { ...plan, events: [...plan.events, { ts: now instanceof Date ? now.toISOString() : String(now), type: evType, detail: clip(String(text).trim()) }], updatedAt: now instanceof Date ? now.toISOString() : String(now) }
  store.savePlan(planDir, next)
  store.writeFile(path.join(planDir, PLAN_VIEW), renderView(next, derive(next)))
  return { ok: true, file: target }
}

export function opNote({ workspace, name, text, section = null, now = new Date() }) {
  return record(workspace, name, NOTES_FILE, text, 'noted', section, now)
}

export function opJournal({ workspace, name, text, now = new Date() }) {
  return record(workspace, name, JOURNAL_FILE, text, 'journaled', null, now)
}

// ---------- 完成判定 / 复盘 / 归档 ----------

export function opCheck({ workspace, name }) {
  name = effName(workspace, name)
  const { planDir, plan } = loadDerived(workspace, name)
  const c = checkCompletion(plan)
  const d = derive(plan)
  return { ok: c.ok, reasons: c.reasons, counts: d.counts, planStatus: d.planStatus, planDir }
}

export function opDebrief({ workspace, name, close = false, force = false, now = new Date() }) {
  name = effName(workspace, name)
  const { planDir, plan } = loadDerived(workspace, name)
  if (close && !plan.closedAt) {
    const c = checkCompletion(plan)
    if (!c.ok && !force) {
      throw new TrailError(E.NOT_COMPLETE, `计划尚未完成，不能归档：${c.reasons[0]}${c.reasons.length > 1 ? ` 等 ${c.reasons.length} 项` : ''}（确认关闭请加 --force）`)
    }
  }
  let next = plan
  if (close && !plan.closedAt) {
    next = { ...plan, closedAt: now instanceof Date ? now.toISOString() : String(now), updatedAt: now instanceof Date ? now.toISOString() : String(now), events: [...plan.events, { ts: now instanceof Date ? now.toISOString() : String(now), type: 'closed', detail: '计划归档' }] }
  }
  const existing = store.readText(path.join(planDir, DEBRIEF_FILE))
  const review = extractReview(existing)
  const dbText = renderDebrief(next, derive(next), { review })
  store.writeFile(path.join(planDir, DEBRIEF_FILE), dbText)
  persist(planDir, next)
  return { ok: true, closed: !!next.closedAt, file: path.join(planDir, DEBRIEF_FILE) }
}

// ---------- 多计划管理 ----------

export function opPlans({ workspace }) {
  const root = store.resolvePlanDir(workspace)
  const scoped = store.listScoped(workspace).map((n) => {
    const dir = store.resolvePlanDir(workspace, n)
    try {
      const p = store.loadPlan(dir)
      return { name: n, title: p.title, planStatus: derive(p).planStatus, updatedAt: p.updatedAt }
    } catch {
      return { name: n, title: '（损坏）', planStatus: 'unknown', updatedAt: null }
    }
  })
  return { root: { exists: store.hasPlan(root) }, active: store.readActive(workspace), scoped }
}

export function opSwitch({ workspace, name }) {
  if (name) {
    const dir = store.resolvePlanDir(workspace, name)
    if (!store.hasPlan(dir)) throw new TrailError(E.NO_PLAN, `计划不存在：${dir}`)
    store.writeActive(workspace, name)
  } else {
    store.writeActive(workspace, null)
  }
  return { ok: true, active: name }
}

// ---------- 视图重渲染 ----------

export function opRender({ workspace, name }) {
  name = effName(workspace, name)
  const { planDir, plan } = loadDerived(workspace, name)
  store.writeFile(path.join(planDir, PLAN_VIEW), renderView(plan, derive(plan)))
  return { ok: true, planDir }
}

export const ALL_KINDS = TEMPLATE_KINDS
