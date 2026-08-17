// 纯状态机：计划/里程碑/步骤的状态迁移、派生状态、校验与审计事件。
// 所有函数保持纯函数风格——入参计划对象不被修改，返回新对象（structuredClone）。
import { TrailError, E } from './errors.js'
import {
  SCHEMA_VERSION,
  STEP_STATUSES,
  PLAN_KINDS,
  ACTIONS,
  MAX_EVENT_DETAIL,
  MAX_CHECK_STEPS,
} from './constants.js'

const clone = (x) => structuredClone(x)
const nowIso = (now = new Date()) => (now instanceof Date ? now.toISOString() : String(now))
const clip = (s) => (s.length > MAX_EVENT_DETAIL ? s.slice(0, MAX_EVENT_DETAIL) + '…' : s)

function pushEvent(plan, ts, type, detail) {
  plan.events.push({ ts, type, detail: clip(String(detail)) })
  plan.updatedAt = ts
}

// ---------- 创建 ----------

/**
 * 由骨架（templates.buildSkeleton 输出）创建计划。
 * 里程碑 id 按 m1、m2… 顺序生成，步骤 id 为 <里程碑id>-<序号>。
 */
export function createPlan({ title, goal, kind = 'build', milestones = [], now = new Date() }) {
  if (!PLAN_KINDS.includes(kind)) {
    throw new TrailError(E.BAD_KIND, `未知的计划模板种类：${kind}（可选：${PLAN_KINDS.join('/')}）`)
  }
  const ts = nowIso(now)
  const plan = {
    schema: SCHEMA_VERSION,
    id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    title: String(title ?? '未命名计划'),
    goal: String(goal ?? ''),
    kind,
    createdAt: ts,
    updatedAt: ts,
    startedAt: null,
    closedAt: null,
    milestones: [],
    events: [],
  }
  milestones.forEach((m, i) => {
    const mid = `m${i + 1}`
    plan.milestones.push({
      id: mid,
      title: String(m.title ?? `里程碑 ${i + 1}`),
      purpose: m.purpose ? String(m.purpose) : null,
      steps: (m.steps ?? []).map((s, j) => ({
        id: `${mid}-${j + 1}`,
        title: String(s.title ?? `步骤 ${j + 1}`),
        status: 'todo',
        depends: Array.isArray(s.depends) ? [...s.depends] : [],
        startedAt: null,
        finishedAt: null,
        dropReason: null,
      })),
    })
  })
  pushEvent(plan, ts, 'created', '计划创建')
  return plan
}

// ---------- 依赖与循环 ----------

export function depGraph(plan) {
  const byId = new Map()
  for (const m of plan.milestones ?? []) for (const s of m.steps ?? []) byId.set(s.id, s)
  // 环图只保留未闭合步骤：已 done/cancelled 的步骤不再参与死锁判定（取消是破环的合法出口）
  const closed = new Set(['done', 'cancelled'])
  const graph = new Map()
  for (const [id, s] of byId) {
    if (closed.has(s.status)) continue
    graph.set(id, (s.depends ?? []).filter((d) => byId.has(d) && !closed.has(byId.get(d).status)))
  }
  return { byId, graph }
}

/** 找出第一个依赖环（含回环），无环返回 null。 */
export function findCycle(plan) {
  const { graph } = depGraph(plan)
  const color = new Map() // 0=未访问 1=访问中 2=已结束
  const stack = []
  function dfs(id) {
    color.set(id, 1)
    stack.push(id)
    for (const nxt of graph.get(id) ?? []) {
      if (color.get(nxt) === 1) return stack.slice(stack.indexOf(nxt)).concat(nxt)
      if (!color.has(nxt)) {
        const hit = dfs(nxt)
        if (hit) return hit
      }
    }
    stack.pop()
    color.set(id, 2)
    return null
  }
  for (const id of graph.keys()) {
    if (!color.has(id)) {
      const hit = dfs(id)
      if (hit) return hit
    }
  }
  return null
}

