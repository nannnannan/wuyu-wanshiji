# 施工规格书：P 小补丁 + W 填色地图工坊（BP-01.3）（Opus 5.5）

> **文档性质**：施工级规格。Codex CLI（`gpt-6.2-sol / max`）可以直接照表施工。本文不授权发布或推送，权威文件仍以《总设计案》《完整项目计划书》为准。  
> **对齐基线**：仓库 `main` @ `634eeef`；`packages/shared/src/*`、`apps/server/src/*`、`.dependency-cruiser.cjs`、`scripts/check-writer-exports.ts`、`tests/*`（22 个文件、245 项测试）。  
> **驾驶员已拍板（本规格锁定）**：① 五域舆图**完全由 AI 生成**，界面只提供"改字 / 局部重生成 / 重掷骨架"，不做手绘编辑器，不做底图上传；② 信息差**中等**（本规格不实施，留给 BP-02.5）；③ 机缘弧线**默认盲盒**（同上）；④ 本规格只覆盖 P 补丁和 W 工坊。  
> **SQL 实测**：本文两段 DDL 已在本机 `node:sqlite 3.51.3` 上验证。`save-v3.sql` 叠加在仓库现有的 `save-v1 + save-v2` 上，带数据的节点表迁移通过，日期越界被拒。`world-v2.sql` 叠加在现有的 `world-v1` 上，已有词条时迁移通过，并且已验证以下约束：每个域只能有一个 domain 节点、非 domain 节点必须有父节点、`a < b`、"当下纪元"唯一、同一 `target_id` 只能有一个活动草稿、`local_ref` 必须以 `@` 开头；更新 `map_node_id` 不会触发 FTS 重建。

---

## 0. 总则（所有施工项都适用）

| # | 纪律 | 说明 |
|---|---|---|
| G1 | **向后兼容优先** | 所有新增的 Zod 字段都是 `optional`。Inspector 新字段**为空时不输出**。旧快照、旧存档、旧测试夹具不提供新数据时，行为和文本保持原样 |
| G2 | **不破坏守卫** | 每个施工项结束时 `pnpm verify` 必须全绿：`tsc` + `depcruise` + `check-writer-exports.ts` + `vitest`。新文件必须落在本规格指定的层和目录里 |
| G3 | **改测试只能"更新断言"** | 只有本规格点名的断言可以按新格式改写，必须保留原来的覆盖点。不允许删测试，不允许 `skip` |
| G4 | **确定性** | `context/` 下的新代码不得读取 `Date.now()` 或系统时间，不得依赖 Map 遍历顺序输出；同一输入产生同一 `contextHash` |
| G5 | **写入口不变** | 存档写入仍然只经过 `engine/ledger-writer.ts`；母库写入只经过 `domain/lore/write/*`；`context/` 仍然只读 |
| G6 | **完成定义** | 本项新增测试全绿 + 原 245 项不回归 + `pnpm verify` 退出码为 0 + 本项列出的演示命令能跑通 |

---

# 上篇：P 小补丁施工规格

## P1 相对修仙时间派生

### P1.1 目标

把记忆、羁绊、天机录、情节记忆前面的"什么时候"统一交给**代码**算成中文标签，例如"今晨 / 三日前 / 上季 / 去岁秋 / 三年前 / 十二载前"。模型永远不自己推算相对时间。

### P1.2 新文件 `apps/server/src/domain/clock/time-label.ts`（L2，纯函数）

```ts
export interface WorldStamp {
  seasonIndex: number;          // ≥0，单调
  dayInSeason?: number;         // 1..90，缺省表示只知道季
  shichen?: number;             // 0..11，缺省表示不知道时辰
  lifeNo?: number;              // 预留给轮回；P 阶段不使用
}
export type TimeGranularity = 'day' | 'season';
export interface TimeLabel { absolute: string; relative: string; anomaly?: 'future' }

export function chineseNumber(n: number): string;                              // 0..9999，例如 12→"十二"，105→"一百零五"
export function absoluteWorldTime(eraName: string, at: WorldStamp, g: TimeGranularity): string;
export function relativeWorldTime(now: WorldStamp, then: WorldStamp, g: TimeGranularity): { text: string; anomaly?: 'future' };
export function worldTimeLabel(eraName: string, now: WorldStamp, then: WorldStamp, g: TimeGranularity): TimeLabel;
```

由 `apps/server/src/domain/clock/index.ts` 追加导出：`export * from './time-label.ts';`

**年与季的换算**（与现有 `clockAtSeason` 保持一致）：`year = floor(seasonIndex / 4) + 1`，`season = seasonIndex % 4`，季名依次为 `春 夏 秋 冬`。

**绝对时间格式**
- `g='season'`：`{era}{年}·{季}`，例如 `天衍三年·秋`；第 1 年写作 `元年`，即 `天衍元年·春`。
- `g='day'` 且 `dayInSeason` 已知：`天衍三年·秋·第十二日`；未知时退回季格式。

**相对时间规则**（从上到下逐条匹配，命中即停）。记 `Δs = now.seasonIndex − then.seasonIndex`，`Δy = 年(now) − 年(then)`：

| 条件 | 输出 |
|---|---|
| `Δs < 0`，或同季但 `Δd < 0`，或同日但时辰倒退 | `时序待核`，并返回 `anomaly: 'future'` |
| `Δs = 0` 且 `g='season'`，或任一方缺 `dayInSeason` | `本季` |
| `Δs = 0`，`Δd = 0`，双方 `shichen` 都已知，且 `Δh ≤ 1` | `方才` |
| `Δs = 0`，`Δd = 0`（其余情况） | 按 `then.shichen`：0–1 `今日凌晨`，2–4 `今晨`，5–7 `今午`，8–9 `今日傍晚`，10–11 `今夜`；`then.shichen` 未知时 `今日` |
| `Δs = 0`，`Δd = 1` / `2` | `昨日` / `前日` |
| `Δs = 0`，`3 ≤ Δd ≤ 10` | `{chineseNumber(Δd)}日前`（三日前 … 十日前） |
| `Δs = 0`，`11–20` / `21–29` / `30–59` / `60–89` | `十余日前` / `二十余日前` / `月余前` / `两月余前` |
| `Δs = 1` | `上季` |
| `Δy = 0` | `今岁{then季}`，例如 `今岁春` |
| `Δy = 1` / `2` | `去岁{季}` / `前岁{季}` |
| `3 ≤ Δy ≤ 9` | `{cn}年前` |
| `10 ≤ Δy ≤ 99` | `{cn}载前`，例如 `十二载前` |
| `100 ≤ Δy ≤ 999` | `百余年前`（Δy < 200），否则 `{cn(⌊Δy/100⌋)}百余年前` |
| `Δy ≥ 1000` | `千载之前` |

### P1.3 时间戳数据源：存档迁移 `save-v3`

现在 `nodes` 表只有 `season_index`，没有日和时辰，所以需要一次纯增量迁移。

**新文件 `apps/server/src/infra/db/migrations/save-v3.sql`**

```sql
ALTER TABLE nodes ADD COLUMN day_in_season INTEGER CHECK (day_in_season IS NULL OR day_in_season BETWEEN 1 AND 90);
ALTER TABLE nodes ADD COLUMN shichen INTEGER CHECK (shichen IS NULL OR shichen BETWEEN 0 AND 11);
```

| 文件 | 改动 |
|---|---|
| `infra/db/database-version.ts` | `SAVE_SCHEMA_VERSION = 3` |
| `infra/db/migrations/save.ts` | 新增 `upgradeSaveV3(db, at)`：写法照抄 `upgradeSaveV2`，要求当前版本 ≥2，版本为 2 时执行 `save-v3.sql`，写 `schema_migrations(3)`、`save_meta.schema_version='3'`、`PRAGMA user_version = 3`。**`upgradeSaveV2` 不得自动连带升级到 v3**（`s5.test.ts:502–503` 断言 v2 返回 2，保持不变） |
| `infra/db/index.ts` | 追加导出 `upgradeSaveV3` |
| `engine/ledger-writer.ts` | `openSaveWriter` 里 `meta = upgradeSaveV2(db, at())` 之后接着调用 `upgradeSaveV3(db, at())`，并让 `meta` 取 v3 的返回值。`addNode(...)` 增加可选参数 `stamp?: { day: number; shichen: number }`，写入两个新列。**所有调用点**（`grep "addNode("`）都要传入"创建这一楼时所在分支的时钟"：玩家节点和输出节点用 `storyline.state.clock`；季末关闭节点用落定前的 `branch.state.clock`；`initialize` 的根节点用 `(1, 0)` |
| `domain/tree/index.ts` | `columns` 追加 `n.day_in_season AS dayInSeason, n.shichen`；`StoryNode` 增加 `dayInSeason: number \| null; shichen: number \| null`（放在 `mapNode` 的额外字段里，**不进** `TreeNodeSchema`，公共 API 不变）；`readTree` 剥掉这两个字段；`promptPath` 在值非空时把它们带进 `PathNode` |

**`packages/shared/src/messages.ts`** 的契约增量（全部可选）：

```ts
// PathNodeSchema 追加
dayInSeason: z.int().min(1).max(90).optional(),
shichen: z.int().min(0).max(11).optional(),
// ContextBondSchema 追加
seasonIndex: count.optional(),
// ReadSnapshotSchema.memory.episodes 的元素追加
seasonIndex: count.optional(),
```

