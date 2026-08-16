// dsh 工具插件入口（Cordis plugin）。
// 加载方式：作为 bundle 安装后，由 cordis.patch.yml 的插件行挂载；
// Cordis 解析本模块的 name/inject/apply，注入 ctx.tools 并注册全部 trailmap_* 工具。
// 核心逻辑全部位于 ../lib（零依赖），本文件只做参数映射与结果包装。
import { defineTool } from '@deepseek-ai/dsh-tools'
import * as ops from '../lib/ops.js'
import { TrailError } from '../lib/errors.js'

export const name = 'trailmap'
export const inject = ['tools']

const WORKSPACE_HINT = '工作区目录（默认：TRAILMAP_DIR 环境变量，否则进程当前目录）'

function resolveWorkspace(args) {
  return args.dir || process.env.TRAILMAP_DIR || process.cwd()
}

/** 执行操作：成功返回结构化结果；业务错误/意外错误包装为 {ok:false,...}，不抛给管线。 */
async function run(ctx, toolName, op, args) {
  const workspace = resolveWorkspace(args)
  try {
    const result = await op({ workspace, ...args })
    const ok = result?.ok !== false && result?.exists !== false
    ctx.emit('trailmap/updated', { op: toolName, workspace, ok })
    return result
  } catch (err) {
    if (err instanceof TrailError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'INTERNAL', message: `意外错误：${err?.message ?? err}` }
  }
}

const optStr = (description) => ({ type: 'string', description })
const text = (_, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

export function apply(ctx) {
  const tools = [
    defineTool({
      name: 'trailmap_init',
      description: '在工作区创建一条新轨迹（计划）：按模板生成里程碑/步骤骨架并落盘。首次使用必调；每个工作区通常只建一次。',
      parameters: {
        goal: { type: 'string', required: true, description: '目标描述（一句话），将写入计划并作为缺省标题' },
        title: optStr('计划标题（缺省取目标前 60 字）'),
        kind: { type: 'string', enum: ['research', 'build', 'deliverable', 'blank'], description: '模板种类：调研/开发/文档/空白' },
        name: optStr('scoped 计划别名（写入 .trail/plans/<别名> 并激活；缺省为根计划）'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_init', ops.opInit, args)
      },
    }),
    defineTool({
      name: 'trailmap_status',
      description: '查看当前轨迹状态：里程碑/步骤计数、完成度、受阻与可行动步骤、警示。会话恢复或执行关键操作前调用，校准方向。',
      parameters: {
        history: { type: 'boolean', description: '附带最近事件历史' },
        name: optStr('scoped 计划别名（缺省按 .active 指针解析）'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_status', ops.opStatus, args)
      },
    }),
    defineTool({
      name: 'trailmap_step',
      description: '推进步骤状态机：start 开始 / finish 完成 / drop 取消（需原因）/ reopen 复活。start 受依赖门控，未满足时需先完成依赖或 force。',
      parameters: {
        stepId: { type: 'string', required: true, description: '步骤 ID，如 m1-2' },
        action: { type: 'string', enum: ['start', 'finish', 'drop', 'reopen'], required: true, description: '动作' },
        reason: optStr('drop 动作的原因（必填）'),
        force: { type: 'boolean', description: '无视依赖门控强制 start' },
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_step', ops.opStep, args)
      },
    }),
    defineTool({
      name: 'trailmap_amend',
      description: '中途修正计划结构：add-step 加步骤 / remove-step 删步骤 / add-milestone 加里程碑 / retitle-step、retitle-milestone 改名。',
      parameters: {
        action: {
          type: 'string',
          enum: ['add-step', 'remove-step', 'add-milestone', 'retitle-step', 'retitle-milestone'],
          required: true,
          description: '修正动作',
        },
        milestoneId: optStr('add-step/retitle-milestone 需要：里程碑 ID'),
        stepId: optStr('remove-step/retitle-step 需要：步骤 ID'),
        title: optStr('新标题（add-*/retitle-* 需要）'),
        depends: { type: 'array', items: { type: 'string' }, description: 'add-step 的依赖步骤 ID 列表' },
        purpose: optStr('add-milestone 的目的说明'),
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_amend', ops.opAmend, args)
      },
    }),
    defineTool({
      name: 'trailmap_note',
      description: '把发现/决策/资料写入考察笔记 fieldnotes.md（可归入小节），并记一条审计事件。',
      parameters: {
        text: { type: 'string', required: true, description: '笔记内容' },
        section: optStr('小节名（如 技术决策），同名小节只建一次'),
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_note', ops.opNote, args)
      },
    }),
    defineTool({
      name: 'trailmap_journal',
      description: '把本次会话的动作/结果记入行程日志 journal.md，并记一条审计事件。',
      parameters: {
        text: { type: 'string', required: true, description: '日志内容' },
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_journal', ops.opJournal, args)
      },
    }),
    defineTool({
      name: 'trailmap_check',
      description: '确定性完成判定：全部步骤闭合（完成/取消）且无循环/悬空依赖/空里程碑才算通过。收尾前调用。',
      parameters: {
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_check', ops.opCheck, args)
      },
    }),
    defineTool({
      name: 'trailmap_debrief',
      description: '生成复盘纪要 debrief.md：自动汇总里程碑/步骤/取消项/关键时间线，保留手写回顾区。close 时对未完成计划会拒绝（force 可越过）。',
      parameters: {
        close: { type: 'boolean', description: '复盘后归档计划（closedAt，之后禁止改动）' },
        force: { type: 'boolean', description: '未完成也允许归档' },
        name: optStr('scoped 计划别名'),
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_debrief', ops.opDebrief, args)
      },
    }),
    defineTool({
      name: 'trailmap_plans',
      description: '列出工作区的根计划与全部 scoped 计划及其状态。',
      parameters: {
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_plans', ops.opPlans, args)
      },
    }),
    defineTool({
      name: 'trailmap_switch',
      description: '切换活动计划指针：name 为 scoped 计划别名；空字符串表示回到根计划。',
      parameters: {
        name: { type: 'string', required: true, description: "scoped 计划别名；空字符串 '' 表示根计划" },
        dir: optStr(WORKSPACE_HINT),
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: text },
      async execute(args) {
        return run(ctx, 'trailmap_switch', ops.opSwitch, args)
      },
    }),
  ]
  for (const tool of tools) {
    ctx.tools.register(tool)
  }
}
