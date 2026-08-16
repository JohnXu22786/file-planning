// dsh adapter 冒烟验证：加载插件 → 注册工具 → 用 stub ctx 真实执行全生命周期。
// 运行方式（临时目录）：
//   npm init -y && npm pkg set type=module
//   npm i @deepseek-ai/dsh-tools @deepseek-ai/cordis
//   把本脚本复制到临时目录根，并把 ../lib 与 ../adapter 两个目录也复制到根
//   node adapter-smoke.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { name, inject, apply } = await import(pathToFileURL(path.join(here, 'adapter', 'index.js')))

const registered = []
const emitted = []
const ctx = {
  tools: { register: (def) => { registered.push(def) } },
  emit: (ev, data) => emitted.push([ev, data]),
}

apply(ctx)
console.log('plugin name:', name, '| inject:', JSON.stringify(inject))
console.log('registered tools:', registered.map((t) => t.name).join(', '))
if (registered.length !== 10) throw new Error(`工具数量异常：${registered.length}`)

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'trailmap-adapter-ws-'))
const D = { dir: ws }

const byName = (n) => registered.find((t) => t.name === n)

// 1. init
const init = await byName('trailmap_init').execute({ goal: '适配器冒烟目标', kind: 'build', ...D })
console.log('init ok:', init.ok, '| milestones:', init.milestones?.length, '| steps:', init.steps)
if (!init.ok) throw new Error('init 失败')

// 2. status（草稿）
const st1 = await byName('trailmap_status').execute({ ...D })
console.log('status(init):', st1.planStatus, st1.counts.total, 'steps')
if (st1.planStatus !== 'draft') throw new Error('init 后应处于 draft')

// 3. 依赖门控：第二个步骤 start 应被拒
const step2 = init.milestones[0].steps[1].id
const gate = await byName('trailmap_step').execute({ stepId: step2, action: 'start', ...D })
console.log('dep gate:', gate.ok, gate.code)
if (gate.ok || gate.code !== 'DEP_UNMET') throw new Error('依赖门控未生效')

// 4. 依次推进全部步骤
const allIds = init.milestones.flatMap((m) => m.steps.map((s) => s.id))
for (const id of allIds) {
  const a = await byName('trailmap_step').execute({ stepId: id, action: 'start', ...D })
  const b = await byName('trailmap_step').execute({ stepId: id, action: 'finish', ...D })
  if (!a.ok || !b.ok) throw new Error(`步骤 ${id} 推进失败`)
}
console.log('all steps done')

// 5. 错误路径（归档前）：不存在步骤（业务包装）/ 非法枚举（框架拦截）/ drop 无原因（业务包装）
const e1 = await byName('trailmap_step').execute({ stepId: 'm9-9', action: 'start', ...D })
let e2code = 'NO_THROW'
try {
  await byName('trailmap_step').execute({ stepId: 'm1-1', action: 'boom', ...D })
} catch (err) {
  e2code = err?.code ?? err?.constructor?.name
}
const e3 = await byName('trailmap_step').execute({ stepId: 'm1-1', action: 'drop', ...D })
console.log('error paths:', e1.code, e2code, e3.code)
if (e1.code !== 'INVALID_STEP' || e2code !== 'INVALID_ARGS' || e3.code !== 'REASON_REQUIRED') throw new Error('错误路径异常')

// 6. check + note + journal + debrief(close)
const ck = await byName('trailmap_check').execute({ ...D })
console.log('check:', ck.ok)
if (!ck.ok) throw new Error('check 应通过')
await byName('trailmap_note').execute({ text: '冒烟笔记', section: '验证', ...D })
await byName('trailmap_journal').execute({ text: '冒烟日志', ...D })
const db = await byName('trailmap_debrief').execute({ close: true, ...D })
console.log('debrief closed:', db.closed)
if (!db.closed) throw new Error('debrief close 失败')

// 7. 归档后步骤操作应被拒（PLAN_CLOSED）
const blocked = await byName('trailmap_step').execute({ stepId: allIds[0], action: 'reopen', ...D })
console.log('post-close reopen:', blocked.ok, blocked.code)
if (blocked.ok || blocked.code !== 'PLAN_CLOSED') throw new Error('归档锁定未生效')

// 8. plans / switch（scoped 计划）
await byName('trailmap_init').execute({ goal: '平行子任务', name: 'side', kind: 'blank', ...D })
const plans = await byName('trailmap_plans').execute({ ...D })
console.log('plans:', JSON.stringify({ root: plans.root, active: plans.active, scoped: plans.scoped.map((s) => s.name) }))
if (plans.active !== 'side') throw new Error('scoped init 后应激活 side')
await byName('trailmap_switch').execute({ name: '', ...D })
const st2 = await byName('trailmap_status').execute({ ...D })
console.log('after switch root, title:', st2.title)
if (st2.title !== '适配器冒烟目标') throw new Error('switch 回根计划失败')

// 9. emit 事件已记录
console.log('emitted events:', emitted.length)
if (emitted.length === 0) throw new Error('未发出 trailmap/updated 事件')

// 10. 文件产物
for (const f of ['map.json', 'map.md', 'fieldnotes.md', 'journal.md', 'debrief.md']) {
  if (!fs.existsSync(path.join(ws, '.trail', f))) throw new Error(`缺少产物 ${f}`)
}
console.log('all artifact files present')

fs.rmSync(ws, { recursive: true, force: true })
console.log('\nADAPTER SMOKE TEST PASSED')