`domain/state/read/index.ts` 的 `stateBonds` 带上 `seasonIndex`（`ReplayState` 里已经有）；`domain/memory/index.ts` 的 `readMemory` 在 episodes 查询里加 `season_index AS seasonIndex`。

### P1.4 渲染位置与粒度（缓存约束）

| 内容 | 区 | 粒度 | 原因 |
|---|---|---|---|
| 永久羁绊 | Z2（BP2 缓存区） | **`season`** | 同一季内标签恒定（`本季` 或某个固定季名），不会每个修仙日都打碎 BP2 |
| 摘要 / 情节记忆 / 天机录 | Z3a（不缓存） | `day` | 越精确越好 |
| 聊天历史原话 | history（BP3） | **不加** | 相对时间会随时间变化，加了会打碎 BP3。当前时刻已经由 `inj_state_lore` 状态块给出 |

**"现在"的取值**：`now = { seasonIndex, dayInSeason, shichen } = snap.state.clock`，纪元名取 `snap.state.clock.eraName`。

**各条目"那时"的取值**：摘要取 `toNode` 在 path 上的戳，找不到就只用 `seasonIndex`；羁绊取 `seasonIndex`；情节记忆取 `nodeId` 在 path 上的戳，找不到就用 `seasonIndex`。

### P1.5 测试（新文件 `tests/p1-time-label.test.ts`）

1. 上表每一行至少 1 个用例，包括"元年"、`Δy = 12 → 十二载前`、`Δy = 150 → 百余年前`、`Δy = 340 → 三百余年前`。
2. 时序倒退返回 `时序待核` 并带 `anomaly`。
3. `chineseNumber`：0、10、11、20、105、1000、9999。
4. 性质测试（fast-check）：任意 `now ≥ then` 都不返回 anomaly；同一输入跑 100 次结果一致。
5. `save-v3` 迁移：v1→v2→v3 链路通过；v3 重复执行幂等；旧节点两列为 NULL；新建的玩家节点和输出节点两列非空，并且等于当时分支时钟；`readTree` 返回体不含新字段。
6. 原有的季度落定、封存触发器测试全部不回归。

---

## P2 记忆索引行

### P2.1 目标

在 Z3a 输出一组紧凑的"记忆索引行"，让模型一眼看清跨季时间线，同时把完整摘要留作可被预算裁掉的细节。

### P2.2 格式（直接改 `context/layout/memory.ts` 的 `planMemory`）

```
忆M{id}〔{层级}｜{绝对时间}｜{相对时间}〕{锚点}
```

- 层级：level 1→`场`，2→`季`，3→`世`。
- 锚点：`cutPublic(text, 60)`；如果结果不足 20 字，改用 `clipText(text, 60)`（`cutPublic` / `clipText` 已由 `context/budget/index.ts` 导出）。
- 示例：`忆M12〔季｜天衍三年·秋｜去岁秋〕苏晚晴在雨夜护送你回山，自此改口唤你小师弟。`

**完整摘要行**（原有选择逻辑完全不变）：前缀从 `场景摘要：` / `季度摘要：` / `一世摘要：` 改为 `忆M{id}·详〔{相对时间}〕：`，`key` 仍为 `summary:{id}`，仍带 `summaryId`（`inspector.history.summariesUsed` 的语义不变）。

### P2.3 选取规则

| 项 | 规则 |
|---|---|
| 适用 Profile | `profile.memory` 含 `summaries`，并且 `profile.id !== 'season_director'`（推演 Profile 维持原状） |
| 索引集合 | 合格摘要中所有 level 2 和 level 3 的条目，加上原逻辑选中的 level 1 相邻摘要。"合格"沿用现有判断：在路径上、未被取代、owner 规则满足、`seasonIndex ≤ 当前季` |
| 数量上限 | `MEMORY_INDEX_MAX = 12`（`binding === 'solo'` 时为 6），按 `seasonIndex` 降序、`id` 降序截取 |
| 去重 | 完整摘要也会输出、且原文 ≤60 字的条目，**不再输出索引行**（避免同一句话出现两次；现有测试夹具里的短摘要因此只变前缀） |
| 输出顺序 | 先输出索引行（新→旧），再输出完整摘要行，然后是 facts、episodes、chronicle（相对顺序不变） |
| 预算 | 索引行是 `optional` 块，`queue: 'memory_index'`；完整摘要块 `queue: 'memory_full'`。因为 `prepareLayout` 按 memory 顺序推入 blocks，索引行会先于完整摘要拿到 D 槽空间；同一队列里一条放不下，后面的就跳过（沿用 `allocateBudget` 现有的 `exhausted` 机制） |
| 不加标题行 | 不新增"记忆索引"标题块（单独的标题块可能在没有任何索引行入选时成为孤儿，又不能在分配后删除——否则会违反 `assembleContext` 的"发送字数 = 预算记账"断言）。`忆M` 前缀本身就足以自解释；Z3a 的固定文本 `【长期记忆】` 不改，黄金快照因此保持不变 |

**其他记忆行的时间标注**（对应 P1.4）：
- 羁绊：`永久羁绊〔{季粒度绝对}·{相对}〕：…`。只在 `bond.seasonIndex` 存在时加标注，否则保持原文 `永久羁绊：…`，现有夹具不受影响。
- 情节记忆：`道友情节记忆〔{相对}〕：…`，同样只在 `seasonIndex` 存在时加。
- 天机录：`上季天机录〔{绝对}〕：…`。

`MemoryLine` 增加可选字段 `queue?: string`；`prepareLayout` 推 block 时透传：`{ key, slot: 'D', chars, mode, queue }`。

**planMemory 的附加输出**（给 P4 使用）：返回值改为 `{ lines: MemoryLine[]; notes: MemoryNote[] }`，其中 `MemoryNote = { code: 'memory_index_truncated' | 'time_anomaly'; refs: string[] }`。调用方 `prepareLayout` 相应调整，把 `notes` 放进 `LayoutPlan`。

### P2.4 需要更新的现有断言（只改格式，不删覆盖点）

- `tests/context-assembly.test.ts` 第 148–170 行附近的"三级摘要与羁绊"用例：`summariesUsed` 断言保持 `[14, 12, 13, 11]`；对"有凭据 / 跨世的约定"的正则断言保持；如果有断言依赖 `季度摘要：` 等旧前缀，改为匹配 `忆M12·详`。
- `tests/context-index.test.ts:101–105` 使用的是 `sceneSummary` 字符串，与本改动无关，预期不需要改。

### P2.5 测试（新文件 `tests/p2-memory-index.test.ts`）

1. 4 条 level 2（跨 4 季）+ 1 条 level 3 → 索引行按新→旧输出，绝对时间和相对时间正确。
2. 超过 12 条只保留最新 12 条，并产生 `memory_index_truncated` note。
3. 短摘要已有完整行时不重复输出索引行。
4. 预算极紧（`budgetChars = 8000` 并塞满历史）时，索引行先于完整摘要保留；`allocateBudget` 不抛 `BudgetFloorError`。
5. `npc_companion`（solo）最多 6 条，且只含该 NPC 或 world 的摘要。
6. `season_director` 输出和改动前**逐字一致**（快照比对）。
7. 确定性：同一输入 100 次 `contextHash` 一致。
8. 黄金快照（`context-assembly.test.ts` 的 golden 用例）**不变**。

---

## P3 季度推演同层并行

### P3.1 契约变更（`apps/server/src/engine/contracts/index.ts`）

```ts
export interface SeasonStep {
  id: string;
  /** 可选：层号（≥0）。层号更大的步骤依赖所有层号更小的步骤。 */
  layer?: number;
  /** 可选：显式依赖的步骤 id。 */
  dependsOn?: readonly string[];
  /** 可选：解析或校验失败后的重试次数，默认 1，取值 0..3。传输层重试由路由层负责，这里不做退避。 */
  retries?: number;
  run(input: SeasonStepContext): SeasonProposal | Promise<SeasonProposal>;
}
export interface SeasonPlugin {
  steps: readonly SeasonStep[];
  /** 同时运行的步骤上限，默认 4，取值 1..8。 */
  maxConcurrency?: number;
}
```

### P3.2 依赖解析（`engine/season/index.ts` 新增纯函数 `planSeasonSteps(steps)`，在 `createSeasons` 构造时执行）

| 模式 | 判定 | 每个步骤的依赖 `deps(s)` |
|---|---|---|
| **兼容模式** | 没有任何步骤声明 `layer` 或 `dependsOn` | `steps[0..i−1]`（与现在的顺序执行完全等价） |
| **DAG 模式** | 至少一个步骤声明了 | `dependsOn ∪ {所有 layer 严格更小的步骤}`（后者只对声明了 layer 的步骤生效） |

**构造时校验**（失败即 `throw new Error('Invalid season step graph: …')`）：id 规则不变（`/^[a-zA-Z0-9_.-]{1,80}$/` 且唯一）；`dependsOn` 指向不存在的 id；自依赖；有环；`layer` 不是 0..99 的整数；`retries` 不在 0..3；`maxConcurrency` 不在 1..8。

### P3.3 执行算法（替换 `run()` 里的 `for (const step of steps)` 循环）

