// 操作层端到端测试：生命周期、文件产物、多计划、复盘与归档
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  opInit,
  opStatus,
  opStep,
  opAmend,
  opNote,
  opJournal,
  opCheck,
  opDebrief,
  opPlans,
  opSwitch,
  opRender,
} from '../lib/ops.js'
import { PLAN_FILE, PLAN_VIEW, NOTES_FILE, JOURNAL_FILE, DEBRIEF_FILE } from '../lib/constants.js'
import { readActive } from '../lib/store.js'
import { TrailError } from '../lib/errors.js'

const NOW = new Date('2026-08-15T08:00:00.000Z')

function tmpWs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-ops-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function trailFiles(ws) {
  return path.join(ws, '.trail')
}

test('完整生命周期：init → start → finish → check → debrief → close', (t) => {
  const ws = tmpWs(t)
  const r = opInit({ workspace: ws, goal: '做一个演示', title: '演示', kind: 'build', now: NOW })
  const dir = trailFiles(ws)
  assert.ok(fs.existsSync(path.join(dir, PLAN_FILE)))
  assert.ok(fs.existsSync(path.join(dir, PLAN_VIEW)))
  assert.match(fs.readFileSync(path.join(dir, PLAN_VIEW), 'utf8'), /# 演示/)

  // 初始 check 失败
  assert.equal(opCheck({ workspace: ws }).ok, false)
  // 状态 json 输出
  const st = opStatus({ workspace: ws, json: true })
  assert.equal(st.exists, true)
  assert.equal(st.planStatus, 'draft')

  // 依赖门控在 ops 层生效
  const firstStep = r.milestones[0].steps[0].id
  const gated = r.milestones[0].steps[1].id
  assert.throws(() => opStep({ workspace: ws, stepId: gated, action: 'start', now: NOW }), (e) => e.code === 'DEP_UNMET')

  // 执行所有步骤（找到全部步骤 id）
  const allIds = []
  for (const m of r.milestones) for (const s of m.steps) allIds.push(s.id)
  for (const id of allIds) {
    opStep({ workspace: ws, stepId: id, action: 'start', now: NOW })
    opStep({ workspace: ws, stepId: id, action: 'finish', now: NOW })
  }
  const ck = opCheck({ workspace: ws })
  assert.equal(ck.ok, true)
  assert.equal(opStatus({ workspace: ws }).planStatus, 'done')

  // 复盘 + 归档
  const db = opDebrief({ workspace: ws, close: true, now: NOW })
  assert.equal(db.closed, true)
  assert.ok(fs.existsSync(path.join(dir, DEBRIEF_FILE)))
  assert.match(fs.readFileSync(path.join(dir, DEBRIEF_FILE), 'utf8'), /复盘纪要/)
  assert.equal(opStatus({ workspace: ws }).planStatus, 'archived')

  // 归档后不可再操作步骤
  assert.throws(() => opStep({ workspace: ws, stepId: allIds[0], action: 'reopen', now: NOW }), (e) => e.code === 'PLAN_CLOSED')
})

test('plan 文件被改动后 events 照常累积且 check 仍可用', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  opStep({ workspace: ws, stepId: 'm1-1', action: 'start', now: NOW })
  opStep({ workspace: ws, stepId: 'm1-1', action: 'finish', now: NOW })
  const plan = JSON.parse(fs.readFileSync(path.join(trailFiles(ws), PLAN_FILE), 'utf8'))
  assert.equal(plan.events.length, 3) // created + started + finished
  assert.ok(plan.events.every((e) => e.ts))
})

test('opNote/opJournal：写入文件并记录事件；section 头部唯一', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  opNote({ workspace: ws, text: '发现 A 库更合适', section: '技术决策', now: NOW })
  opNote({ workspace: ws, text: 'A 库 3.x 有坑', section: '技术决策', now: NOW })
  opJournal({ workspace: ws, text: '今天完成了骨架', now: NOW })
  const notes = fs.readFileSync(path.join(trailFiles(ws), NOTES_FILE), 'utf8')
  assert.equal(notes.split('## 技术决策').length - 1, 1)
  assert.match(notes, /发现 A 库更合适/)
  const journal = fs.readFileSync(path.join(trailFiles(ws), JOURNAL_FILE), 'utf8')
  assert.match(journal, /今天完成了骨架/)
  const plan = JSON.parse(fs.readFileSync(path.join(trailFiles(ws), PLAN_FILE), 'utf8'))
  assert.ok(plan.events.some((e) => e.type === 'noted'))
  assert.ok(plan.events.some((e) => e.type === 'journaled'))
})

test('opAmend：中途增删步骤并反映到视图', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  opAmend({ workspace: ws, action: 'add-step', milestoneId: 'm1', title: '新步骤', depends: [], now: NOW })
  const view = fs.readFileSync(path.join(trailFiles(ws), PLAN_VIEW), 'utf8')
  assert.match(view, /m1-2 新步骤/)
  assert.equal(opCheck({ workspace: ws }).ok, false) // 新步骤未完成 → 门未开
  opAmend({ workspace: ws, action: 'remove-step', stepId: 'm1-2', now: NOW })
  const view2 = fs.readFileSync(path.join(trailFiles(ws), PLAN_VIEW), 'utf8')
  assert.doesNotMatch(view2, /m1-2 新步骤/)
  // 非法 amend 动作
  assert.throws(() => opAmend({ workspace: ws, action: 'explode', now: NOW }), (e) => e.code === 'INVALID_ARG')
})