/** 列出全部依赖环（去重后的路径）。 */
export function findAllCycles(plan) {
  const { graph } = depGraph(plan)
  const cycles = []
  const seen = new Set()
  const color = new Map()
  const stack = []
  function dfs(id) {
    color.set(id, 1)
    stack.push(id)
    for (const nxt of graph.get(id) ?? []) {
      if (color.get(nxt) === 1) {
        const path = stack.slice(stack.indexOf(nxt)).concat(nxt)
        const key = [...path].sort().join('|')
        if (!seen.has(key)) {
          seen.add(key)
          cycles.push(path)
        }
      } else if (!color.has(nxt)) {
        dfs(nxt)
      }
    }
    stack.pop()
    color.set(id, 2)
  }
  for (const id of graph.keys()) if (!color.has(id)) dfs(id)
  return cycles
}

// ---------- 派生状态 ----------

/**
 * 由存储态计算展示态：
 * - 步骤 effective：blocked = 依赖未满足（或处于依赖环）的待办步骤
 * - 里程碑状态：empty/done/active/blocked/todo（派生）
 * - 计划状态：draft/running/done/archived（派生）
 */
export function derive(plan) {
  const { byId, graph } = depGraph(plan)
  const cycles = findAllCycles(plan)
  const inCycle = new Set(cycles.flat())
  const doneSet = new Set(['done', 'cancelled'])

  const steps = []
  for (const m of plan.milestones) {
    for (const s of m.steps ?? []) {
      const unmet = (s.depends ?? []).filter((d) => !doneSet.has(byId.get(d)?.status))
      let effective = s.status
      let blockedReason = null
      if (s.status === 'todo') {
        if (inCycle.has(s.id)) {
          effective = 'blocked'
          blockedReason = '存在循环依赖'
        } else if (unmet.length > 0) {
          effective = 'blocked'
          blockedReason = `依赖未满足：${unmet.join('、')}`
        }
      }
      steps.push({ id: s.id, title: s.title, status: s.status, effective, blockedReason, dropReason: s.dropReason ?? null, milestoneId: m.id, ready: effective === 'todo' })
    }
  }

  const milestones = plan.milestones.map((m) => {
    const mine = steps.filter((s) => s.milestoneId === m.id)
    const doneCount = mine.filter((s) => doneSet.has(s.status)).length
    let status
    if (mine.length === 0) status = 'empty'
    else if (mine.every((s) => doneSet.has(s.status))) status = 'done'
    else if (mine.some((s) => s.status === 'active' || s.status === 'done')) status = 'active'
    else status = 'todo'
    return { id: m.id, title: m.title, purpose: m.purpose, status, stepCount: mine.length, doneCount }
  })

  const counts = {
    total: steps.length,
    todo: steps.filter((s) => s.effective === 'todo').length,
    active: steps.filter((s) => s.status === 'active').length,
    done: steps.filter((s) => s.status === 'done').length,
    cancelled: steps.filter((s) => s.status === 'cancelled').length,
    blocked: steps.filter((s) => s.effective === 'blocked').length,
  }
  // 进度口径：完成度 = 已闭合（done + cancelled）/ 总数，与勾选清单一致
  const percent = counts.total === 0 ? 100 : Math.round(((counts.done + counts.cancelled) / counts.total) * 100)

  let planStatus
  if (plan.closedAt) planStatus = 'archived'
  else if (milestones.length > 0 && milestones.every((m) => m.status === 'done')) planStatus = 'done'
  else if (plan.startedAt) planStatus = 'running'
  else planStatus = 'draft'

  return { steps, milestones, counts, percent, cycles, planStatus, readySteps: steps.filter((s) => s.ready) }
}

// ---------- 状态迁移 ----------

function findStep(plan, stepId) {
  for (const m of plan.milestones) {
    const s = m.steps.find((x) => x.id === stepId)
    if (s) return { milestone: m, step: s }
  }
  return null
}

