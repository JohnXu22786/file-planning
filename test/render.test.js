// 渲染测试：map.md 视图、状态文本、复盘纪要
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPlan, transition, derive } from '../lib/machine.js'
import { renderView, statusText, renderDebrief, extractReview, fmtTs } from '../lib/render.js'
import { DB_REVIEW_BEGIN, DB_REVIEW_END } from '../lib/constants.js'

const NOW = new Date('2026-08-15T08:00:00.000Z')

function plan() {
  return createPlan({
    title: '发布新版本',
    goal: '完成 v2 发布',
    kind: 'build',
    now: NOW,
    milestones: [
      {
        title: '准备',
        steps: [{ title: '收集资料' }, { title: '整理清单', depends: ['m1-1'] }],
      },
    ],
  })
}

test('renderView：目标、状态行、勾选标记、下一步、依赖说明', () => {
  let p = plan()
  p = transition(p, 'm1-1', 'start', { now: NOW })
  const md = renderView(p, derive(p))
  assert.match(md, /# 发布新版本/)
  assert.match(md, /目标：完成 v2 发布/)
  assert.match(md, /\[>\] m1-1 收集资料/)
  assert.match(md, /\[~\] m1-2 整理清单/)
  assert.match(md, /依赖未满足：m1-1/)
  assert.match(md, /## 下一步/)
  // 下一步 = 进行中的 m1-1
  assert.match(md, /下一步[\s\S]*?\[>\] m1-1/)
  // 完成一个步骤后渲染 [x] 且下一步推进
  p = transition(p, 'm1-1', 'finish', { now: NOW })
  const md2 = renderView(p, derive(p))
  assert.match(md2, /\[x\] m1-1 收集资料/)
  assert.match(md2, /下一步[\s\S]*?\[ \] m1-2/)
})

test('renderView：全部闭合时显示完成态', () => {
  let p = plan()
  p = transition(p, 'm1-1', 'finish', { now: NOW })
  p = transition(p, 'm1-2', 'finish', { now: NOW })
  const md = renderView(p, derive(p))
  assert.match(md, /已完成/)
})

test('statusText：包含计数、进度与下一步；--history 追加事件列表', () => {
  let p = plan()
  p = transition(p, 'm1-1', 'start', { now: NOW })
  const d = derive(p)
  const t = statusText(p, d, { history: false })
  assert.match(t, /发布新版本/)
  assert.match(t, /步骤 0\/2/)
  assert.match(t, /0%/)
  assert.match(t, /m1-1/)
  const th = statusText(p, d, { history: true })
  assert.match(th, /started m1-1/)
})

test('renderDebrief：事实摘要含计数与时间线；回顾区跨再生保留', () => {
  let p = plan()
  p = transition(p, 'm1-1', 'finish', { now: NOW })
  p = transition(p, 'm1-2', 'finish', { now: NOW })
  const d = derive(p)
  // 第一次生成
  const first = renderDebrief(p, d, { review: '' })
  assert.match(first, /# 复盘纪要：发布新版本/)
  assert.match(first, /里程碑 1\/1/)
  assert.match(first, /步骤 2\/2/)
  assert.ok(first.includes(DB_REVIEW_BEGIN))
  // 人填写回顾后重新生成：回顾内容保留
  const review = '### 做得好\n- 节奏稳定\n### 遇到的问题\n- 资料不齐\n### 下次改进\n- 提前收集\n'
  const second = renderDebrief(p, d, { review })
  assert.match(second, /- 节奏稳定/)
  assert.match(second, /- 资料不齐/)
  assert.match(second, /- 提前收集/)
  assert.ok(second.indexOf('- 节奏稳定') > second.indexOf('## 回顾'), '回顾区应在事实摘要之后')
  // 事实数字仍准确
  assert.match(second, /步骤 2\/2/)
})

test('extractReview：从既有复盘文件中抽取回顾区', () => {
  const md = `# 复盘纪要：x\n## 事实摘要\n- a\n## 回顾\n${DB_REVIEW_BEGIN}\n### 做得好\n- 不错\n${DB_REVIEW_END}\n`
  assert.match(extractReview(md), /- 不错/)
  assert.equal(extractReview('没有标记的文件'), '')
})

test('renderDebrief：全取消计划按闭合口径展示', () => {
  let p = plan()
  p = transition(p, 'm1-1', 'drop', { now: NOW, reason: 'a' })
  p = transition(p, 'm1-2', 'drop', { now: NOW, reason: 'b' })
  const d = derive(p)
  const md = renderDebrief(p, d, { review: '' })
  assert.match(md, /步骤 2\/2 闭合/)
  assert.match(md, /完成 0 · 取消 2/)
})

test('fmtTs：ISO 转本地 YYYY-MM-DD HH:mm', () => {
  assert.match(fmtTs('2026-08-15T08:00:00.000Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
})
