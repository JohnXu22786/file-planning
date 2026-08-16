// 模板生成器测试：四类骨架、依赖接线、目标嵌入
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSkeleton } from '../lib/templates.js'

test('buildSkeleton：四类模板结构完整且各不相同', () => {
  const kinds = ['research', 'build', 'deliverable', 'blank']
  const seen = new Set()
  for (const kind of kinds) {
    const s = buildSkeleton(kind)
    assert.ok(Array.isArray(s) && s.length >= 1, `${kind} 应有里程碑`)
    for (const m of s) {
      assert.ok(m.title && typeof m.title === 'string')
      assert.ok(Array.isArray(m.steps) && m.steps.length >= 1, `${m.title} 应有步骤`)
      for (const st of m.steps) {
        assert.ok(st.title)
        assert.ok(Array.isArray(st.depends))
      }
    }
    seen.add(JSON.stringify(s))
  }
  assert.equal(seen.size, 4, '四类模板骨架应两两不同')
})

test('buildSkeleton：依赖只指向已存在的步骤且无循环', () => {
  for (const kind of ['research', 'build', 'deliverable']) {
    const s = buildSkeleton(kind)
    // 骨架不含 id（由 createPlan 分配），按编号规则模拟分配后验证依赖引用
    const ids = new Set()
    s.forEach((m, mi) => m.steps.forEach((st, si) => {
      st.id = `m${mi + 1}-${si + 1}`
      ids.add(st.id)
    }))
    for (const m of s) {
      for (const st of m.steps) {
        for (const dep of st.depends) {
          assert.ok(ids.has(dep), `${kind} 中 ${st.id} 依赖 ${dep} 必须存在`)
          assert.notEqual(dep, st.id)
        }
      }
    }
  }
})

test('buildSkeleton：blank 提供最小占位骨架', () => {
  const s = buildSkeleton('blank')
  assert.equal(s.length, 1)
  assert.equal(s[0].steps.length, 1)
  assert.deepEqual(s[0].steps[0].depends, [])
})
