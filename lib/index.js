// 核心库公共入口：CLI、dsh adapter 与第三方调用方统一从这里导入。
// 本模块零依赖，可在没有 dsh 环境时独立使用。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export * from './constants.js'
export * from './errors.js'
export * from './machine.js'
export * from './templates.js'
export * from './store.js'
export * from './render.js'
export * as ops from './ops.js'

export const VERSION = JSON.parse(
  readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'),
).version