/**
 * 执行一次步骤动作。允许的转移：
 *   start:  todo/受阻 → active（依赖未满足或处于依赖环时需 force）；cancelled → active（复活）
 *   finish: todo/active → done
 *   drop:   todo/active/受阻 → cancelled（必须提供 reason）
 *   reopen: done/cancelled → active
 */
export function transition(plan, stepId, action, { reason, force = false, now = new Date() } = {}) {
  if (!ACTIONS.includes(action)) {
    throw new TrailError(E.BAD_ACTION, `未知动作：${action}（可选：${ACTIONS.join('/')}）`)
  }
  if (plan.closedAt) {
    throw new TrailError(E.PLAN_CLOSED, '计划已归档，禁止再改动步骤状态')
  }
  const found = findStep(plan, stepId)
  if (!found) {
    throw new TrailError(E.INVALID_STEP, `步骤不存在：${stepId}`)
  }
  const { step } = found
  const p = clone(plan)
  const cur = p.milestones.find((m) => m.id === found.milestone.id).steps.find((s) => s.id === stepId)
  const ts = nowIso(now)
  const from = cur.status

  const { byId } = depGraph(p)
  const unmet = (cur.depends ?? []).filter((d) => !['done', 'cancelled'].includes(byId.get(d)?.status))
  const inCycle = findCycle(p)?.includes(stepId) ?? false

  switch (action) {
    case 'start': {
      if (cur.status === 'cancelled') {
        cur.status = 'active'
        cur.startedAt = ts
        cur.dropReason = null
      } else if (cur.status === 'todo') {
        if (!force) {
          if (inCycle) throw new TrailError(E.CYCLE, `步骤 ${stepId} 处于循环依赖中，无法开始（如需强制请加 --force）`)
          if (unmet.length > 0) {
            throw new TrailError(E.DEP_UNMET, `步骤 ${stepId} 的依赖未完成：${unmet.join('、')}（如需强制请加 --force）`)
          }
        }
        cur.status = 'active'
        cur.startedAt = ts
      } else {
        throw new TrailError(E.INVALID_TRANSITION, `步骤 ${stepId} 当前为 ${from}，不能执行 start（允许：todo/cancelled）`)
      }
      p.startedAt ??= ts
      pushEvent(p, ts, 'started', stepId)
      break
    }
    case 'finish': {
      if (cur.status !== 'active' && cur.status !== 'todo') {
        throw new TrailError(E.INVALID_TRANSITION, `步骤 ${stepId} 当前为 ${from}，不能执行 finish（允许：todo/active）`)
      }
      cur.status = 'done'
      cur.finishedAt = ts
      p.startedAt ??= ts
      pushEvent(p, ts, 'finished', stepId)
      break
    }
    case 'drop': {
      if (!reason || !String(reason).trim()) {
        throw new TrailError(E.REASON_REQUIRED, `丢弃步骤 ${stepId} 需要提供原因（--reason/原因参数）`)
      }
      if (cur.status !== 'todo' && cur.status !== 'active') {
        throw new TrailError(E.INVALID_TRANSITION, `步骤 ${stepId} 当前为 ${from}，不能执行 drop（允许：todo/active）`)
      }
      cur.status = 'cancelled'
      cur.dropReason = String(reason).trim()
      pushEvent(p, ts, 'dropped', String(reason).trim())
      break
    }
    case 'reopen': {
      if (cur.status !== 'done' && cur.status !== 'cancelled') {
        throw new TrailError(E.INVALID_TRANSITION, `步骤 ${stepId} 当前为 ${from}，不能执行 reopen（允许：done/cancelled）`)
      }
      cur.status = 'active'
      cur.startedAt = ts
      cur.finishedAt = null
      cur.dropReason = null
      p.startedAt ??= ts
      pushEvent(p, ts, 'reopened', stepId)
      break
    }
  }
  return p
}

// ---------- 中途修正（amend） ----------

function assertOpen(plan) {
  if (plan.closedAt) throw new TrailError(E.PLAN_CLOSED, '计划已归档，禁止修改计划结构')
}

