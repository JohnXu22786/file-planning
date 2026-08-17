// 状态机测试：转移合法性、依赖门控、派生状态、循环检测、校验、amend
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createPlan,
  transition,
  derive,
  findCycle,
  checkCompletion,
  validatePlan,
  amendAddStep,
  amendRemoveStep,
  amendAddMilestone,
  amendRetitleStep,
  amendRetitleMilestone,
} from '../lib/machine.js'
import { TrailError } from '../lib/errors.js'

const NOW = new Date('2026-08-15T08:00:00.000Z')

function basePlan(now = NOW) {
  return createPlan({
    title: '示例计划',
    goal: '完成示例',
    kind: 'build',
    now,
    milestones: [
      {
        title: '准备',
        steps: [
          { title: '收集资料', depends: [] },
          { title: '整理清单', depends: ['m1-1'] },
        ],
      },
      {
        title: '实施',
        steps: [
          { title: '搭建骨架', depends: ['m1-2'] },
          { title: '编写实现', depends: [] },
        ],
      },
    ],
  })
}

function stepOf(plan, id) {
  const m = plan.milestones.find((m) => m.id === id.split('-')[0])
  return m.steps.find((s) => s.id === id)
}

test('createPlan：生成 id、时间戳与 created 事件，校验 kind', () => {
  const p = basePlan()
  assert.equal(p.schema, 1)
  assert.equal(p.kind, 'build')
  assert.equal(p.milestones[0].id, 'm1')
  assert.equal(p.milestones[1].id, 'm2')
  assert.deepEqual(p.milestones[0].steps.map((s) => s.id), ['m1-1', 'm1-2'])
  assert.equal(p.createdAt, NOW.toISOString())
  assert.equal(p.events.length, 1)
  assert.equal(p.events[0].type, 'created')
  assert.equal(p.startedAt, null)
  // 非法 kind
  assert.throws(() => createPlan({ title: 'x', goal: 'y', kind: 'nope', now: NOW }), (e) => e.code === 'BAD_KIND')
})

test('transition：todo → active（start）并记录 startedAt 与事件', () => {
  const p = transition(basePlan(), 'm1-1', 'start', { now: NOW })
  assert.equal(stepOf(p, 'm1-1').status, 'active')
  assert.equal(stepOf(p, 'm1-1').startedAt, NOW.toISOString())
  assert.equal(p.startedAt, NOW.toISOString())
  assert.equal(p.events.at(-1).type, 'started')
  assert.equal(p.events.at(-1).detail, 'm1-1')
  assert.equal(stepOf(p, 'm1-2').status, 'todo') // 其他步骤不受影响
})

test('transition：依赖门控——start 受阻步骤抛 DEP_UNMET，--force 放行', () => {
  const p = basePlan()
  assert.throws(() => transition(p, 'm1-2', 'start', { now: NOW }), (e) => e.code === 'DEP_UNMET')
  const forced = transition(p, 'm1-2', 'start', { now: NOW, force: true })
  assert.equal(stepOf(forced, 'm1-2').status, 'active')
})

test('transition：finish 允许从 active 与 todo，拒绝从 cancelled/done', () => {
  const p = basePlan()
  const a = transition(p, 'm1-1', 'finish', { now: NOW })
  assert.equal(stepOf(a, 'm1-1').status, 'done')
  assert.equal(stepOf(a, 'm1-1').finishedAt, NOW.toISOString())
  assert.equal(a.events.at(-1).type, 'finished')
  // 已完成步骤重复 finish → 拒绝
  assert.throws(() => transition(a, 'm1-1', 'finish', { now: NOW }), (e) => e.code === 'INVALID_TRANSITION')
  // 已取消步骤 finish → 拒绝
  const dropped = transition(p, 'm2-2', 'drop', { now: NOW, reason: '范围缩减' })
  assert.throws(() => transition(dropped, 'm2-2', 'finish', { now: NOW }), (e) => e.code === 'INVALID_TRANSITION')
})

