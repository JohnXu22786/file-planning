// 统一错误类型：带机器可读 code，供 CLI 与 dsh 工具层稳定映射
export class TrailError extends Error {
  constructor(code, message, extra = undefined) {
    super(message)
    this.name = 'TrailError'
    this.code = code
    if (extra !== undefined) this.extra = extra
  }
}

export const E = {
  EXISTS: 'EXISTS',
  NO_PLAN: 'NO_PLAN',
  CORRUPT_PLAN: 'CORRUPT_PLAN',
  BAD_KIND: 'BAD_KIND',
  BAD_ACTION: 'BAD_ACTION',
  INVALID_STEP: 'INVALID_STEP',
  INVALID_MILESTONE: 'INVALID_MILESTONE',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  DEP_UNMET: 'DEP_UNMET',
  CYCLE: 'CYCLE',
  REASON_REQUIRED: 'REASON_REQUIRED',
  INVALID_ARG: 'INVALID_ARG',
  NOT_COMPLETE: 'NOT_COMPLETE',
  PLAN_CLOSED: 'PLAN_CLOSED',
}