/** 新增步骤到指定里程碑，自动编号并接线依赖。 */
export function amendAddStep(plan, milestoneId, { title, depends = [], now = new Date() } = {}) {
  assertOpen(plan)
  const p = clone(plan)
  const m = p.milestones.find((x) => x.id === milestoneId)
  if (!m) throw new TrailError(E.INVALID_MILESTONE, `里程碑不存在：${milestoneId}`)
  if (!title || !String(title).trim()) throw new TrailError(E.INVALID_ARG, '新增步骤需要标题（title）')
  const { byId } = depGraph(p)
  const bad = depends.filter((d) => !byId.has(d))
  if (bad.length > 0) throw new TrailError(E.INVALID_STEP, `依赖不存在的步骤：${bad.join('、')}`)
  const maxN = m.steps.reduce((acc, s) => {
    const n = Number(s.id.split('-').at(-1))
    return Number.isFinite(n) ? Math.max(acc, n) : acc
  }, 0)
  const id = `${m.id}-${maxN + 1}`
  m.steps.push({ id, title: String(title).trim(), status: 'todo', depends: [...depends], startedAt: null, finishedAt: null, dropReason: null })
  pushEvent(p, nowIso(now), 'amended', `新增步骤 ${id} ${title}`)
  return p
}

/** 删除步骤；其余步骤对它的引用将变成悬空依赖（由 check/validate 报告）。 */
export function amendRemoveStep(plan, stepId, { now = new Date() } = {}) {
  assertOpen(plan)
  const p = clone(plan)
  const found = findStep(p, stepId)
  if (!found) throw new TrailError(E.INVALID_STEP, `步骤不存在：${stepId}`)
  found.milestone.steps = found.milestone.steps.filter((s) => s.id !== stepId)
  pushEvent(p, nowIso(now), 'amended', `删除步骤 ${stepId}`)
  return p
}

export function amendAddMilestone(plan, { title, purpose = null, now = new Date() } = {}) {
  assertOpen(plan)
  const p = clone(plan)
  if (!title || !String(title).trim()) throw new TrailError(E.INVALID_ARG, '新增里程碑需要标题（title）')
  const maxN = p.milestones.reduce((acc, m) => {
    const n = Number(m.id.slice(1))
    return Number.isFinite(n) ? Math.max(acc, n) : acc
  }, 0)
  const id = `m${maxN + 1}`
  p.milestones.push({ id, title: String(title).trim(), purpose: purpose ? String(purpose) : null, steps: [] })
  pushEvent(p, nowIso(now), 'amended', `新增里程碑 ${id} ${title}`)
  return p
}

export function amendRetitleStep(plan, stepId, { title, now = new Date() } = {}) {
  assertOpen(plan)
  if (!title || !String(title).trim()) throw new TrailError(E.INVALID_ARG, '重命名需要新标题（title）')
  const p = clone(plan)
  const found = findStep(p, stepId)
  if (!found) throw new TrailError(E.INVALID_STEP, `步骤不存在：${stepId}`)
  found.step.title = String(title).trim()
  pushEvent(p, nowIso(now), 'amended', `重命名步骤 ${stepId} → ${title}`)
  return p
}

export function amendRetitleMilestone(plan, milestoneId, { title, now = new Date() } = {}) {
  assertOpen(plan)
  if (!title || !String(title).trim()) throw new TrailError(E.INVALID_ARG, '重命名需要新标题（title）')
  const p = clone(plan)
  const m = p.milestones.find((x) => x.id === milestoneId)
  if (!m) throw new TrailError(E.INVALID_MILESTONE, `里程碑不存在：${milestoneId}`)
  m.title = String(title).trim()
  pushEvent(p, nowIso(now), 'amended', `重命名里程碑 ${milestoneId} → ${title}`)
  return p
}

// ---------- 校验与完成判定 ----------