test('transition：drop 要求 reason，仅允许 todo/active', () => {
  const p = basePlan()
  assert.throws(() => transition(p, 'm1-1', 'drop', { now: NOW }), (e) => e.code === 'REASON_REQUIRED')
  const d = transition(p, 'm2-2', 'drop', { now: NOW, reason: '不做此项' })
  assert.equal(stepOf(d, 'm2-2').status, 'cancelled')
  assert.equal(stepOf(d, 'm2-2').dropReason, '不做此项')
  assert.equal(d.events.at(-1).detail, '不做此项')
  assert.equal(derive(d).steps.find((s) => s.id === 'm2-2').dropReason, '不做此项')
  assert.throws(() => transition(d, 'm2-2', 'drop', { now: NOW, reason: 'x' }), (e) => e.code === 'INVALID_TRANSITION')
  // 已完成步骤不可 drop
  const f = transition(p, 'm1-1', 'finish', { now: NOW })
  assert.throws(() => transition(f, 'm1-1', 'drop', { now: NOW, reason: 'x' }), (e) => e.code === 'INVALID_TRANSITION')
})

test('transition：reopen 恢复 done/cancelled，拒绝 todo/active', () => {
  const p = basePlan()
  const f = transition(p, 'm1-1', 'finish', { now: NOW })
  const r = transition(f, 'm1-1', 'reopen', { now: NOW })
  assert.equal(stepOf(r, 'm1-1').status, 'active')
  assert.equal(r.events.at(-1).type, 'reopened')
  const d = transition(p, 'm2-2', 'drop', { now: NOW, reason: 'x' })
  const r2 = transition(d, 'm2-2', 'reopen', { now: NOW })
  assert.equal(stepOf(r2, 'm2-2').status, 'active')
  assert.throws(() => transition(p, 'm1-1', 'reopen', { now: NOW }), (e) => e.code === 'INVALID_TRANSITION')
})

test('transition：不存在的步骤抛 INVALID_STEP', () => {
  assert.throws(() => transition(basePlan(), 'm9-9', 'start', { now: NOW }), (e) => e.code === 'INVALID_STEP')
})

test('derive：里程碑/计划状态派生、blocked 计算、ready 列表', () => {
  const p = basePlan()
  // 全部待办 → 计划 draft
  let d = derive(p)
  assert.equal(d.planStatus, 'draft')
  assert.equal(d.milestones[0].status, 'todo')
  assert.equal(d.milestones[1].status, 'todo')
  // m1-2 依赖 m1-1 未满足 → blocked
  assert.equal(d.steps.find((s) => s.id === 'm1-2').effective, 'blocked')
  assert.match(d.steps.find((s) => s.id === 'm1-2').blockedReason, /m1-1/)
  // ready：m1-1 与 m2-2（无依赖）
  assert.deepEqual(d.readySteps.map((s) => s.id), ['m1-1', 'm2-2'])

  // 完成 m1-1 → m1-2 解阻；计划进入 running
  let p2 = transition(p, 'm1-1', 'finish', { now: NOW })
  d = derive(p2)
  assert.equal(d.milestones[0].status, 'active')
  assert.equal(d.steps.find((s) => s.id === 'm1-2').effective, 'todo')
  assert.equal(d.planStatus, 'running')

  // 全部完成 → done
  let p3 = transition(p2, 'm1-2', 'finish', { now: NOW })
  p3 = transition(p3, 'm2-1', 'finish', { now: NOW })
  p3 = transition(p3, 'm2-2', 'finish', { now: NOW })
  d = derive(p3)
  assert.equal(d.planStatus, 'done')
  assert.ok(d.milestones.every((m) => m.status === 'done'))
  assert.equal(d.counts.done, 4)
  assert.equal(d.percent, 100)

  // 取消一个步骤后 → done 仍成立（done/cancelled 均算闭合）
  let p4 = basePlan()
  p4 = transition(p4, 'm2-2', 'drop', { now: NOW, reason: 'x' })
  p4 = transition(p4, 'm1-1', 'finish', { now: NOW })
  p4 = transition(p4, 'm1-2', 'finish', { now: NOW })
  p4 = transition(p4, 'm2-1', 'finish', { now: NOW })
  assert.equal(derive(p4).planStatus, 'done')
})

