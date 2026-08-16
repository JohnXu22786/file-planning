// 存储层测试：保存/加载往返、原子写、指针、scoped 计划
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  trailRoot,
  resolvePlanDir,
  savePlan,
  loadPlan,
  hasPlan,
  readActive,
  writeActive,
  listScoped,
  appendLine,
  ensureSection,
  readText,
} from '../lib/store.js'
import { createPlan } from '../lib/machine.js'
import { TrailError } from '../lib/errors.js'

function tmpWs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const plan = () =>
  createPlan({
    title: 'T',
    goal: 'G',
    kind: 'blank',
    now: new Date('2026-08-15T08:00:00Z'),
    milestones: [{ title: 'M', steps: [{ title: 'S1' }] }],
  })

test('savePlan/loadPlan 往返一致；缺失文件抛 NO_PLAN', (t) => {
  const ws = tmpWs(t)
  const dir = resolvePlanDir(ws)
  savePlan(dir, plan())
  assert.ok(hasPlan(dir))
  const loaded = loadPlan(dir)
  assert.equal(loaded.title, 'T')
  assert.equal(loaded.milestones.length, 1)
  // 原子写不留临时文件
  const leftovers = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))
  assert.deepEqual(leftovers, [])
  // 缺失
  assert.throws(() => loadPlan(resolvePlanDir(ws, 'nope')), (e) => e.code === 'NO_PLAN')
})

test('resolvePlanDir：根计划与 scoped 计划路径不同；非法别名被拒绝', (t) => {
  const ws = tmpWs(t)
  assert.equal(resolvePlanDir(ws), path.join(ws, '.trail'))
  assert.equal(resolvePlanDir(ws, 'a'), path.join(ws, '.trail', 'plans', 'a'))
  // 路径穿越与分隔符
  assert.throws(() => resolvePlanDir(ws, '..'), (e) => e.code === 'INVALID_ARG')
  assert.throws(() => resolvePlanDir(ws, 'a/b'), (e) => e.code === 'INVALID_ARG')
  assert.throws(() => resolvePlanDir(ws, 'a\\b'), (e) => e.code === 'INVALID_ARG')
  assert.throws(() => resolvePlanDir(ws, '..\\evil'), (e) => e.code === 'INVALID_ARG')
})

test('readActive/writeActive 指针读写与清除', (t) => {
  const ws = tmpWs(t)
  assert.equal(readActive(ws), null)
  writeActive(ws, 'alpha')
  assert.equal(readActive(ws), 'alpha')
  writeActive(ws, null)
  assert.equal(readActive(ws), null)
})

test('listScoped：仅列出含 map.json 的计划目录', (t) => {
  const ws = tmpWs(t)
  savePlan(resolvePlanDir(ws, 'alpha'), plan())
  savePlan(resolvePlanDir(ws, 'beta'), plan())
  fs.mkdirSync(path.join(ws, '.trail', 'plans', 'ghost'), { recursive: true })
  const names = listScoped(ws)
  assert.deepEqual(names.sort(), ['alpha', 'beta'])
})

test('appendLine/ensureSection/readText', (t) => {
  const ws = tmpWs(t)
  const f = path.join(ws, '.trail', 'journal.md')
  appendLine(f, '- [2026-08-15 08:00] 第一行')
  appendLine(f, '- [2026-08-15 08:05] 第二行')
  const txt = readText(f)
  assert.equal(txt.split('\n').filter(Boolean).length, 2)
  // section 只插入一次
  ensureSection(f, '## 技术决策')
  ensureSection(f, '## 技术决策')
  assert.equal(readText(f).split('## 技术决策').length - 1, 1)
  // 缺失文件返回空串
  assert.equal(readText(path.join(ws, '.trail', 'nope.md')), '')
  assert.doesNotThrow(() => ensureSection(path.join(ws, '.trail', 'nope.md'), '## X'))
})

test('loadPlan 对损坏 JSON 抛出可识别错误', (t) => {
  const ws = tmpWs(t)
  const dir = resolvePlanDir(ws)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'map.json'), '{ not json', 'utf8')
  assert.throws(() => loadPlan(dir), (e) => e.code === 'CORRUPT_PLAN')
})
