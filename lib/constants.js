// 全局常量与文件约定
export const SCHEMA_VERSION = 1

// 步骤状态（存储态）
export const STEP_STATUSES = Object.freeze(['todo', 'active', 'done', 'cancelled'])
// 计划模板种类
export const PLAN_KINDS = Object.freeze(['research', 'build', 'deliverable', 'blank'])
// 步骤动作
export const ACTIONS = Object.freeze(['start', 'finish', 'drop', 'reopen'])
// 审计事件类型
export const EVENT_TYPES = Object.freeze([
  'created', 'started', 'finished', 'dropped', 'reopened',
  'amended', 'noted', 'journaled', 'closed',
])
// 计划生命周期（派生）
export const PLAN_STATES = Object.freeze(['draft', 'running', 'done', 'archived'])

// 视图中的勾选标记
export const STEP_MARKS = Object.freeze({
  todo: '[ ]',
  active: '[>]',
  done: '[x]',
  cancelled: '[-]',
  blocked: '[~]',
})

// 工作区文件约定
export const TRAIL_DIR_NAME = '.trail'
export const PLAN_FILE = 'map.json'
export const PLAN_VIEW = 'map.md'
export const NOTES_FILE = 'fieldnotes.md'
export const JOURNAL_FILE = 'journal.md'
export const DEBRIEF_FILE = 'debrief.md'
export const ACTIVE_POINTER = '.active'
export const SCOPED_DIR = 'plans'

// 事件详情截断长度
export const MAX_EVENT_DETAIL = 120
// 复盘纪要中回顾区的保留标记
export const DB_REVIEW_BEGIN = '<!-- trailmap-review-begin -->'
export const DB_REVIEW_END = '<!-- trailmap-review-end -->'
// check 报告最多列出的未完成步骤数
export const MAX_CHECK_STEPS = 8