/** 结构校验，返回问题列表（非抛错）。对 null 条目健壮。 */
export function validatePlan(plan) {
  const issues = []
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return ['计划数据不是对象']
  if (plan.schema !== SCHEMA_VERSION) issues.push(`schema 版本 ${plan.schema} 与本工具（${SCHEMA_VERSION}）不一致`)
  if (!Array.isArray(plan.milestones)) return ['milestones 必须是数组']
  const mIds = new Set()
  const sIds = new Set()
  for (const m of plan.milestones) {
    if (!m || typeof m !== 'object') {
      issues.push('里程碑条目不是对象')
      continue
    }
    if (mIds.has(m.id)) issues.push(`里程碑 id 重复：${m.id}`)
    mIds.add(m.id)
    if (!Array.isArray(m.steps)) {
      issues.push(`里程碑 ${m.id} 的 steps 必须是数组`)
      continue
    }
    for (const s of m.steps) {
      if (!s || typeof s !== 'object') {
        issues.push(`里程碑 ${m.id} 中存在非对象步骤`)
        continue
      }
      if (sIds.has(s.id)) issues.push(`步骤 id 重复：${s.id}`)
      sIds.add(s.id)
      if (!STEP_STATUSES.includes(s.status)) issues.push(`步骤 ${s.id} 的 status 非法：${s.status}`)
      if (!Array.isArray(s.depends)) issues.push(`步骤 ${s.id} 的 depends 必须是数组`)
    }
  }
  for (const m of plan.milestones) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.steps)) continue
    for (const s of m.steps) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.depends)) continue
      for (const d of s.depends) {
        if (!sIds.has(d)) issues.push(`步骤 ${s.id} 依赖不存在的步骤：${d}`)
        if (d === s.id) issues.push(`步骤 ${s.id} 依赖自身`)
      }
    }
  }
  return issues
}

/** 完成判定（确定性闸门）：全部步骤闭合、无悬空依赖、无循环、无空里程碑。 */
export function checkCompletion(plan) {
  const reasons = []
  const notDone = []
  if (!Array.isArray(plan.milestones)) {
    return { ok: false, reasons: ['计划结构损坏：milestones 缺失'] }
  }
  if (plan.milestones.length === 0) {
    reasons.push('计划没有任何里程碑')
  }
  for (const m of plan.milestones) {
    if ((m.steps ?? []).length === 0) reasons.push(`里程碑 ${m.id}「${m.title}」没有任何步骤`)
    for (const s of m.steps ?? []) {
      if (s.status !== 'done' && s.status !== 'cancelled') notDone.push(`${s.id} ${s.title}（${s.status}）`)
      for (const d of s.depends ?? []) {
        if (!plan.milestones.flatMap((x) => x.steps ?? []).some((x) => x.id === d)) {
          reasons.push(`步骤 ${s.id} 依赖不存在的步骤：${d}`)
        }
        if (d === s.id) reasons.push(`步骤 ${s.id} 依赖自身`)
      }
    }
  }
  // 重复 id（里程碑与步骤）：与 validatePlan 保持一致（即使全部闭合也拒绝放行）
  const mIds = new Set()
  for (const m of plan.milestones) {
    if (m && typeof m === 'object' && m.id !== undefined) {
      if (mIds.has(m.id)) reasons.push(`里程碑 id 重复：${m.id}`)
      mIds.add(m.id)
    }
  }
  const sIds = new Set()
  for (const m of plan.milestones) {
    for (const s of m.steps ?? []) {
      if (sIds.has(s.id)) reasons.push(`步骤 id 重复：${s.id}`)
      sIds.add(s.id)
    }
  }
  if (notDone.length > 0) {
    const shown = notDone.slice(0, MAX_CHECK_STEPS)
    reasons.push(`未完成的步骤（${notDone.length} 项）：${shown.join('；')}${notDone.length > shown.length ? '…等' : ''}`)
  }
  for (const cyc of findAllCycles(plan)) {
    reasons.push(`存在循环依赖：${cyc.join(' → ')}`)
  }
  return { ok: reasons.length === 0, reasons }
}
