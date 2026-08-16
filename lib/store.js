// 存储层：.trail 工作区的读写。map.json 是唯一事实源，写入采用“临时文件 + 重命名”保证原子性。
import fs from 'node:fs'
import path from 'node:path'
import { TrailError, E } from './errors.js'
import {
  TRAIL_DIR_NAME,
  SCOPED_DIR,
  PLAN_FILE,
  ACTIVE_POINTER,
} from './constants.js'

const mkdirp = (dir) => fs.mkdirSync(dir, { recursive: true })

export function trailRoot(workspace) {
  return path.join(workspace, TRAIL_DIR_NAME)
}

export function scopedRoot(workspace) {
  return path.join(trailRoot(workspace), SCOPED_DIR)
}

/** 计划目录：name 为空 → 根计划；否则 plans/<name>。name 必须是纯目录名，拒绝路径穿越。 */
export function resolvePlanDir(workspace, name = null) {
  if (name === undefined || name === null || name === '') return trailRoot(workspace)
  if (!/^[^/\\]+$/.test(String(name)) || String(name).includes('..')) {
    throw new TrailError(E.INVALID_ARG, `非法的计划别名：${name}（只能是不含路径分隔符与 .. 的目录名）`)
  }
  return path.join(scopedRoot(workspace), String(name))
}

export function hasPlan(planDir) {
  return fs.existsSync(path.join(planDir, PLAN_FILE))
}

export function loadPlan(planDir) {
  const file = path.join(planDir, PLAN_FILE)
  if (!fs.existsSync(file)) {
    throw new TrailError(E.NO_PLAN, `计划文件不存在：${file}（请先执行 init 创建计划）`)
  }
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (err) {
    throw new TrailError(E.CORRUPT_PLAN, `计划文件不可读：${file}（${err.message}）`)
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw new TrailError(E.CORRUPT_PLAN, `计划文件损坏（非法 JSON）：${file}，请修复或重建`)
  }
}

export function savePlan(planDir, plan) {
  mkdirp(planDir)
  const file = path.join(planDir, PLAN_FILE)
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(plan, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

// ---------- 文本文件（笔记/日志/复盘） ----------

export function readText(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}

export function appendLine(file, line) {
  mkdirp(path.dirname(file))
  fs.appendFileSync(file, line + '\n', 'utf8')
}

/** 确保 markdown 文件存在某个 ## 小节（只插入一次）。 */
export function ensureSection(file, header) {
  const txt = readText(file)
  if (!txt.includes(header)) appendLine(file, `\n${header}\n`)
}

export function writeFile(file, content) {
  mkdirp(path.dirname(file))
  fs.writeFileSync(file, content, 'utf8')
}

// ---------- 活动计划指针 ----------

export function readActive(workspace) {
  const file = path.join(trailRoot(workspace), ACTIVE_POINTER)
  if (!fs.existsSync(file)) return null
  const name = fs.readFileSync(file, 'utf8').trim()
  return name === '' ? null : name
}

/** name 为 null 时清除指针。 */
export function writeActive(workspace, name) {
  const file = path.join(trailRoot(workspace), ACTIVE_POINTER)
  mkdirp(path.dirname(file))
  if (name) {
    fs.writeFileSync(file, name + '\n', 'utf8')
  } else if (fs.existsSync(file)) {
    fs.rmSync(file)
  }
}

/** 列出含 map.json 的 scoped 计划目录名。 */
export function listScoped(workspace) {
  const root = scopedRoot(workspace)
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && hasPlan(path.join(root, d.name)))
    .map((d) => d.name)
}