```text
done = 已有 checkpoint（readStep 返回值）的步骤 → 直接视为完成，输出放入 outputs
loop:
  ready = 未完成、未运行、deps 全部完成的步骤，按声明顺序
  在 running.size < maxConcurrency 的前提下逐个启动：
     priorSteps = deps(s) 的传递闭包对应的输出，按声明顺序组成对象
     inputHash  = sha256(JSON.stringify([job.head, job.fromSeason, s.id, priorSteps]))   // 与现公式同构
     beginStep → 运行（带 retries；每次失败都重新 beginStep，attempts 由 UPSERT 自增）
     成功：SeasonProposalSchema.parse → finishStep(result) → emit progress
     失败且重试用尽：标记 failed，触发 stepController.abort()
  如果已失败：等待所有 running 结束（被中止的步骤 finishStep(null)），jobStatus('failed')，返回 'failed'
  如果全部完成：跳出
commitSeason(job, outputs 按"声明顺序"排列)      // 与完成顺序无关，保证增量写入顺序确定
```

| 约束 | 说明 |
|---|---|
| 中止信号 | 每个 job 新建一个 `stepController`，用 `AbortSignal.any([jobSignal, stepController.signal])` 传给 `step.run` |
| 兼容性 | 兼容模式下 `priorSteps` 等于"之前所有步骤的输出"，与现状逐字一致 |
| 并发安全 | `node:sqlite` 是同步 API，`beginStep / finishStep` 都在同一个 JS 线程里执行，不需要加锁 |
| 落定不变 | `commitSeason` 的事务、日锁、唯一索引全部不改 |
| 关闭 | `closed` 时返回 `'abandoned'`，语义不变 |
| 进度事件 | `completed = outputs.size`，`total = steps.length` |

### P3.4 测试（新文件 `tests/p3-season-parallel.test.ts`，直接 import `apps/server/src/engine/season/index.ts`，用内存假 store）

1. 兼容模式：3 个步骤顺序执行，每步收到的 `priorSteps` 与改动前一致。
2. 同层 2 个步骤用 deferred promise 证明**同时开始**。
3. `maxConcurrency = 2`、同层 5 个步骤时，任一时刻运行数不超过 2。
4. 层 0 中一个步骤失败（重试用尽）→ 同层兄弟被中止；job 状态为 `failed`；已完成步骤的 checkpoint 保留；再次 `advance` 时只重跑失败和未完成的步骤（用调用计数断言）。
5. 步骤第一次抛错、第二次成功 → `sim_steps.attempts = 2`，job 落定。
6. 环 / 未知依赖 / 自依赖 / 非法 layer → 构造时抛错。
7. 完成顺序与声明顺序相反时，`commitSeason` 收到的 outputs 仍按声明顺序（断言 chronicle 行的插入顺序）。
8. 现有季度推演和日锁相关测试（s5 / s6）不回归。

---

## P4 Context Inspector "不确定项"栏

### P4.1 契约（`packages/shared/src/messages.ts`）

```ts
export const UncertaintyCodeSchema = z.enum([
  'vector_timeout', 'vector_unavailable', 'vector_not_configured',
  'region_downgrade', 'overlay_applied', 'budget_tight', 'core_trimmed', 'input_clipped',
  'unknown_reference', 'npc_state_missing', 'memory_index_truncated', 'time_anomaly',
]);
export const UncertaintySchema = z.strictObject({
  code: UncertaintyCodeSchema,
  detail: z.string().min(1).max(200),
  refs: z.array(text).max(20).optional(),
});
// InspectorSnapshotSchema 追加
uncertainties: z.array(UncertaintySchema).max(32).optional(),
// InspectorDiffSchema 追加
uncertainties: z.strictObject({ added: z.array(UncertaintySchema), resolved: z.array(UncertaintySchema) }).optional(),
```

### P4.2 推导（新文件 `apps/server/src/context/inspector/uncertainty.ts`，纯函数）

`deriveUncertainties(input): Uncertainty[]`。输入是 profile、`activation.vector`、`candidates`、`allocation`、`layout.notes`、`snapshot`、`view`、`input`。输出按 `code`、再按 `refs.join()` 排序。

| code | 触发条件（以现有代码里的字符串为准） | refs |
|---|---|---|
| `vector_timeout` / `vector_unavailable` / `vector_not_configured` | `profile.channels` 含 `vector`，且 `activation.vector` 分别为 `timeout` / `unavailable` / `disabled` | — |
| `region_downgrade` | 候选的 gates 里有 `{gate:'region', pass:true, reason:'cross_region_primary_card_only'}` | 条目 id |
| `overlay_applied` | gates 里有 `reason ∈ {'overlay_deceased_card_only','overlay_destroyed_card_only'}` | 条目 id |
| `budget_tight` | 任一槽 `used/cap ≥ 0.95`，或 budget 元组带借调说明（第 3 个元素） | `detail` 写成 `C 4730/4500 B→C 230` 这样的形式 |
| `core_trimmed` | Tier ≤1 的候选被放置时带 `trimmedFrom` | 条目 id |
| `input_clipped` | `input.usedChars < input.originalChars` | — |
| `unknown_reference` | `scene.locationId` 或 `scene.npcIds` 中某个 id 在 `view.get()` 里查不到 | id |
| `npc_state_missing` | `profile.binding === 'scene'`，在场 NPC 没有 `snap.npcMeta[id]?.state` | id |
| `memory_index_truncated` / `time_anomaly` | 来自 `layout.notes` | summary key |

**接入**（`context/index.ts`）：组装 inspector 对象时加 `...(u.length ? { uncertainties: u } : {})`。**不影响 messages 和 contextHash。**

**Diff**（`context/inspector/index.ts` 的 `diffInspector`）：以 `code + '|' + refs.sort().join(',')` 为键，求 added 和 resolved；两边都为空时不输出该字段。CLI `pnpm inspect` 和 `/debug` 页面原样显示即可（调试页加一个"⚠ 不确定项"小节，属于前端小改动，归主代理）。

### P4.3 测试（新文件 `tests/p4-uncertainty.test.ts`）

逐个 code 构造触发条件，断言输出；"全部正常"时 inspector **不含** `uncertainties` 键；diff 的 added / resolved 正确；`InspectorSnapshotSchema.parse` 能往返；黄金快照不变（它只快照 `messages / budget / cache / contextHash`）。

---

## P5 P 补丁测试矩阵、回归与工时

| 项 | 新增测试文件 | 必须保持绿的现有文件 | 工时（基准） |
|---|---|---|---|
| P1 相对时间 + save-v3 | `p1-time-label.test.ts` | `db.test.ts`、`s5*.test.ts`、`s6*.test.ts` | 5–6 h |
| P2 记忆索引行 | `p2-memory-index.test.ts` | `context-assembly.test.ts`（按 P2.4 改断言）、`context-budget.test.ts` | 3–4 h |
| P3 推演并行 | `p3-season-parallel.test.ts` | `s5.test.ts`、`s6-api.test.ts` | 4–6 h |
| P4 不确定项 | `p4-uncertainty.test.ts` | `cli.test.ts`、`s6-api.test.ts`、`shared.test.ts` | 2–3 h |
| 回归与守卫 | — | 全部 22 个文件；`depcruise` 和 `check-writer-exports.ts` 零违规 | 1–2 h |
| **合计** | | | **15–21 h（业余约 1.5–2 周）** |

> 和评估报告相比工时上调了约 5 小时，原因是新增了 `save-v3` 日 / 时辰时间戳。没有这一步，"今晨 / 三日前"在当前数据结构下算不出来。

**新文件落层自检**：`domain/clock/time-label.ts`（L2，纯函数）、`context/inspector/uncertainty.ts`（L3，只读）、`infra/db/migrations/save-v3.sql`（L1，DB 模块私有）。`context` 只 import `domain/clock/index.ts` 和 `domain/lore/read/index.ts`，不触达任何写能力。

**演示命令**：
- `pnpm ctx:build --profile narrator …`：Z3a 里出现 `忆M…〔季｜…〕` 行；
- `pnpm inspect <turnId>`：显示 `uncertainties`；
- `pnpm test p3`：并行测试通过。

---

# 下篇：W 填色地图版 `/workshop`（BP-01.3）施工规划

## W0 范围与分工

| 范围内 | 范围外（后续阶段） |
|---|---|
| 母库 `world-v2` 迁移；纪年、舆图、配额、工坊暂存表；五步向导后端作业流；AI 舆图生成与确定性后处理；质检流水线（硬筛、复读治理、异构双审、修补轮、作者规则）；分级审稿；单事务发布；工坊 API；24 品类脚手架编译与检查；`/workshop` 前端 | 召回引擎的"地理绑定通道"、认知闸、LOD 推演（BP-02.5）；舆图在游玩舞台中的正式渲染（BP-03）；场景级局部地图（BP-03B） |

| 包 | 执行者 | 内容 |
|---|---|---|
| **W1 后端工坊引擎与迁移** | Codex CLI | §W1–§W8 的全部后端、契约、脚本与测试 |
| **W2 前端与内容** | 主代理 | `apps/web` 的 `/workshop`（Voronoi 水墨舆图画布、色块面板、审稿队列、五步向导）；`content/scaffolds/*.md` 24 篇；`content/quota-templates.json`；风味卡库 |

