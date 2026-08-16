# 接入 dsh（插件化 harness）

本插件按 dsh 的 bundle 约定打包，安装后向运行中的 harness 注入工具与技能。
本文说明加载机制与两种使用方式（dsh 工具 / 独立 CLI）。

## 插件是什么：一段 Cordis 插件 + 一份 bundle 补丁

dsh 的理念是「一切皆是插件」：模型、工具、会话、循环、UI 都是可装卸的
Cordis 插件。本插件的角色是**工具提供方**：

| 构成 | 文件 | 作用 |
|------|------|------|
| 插件模块 | `adapter/index.js` | 导出 `name` / `inject` / `apply(ctx)`；`apply` 内逐个 `ctx.tools.register(defineTool(...))` |
| bundle 清单 | `package.json` 的 `dsh.bundle` | 声明补丁层：`{ "patch": "./cordis.patch.yml" }` |
| 补丁层 | `cordis.patch.yml` | 向配置树 `insert` 插件行（id: `trailmap`） |
| 技能 | `skill/trailmap/SKILL.md` | 面向模型的使用纪律（何时建轨迹/核对/推进/复盘） |
| 核心库 | `lib/`（零依赖） | 状态机/存储/渲染，被 adapter 与 CLI 共用 |

### 加载链（从配置到运行）

```
profile（dsh --profile <名>）
  └─ 按序应用 bundle 补丁层：@deepseek-ai/dsh-base → dsh-plugin-trailmap → 用户 patch
       └─ cordis.patch.yml insert 插件行 { id: trailmap, name: dsh-plugin-trailmap }
            └─ Cordis 解析包入口（package.json main = adapter/index.js）
                 └─ inject: ['tools'] → 等待工具注册服务就绪
                      └─ apply(ctx) → ctx.tools.register(...) × 10
                           └─ 模型在会话中调用 trailmap_* 工具
```

插件卸载时，Cordis 自动回收全部注册（工具不可见、事件监听解除）。

## 安装到 profile

```sh
# 在本插件目录的父级执行（dsh CLI 已安装，Node >= 20）
dsh plugin --profile demo add ./file-planning

# 校验补丁层是否生效（配置树中应能看到 trailmap 插件行）
dsh --profile demo --dump-config

# 启动
dsh --profile demo
```

`dsh plugin add` 会把依赖（`@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`）
解析到 profile；二者为 dsh 安装自带（in-box）包，也可在任意 npm registry 环境
正常安装。

## 工具清单（模型可见接口）

| 工具 | 用途 |
|------|------|
| `trailmap_init` | 建轨迹：按模板生成里程碑/步骤骨架并落盘 |
| `trailmap_status` | 状态总览：进度/受阻/下一步/警示；会话恢复必调 |
| `trailmap_step` | 步骤状态机：start / finish / drop / reopen |
| `trailmap_amend` | 中途修正：加/删/改步骤与里程碑 |
| `trailmap_note` | 考察笔记（可归小节） |
| `trailmap_journal` | 行程日志 |
| `trailmap_check` | 确定性完成判定（收尾闸门） |
| `trailmap_debrief` | 复盘纪要生成；`close` 归档计划 |
| `trailmap_plans` | 列出根计划与 scoped 计划 |
| `trailmap_switch` | 切换活动计划指针 |

所有工具返回结构化 JSON：成功 `{ok:true,...}`；业务失败 `{ok:false,code,message}`。
例外：`trailmap_status` 在工作区无计划时返回 `{exists:false, hint, planDir}`（不
含 ok 字段）；参数非法枚举等由框架直接拦截（`INVALID_ARGS`）。`output.render`
输出人读文本供模型查看。

### 事件接口

每次操作成功后插件发出 `trailmap/updated` 事件：

```ts
ctx.on('trailmap/updated', ({ op, workspace, ok }) => { ... })
// op：工具名字符串（如 'trailmap_step'）；ok：是否视为成功（read 类查询对无计划返回 false）
```

其他插件/观察者可用它驱动 UI 刷新、自动续跑或策略判定。

### 工作区解析

每个工具接受可选 `dir` 参数，缺省顺序：`dir` 参数 → `TRAILMAP_DIR` 环境变量 →
进程当前目录。多计划场景用 `name` 指定 scoped 计划，缺省按 `.trail/.active`
指针解析。

## 技能加载

将 `skill/trailmap/` 放入 harness 的技能目录（或按 dsh skill 注册机制登记），
模型即获得使用纪律：先建轨迹、每轮核对状态、做完即推进、发现即记录、收尾过
闸门、结束必复盘。

## 无 dsh 环境：独立 CLI

核心库与 CLI 零依赖，`node bin/trail.js` 直接可用：

```sh
npm link            # 可选：注册 trail 命令
trail init "目标" --kind build
trail status
```

CLI 与 dsh 工具共享同一操作层（`lib/ops.js`），行为完全一致。

## 常见问题

- **补丁层未出现**：确认 `dsh plugin add` 后 profile 的 `dsh.profile.bundles`
  含本包名；`--dump-config` 查看。
- **工具不可见**：确认插件行 id `trailmap` 未被上层 patch 覆盖；查看日志中
  插件加载错误。
- **adapter 导入失败**：确认 profile 安装了 `@deepseek-ai/dsh-tools`（`dsh
  plugin` 会自动解析）；本插件的 `lib/` 与 CLI 不受影响。