test('derive：closedAt → archived', () => {
  const p = basePlan()
  const closed = { ...p, closedAt: NOW.toISOString() }
  assert.equal(derive(closed).planStatus, 'archived')
})

test('derive：空里程碑 → empty', () => {
  const p = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [{ title: '空的', steps: [] }],
  })
  assert.equal(derive(p).milestones[0].status, 'empty')
})

test('findCycle：检测循环依赖并返回路径', () => {
  const p = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [
      {
        title: 'm',
        steps: [
          { title: 'a', depends: ['m1-2'] },
          { title: 'b', depends: ['m1-1'] },
        ],
      },
    ],
  })
  const cyc = findCycle(p)
  assert.ok(cyc, '应检测到循环')
  assert.equal(cyc[0], cyc.at(-1))
  // 循环成员被标记为 blocked
  const d = derive(p)
  for (const s of d.steps) assert.equal(s.effective, 'blocked')
  // check 报告循环
  const c = checkCompletion(p)
  assert.equal(c.ok, false)
  assert.ok(c.reasons.some((r) => /循环/.test(r)))
})

test('checkCompletion：未完成/悬空依赖/空里程碑都会阻止通过', () => {
  const p = basePlan()
  const c1 = checkCompletion(p)
  assert.equal(c1.ok, false)
  assert.ok(c1.reasons.some((r) => /未完成/.test(r)))

  // 悬空依赖
  const dangling = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [{ title: 'm', steps: [{ title: 'a', depends: ['m9-1'] }] }],
  })
  const c2 = checkCompletion(dangling)
  assert.ok(c2.reasons.some((r) => /不存在的步骤/.test(r)))

  // 空里程碑
  const empty = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [{ title: '空', steps: [] }],
  })
  const c3 = checkCompletion(empty)
  assert.ok(c3.reasons.some((r) => /没有任何步骤/.test(r)))

  // 全部闭合 → ok
  let done = basePlan()
  for (const id of ['m1-1', 'm1-2', 'm2-1']) done = transition(done, id, 'finish', { now: NOW })
  done = transition(done, 'm2-2', 'drop', { now: NOW, reason: 'x' })
  const c4 = checkCompletion(done)
  assert.equal(c4.ok, true)
  assert.deepEqual(c4.reasons, [])
})

test('validatePlan：重复 id、非法状态、悬空依赖、自依赖', () => {
  const dup = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [{ title: 'm', steps: [{ title: 'a' }, { title: 'b' }] }],
  })
  // 手工制造重复 id
  dup.milestones[0].steps[1].id = dup.milestones[0].steps[0].id
  let issues = validatePlan(dup)
  assert.ok(issues.some((i) => /重复/.test(i)))

  const bad = basePlan()
  bad.milestones[0].steps[0].status = 'hacked'
  issues = validatePlan(bad)
  assert.ok(issues.some((i) => /status/.test(i)))

  const dangling = basePlan()
  dangling.milestones[0].steps[1].depends = ['m9-9']
  issues = validatePlan(dangling)
  assert.ok(issues.some((i) => /依赖/.test(i)))

  const selfDep = basePlan()
  selfDep.milestones[0].steps[0].depends = ['m1-1']
  issues = validatePlan(selfDep)
  assert.ok(issues.some((i) => /自身/.test(i)))

  assert.deepEqual(validatePlan(basePlan()), [])
})