---

## W1 `world_master.db` 迁移 `world-v2`

### W1.1 DDL（新文件 `apps/server/src/infra/db/migrations/world-v2.sql`，纯增量，不改 v1 任何对象）

```sql
CREATE TABLE world_eras (
  id         TEXT PRIMARY KEY CHECK (id GLOB 'era.*'),
  ord        INTEGER NOT NULL UNIQUE CHECK (ord >= 0),
  kind       TEXT NOT NULL CHECK (kind IN ('myth','history','current')),
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 16),
  start_year INTEGER,
  end_year   INTEGER,
  summary    TEXT NOT NULL CHECK (length(summary) BETWEEN 10 AND 300),
  entry_id   TEXT REFERENCES lore_entries(id),
  status     TEXT NOT NULL DEFAULT 'canon' CHECK (status IN ('canon','deprecated')),
  CHECK (start_year IS NULL OR end_year IS NULL OR start_year <= end_year)
) STRICT;
CREATE UNIQUE INDEX uq_current_era ON world_eras(kind) WHERE kind = 'current' AND status = 'canon';

CREATE TABLE map_nodes (
  id          TEXT PRIMARY KEY CHECK (id GLOB 'map.*'),
  parent_id   TEXT REFERENCES map_nodes(id),
  level       TEXT NOT NULL CHECK (level IN ('domain','zone','site')),
  region      TEXT NOT NULL CHECK (region IN ('dongcang','xihuang','nanman','beihai','zhongtian')),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  name_locked INTEGER NOT NULL DEFAULT 0 CHECK (name_locked IN (0,1)),
  lore_id     TEXT REFERENCES lore_entries(id),
  x           REAL NOT NULL CHECK (x >= 0 AND x <= 1),       -- 父框内归一化坐标
  y           REAL NOT NULL CHECK (y >= 0 AND y <= 1),
  extent      REAL NOT NULL DEFAULT 0.1 CHECK (extent > 0 AND extent <= 1),
  terrain     TEXT NOT NULL CHECK (terrain IN ('mountain','peak','valley','forest','bamboo','swamp','plain','river',
                'lake','coast','sea','island','desert','oasis','glacier','volcano','cloud','city','ruin')),
  climate     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(climate)),
  motif       TEXT NOT NULL DEFAULT '' CHECK (length(motif) <= 40),  -- 水墨意象提示，如"云海孤峰"
  danger      INTEGER NOT NULL DEFAULT 1 CHECK (danger BETWEEN 1 AND 5),
  realm_min   INTEGER NOT NULL DEFAULT 0 CHECK (realm_min BETWEEN 0 AND 12),
  realm_max   INTEGER NOT NULL DEFAULT 12 CHECK (realm_max BETWEEN 0 AND 12),
  ord         INTEGER NOT NULL DEFAULT 0,
  generation  TEXT NOT NULL,                                  -- 产生它的工坊批次 id
  status      TEXT NOT NULL DEFAULT 'canon' CHECK (status IN ('canon','deprecated')),
  CHECK (realm_min <= realm_max),
  CHECK ((level = 'domain') = (parent_id IS NULL))
) STRICT;
CREATE INDEX idx_map_parent ON map_nodes(parent_id, ord);
CREATE UNIQUE INDEX uq_map_lore ON map_nodes(lore_id) WHERE lore_id IS NOT NULL;
CREATE UNIQUE INDEX uq_map_domain ON map_nodes(region) WHERE level = 'domain' AND status = 'canon';

CREATE TABLE map_edges (
  a           TEXT NOT NULL REFERENCES map_nodes(id),
  b           TEXT NOT NULL REFERENCES map_nodes(id),
  kind        TEXT NOT NULL CHECK (kind IN ('road','river','sea','teleport','secret_path','cloud_ladder')),
  travel_days INTEGER NOT NULL CHECK (travel_days BETWEEN 0 AND 365),
  generation  TEXT NOT NULL,
  PRIMARY KEY (a, b, kind),
  CHECK (a < b)
) STRICT;
CREATE INDEX idx_map_edges_b ON map_edges(b);

CREATE TABLE era_events (
  id          TEXT PRIMARY KEY CHECK (id GLOB 'eraev.*'),
  era_id      TEXT NOT NULL REFERENCES world_eras(id),
  ord         INTEGER NOT NULL,
  year        INTEGER,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 40),
  summary     TEXT NOT NULL CHECK (length(summary) BETWEEN 10 AND 200),
  map_node_id TEXT REFERENCES map_nodes(id),                 -- 手写笔记的"①④ both"
  entry_id    TEXT REFERENCES lore_entries(id),
  UNIQUE (era_id, ord)
) STRICT;

CREATE TABLE fill_quotas (
  map_node_id TEXT NOT NULL REFERENCES map_nodes(id),
  category    TEXT NOT NULL REFERENCES lore_categories(code),
  alignment   TEXT NOT NULL DEFAULT 'none' CHECK (alignment IN ('zheng','zhongli','mo','tianting','difu','none')),
  target      INTEGER NOT NULL CHECK (target BETWEEN 0 AND 200),
  flavor_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flavor_json)),
  PRIMARY KEY (map_node_id, category, alignment)
) STRICT;

ALTER TABLE lore_entries ADD COLUMN map_node_id TEXT REFERENCES map_nodes(id);
ALTER TABLE lore_entries ADD COLUMN origin_era_id TEXT REFERENCES world_eras(id);
CREATE INDEX idx_entries_map_node ON lore_entries(map_node_id) WHERE map_node_id IS NOT NULL;
ALTER TABLE canon_facts ADD COLUMN valid_from_year INTEGER;
ALTER TABLE canon_facts ADD COLUMN valid_to_year INTEGER;

-- ===== 工坊暂存区（游戏运行时从不读取） =====
CREATE TABLE ws_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('genesis','map','fill')),
  status TEXT NOT NULL CHECK (status IN ('active','completed','abandoned')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE ws_batches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES ws_runs(id),
  step TEXT NOT NULL CHECK (step IN ('myth','chronicle','cosmos','map','map_regen','fill')),
  status TEXT NOT NULL CHECK (status IN ('pending','generating','checking','reviewing','approved','published','failed','abandoned')),
  input_json TEXT NOT NULL CHECK (json_valid(input_json)),
  idempotency_key TEXT NOT NULL UNIQUE,
  lore_revision_base INTEGER NOT NULL,
  published_revision INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE ws_steps (
  batch_id TEXT NOT NULL REFERENCES ws_batches(id),
  step TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','skipped')),
  input_hash TEXT,
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)),
  attempts INTEGER NOT NULL DEFAULT 0, error TEXT, updated_at TEXT NOT NULL,
  PRIMARY KEY (batch_id, step)
) STRICT;
CREATE TABLE ws_drafts (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES ws_batches(id),
  local_ref TEXT NOT NULL CHECK (local_ref GLOB '@*'),        -- 模型只写批内引用名
  kind TEXT NOT NULL CHECK (kind IN ('lore_entry','era','era_event','map_node','map_edge','quota','fact','relation')),
  target_id TEXT,                                            -- 运行时分配的稳定 id
  tier TEXT NOT NULL DEFAULT 'B' CHECK (tier IN ('S','A','B')),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  status TEXT NOT NULL CHECK (status IN ('draft','needs_repair','critic_revise','human_pool','approved','rejected','published')),
  repair_rounds INTEGER NOT NULL DEFAULT 0 CHECK (repair_rounds BETWEEN 0 AND 2),
  revise_rounds INTEGER NOT NULL DEFAULT 0 CHECK (revise_rounds BETWEEN 0 AND 3),
  checks_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(checks_json)),
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (batch_id, local_ref)
) STRICT;
CREATE UNIQUE INDEX uq_ws_active_target ON ws_drafts(target_id)
  WHERE target_id IS NOT NULL AND status NOT IN ('rejected','published');
CREATE TABLE ws_reviews (
  id INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES ws_drafts(id),
  reviewer TEXT NOT NULL CHECK (reviewer IN ('critic_a','critic_b','driver')),
  verdict TEXT NOT NULL CHECK (verdict IN ('pass','revise','reject')),
  overall REAL CHECK (overall IS NULL OR (overall >= 0 AND overall <= 10)),
  scores_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(scores_json)),
  note TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE ws_slugs (
  slug TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  draft_id TEXT REFERENCES ws_drafts(id),
  reserved_at TEXT NOT NULL
) STRICT;
```

**设计说明**：
- 地图**不存多边形**。区块形状由前端对同级节点坐标做 Voronoi 划分后再水墨化渲染；后端只存中心点、`extent`、地形和意象提示。这符合"完全 AI 生成、极简数据结构"的拍板。
- 填色状态（空白 / 骨架 / 已填 / 正典）**不落库**，读取时由"配额目标 vs `lore_entries.map_node_id` 实际计数"实时派生，避免两套账。
- `canon_facts.valid_from_year / valid_to_year` 在 V0.1 只作为编年一致性检查的信息字段。现有的 functional 冲突触发器**不按年份区分**，所以随时间变化的属性请写成 `functional = 0`。

### W1.2 迁移机制

