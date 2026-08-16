// CLI 冒烟测试：退出码、位置参数、JSON 输出（用内存 io mock）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { main } from '../lib/cli.js'

function tmpWs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trail-cli-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run(argv) {
  const out = []
  const err = []
  const code = main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('init 成功退出 0；重复 init 退出 1', (t) => {
  const ws = tmpWs(t)
  const r1 = run(['init', '做一个演示', '--kind', 'blank', '--dir', ws])
  assert.equal(r1.code, 0)
  assert.match(r1.out, /计划已创建/)
  const r2 = run(['init', '再做一个', '--dir', ws])
  assert.equal(r2.code, 1)
  assert.match(r2.err, /EXISTS/)
})

test('未知命令退出 2；缺失参数值退出 2', () => {
  assert.equal(run(['frobnicate']).code, 2)
  assert.equal(run(['status', '--dir']).code, 2)
})

test('amend 位置参数两种形态都可用（位置参数与 --step）', (t) => {
  const ws = tmpWs(t)
  run(['init', 'g', '--kind', 'blank', '--dir', ws])
  // 位置参数形态：add-step <里程碑ID> / remove-step <步骤ID>
  const r1 = run(['amend', 'add-step', 'm1', '--title', '新步骤', '--dir', ws])
  assert.equal(r1.code, 0, r1.err)
  assert.match(r1.out, /已修正计划/)
  const r2 = run(['amend', 'remove-step', 'm1-2', '--dir', ws])
  assert.equal(r2.code, 0, r2.err)
  // --step 标志形态
  const r3 = run(['amend', 'add-step', 'm1', '--title', '再一个', '--dir', ws])
  assert.equal(r3.code, 0, r3.err)
  const r4 = run(['amend', 'remove-step', '--step', 'm1-2', '--dir', ws])
  assert.equal(r4.code, 0, r4.err)
})

test('check 未通过退出 1，通过退出 0', (t) => {
  const ws = tmpWs(t)
  run(['init', 'g', '--kind', 'blank', '--dir', ws])
  const bad = run(['check', '--dir', ws])
  assert.equal(bad.code, 1)
  assert.match(bad.out, /未通过/)
  run(['start', 'm1-1', '--dir', ws])
  run(['finish', 'm1-1', '--dir', ws])
  const good = run(['check', '--dir', ws])
  assert.equal(good.code, 0)
  assert.match(good.out, /通过/)
})

test('status --json 输出合法 JSON；status 无计划时退出 0 并给提示', (t) => {
  const ws = tmpWs(t)
  const none = run(['status', '--dir', ws])
  assert.equal(none.code, 0)
  assert.match(none.out, /还没有计划/)
  run(['init', 'g', '--kind', 'blank', '--dir', ws])
  const r = run(['status', '--json', '--dir', ws])
  assert.equal(r.code, 0)
  const data = JSON.parse(r.out)
  assert.equal(data.exists, true)
  assert.equal(data.planStatus, 'draft')
})

test('--json 的 check 输出可被脚本消费', (t) => {
  const ws = tmpWs(t)
  run(['init', 'g', '--kind', 'blank', '--dir', ws])
  const r = run(['check', '--json', '--dir', ws])
  assert.equal(r.code, 0) // JSON 模式不设失败退出码，ok 字段承载结果
  const data = JSON.parse(r.out)
  assert.equal(data.ok, false)
})

test('check --json 在无计划时输出结构化错误而非裸报错', (t) => {
  const ws = tmpWs(t)
  const r = run(['check', '--json', '--dir', ws])
  assert.equal(r.code, 0)
  const data = JSON.parse(r.out)
  assert.equal(data.ok, false)
  assert.equal(data.code, 'NO_PLAN')
})

test('drop 缺 reason 退出 1 且报 REASON_REQUIRED', (t) => {
  const ws = tmpWs(t)
  run(['init', 'g', '--kind', 'blank', '--dir', ws])
  const r = run(['drop', 'm1-1', '--dir', ws])
  assert.equal(r.code, 1)
  assert.match(r.err, /REASON_REQUIRED/)
})