test('amend：新增步骤自动编号、接线依赖；删除步骤；里程碑增删改', () => {
  const p = basePlan()
  // 新增步骤：m1-3
  const a = amendAddStep(p, 'm1', { title: '补充调研', depends: ['m1-1'], now: NOW })
  assert.equal(a.milestones[0].steps.at(-1).id, 'm1-3')
  assert.deepEqual(a.milestones[0].steps.at(-1).depends, ['m1-1'])
  assert.equal(a.events.at(-1).type, 'amended')
  // 依赖不存在的步骤 → 抛错
  assert.throws(() => amendAddStep(p, 'm1', { title: 'x', depends: ['m9-1'] }), (e) => e.code === 'INVALID_STEP')
  // 里程碑不存在 → 抛错
  assert.throws(() => amendAddStep(p, 'm9', { title: 'x' }), (e) => e.code === 'INVALID_MILESTONE')

  // 删除步骤：依赖它的步骤变成悬空（由 check 报告）
  const r = amendRemoveStep(p, 'm1-2', { now: NOW })
  assert.ok(!r.milestones[0].steps.some((s) => s.id === 'm1-2'))
  assert.deepEqual(r.milestones[1].steps[0].depends, ['m1-2'])
  assert.ok(validatePlan(r).some((i) => /依赖/.test(i)))
  assert.throws(() => amendRemoveStep(p, 'm9-1', { now: NOW }), (e) => e.code === 'INVALID_STEP')

  // 新增里程碑 m3
  const m = amendAddMilestone(p, { title: '收尾', purpose: '发布', now: NOW })
  assert.equal(m.milestones.at(-1).id, 'm3')
  assert.equal(m.milestones.at(-1).steps.length, 0)

  // 改名
  const t = amendRetitleStep(p, 'm1-1', { title: '新标题', now: NOW })
  assert.equal(stepOf(t, 'm1-1').title, '新标题')
  const mt = amendRetitleMilestone(p, 'm1', { title: '新里程碑', now: NOW })
  assert.equal(mt.milestones[0].title, '新里程碑')
})

test('transition：依赖环中的步骤 start 抛 CYCLE，drop 是合法的破环出口', () => {
  const p = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [
      {
        title: 'm',
        steps: [
          { title: 'a', depends: ['m1-2'] },
          { title: 'b', depends: ['m1-1'] },
        ],
      },
    ],
  })
  assert.throws(() => transition(p, 'm1-1', 'start', { now: NOW }), (e) => e.code === 'CYCLE')
  // force 可越过环
  const forced = transition(p, 'm1-1', 'start', { now: NOW, force: true })
  assert.equal(stepOf(forced, 'm1-1').status, 'active')
  // drop 是合法出口
  const dropped = transition(p, 'm1-2', 'drop', { now: NOW, reason: '打破循环' })
  assert.equal(stepOf(dropped, 'm1-2').status, 'cancelled')
  const d = derive(dropped)
  assert.equal(d.steps.find((s) => s.id === 'm1-1').effective, 'todo') // 环已破，m1-1 可开始
})

test('transition：drop 空白 reason 也拒绝；reopen 清空 finishedAt', () => {
  const p = basePlan()
  assert.throws(() => transition(p, 'm1-1', 'drop', { now: NOW, reason: '   ' }), (e) => e.code === 'REASON_REQUIRED')
  const f = transition(p, 'm1-1', 'finish', { now: NOW })
  assert.ok(stepOf(f, 'm1-1').finishedAt)
  const r = transition(f, 'm1-1', 'reopen', { now: NOW })
  assert.equal(stepOf(r, 'm1-1').finishedAt, null)
  assert.equal(derive(r).planStatus, 'running') // 仅靠 reopen 也能让计划进入 running
})

test('checkCompletion：零里程碑计划不通过', () => {
  const p = createPlan({ title: 'x', goal: 'y', kind: 'blank', now: NOW, milestones: [] })
  const c = checkCompletion(p)
  assert.equal(c.ok, false)
  assert.ok(c.reasons.some((r) => /没有任何里程碑/.test(r)))
})