| 文件 | 改动 |
|---|---|
| `infra/db/database-version.ts` | `SCHEMA_VERSION = 2` |
| 新文件 `infra/db/migrations/world-v2.ts` | `applyWorldV2(db, at)`：执行 `world-v2.sql`，写 `schema_migrations(2)`、`meta.schema_version='2'`、`PRAGMA user_version = 2` |
| `infra/db/migrations/master.ts` | `migrateWorldMaster`：版本为 0 时先跑 v1 + 品类表；**然后**版本为 1 时跑 v2（同一个事务）。返回 `{ schemaVersion: 2, loreRevision }` |
| 新文件 `domain/lore/write/migrate.ts` | `upgradeWorldMasterFile(file)`：可写打开 → `migrateWorldMaster` → 关闭。由 `domain/lore/repository.ts` 导出 |
| `engine/bootstrap/index.ts` | `openOrSeedWorldMaster`：文件已存在时先调用 `upgradeWorldMasterFile(file)`，再只读打开 |
| `domain/lore/write/publish-seed.ts` | 把 `storeEntry` 和 `columns` 提取到新文件 `domain/lore/write/entries.ts`，种子发布和批次发布共用。`columns` 追加 `map_node_id`、`origin_era_id` |
| `packages/shared/src/lore.ts` | `commonFields` 追加 `map_node_id: LoreIdSchema.nullable().optional()`、`origin_era_id: LoreIdSchema.nullable().optional()`；`SeedEntrySchema` 对这两个字段 `.default(null)` |
| `domain/lore/read/index.ts` | `publicColumns` 追加这两列（`PublicLoreEntrySchema` 已设为可选，旧测试字面量不受影响） |

**需要更新的现有断言**（`tests/db.test.ts`）：第 89、92 行 `schemaVersion: 1 → 2`；第 117 行 `user_version: 1 → 2`；第 136 行 `toBe(1) → toBe(2)`；第 141–145 行"未来版本"用例的标记值 `'2' → '3'`。

---

## W2 `packages/shared` 契约

**新文件 `packages/shared/src/world.ts`**（由 `index.ts` 导出）：

```ts
export const TerrainSchema = z.enum(['mountain','peak','valley','forest','bamboo','swamp','plain','river','lake',
  'coast','sea','island','desert','oasis','glacier','volcano','cloud','city','ruin']);
export const MapLevelSchema = z.enum(['domain', 'zone', 'site']);
export const MapEdgeKindSchema = z.enum(['road','river','sea','teleport','secret_path','cloud_ladder']);
export const WorldEraSchema = z.strictObject({
  id: z.string().regex(/^era\.[a-z0-9_]+$/u), ord: count, kind: z.enum(['myth','history','current']),
  name: text, startYear: z.int().nullable(), endYear: z.int().nullable(), summary: text, entryId: LoreIdSchema.nullable(),
});
export const EraEventSchema = z.strictObject({
  id: z.string().regex(/^eraev\.[a-z0-9_.]+$/u), eraId: text, ord: z.int(), year: z.int().nullable(),
  title: text, summary: text, mapNodeId: text.nullable(), entryId: LoreIdSchema.nullable(),
});
export const MapNodeSchema = z.strictObject({
  id: z.string().regex(/^map\.[a-z0-9_.]+$/u), parentId: text.nullable(), level: MapLevelSchema,
  region: z.enum(['dongcang','xihuang','nanman','beihai','zhongtian']), name: text, nameLocked: z.boolean(),
  loreId: LoreIdSchema.nullable(), x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  extent: z.number().gt(0).max(1), terrain: TerrainSchema, climate: z.array(text).max(6), motif: z.string().max(40),
  danger: z.int().min(1).max(5), realmMin: RealmVisibilitySchema, realmMax: RealmVisibilitySchema, ord: z.int(),
});
export const MapEdgeSchema = z.strictObject({ a: text, b: text, kind: MapEdgeKindSchema, travelDays: z.int().min(0).max(365) });
export const FillQuotaSchema = z.strictObject({
  mapNodeId: text, category: CategoryCodeSchema,
  alignment: z.enum(['zheng','zhongli','mo','tianting','difu','none']), target: z.int().min(0).max(200),
  flavor: z.array(text).max(8),
});
export const FillStateSchema = z.enum(['blank', 'skeleton', 'filled', 'canon']);
```

**新文件 `packages/shared/src/workshop.ts`**：

```ts
export const WorkshopStepSchema = z.enum(['myth', 'chronicle', 'cosmos', 'map', 'map_regen', 'fill']);
export const BatchStatusSchema = z.enum(['pending','generating','checking','reviewing','approved','published','failed','abandoned']);
export const DraftStatusSchema = z.enum(['draft','needs_repair','critic_revise','human_pool','approved','rejected','published']);
export const LocalRefSchema = z.string().regex(/^@[a-z][a-z0-9_]{0,30}$/u);
/** 宽松的模型输出格式：品类正文字段一律可选，严格校验交给代码后再触发定向修补。 */
export const LoreDraftWireSchema = z.object({
  ref: LocalRefSchema, category: CategoryCodeSchema, title: text, slugHint: z.string().max(40).optional(),
  region: RegionSchema, alignment: z.string().optional(), importance: z.enum(['S','A','B']).optional(),
  summary_compact: z.string().optional(), content_core: z.string().optional(),
  content_secret: z.string().nullable().optional(), secret_gate: z.unknown().optional(),
  body: z.record(z.string(), z.unknown()).optional(),
  keys: z.array(z.strictObject({ key: z.string(), kind: z.enum(['primary','alias']) })).optional(),
  relations: z.array(z.strictObject({ to: z.string(), rel: text })).max(12).optional(),          // to: @ref 或已有 id
  facts: z.array(z.strictObject({ subject: z.string(), predicate: text, object: z.string(), functional: z.boolean().optional() })).max(12).optional(),
  eraRef: z.string().optional(), locationRef: z.string().optional(), factionRef: z.string().optional(),
  mapAnchorHint: z.string().max(80).optional(),
});
export const CriticReportSchema = z.strictObject({
  scores: z.strictObject({
    lore_consistency: z.number().min(0).max(10), category_fidelity: z.number().min(0).max(10),
    style_anti_greasy: z.number().min(0).max(10), anti_dumb_trope: z.number().min(0).max(10),
    distinctiveness: z.number().min(0).max(10), philosophy_fit: z.number().min(0).max(10),
  }),
  overall: z.number().min(0).max(10),
  issues: z.array(z.strictObject({
    field: text, severity: z.enum(['block','major','minor']), evidence: z.string().max(80), fix: z.string().max(200),
  })).max(12),
  verdict: z.enum(['pass', 'revise', 'reject']),
});
// 各步骤输入 / 输出见 §W4；API 请求和响应见 §W8
```

**`ProfileId` 增加 `workshop_critic_b`**（异构双审需要两个独立的模型绑定）：修改 `common.ts` 的 `ProfileIdSchema`；在 `context/profiles/index.ts` 的 `PROFILES` 中加入 `workshop_critic_b`（复用 `workshop_critic` 的规格，只改 `id` 和 `key`）；`lore.ts` 的 profiles 字段校验自动兼容；路由绑定的默认配置（`infra/config.ts`，Codex 用 grep 确认位置）加上默认绑定。两个审稿 Profile 绑定到同一模型家族时，`GET /api/workshop/overview` 返回 `warnings: ['critic_same_family']`，**只提示不拦截**。`shared.test.ts` 里如果有枚举 ProfileId 数量的断言，同步加 1。

---

## W3 后端模块结构与守卫合规

```text
apps/server/src/
├─ domain/lore/read/world.ts            读：纪年、舆图（含派生填色状态与计数）、配额、工坊只读视图
├─ domain/lore/write/
│  ├─ entries.ts                        从 publish-seed 抽出的 storeEntry（种子与批次共用）
│  ├─ migrate.ts                        upgradeWorldMasterFile
│  ├─ workshop-store.ts                 ws_* 读写、ws_steps 断点、slug 预留、地图改字
│  └─ publish-batch.ts                  单事务发布（条目 / 关系 / 事实 / 纪年 / 事件 / 地图 / 配额 → lore_revision+1）
└─ engine/workshop/
   ├─ index.ts                          createWorkshop(ports)：对外 API
   ├─ pipeline.ts                       草稿状态机：生成 → 硬筛 → 修补 → 双审 → 修订 → 分级审稿 → 待发布
   ├─ steps/{myth,chronicle,cosmos,map,fill}.ts   各步的输入输出 Schema、提示组装、步骤专属校验
   ├─ map-layout.ts                     舆图确定性后处理（纯函数）
   ├─ slugs.ts                          ID 分配（纯函数 + store 端口）
   ├─ checks.ts                         硬筛与复读治理（纯函数）
   ├─ rules.ts                          作者规则小语言编译器（纯函数）
   ├─ scaffolds.ts                      读取并校验 content/generated/scaffolds.json
   └─ snapshot.ts                       工坊用的合成 ReadSnapshot
```

