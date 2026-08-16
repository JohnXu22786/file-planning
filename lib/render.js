// 渲染层：把存储态（map.json + derive 结果）渲染为 map.md 视图、控制台状态文本与复盘纪要。
import { STEP_MARKS, DB_REVIEW_BEGIN, DB_REVIEW_END } from './constants.js'

const STATE_LABEL = {
  draft: '草稿',
  running: '进行中',
  done: '已完成',
  archived: '已归档',
}
const MILESTONE_LABEL = {
  empty: '空',
  done: '完成',
  active: '进行中',
  todo: '待办',
}
const STEP_LABEL = {
  todo: '待办',
  active: '进行中',
  done: '完成',
  cancelled: '已取消',
  blocked: '受阻',
}
const labelOf = (map, key) => map[key] ?? String(key)

/** ISO 时间戳 → 本地 YYYY-MM-DD HH:mm。 */
export function fmtTs(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const mark = (effective) => STEP_MARKS[effective] ?? '[?]'

/** 首个行动项：进行中的步骤优先，其次第一个可开始步骤。 */
export function nextAction(d) {
  if (d.counts.total === 0) return null
  const active = d.steps.find((s) => s.status === 'active')
  if (active) return active
  const ready = d.steps.find((s) => s.ready)
  if (ready) return ready
  return null
}

// ---------- map.md 视图 ----------

export function renderView(plan, d) {
  const lines = []
  lines.push(`# ${plan.title}`)
  lines.push('')
  lines.push(`> 目标：${plan.goal}`)
  lines.push(`> 状态：${labelOf(STATE_LABEL, d.planStatus)} · 里程碑 ${d.milestones.filter((m) => m.status === 'done').length}/${d.milestones.length} · 步骤 ${d.counts.done + d.counts.cancelled}/${d.counts.total} · 更新于 ${fmtTs(plan.updatedAt)}`)
  lines.push('')
  lines.push('## 下一步')
  const nx = nextAction(d)
  if (nx === null) {
    lines.push(d.counts.total === 0 ? '- （计划中还没有步骤）' : '- 全部完成')
  } else if (nx.status === 'active') {
    lines.push(`- ${mark(nx.effective)} ${nx.id} ${nx.title}（进行中）`)
  } else {
    lines.push(`- ${mark(nx.effective)} ${nx.id} ${nx.title}（可开始）`)
  }
  lines.push('')
  lines.push('## 里程碑')
  for (const m of d.milestones) {
    lines.push('')
    lines.push(`### ${m.id} ${m.title}（${labelOf(MILESTONE_LABEL, m.status)}）`)
    if (m.purpose) lines.push(`> ${m.purpose}`)
    if (m.stepCount === 0) {
      lines.push('- （暂无步骤）')
      continue
    }
    for (const s of d.steps.filter((x) => x.milestoneId === m.id)) {
      let suffix = ''
      if (s.effective === 'blocked') suffix = `（受阻：${s.blockedReason}）`
      else if (s.status === 'active') suffix = '（进行中）'
      else if (s.effective === 'todo') {
        const deps = plan.milestones.flatMap((x) => x.steps ?? []).find((x) => x.id === s.id)?.depends ?? []
        if (deps.length > 0) suffix = `（依赖：${deps.join('、')}）`
      }
      lines.push(`- ${mark(s.effective)} ${s.id} ${s.title}${suffix}`)
    }
  }
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push('> 本视图由 trail 自动生成，事实源为 map.json；手工修订请编辑 map.json 后执行 `trail render`。')
  return lines.join('\n') + '\n'
}

// ---------- 控制台状态文本 ----------

export function statusText(plan, d, { history = false, issues = [] } = {}) {
  const lines = []
  lines.push(`轨迹：${plan.title}（${labelOf(STATE_LABEL, d.planStatus)}）`)
  lines.push(`目标：${plan.goal}`)
  // 口径：步骤完成数 = 已闭合（done + cancelled）；percent 同口径
  lines.push(
    `进度：里程碑 ${d.milestones.filter((m) => m.status === 'done').length}/${d.milestones.length} · 步骤 ${d.counts.done + d.counts.cancelled}/${d.counts.total}（${d.percent}%）` +
      ` · 待办 ${d.counts.todo} · 进行中 ${d.counts.active} · 完成 ${d.counts.done} · 已取消 ${d.counts.cancelled} · 受阻 ${d.counts.blocked}`,
  )
  const nx = nextAction(d)
  lines.push(`下一步：${nx ? `${nx.id} ${nx.title}` : '（无）'}`)
  if (d.cycles.length > 0) {
    lines.push(`警示：存在 ${d.cycles.length} 处循环依赖，相关步骤无法开始`)
  }
  for (const i of issues) lines.push(`警示：${i}`)
  for (const m of d.milestones) {
    lines.push(`  ${m.id} ${m.title}（${labelOf(MILESTONE_LABEL, m.status)}）步骤 ${m.doneCount}/${m.stepCount}`)
  }
  for (const s of d.steps) {
    let suffix = labelOf(STEP_LABEL, s.effective)
    if (s.effective === 'blocked') suffix = `受阻：${s.blockedReason}`
    lines.push(`    ${mark(s.effective)} ${s.id} ${s.title}（${suffix}）`)
  }
  if (history) {
    lines.push('历史（最近 8 条）：')
    for (const ev of plan.events.slice(-8).reverse()) {
      lines.push(`  - ${fmtTs(ev.ts)} ${ev.type} ${ev.detail}`)
    }
  }
  return lines.join('\n')
}

// ---------- 复盘纪要 ----------

/** 从既有复盘文件中抽取回顾区（用于跨再生保留手写内容）。 */
export function extractReview(md) {
  const m = md.match(new RegExp(`${DB_REVIEW_BEGIN}([\\s\\S]*?)${DB_REVIEW_END}`))
  return m ? m[1].replace(/^\n+|\n+$/g, '') + '\n' : ''
}

const PLACEHOLDER_REVIEW = `### 做得好
（待填写）

### 遇到的问题
（待填写）

### 下次改进
（待填写）
`

/** 生成复盘纪要：事实摘要自动生成，回顾区保留既有手写内容。 */
export function renderDebrief(plan, d, { review = '' } = {}) {
  const c = d.counts
  const dropped = d.steps.filter((s) => s.status === 'cancelled')
  const lines = []
  lines.push(`# 复盘纪要：${plan.title}`)
  lines.push('')
  lines.push(`> 目标：${plan.goal}`)
  lines.push(
    `> 计划状态：${labelOf(STATE_LABEL, d.planStatus)} · 创建于 ${fmtTs(plan.createdAt)} · 开始于 ${fmtTs(plan.startedAt)} · 结束于 ${fmtTs(plan.closedAt)} · 生成于 ${fmtTs(plan.updatedAt)}`,
  )
  lines.push('')
  lines.push('## 事实摘要（自动生成）')
  lines.push(
    `- 里程碑 ${d.milestones.filter((m) => m.status === 'done').length}/${d.milestones.length} 完成；步骤 ${c.done + c.cancelled}/${c.total} 闭合（完成 ${c.done} · 取消 ${c.cancelled} · 受阻 ${c.blocked} · 进行中 ${c.active}）`,
  )
  if (dropped.length > 0) {
    lines.push('- 被取消的步骤：')
    for (const s of dropped) {
      lines.push(`  - ${s.id} ${s.title}${s.dropReason ? `（原因：${s.dropReason}）` : ''}`)
    }
  }
  const notable = plan.events.filter((e) => ['started', 'finished', 'dropped', 'reopened', 'closed'].includes(e.type))
  if (notable.length > 0) {
    lines.push('- 关键节点（最近 12 条）：')
    for (const ev of notable.slice(-12).reverse()) {
      lines.push(`  - ${fmtTs(ev.ts)} ${ev.type} ${ev.detail}`)
    }
  }
  lines.push('')
  lines.push('## 回顾')
  lines.push(DB_REVIEW_BEGIN)
  lines.push(review || PLACEHOLDER_REVIEW)
  lines.push(DB_REVIEW_END)
  return lines.join('\n') + '\n'
}

export { STATE_LABEL, MILESTONE_LABEL, STEP_LABEL }
