# 文件与状态约定

本插件在工作区维护一个 `.trail/` 目录作为「磁盘上的工作记忆」。唯一事实源是
`map.json`（机器状态），其余 markdown 文件面向人与模型阅读。所有时间戳为
ISO-8601 UTC；视图中的时间为本地时区 `YYYY-MM-DD HH:mm`。

## 目录结构

```
<工作区>/
└── .trail/
    ├── map.json          # 唯一事实源：计划结构 + 状态 + 审计事件
    ├── map.md            # 渲染视图（状态行 / 下一步 / 里程碑勾选清单）
    ├── fieldnotes.md     # 考察笔记（发现、决策、资料，追加式）
    ├── journal.md        # 行程日志（每轮动作，追加式）
    ├── debrief.md        # 复盘纪要（事实摘要自动生成 + 手写回顾区）
    ├── .active           # 活动计划指针（多计划时）
    └── plans/
        └── <别名>/       # 平行计划（同名五件套）
```

`.trail/` 默认视为会话期工作记忆，约定不纳入版本控制（`.gitignore`）。

## map.json（事实源）

```json
{
  "schema": 1,
  "id": "t-mz3k2x-a1b2c",
  "title": "自动化回归测试",
  "goal": "为内部工具链添加自动化回归测试",
  "kind": "build",
  "createdAt": "2026-08-15T15:19:00.000Z",
  "updatedAt": "2026-08-15T15:19:00.000Z",
  "startedAt": "2026-08-15T15:19:00.000Z",
  "closedAt": "2026-08-15T15:19:00.000Z",
  "milestones": [
    {
      "id": "m1",
      "title": "需求与边界",
      "purpose": "明确做什么、不做什么、如何验收",
      "steps": [
        {
          "id": "m1-1",
          "title": "澄清需求与验收标准",
          "status": "done",
          "depends": [],
          "startedAt": "2026-08-15T15:19:00.000Z",
          "finishedAt": "2026-08-15T15:19:00.000Z",
          "dropReason": null
        }
      ]
    }
  ],
  "events": [
    { "ts": "2026-08-15T15:19:00.000Z", "type": "created", "detail": "计划创建" }
  ]
}
```

### 字段说明

| 字段 | 说明 |
|------|------|
| `schema` | 格式版本，当前 1 |
| `milestones[].id` | `m1`、`m2`…（新增自动递增） |
| `steps[].id` | `<里程碑id>-<序号>`，如 `m1-2` |
| `steps[].status` | `todo` / `active` / `done` / `cancelled`（存储态） |
| `steps[].depends` | 依赖步骤 id 列表；依赖未闭合时该步骤显示为受阻 |
| `steps[].dropReason` | 取消原因（drop 时写入，复盘引用） |
| `events[]` | 追加式审计流：`created/started/finished/dropped/reopened/amended/noted/journaled/closed` |

手工编辑 `map.json` 后执行 `trail render`（或任一写操作）重生成视图。结构问题
会以「警示」出现在 status，并在 check 中阻止通过。

## 状态机

### 步骤（存储态 → 派生态）

```
todo ──start──▶ active ──finish──▶ done
 │                │
 ├──drop(需原因)──┴──────────────▶ cancelled ──reopen──▶ active
 └──reopen(非法)   done ──reopen──▶ active（可返工）
```

- `start`：仅 `todo`/`cancelled`；依赖未满足或处于依赖环时报错（`--force` 可越过）
- `finish`：`todo`/`active` 均可（直接勾选完成也允许）
- `drop`：仅 `todo`/`active`，必须提供原因
- `reopen`：`done`/`cancelled` → `active`（返工/复活）
- 派生态 `blocked`：`todo` 且依赖未满足，或处于循环依赖

### 里程碑（派生）

- 空（无步骤）→ `empty`；全部闭合 → `done`；存在进行中/已完成步骤 → `active`；
  其余 → `todo`

### 计划生命周期（派生）

```
draft ──首个步骤启动/完成──▶ running ──全部闭合──▶ done ──debrief(close)──▶ archived
```

`archived`（`closedAt` 已设置）后所有结构变更与步骤动作被拒绝（`PLAN_CLOSED`）。

### 完成判定（check 闸门）

全部步骤为 `done`/`cancelled`，且：无循环依赖、无悬空依赖、无自依赖、
无重复里程碑/步骤 id、无空里程碑、至少有 1 个里程碑。

> 进度口径：视图与控制台的「步骤 x/y」与百分比均为**完成度**——
> 分子 = 已闭合步骤（done + cancelled），与勾选清单一致；「进行中」单独计数。

## 模板（init --kind）

| kind | 里程碑骨架 |
|------|-----------|
| `research` | 澄清问题 → 信息收集 → 分析与综合 → 产出与交付 |
| `build` | 需求与边界 → 方案设计 → 实现 → 验证与收尾 |
| `deliverable` | 大纲 → 草稿 → 修订 → 定稿 |
| `blank` | 单个占位里程碑 |

骨架自带依赖接线（如「实现」依赖「设计」），保证执行顺序；创建后可随时
`amend` 增删改。

## 复盘纪要（debrief.md）

- 「事实摘要（自动生成）」：计数、取消步骤（含原因）、最近 12 条关键节点
- 「回顾」区（`<!-- trailmap-review-begin/end -->` 之间）由人/模型填写，
  再次生成时自动保留，不被覆盖