**守卫逐条核对**：
- `engine/workshop` → `domain/lore/index.ts`（跨层向下，允许）。母库的可写连接由 `domain/lore/write/workshop-store.ts` 内部的 `openWritableDb` 打开，属于 `loreWrite` 能力，被 `single-ledger-writer-raw-db` 规则放行。
- `context/` 不得 import `engine/workshop` 或 `domain/lore/write`（`context-readonly` 规则会拦截）。
- `engine/narrator` 与工坊没有任何依赖关系。
- 工坊调用上下文装配时，每次调用传入独立的 `ContextDeps`：`profileTemplates` 用当前品类的脚手架文本覆盖 `workshop_writer` / `workshop_critic(_b)` 的 Z1 模板。这样同一品类连续生成时，BP1 前缀缓存可以连续命中。
- `snapshot.ts` 生成中性的 `ReadSnapshot`：`headNodeId: 'workshop'`；时钟取元年春第 1 日；玩家占位（`lianqi_1`，执念"（工坊）"，`澄明`，寿元 80，无物品，`locationId: null`）；`scene = { region: 目标域, locationId: null, npcIds: [] }`；`path: []`；`loreRevision` 取当前值。
- 引擎接线：`EngineOptions` 增加 `workshopWorldFile?: string`；`api/runtime` 传入 `worldMasterPath(dataDirectory)`；测试里不传时工坊禁用，相关路由返回 `503 UNAVAILABLE`。
- 发布后不需要额外通知：`createGlobalEvents` 已经每秒轮询 lore 修订号，引擎的 `refreshLore()` 会自动重建索引。

---

## W4 五步向导：作业流与契约

### W4.1 批次状态机

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> generating
  generating --> checking: 生成结果写入 ws_steps 并拆成草稿
  checking --> reviewing: 所有草稿离开 draft / needs_repair / critic_revise
  reviewing --> approved: 待审队列清空
  approved --> published: 单事务发布
  generating --> failed
  checking --> failed
  failed --> generating: resume（从 ws_steps 断点继续）
  pending --> abandoned
  reviewing --> abandoned