test('多计划：scoped init、switch、plans 列表、指针解析', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: '主任务', title: '主', kind: 'blank', now: NOW })
  opInit({ workspace: ws, goal: '子任务', title: '子', kind: 'blank', name: 'sub', now: NOW })
  // 最近初始化的 scoped 成为活动计划
  const plans = opPlans({ workspace: ws })
  assert.equal(plans.root.exists, true)
  assert.equal(plans.scoped.length, 1)
  assert.equal(plans.scoped[0].name, 'sub')
  // 指针解析：opStatus 不带 name 时指向 sub
  const st = opStatus({ workspace: ws })
  assert.equal(st.title, '子')
  // 切换回根计划
  opSwitch({ workspace: ws, name: null })
  assert.equal(opStatus({ workspace: ws }).title, '主')
  // 切换不存在的计划 → 报错
  assert.throws(() => opSwitch({ workspace: ws, name: 'ghost' }), (e) => e.code === 'NO_PLAN')
})

test('opInit 重复初始化报 EXISTS；goal 必填', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  assert.throws(() => opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW }), (e) => e.code === 'EXISTS')
  const ws2 = tmpWs(t)
  assert.throws(() => opInit({ workspace: ws2, goal: '', title: 't', kind: 'blank', now: NOW }), (e) => e.code === 'INVALID_ARG')
})

test('opInit：非法别名被拒；根计划新建后清理失效的活动指针', (t) => {
  const ws = tmpWs(t)
  assert.throws(() => opInit({ workspace: ws, goal: 'g', name: '../evil', kind: 'blank', now: NOW }), (e) => e.code === 'INVALID_ARG')
  // 先建 scoped 再删掉其目录，留下指向不存在的指针，然后建根计划 → 指针应被清理
  opInit({ workspace: ws, goal: '子', name: 'ghost', kind: 'blank', now: NOW })
  fs.rmSync(path.join(ws, '.trail', 'plans', 'ghost'), { recursive: true, force: true })
  opInit({ workspace: ws, goal: '根', title: '根', kind: 'blank', now: NOW })
  assert.equal(opStatus({ workspace: ws }).title, '根')
})

test('opStatus/opStep：.active 指针失效（指向已删计划/内容非法）时回退根计划并清理指针', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: '根', title: '根', kind: 'blank', now: NOW })
  opInit({ workspace: ws, goal: '子', title: '子', kind: 'blank', name: 'sub', now: NOW })
  // 删除 scoped 计划目录，留下失效指针
  fs.rmSync(path.join(ws, '.trail', 'plans', 'sub'), { recursive: true, force: true })
  // 指针失效时查询回退根计划，而不是报“还没有计划”
  const st = opStatus({ workspace: ws })
  assert.equal(st.title, '根')
  // 步骤操作同样可用
  assert.doesNotThrow(() => opStep({ workspace: ws, stepId: 'm1-1', action: 'start', now: NOW }))
  // 指针已被清理
  assert.equal(readActive(ws), null)
  // 指针内容非法（含路径分隔符）也不崩溃，同样回退根计划
  fs.writeFileSync(path.join(ws, '.trail', '.active'), 'a/b\n', 'utf8')
  const st2 = opStatus({ workspace: ws })
  assert.equal(st2.title, '根')
  assert.equal(readActive(ws), null)
})

test('opStatus/opStep：结构损坏的 map.json（合法 JSON 缺字段）报 CORRUPT_PLAN 而非崩溃', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  const planPath = path.join(trailFiles(ws), PLAN_FILE)
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'))
  delete plan.milestones[0].steps
  fs.writeFileSync(planPath, JSON.stringify(plan), 'utf8')
  assert.throws(() => opStatus({ workspace: ws }), (e) => e.code === 'CORRUPT_PLAN')
  assert.throws(() => opStep({ workspace: ws, stepId: 'm1-1', action: 'start', now: NOW }), (e) => e.code === 'CORRUPT_PLAN')
  assert.throws(() => opCheck({ workspace: ws }), (e) => e.code === 'CORRUPT_PLAN')
  // 缺 events 字段：归一化为空数组，不应崩溃
  const plan2 = JSON.parse(fs.readFileSync(planPath, 'utf8'))
  plan2.milestones[0].steps = [{ id: 'm1-1', title: '首个步骤', status: 'todo', depends: [], startedAt: null, finishedAt: null, dropReason: null }]
  delete plan2.events
  fs.writeFileSync(planPath, JSON.stringify(plan2), 'utf8')
  assert.doesNotThrow(() => opStatus({ workspace: ws, history: true }))
  assert.doesNotThrow(() => opJournal({ workspace: ws, text: '缺 events 时仍可记录', now: NOW }))
  assert.doesNotThrow(() => opDebrief({ workspace: ws, now: NOW }))
})

test('opRender：手工编辑 map.json 后重新渲染视图', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  const planPath = path.join(trailFiles(ws), PLAN_FILE)
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'))
  plan.title = '手工改标题'
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8')
  opRender({ workspace: ws })
  assert.match(fs.readFileSync(path.join(trailFiles(ws), PLAN_VIEW), 'utf8'), /# 手工改标题/)
})

test('opDebrief 中途复盘：不归档也可生成', (t) => {
  const ws = tmpWs(t)
  opInit({ workspace: ws, goal: 'g', title: 't', kind: 'blank', now: NOW })
  opStep({ workspace: ws, stepId: 'm1-1', action: 'start', now: NOW })
  const db = opDebrief({ workspace: ws, close: false, now: NOW })
  assert.equal(db.closed, false)
  assert.ok(fs.existsSync(path.join(trailFiles(ws), DEBRIEF_FILE)))
  // 未完成时 close 被拒绝
  assert.throws(() => opDebrief({ workspace: ws, close: true, now: NOW }), (e) => e.code === 'NOT_COMPLETE')
  // force 放行
  const db2 = opDebrief({ workspace: ws, close: true, force: true, now: NOW })
  assert.equal(db2.closed, true)
})
