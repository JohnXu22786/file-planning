// CLI 层：参数解析与命令分发。输出人读文本；--json 输出机器可读结果（供 harness 调用）。
import { TrailError } from './errors.js'
import * as ops from './ops.js'
import { KIND_DESCRIPTIONS } from './templates.js'
import { statusText, STATE_LABEL, fmtTs } from './render.js'
import { TRAIL_DIR_NAME, PLAN_FILE, PLAN_VIEW, NOTES_FILE, JOURNAL_FILE, DEBRIEF_FILE } from './constants.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const VERSION = JSON.parse(
  readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'),
).version

const USAGE = `trail v${VERSION} — 磁盘持久化的执行规划（轨迹地图）

用法：
  trail init <目标> [--kind research|build|deliverable|blank] [--title 标题] [--name 别名]
  trail status [--history] [--json]
  trail start <步骤ID> [--force]
  trail finish <步骤ID>
  trail drop <步骤ID> --reason 原因
  trail reopen <步骤ID>
  trail amend add-step <里程碑ID> --title 标题 [--dep a,b]
  trail amend remove-step <步骤ID>
  trail amend add-milestone --title 标题 [--purpose 目的]
  trail amend retitle-step <步骤ID> --title 新标题
  trail amend retitle-milestone <里程碑ID> --title 新标题
  trail note <文本> [--section 小节]
  trail journal <文本>
  trail check [--json]
  trail debrief [--close] [--force]
  trail close [--force]
  trail render
  trail plans [--json]
  trail switch <别名> | root
  trail version | help

通用参数：
  --dir <工作区>   工作区目录（默认：TRAILMAP_DIR 环境变量或当前目录）
  --name <别名>    操作 scoped 计划（.trail/plans/<别名>）；不带则按 .active 指针解析
  --json           以 JSON 输出查询结果

步骤 ID 形如 m1-1（里程碑-序号）；里程碑 ID 形如 m1。
状态标记：${'[ ]'}待办 [>]进行中 [x]完成 [-]已取消 [~]受阻
模板种类：${Object.entries(KIND_DESCRIPTIONS).map(([k, v]) => `${k}（${v}）`).join('\n           ')}
工作区文件：${TRAIL_DIR_NAME}/${PLAN_FILE}（事实源） ${PLAN_VIEW}（视图） ${NOTES_FILE}（笔记） ${JOURNAL_FILE}（日志） ${DEBRIEF_FILE}（复盘）`

// ---------- 参数解析 ----------

const VALUE_FLAGS = new Set(['--dir', '--name', '--kind', '--title', '--reason', '--section', '--dep', '--milestone', '--step', '--purpose'])
const BOOL_FLAGS = new Set(['--force', '--history', '--json', '--close', '--help', '--version'])

function parseArgs(argv) {
  const flags = {}
  const positionals = []
  let i = 0
  while (i < argv.length) {
    const a = argv[i]
    if (VALUE_FLAGS.has(a)) {
      const v = argv[i + 1]
      if (v === undefined) throw new TrailError('INVALID_ARG', `${a} 缺少参数值`)
      flags[a.slice(2)] = a === '--dep' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v
      i += 2
    } else if (BOOL_FLAGS.has(a)) {
      flags[a.slice(2)] = true
      i += 1
    } else if (a.startsWith('--')) {
      throw new TrailError('INVALID_ARG', `未知参数：${a}`)
    } else {
      positionals.push(a)
      i += 1
    }
  }
  return { flags, positionals }
}

const workspaceOf = (flags) => flags.dir || process.env.TRAILMAP_DIR || process.cwd()
const nameOf = (flags) => flags.name ?? undefined

// ---------- 命令实现 ----------

function cmdInit({ flags, positionals }) {
  const goal = positionals[1] ?? ''
  const r = ops.opInit({
    workspace: workspaceOf(flags),
    name: nameOf(flags),
    goal,
    title: flags.title ?? null,
    kind: flags.kind ?? 'build',
  })
  return `${r.hint}\n里程碑 ${r.milestones.length} 个 · 步骤 ${r.steps} 个 · 模板 ${r.kind}\n先看状态：trail status${flags.name ? ` --name ${flags.name}` : ''}`
}

function cmdStatus({ flags }) {
  const r = ops.opStatus({ workspace: workspaceOf(flags), name: nameOf(flags), history: !!flags.history, json: !!flags.json })
  if (flags.json) return JSON.stringify(r, null, 2)
  if (!r.exists) return r.hint
  const d = {
    steps: r.steps,
    milestones: r.milestones,
    counts: r.counts,
    percent: r.percent,
    planStatus: r.planStatus,
    cycles: r.cycles,
  }
  return statusText({ title: r.title, goal: r.goal, updatedAt: r.updatedAt, events: r.events }, d, { history: !!flags.history, issues: r.issues })
}

function cmdStep({ flags, positionals, action }) {
  const stepId = positionals[1]
  if (!stepId) throw new TrailError('INVALID_ARG', `${action} 需要步骤 ID（如 m1-1）`)
  const r = ops.opStep({
    workspace: workspaceOf(flags),
    name: nameOf(flags),
    stepId,
    action,
    reason: flags.reason ?? null,
    force: !!flags.force,
  })
  return `步骤 ${r.stepId}：${r.from ?? '-'} → ${r.to}（计划状态：${STATE_LABEL[r.planStatus]}）`
}