```

**草稿状态机**：`draft →（硬筛失败）needs_repair →（修补 ≤2 轮）draft →（双审未过）critic_revise →（修订 ≤2 轮）draft → … →（双审通过或驾驶员批注）human_pool 或 approved / rejected → published`。

**顺序约束**：`myth → chronicle → cosmos → map` 严格串行，前一步批次为 `published` 才能启动下一步，否则返回 `409 genesis_order`。`fill` 要求 `map` 已发布。

**幂等**：`idempotency_key = sha256(step + canonicalJson(input) + lore_revision_base)`。重复提交返回同一个 `batchId`。

**断点续跑**：`ws_steps` 记录 `generate:<n>`（模型原始输出）、`repair:<draftId>:<round>`、`critic:<draftId>:<a|b>:<round>`。已经 `done` 的步骤在 resume 时不再调用模型。

**并发与优先级**：同一批次内草稿以并发 3 处理，路由优先级 3（不挤占游玩）。

### W4.2 ID 分配（"模型不写 id"）

- 模型只写批内引用名 `@ref` 和可选的 `slugHint`（ASCII 罗马字）。最终 id 由 `slugs.ts` 分配，写入 `ws_drafts.target_id` 并在 `ws_slugs` 预留。
- 词条 id 格式：`{前缀}.{region}.{slug}`。前缀**沿用现有种子**：`law realm heart custom sect loc secret court underworld npc beast art treasure herb ore pill formation craft talent economy event rumor`（`npc_core` 与 `npc_archetype` 共用 `npc`，`event_adventure` 与 `event_tianmo` 共用 `event`）。
- `slug` 取 `slugHint`，规范化为 `/^[a-z][a-z0-9_]{1,40}$/`；不合法或缺失时用 `{品类码首字母缩写}{base36(序号)}`。撞号时依次加 `_2`、`_3`……
- 撞号检查范围：`lore_entries.id`、`map_nodes.id`、`world_eras.id`、`era_events.id`、`ws_slugs.slug`。
- 舆图 id：`map.{region}`（domain 层固定）、`map.{region}.{slug}`（zone）、`map.{region}.{zone}.{slug}`（site）。纪年：`era.{slug}`。事件：`eraev.{eraSlug}.{序号}`。
- 草稿之间的引用（`relations.to`、`facts.subject`、`eraRef`、`locationRef`、`factionRef`）在发布事务里统一从 `@ref` 解析成 `target_id`；也可以引用已发布的 id。解析失败视为硬筛失败。

### W4.3 各步骤输入输出（定义在 `shared/workshop.ts`，由 `steps/*.ts` 使用）

| 步骤 | 输入 | 模型输出（宽松格式） | 代码强制约束 | 默认数量 |
|---|---|---|---|---|
| **① myth 神话起源 + 早期法宝秘境** | `{ flavor: string[≤8], notes?: string≤500 }` | `{ eras: [{ref, kind:'myth', name, summary, startYear?}], events: [{ref, eraRef, title, summary, year?, mapAnchorHint?}], entries: LoreDraftWire[] }` | 品类限 `law_cosmology / rumor_lore / treasure_artifact / secret_realm / obsession_heart`；神话纪元 `startYear` 为空或为负；Z1 挂载 `content/z1-core.md` 哲学宪章，审稿维度 `philosophy_fit` 低于 8 视为 block | 纪元 2–3，事件 5–8，词条 12–18（法则 6–10、神器 3–5、遗迹 3–5） |
| **② chronicle 境界编年史** | 同上 + 自动带入 ① 已发布内容 | `{ eras: [{kind:'history'\|'current', …}], events, entries }` | **当前纪元名必须是 `天衍`**（存档初始化写死的纪元名，见 `ledger-writer.ts` 的 `initialize`），且 `kind='current'` 只能有 1 个；`realm_tribulation` 必须正好 15 条，`body.stage` 覆盖 `REALM_STAGES` 全部 15 个且不重复；不允许改动阶梯 | 历史纪元 3–5 + 当前 1，事件 8–12，境界 15 + 传闻 3–6 |
| **③ cosmos 下界 / 上界与天魔起源** | 同上 + ①② | 同上 | 品类限 `celestial_court / underworld_reincarnation / event_tianmo / law_cosmology / rumor_lore`；`event_tianmo` 至少 1 条，`body.phases ≥ 3`；生成一个"天魔初侵"纪年事件 | 天庭 4–6，地府 4–6，天魔链 1 + 关联 2–4 |
| **④ map 完全 AI 五域拓扑舆图** | `{ seed?: number }` + ①–③ 的气候、遗迹、事件提示 | `{ zones: [{ref, region, name, slugHint?, x, y, extent, terrain, climate[], motif, danger, realmMin, realmMax}], sites: [{ref, zoneRef, name, slugHint?, x, y, terrain, motif, danger, realmMin, realmMax, anchors: {loreIds?: [], eraEventIds?: []}}], edges: [{a, b, kind}], flavors: [{node, tags[]}] }` | 5 个 domain 节点**由代码生成**（模型不输出）；坐标、连通、路程天数由代码后处理（§W5）；`anchors.loreIds` 只接受已发布的 `secret_realm / location_city / sect_force` 条目，绑定后写入 `map_nodes.lore_id` 和 `lore_entries.map_node_id`（发布事务内更新）；`anchors.eraEventIds` 回填 `era_events.map_node_id`；初始配额由代码按 `content/quota-templates.json` 生成，模型只给风味标签 | 凡域每域 zone 4–6，中天 zone 3–4，每个 zone 3–6 个 site |
| **map_regen 局部重生成** | `{ mapNodeId, scope: 'flavor' \| 'children' }` | `flavor`：只改 motif / climate / 风味；`children`：重生成该 zone 的 site | 保留 `name_locked=1` 的名字；保留已绑定 `lore_id` 的 site | — |
| **⑤ fill 按地图色块填色** | `{ mapNodeId, slots: [{category, alignment, count: 1..12}], flavor: string[≤6], notes? }` | `{ entries: LoreDraftWire[] }` | `region` 和 `map_node_id` 由代码强制设为目标节点的值；`count` 之和 ≤ 24；超出该格剩余配额时返回 422 `quota_exceeded`（可传 `force: true` 越过） | 按槽位 |

**改字**（`PATCH /map/nodes/:id`）直接改正典表：`name_locked = 1`，`lore_revision + 1`。**重掷骨架**只在"没有任何节点绑定 `lore_id`、也没有任何词条引用 `map_node_id`"时允许，否则返回 `409 map_in_use`。重掷时把旧节点和边标为 `deprecated`，新骨架以新的 `generation` 发布。

### W4.4 发布事务（`domain/lore/write/publish-batch.ts`）

一个事务内依次完成：
1. `PRAGMA defer_foreign_keys = ON`；
2. 校验批次为 `approved`，并且 `lore_revision_base` 之后没有与本批 `target_id` 冲突的发布（否则返回 `409 stale_batch`，要求 resume 重新校验）；
3. 按 纪年 → 舆图节点 → 边 → 条目（`entries.ts` 的 `storeEntry`，自动写 `lore_history`）→ 关系 → 事实（按作者规则设置 `locked`）→ 纪年事件 → 地图 / 条目互相绑定 → 配额 的顺序写入；
4. `lore_revision + 1`；
5. 草稿 → `published`，批次 → `published` 并写 `published_revision`。

任何一步失败整体回滚，批次停留在 `approved`。

---

## W5 舆图确定性后处理（`engine/workshop/map-layout.ts`，纯函数）

1. **固定的 domain 框**（世界画布 1×1）：北海 `(0.50, 0.14)`、南蛮 `(0.50, 0.86)`、西荒 `(0.14, 0.50)`、东苍 `(0.86, 0.50)`，`extent = 0.24`；中央 `(0.5, 0.5)` 留白为"界海云泽"，V0.1 不建节点。中天是独立图层，框为 `(0.5, 0.5)`、`extent = 0.45`。zone 和 site 坐标都在**父框内**归一化。
2. **夹紧**：所有坐标夹到 `[0.05, 0.95]`，保留 4 位小数。
3. **防重叠松弛**：同级节点最小距离为 zone `0.18`、site `0.12`。最多迭代 30 轮，每轮对距离不足的节点对沿连线各推开一半差距；两点重合时，用 `sha256(a.id + b.id)` 的前 4 字节决定推开方向。
4. **连通性**：去掉重复边和非法引用；每个 domain 内的 zone 之间按欧氏距离补齐最小生成树（补的边记为 `road`）；每个 site 至少连到本 zone 内一个节点；相邻凡域（北–东、东–南、南–西、西–北）之间至少一条边，连接双方距离最近的边界 zone（涉及北海或海岸地形时记为 `sea`）；每个凡域的 `realm_max` 最高的 zone 与一个中天 zone 之间加一条 `cloud_ladder`。
5. **路程天数**：`travel_days = ceil(全局距离 × 60 × 地形系数)`。系数：mountain / peak 1.5，swamp 1.6，desert 1.4，sea 0.8，river 0.7，其余 1.0；`teleport` 和 `cloud_ladder` 为 0（使用门槛交给 `realm_min`）。全局距离 = 把父框坐标合成到世界坐标后的欧氏距离。
6. **配额生成**：读取 `content/quota-templates.json`（结构由 Codex 用 Zod 校验，内容由主代理撰写），按 `level × region` 生成 `fill_quotas`。校验每个凡域 `sect_force` 的阵营目标比例接近 **正 : 中立 : 魔 ≈ 4 : 1 : 2**（每项允许 ±1 的取整误差）。
7. **确定性**：同一份模型输出和同一组已发布 id，后处理结果逐字节相同。

**测试（`tests/w-map-layout.test.ts`）**：确定性；任意同级两点不小于最小距离（fast-check 随机输入）；整图连通；4 对相邻凡域都有边；每个凡域都有 `cloud_ladder`；路程天数公式；配额比例；坐标全部落在 `[0.05, 0.95]`。

---

## W6 质检流水线

### W6.1 硬筛（`checks.ts`，命中即进入 `needs_repair` 或 `critic_revise`）

| 检查 | 依据 |
|---|---|
| 严格结构：`SeedEntrySchema`（含品类 body 和 `validateEditorial` / `validateSecret` 的全部规则） | `shared/lore.ts` |
| 脚手架必填字段与长度规则 | `scaffolds.json` 的 `fieldRules` |
| 硬禁词 0 容忍 | `content/banned-words.json`（沿用现有 `compileCleaning` 读取的结构） |
| 引用可解析：`@ref` 或已发布 id | §W4.2 |
| 事实冲突：与 `canon_facts` 的 functional 冲突，以及批内互相冲突 | 发布前预演同一条 SQL 判断 |
| 同域标题重复 | 检查 `lore_entries` 和本批其他草稿 |
| 境界合法：`entryRealm` / `stage` 属于 `REALM_STAGES`；fill 时条目境界与 `map_node.realm_min..max` 不符记 major 级问题（不拦截） | `shared/realm.ts` |
| 物价锚点：`currency_trade` / `pill_medicine` 的价格落在 `content/price-table.json` 区间内 | 现有价格表 |
| 作者规则 `maxChars`、`requireSecret` | §W6.4 |

### W6.2 复读治理（软信号，写入 `checks_json` 并作为证据交给审稿官）

1. **近重复**：与同域同品类已发布条目的字符 4-gram Jaccard ≥ 0.35 → `near_duplicate`（≥ 0.6 升级为硬筛）。
2. **批内套话**：任意 ≥6 字的子串出现在本批 ≥3 篇草稿的 `content_core` 里 → `batch_repetition`。
3. **脚手架禁用套话**：`antiRepetition.bannedPhrases` 命中 → `scaffold_cliche`。
4. **多样性字段**：脚手架 `antiRepetition.diversityFields`（例如 `body.habit`、`body.tenderness`）两两相似度 ≥ 0.6 → `low_diversity`。
5. **向量查重**：配置了嵌入通道时，余弦 ≥ 0.88 → `vector_duplicate`；没配置时跳过并记 `vector_unchecked`。

### W6.3 定向修补轮与异构双审

**修补**：把严格校验失败的路径收集起来，用 `workshop_writer` 发起修补调用，输出 Schema 只取这些路径（"只补缺的字段"），合并后重新校验。最多 2 轮。仍然失败时，脚手架 `defaults` 里标为可默认的字段用默认值填上；其余转 `human_pool`。

**双审**：`workshop_critic` 与 `workshop_critic_b` **并行**调用，都输出 `CriticReportSchema`。**通过与否由代码判定**，不采信审稿官自己给的 verdict：

```text
pass   ⇔ 两份 overall ≥ 8.5 且没有任何 severity='block' 的问题 且硬筛通过
revise ⇔ 不满足 pass 且 revise_rounds < 2 → 把两份 issues 合并成批注，交 workshop_writer 修订
human  ⇔ 其余情况 → human_pool
```

**分级审稿**（只抽样，用确定性算法）：
- S 级：100% 进入驾驶员队列；
- A 级：`sha256(target_id) mod 10 == 0` 的条目，加上任一 overall 落在 `[8.5, 9.0)` 的临界条目；
- B 级：`mod 40 == 0` 的条目，加上临界条目；
- 其余在双审通过后自动 `approved`。

**一句批注回炉**：驾驶员写一句批注，系统把它放在修订提示的最前面调用 `workshop_writer`，`revise_rounds + 1`（上限 3，比自动修订多 1 次），然后重新双审。

### W6.4 作者规则小语言（`rules.ts`）

```text
rule   := 'when' cond '=>' action ';'
cond   := term (('and' | 'or') term)*
term   := 'not' term | '(' cond ')' | field op literal
field  := category | importance | alignment | region | tier | title
op     := '==' | '!=' | 'contains'
action := 'lock' | 'maxChars' INT | 'priority' INT | 'activation' IDENT | 'requireSecret'
```

**合并规则只增不减**：`lock`、`requireSecret` 取或；`maxChars` 取最小；`priority` 取最大；`activation` 冲突时编译报错。没有 unlock。语法错误报"行:列"，未知字段或动作报错，**不静默忽略**。规则在发布前对草稿生效：`lock` 让该条目产出的事实 `locked = 1`；`priority` 和 `activation` 写回草稿字段。

---

## W7 24 品类脚手架：Markdown + JSON 事实源

**位置**：`content/scaffolds/<category_code>.md`（主代理撰写 24 篇）→ 编译产物 `content/generated/scaffolds.json`（提交进仓库）。

**格式**（固定小节，全部必填，标题逐字匹配）：

````md
---
code: npc_core
version: 1
defaultTier: S
---

## 品类说明
（给模型的品类定义与写作目标，纯文本，不能出现二级标题）

## 字段规则
```json
{ "appearance": { "rule": "一句话外在风姿，写动作与器物，不堆形容词", "min": 20, "max": 120 },
  "voice": { "rule": "3–5 句真实说话方式", "min": 3, "max": 5 } }
```

## 生成规则
（纯文本：正魔一体、慢热、反降智等要求）

## 风味卡
```json
[ { "id": "rain_bamboo", "label": "雨竹清寒", "tags": ["东苍", "剑修"], "hint": "以檐雨、竹声写心事" } ]
```

## 反复读治理
```json
{ "bannedPhrases": ["眉心一点朱砂", "那是TA对自己最后的定义"], "diversityFields": ["body.habit", "body.tenderness"] }
```

## 作者规则
```rules
when importance == "S" => lock;
when category == "npc_core" => requireSecret;
```

## 评审细则
```json
{ "weights": { "lore_consistency": 1, "category_fidelity": 1, "style_anti_greasy": 1.2, "anti_dumb_trope": 1.2,
  "distinctiveness": 1, "philosophy_fit": 1 }, "checks": ["魔道角色必须写出底线与反差温柔"] }
```

## 金标样本
```json
[ { "category": "npc_core", "title": "…", "region": "dongcang", "summary_compact": "…", "content_core": "…",
    "body_json": { "...": "..." }, "keys": [ { "key": "…", "kind": "primary" } ] } ]
```

## 默认值
```json
{ "defaultable": ["body.sectTag"], "values": {} }
```
````

**编译器与检查**（Codex）：
- `scripts/build-scaffolds.ts`：解析 frontmatter（只支持平面 `key: value`，不引入 YAML 依赖）和各小节 → 输出键排序稳定的 JSON。
- `scripts/check-scaffolds.ts`：24 篇齐全；小节齐全；JSON 能解析；`fieldRules` 的键属于"该品类 body 字段 ∪ 顶层字段"；作者规则能编译；金标样本在临时分配 id 后能通过 `SeedEntrySchema`；**新鲜度**（重新编译后与已提交的 JSON 深比较）。
- 接入方式：新增 `pnpm check:scaffolds`。W1 阶段用 `tests/fixtures/scaffolds/` 下 2 篇示例（`law_cosmology`、`npc_core`）跑测试；W2 交付 24 篇后，把 `check:scaffolds --require-all` 并入 `verify`。

---

## W8 API 契约清单（加进 `packages/shared/src/api.ts` 的路由表；所有路由都经 `localOnly`）

| 方法与路径 | 请求 | 响应 | 错误 |
|---|---|---|---|
| `GET /api/workshop/overview` | — | `{ genesis: [{step, status, batchId?, publishedRevision?}], map: {published, nodes, edges}, fill: {targets, filled}, pendingReview, warnings: string[] }` | 503 |
| `POST /api/workshop/genesis/:step` | `{ flavor?: string[], notes?: string }`（`step ∈ myth / chronicle / cosmos / map`） | `{ batchId }` | 409 `genesis_order`、422 `scaffold_missing` |
| `GET /api/workshop/batches/:id` | — | 批次详情：状态、各草稿摘要（`target_id / tier / status / overall / checks`）、`ws_steps` 进度 | 404 |
| `POST /api/workshop/batches/:id/resume` | — | `{ batchId }` | 409 |
| `POST /api/workshop/batches/:id/publish` | — | `{ loreRevision }` | 409 `batch_not_ready` / `stale_batch` |
| `POST /api/workshop/batches/:id/abandon` | — | `{ ok }` | 409 |
| `GET /api/workshop/reviews` | `?tier=&status=` | 待审草稿列表（含完整 payload 与双审报告） | — |
| `POST /api/workshop/drafts/:id/review` | `{ verdict: 'pass' \| 'reject', note? }` | `{ ok }` | 409 |
| `POST /api/workshop/drafts/:id/revise` | `{ note: string(1..300) }` | `{ ok }` | 409 |
| `GET /api/workshop/map` | — | `{ nodes: (MapNode & {fillState, filled, target})[], edges: MapEdge[], quotas: FillQuota[] }` | — |
| `PATCH /api/workshop/map/nodes/:id` | `{ name }` | `MapNode` | 404 |
| `POST /api/workshop/map/nodes/:id/regenerate` | `{ scope: 'flavor' \| 'children' }` | `{ batchId }` | 409 |
| `POST /api/workshop/map/reroll` | `{ seed?: number }` | `{ batchId }` | 409 `map_in_use` |
| `POST /api/workshop/fill` | `{ mapNodeId, slots, flavor?, notes?, force? }` | `{ batchId }` | 409 `map_unpublished`、422 `quota_exceeded` |
| `GET /api/workshop/scaffolds` | — | `[{ code, version, defaultTier, flavorCards }]` | — |

**全局事件**（`GlobalStreamEventSchema` 追加）：`workshop_progress { batchId, step, status: BatchStatus, completed, total }`。

**引擎接口**：`StoryEngine` 增加 `workshop` 子对象，`StoryRoutes` 用 `Pick` 暴露它。错误码映射沿用 `api/runtime` 的 `storyError`（`EngineError` 的 status 映射到 HTTP）。

---

## W9 分工、排期与 G2 验收

### W9.1 W1（Codex，后端）

| 编号 | 工作包 | 工时 |
|---|---|---|
| W1.1 | `world-v2` 迁移 + bootstrap 升级 + `shared/world.ts` / `workshop.ts` + 读写仓储 | 8–10 h |
| W1.2 | `entries.ts` 抽取 + slug 分配 + 发布事务 | 4–5 h |
| W1.3 | 草稿状态机：硬筛、复读治理、修补轮、双审、分级审稿、作者规则编译器、脚手架编译器与检查 | 10–12 h |
| W1.4 | 五步向导各步的 Schema、提示组装与校验 + 舆图后处理 | 8–10 h |
| W1.5 | API、全局事件、引擎接线、`workshop_critic_b` | 3–4 h |
| W1.6 | 测试：`w-world-v2`、`w-slugs`、`w-map-layout`、`w-checks`、`w-rules`、`w-scaffolds`、`w-pipeline`（录放夹具驱动：生成 → 修补 → 双审 → 审稿 → 发布；在每个状态"崩溃"后 resume 幂等；发布中途失败整体回滚）、`w-api` | 5–7 h |
| | **合计** | **38–48 h（每周 10–15 h，约 3–4 周）** |

### W9.2 W2（主代理，前端与内容，可与 W1 并行）

| 编号 | 工作包 | 工时 |
|---|---|---|
| W2.1 | `/workshop` 界面：五步向导；Voronoi 水墨舆图画布（同级节点 Voronoi 划分 + 填色状态着色 + 改字 / 局部重生成 / 重掷按钮）；色块配额面板；风味卡；审稿队列（双审报告、一句批注回炉、通过 / 驳回）；批次进度（订阅 `workshop_progress`） | 20–26 h |
| W2.2 | 24 篇脚手架（含金标样本与复读治理清单）+ `quota-templates.json` + 风味卡库 | 10–14 h |
| | **合计** | **30–40 h** |

**驾驶员投入**：五步向导结果确认约 1 h；第 0 批 S 级审定约 2.5 h；第 1 批 S 级与抽检约 5.5 h；G2 亲测约 3 h。

**日历预估**（每周 10–15 h，从 P 开工算起）：P 约 1.5–2 周 → W1 约 3–4 周（W2 并行）→ 生成与审稿第 0–1 批约 1–2 周 → **G2 约在第 6–8 周**。

### W9.3 G2 First Usable 验收标准

| 层 | 证据 |
|---|---|
| **自动化** | `pnpm verify` 全绿（包含 P 与 W 新增测试，以及 `check:scaffolds --require-all`）；在现有数据上 `world-v2` 迁移成功且只读打开正常；舆图不变量全部通过；发布事务原子性；20 条"坏样本"（油腻腔、降智打脸、事实矛盾、灵石通胀、批内套话各 4 条）中，代码可检出的部分硬筛拦截率 100%，加上双审之后整体拦截率 ≥ 90%（双审部分用录放夹具） |
| **本地真机** | 用真实 Key 跑完五步向导：舆图包含 5 个 domain、18–30 个 zone、70–150 个 site 且整图连通；在两个域各完成 1 次填色批次，覆盖全部 24 品类；检索沙盒（`POST /api/lore/search`）能召回新词条；`/debug` 试聊时新词条能被六路召回命中 |
| **驾驶员亲测（唯一终签）** | 抽阅第 0 批总纲和第 1 批核心道侣及各品类样板；看一眼舆图的气质；确认"不懂修仙细节也能当导演拍板，文风仙气不油腻"。抽检退稿率超过 15% 时，先修脚手架再继续 |

---

## 附：新增 / 修改文件总清单

**P 补丁**
- 新增：`apps/server/src/domain/clock/time-label.ts`、`apps/server/src/context/inspector/uncertainty.ts`、`apps/server/src/infra/db/migrations/save-v3.sql`、`tests/p1-time-label.test.ts`、`tests/p2-memory-index.test.ts`、`tests/p3-season-parallel.test.ts`、`tests/p4-uncertainty.test.ts`
- 修改：`packages/shared/src/messages.ts`、`apps/server/src/domain/clock/index.ts`、`domain/tree/index.ts`、`domain/memory/index.ts`、`domain/state/read/index.ts`、`context/layout/memory.ts`、`context/layout/index.ts`、`context/index.ts`、`context/inspector/index.ts`、`engine/contracts/index.ts`、`engine/season/index.ts`、`engine/ledger-writer.ts`、`infra/db/database-version.ts`、`infra/db/migrations/save.ts`、`infra/db/index.ts`、`tests/context-assembly.test.ts`（只改 P2.4 点名的断言）

**W 工坊（W1 部分）**
- 新增：`infra/db/migrations/world-v2.sql`、`infra/db/migrations/world-v2.ts`、`packages/shared/src/world.ts`、`packages/shared/src/workshop.ts`、`domain/lore/read/world.ts`、`domain/lore/write/{entries,migrate,workshop-store,publish-batch}.ts`、`engine/workshop/**`、`scripts/build-scaffolds.ts`、`scripts/check-scaffolds.ts`、`tests/w-*.test.ts`、`tests/fixtures/scaffolds/*`、`tests/fixtures/workshop/bad-samples.json`
- 修改：`infra/db/database-version.ts`、`infra/db/migrations/master.ts`、`engine/bootstrap/index.ts`、`domain/lore/write/publish-seed.ts`、`domain/lore/repository.ts`、`domain/lore/read/index.ts`、`packages/shared/src/{lore,common,api,index}.ts`、`context/profiles/index.ts`、`infra/config.ts`、`engine/index.ts`、`api/app/index.ts`、`api/runtime/index.ts`、`package.json`（新增 `check:scaffolds` 脚本）、`tests/db.test.ts`（只改 W1.2 点名的断言）、`tests/shared.test.ts`（如有 ProfileId 数量断言）

**W 工坊（W2 部分，主代理）**：`apps/web/**`（`/workshop`）、`content/scaffolds/*.md` ×24、`content/quota-templates.json`、`content/generated/scaffolds.json`（编译产物）