test('checkCompletion：重复里程碑 id 阻止通过（与 validatePlan 一致）', () => {
  // 全部闭合的情况下重复里程碑 id 仍拒绝放行
  let p = basePlan()
  p = transition(p, 'm1-1', 'finish', { now: NOW })
  p = transition(p, 'm1-2', 'finish', { now: NOW })
  p = transition(p, 'm2-1', 'finish', { now: NOW })
  p = transition(p, 'm2-2', 'finish', { now: NOW })
  p.milestones[1].id = p.milestones[0].id
  const c = checkCompletion(p)
  assert.equal(c.ok, false)
  assert.ok(c.reasons.some((r) => /里程碑 id 重复/.test(r)))
})

test('validatePlan/checkCompletion：对缺字段与 null 条目健壮（不抛 TypeError）', () => {
  // 缺 steps 字段（机器层直接调用也不崩）
  const noSteps = { schema: 1, title: 'x', goal: 'y', kind: 'blank', milestones: [{ id: 'm1', title: 'M' }] }
  assert.deepEqual(validatePlan(noSteps), ['里程碑 m1 的 steps 必须是数组'])
  assert.equal(checkCompletion(noSteps).ok, false)
  // null 计划 / null 条目
  assert.deepEqual(validatePlan(null), ['计划数据不是对象'])
  assert.deepEqual(validatePlan({ schema: 1, milestones: [null] }), ['里程碑条目不是对象'])
  assert.deepEqual(validatePlan({ schema: 1, milestones: [{ id: 'm1', title: 'M', steps: [null] }] }), ['里程碑 m1 中存在非对象步骤'])
  // 缺 events：derive 正常
  const noEvents = basePlan()
  delete noEvents.events
  assert.doesNotThrow(() => derive(noEvents))
})

test('start 依赖已取消步骤可正常开始', () => {
  const p = basePlan()
  const d1 = transition(p, 'm1-1', 'drop', { now: NOW, reason: '改由外部完成' })
  // m1-2 依赖 m1-1（已取消）→ 不算 unmet，可 start
  const s = transition(d1, 'm1-2', 'start', { now: NOW })
  assert.equal(stepOf(s, 'm1-2').status, 'active')
})

test('percent 口径含已取消步骤（闭合数）', () => {
  let p = basePlan()
  p = transition(p, 'm2-2', 'drop', { now: NOW, reason: 'x' })
  p = transition(p, 'm1-1', 'finish', { now: NOW })
  p = transition(p, 'm1-2', 'finish', { now: NOW })
  p = transition(p, 'm2-1', 'finish', { now: NOW })
  assert.equal(derive(p).percent, 100) // 3 done + 1 cancelled = 4/4
  assert.equal(derive(p).planStatus, 'done')
})

test('reopen 后依赖环恢复，check 重新拦截', () => {
  const p = createPlan({
    title: 'x',
    goal: 'y',
    kind: 'blank',
    now: NOW,
    milestones: [
      {
        title: 'm',
        steps: [
          { title: 'a', depends: ['m1-2'] },
          { title: 'b', depends: ['m1-1'] },
        ],
      },
    ],
  })
  // 取消 m1-2 破环
  const dropped = transition(p, 'm1-2', 'drop', { now: NOW, reason: 'x' })
  assert.equal(derive(dropped).steps.find((s) => s.id === 'm1-1').effective, 'todo')
  // reopen 复活 → 环恢复
  const revived = transition(dropped, 'm1-2', 'reopen', { now: NOW })
  assert.equal(derive(revived).steps.find((s) => s.id === 'm1-1').effective, 'blocked')
  assert.equal(checkCompletion(revived).ok, false)
})

test('transition 不可变：原计划对象不被修改', () => {
  const p = basePlan()
  const before = JSON.stringify(p)
  transition(p, 'm1-1', 'start', { now: NOW })
  assert.equal(JSON.stringify(p), before)
})