function cmdAmend({ flags, positionals }) {
  const action = positionals[1]
  const pos = positionals[2] ?? null
  // 位置参数按动作归属：add-step/retitle-milestone 是里程碑 ID；remove-step/retitle-step 是步骤 ID
  const argId =
    action === 'remove-step' || action === 'retitle-step'
      ? flags.step ?? pos
      : flags.milestone ?? pos
  const r = ops.opAmend({
    workspace: workspaceOf(flags),
    name: nameOf(flags),
    action,
    milestoneId: action === 'remove-step' || action === 'retitle-step' ? null : argId,
    stepId: action === 'remove-step' || action === 'retitle-step' ? argId : flags.step ?? null,
    title: flags.title ?? null,
    depends: flags.dep ?? null,
    purpose: flags.purpose ?? null,
  })
  return `已修正计划（${r.action}）`
}

function cmdRecord({ flags, positionals, which }) {
  const text = positionals[1]
  if (which === 'note') {
    const r = ops.opNote({ workspace: workspaceOf(flags), name: nameOf(flags), text, section: flags.section ?? null })
    return `已记入笔记：${r.file}`
  }
  const r = ops.opJournal({ workspace: workspaceOf(flags), name: nameOf(flags), text })
  return `已记入日志：${r.file}`
}

function cmdCheck({ flags }) {
  let r
  try {
    r = ops.opCheck({ workspace: workspaceOf(flags), name: nameOf(flags) })
  } catch (err) {
    if (flags.json) {
      return JSON.stringify(
        { ok: false, code: err instanceof TrailError ? err.code : 'INTERNAL', message: err.message },
        null,
        2,
      )
    }
    throw err
  }
  if (flags.json) return JSON.stringify(r, null, 2)
  const c = r.counts
  const head = `完成判定：${r.ok ? '通过 ✓ 全部步骤已闭合，可以收尾' : '未通过 ✗'}（计划状态：${STATE_LABEL[r.planStatus]} · 步骤 ${c.done + c.cancelled}/${c.total}）`
  if (r.ok) return head
  return { text: `${head}\n原因：\n${r.reasons.map((x) => `  - ${x}`).join('\n')}`, exit: 1 }
}

function cmdDebrief({ flags, positionals }) {
  const r = ops.opDebrief({
    workspace: workspaceOf(flags),
    name: nameOf(flags),
    close: !!flags.close || positionals[0] === 'close',
    force: !!flags.force,
  })
  return `复盘纪要已生成：${r.file}${r.closed ? '\n计划已归档（trail status 可复查）' : ''}`
}

function cmdPlans({ flags }) {
  const r = ops.opPlans({ workspace: workspaceOf(flags) })
  if (flags.json) return JSON.stringify(r, null, 2)
  const lines = []
  lines.push(`根计划：${r.root.exists ? '存在' : '不存在'}${r.root.exists && !r.active ? '（当前激活）' : ''}`)
  if (r.scoped.length === 0) {
    lines.push('scoped 计划：无')
  } else {
    lines.push('scoped 计划：')
    for (const s of r.scoped) {
      lines.push(`  ${s.name}${s.name === r.active ? ' ← 激活' : ''} · ${s.title} · ${STATE_LABEL[s.planStatus]} · 更新于 ${fmtTs(s.updatedAt)}`)
    }
  }
  return lines.join('\n')
}

function cmdSwitch({ flags, positionals }) {
  const name = positionals[1]
  if (!name) throw new TrailError('INVALID_ARG', 'switch 需要计划别名，或 root 回到根计划')
  const r = ops.opSwitch({ workspace: workspaceOf(flags), name: name === 'root' ? null : name })
  return r.active ? `已切换到 scoped 计划：${r.active}` : '已回到根计划'
}

const COMMANDS = {
  init: cmdInit,
  status: cmdStatus,
  start: (a) => cmdStep({ ...a, action: 'start' }),
  finish: (a) => cmdStep({ ...a, action: 'finish' }),
  drop: (a) => cmdStep({ ...a, action: 'drop' }),
  reopen: (a) => cmdStep({ ...a, action: 'reopen' }),
  amend: cmdAmend,
  note: (a) => cmdRecord({ ...a, which: 'note' }),
  journal: (a) => cmdRecord({ ...a, which: 'journal' }),
  check: cmdCheck,
  debrief: cmdDebrief,
  close: cmdDebrief,
  render: ({ flags }) => {
    const r = ops.opRender({ workspace: workspaceOf(flags), name: nameOf(flags) })
    return `视图已重新渲染：${r.planDir}`
  },
  plans: cmdPlans,
  switch: cmdSwitch,
  version: () => `trail v${VERSION}`,
  help: () => USAGE,
}

/** CLI 入口：返回进程退出码。 */
export function main(argv, io = { out: (s) => console.log(s), err: (s) => console.error(s) }) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (err) {
    io.err(`[trail] ${err.message}`)
    io.err('提示：trail help 查看用法')
    return 2
  }
  if (parsed.flags.help) {
    io.out(USAGE)
    return 0
  }
  if (parsed.flags.version) {
    io.out(`trail v${VERSION}`)
    return 0
  }
  const cmd = parsed.positionals[0]
  const fn = COMMANDS[cmd]
  if (!fn) {
    io.err(`[trail] 未知命令：${cmd ?? '(空)'}`)
    io.err(USAGE)
    return 2
  }
  try {
    const out = fn({ flags: parsed.flags, positionals: parsed.positionals })
    if (typeof out === 'object' && out !== null && 'text' in out && 'exit' in out) {
      io.out(out.text)
      return out.exit
    }
    io.out(out)
    return 0
  } catch (err) {
    if (err instanceof TrailError) {
      io.err(`[trail] ${err.message}（${err.code}）`)
    } else {
      io.err(`[trail] 意外错误：${err.stack ?? err}`)
    }
    return 1
  }
}
