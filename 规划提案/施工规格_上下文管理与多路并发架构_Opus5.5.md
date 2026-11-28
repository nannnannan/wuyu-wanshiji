# 施工规格：上下文管理 × 多层大规模并发架构（Opus 5.5 · 下一代后端框架）

> 文档状态：**`locked-for-codex`（定稿 r3）**：驾驶员已于 2026-11-28 两次拍板（D1–D5 + r3 第一性原理纠偏，见 §7），可交 Codex CLI 按第 6 章切片落地
> 编制：arch-opus-ctx（Claude Opus 5.5 High · 零污染重建语境）· 2026-11-28 · 修订 r3
> 依据：实读 `packages/shared/src/*`、`apps/server/src/{context,engine,infra/router,infra/db,domain}`、`世界观正典/canon_index.json` 结构与卷一 / 卷十二规范词条；`总设计案.md`、`NEXT.md`、`AGENTS.md`。
> 硬边界：本文只是规划，**没改任何代码、测试、数据库或正文**。"现状"都对应到源码行号；"应改为"是对 Codex 的施工要求。所有验收都是离线自动化证据，**不代表真机验收，也不代表驾驶员验收**。

### 修订轨迹

| 项 | r1 草案 | r2 定稿 | **r3 定稿（现行）** |
|---|---|---|---|
| 第一性原理 | 省窗口 | 宽松预算 | **Token 不是瓶颈；单个 AI 窗口的注意力与纯净度才是瓶颈。宁可多开并行 AI 各守一小块天地，也绝不把无关的人、地、宗门拼进同一窗口** |
| 模型窗口 | — | 默认假设 128k | **默认按 1,000,000 Token 建模**；各角色保留可配的"聚焦推荐预算"（20 万–50 万级）防噪声，但不再被老式上限截断 |
| 前台时序 | 软截止 1.8s | 等齐 + 30s 安全超时 | 不变（等齐），并把前台拆成**更多纯净并行探针**（世界观 / 暗线 / 记忆伏笔 / 地点氛围 / 每人一窗意图 / 天道） |
| 在场人物意图 | ≤3 | ≤6 | **不设上限：在场多少位就并行多少路，一人一窗** |
| 季度群像 | 4–6 人一批 | 同左 | **一人一窗 `actor.npc`**；新增地点总管、宗门总管等完整宏观层级 |
| 合议 | 单个 chief | 同左 | **分区并行合议**：代码先算冲突簇 → 各簇并行仲裁 → 各域并行小合议 → 总合议只读摘要 |
| 后台活人 | 待定 | 在线；人 ≤2/h、全档 ≤12/h，锁死上限 | **仅在线运行（硬规则）；节奏与并发全部宽松可配，取消全档封顶** |
| 暗线提示 | ≤40 字 | ≤240 字 | **不设字数上限**（单回合次抛，不进长期历史）；只保留精准硬密辛防线 |
| 境界 / 设置页 / 小细节 | — | 13×4 / 两层 / 三项 | 不变 |

---

## 0. 一页结论（先说大白话）

1. **真正的敌人是"串戏"和"走神"，不是花费。** 一个 AI 窗口里同时装着三个人、两座城、一个宗门的秘密，它就会把甲的心事说到乙嘴里、把北海的风雪写进南蛮。所以新架构的唯一原则是：**每个 AI 只守自己那一小块天地，看得深、看得全，但只看自己的。**
2. **为此我们大量并发**：前台每回合同时跑世界观探针、暗线探针、记忆伏笔探针、地点氛围总管、**每位在场人物各一个**意图 AI、以及天道裁判；它们各自交卷后，代码把结果装成一份简报交给最干净的主笔。主笔默认等所有人交卷再写（30 秒安全兜底）。
3. **世界也按层级并发运转**：天道总管 → 各域总管 → 每个活跃地点 / 每个活跃宗门的总管 → **每个活跃人物一个 AI**。上层往下发"大势与指令"，下层往上交"打算与提案"。
4. **合议也分区并行**：代码先把所有提案里真正互相冲突的部分找出来，分成一个个"冲突簇"，每簇单独开一个仲裁 AI；各域再并行做小合议，最后的总合议只看各域摘要。所以世界再大，也不会有哪个窗口被塞爆。
5. **防剧透不变**：表层 / 里层物理分表，只有持里层通行证的模块能读；主笔只拿到表层、已解锁里层和暗线引导；代码只拦明确说出未解锁核心密辛的硬词。
6. **模型配置**：默认全部共用一个模型、按 100 万窗口建模；设置页两层（全局默认 + 4 组；"高级"展开全部 21 个角色逐个选配），没选的自动回落。
7. **底座照做**：境界 13 大境 × 4 小期（旧档平滑读取）；正典自动增量入库（表里分表、引用分层、作用域树）；中等强度信息差；默认盲盒机缘。
8. **施工节奏**：6 个垂直切片（比 r2 多一个，因为宏观层级扩大，单独成片才便于验证），每片 `pnpm verify` 全绿并新增专属测试。

---

## 1. 现状代码盘点与核心瓶颈诊断

### 1.1 已有、可直接复用的好底子

| 能力 | 位置 | 评价 |
|---|---|---|
| 双库（world 只读母库 / save 每档一库），WAL，防御性 PRAGMA 授权器 | `infra/db/node-sqlite.ts` | 稳。`node:sqlite` 同步 API，事务天然串行于事件循环 |
| 存档迁移链 v1→v2→v3（显式 opt-in、`schema_migrations` 账本、`user_version` 自洽校验） | `infra/db/migrations/save.ts`、`database-version.ts` | 直接沿用为 v4 |
| 单写者：只有 `engine/ledger-writer.ts` 能打开可写存档（`scripts/check-writer-exports.ts` 强制） | `ledger-writer.ts` L73 注释 | **三权分立的根基，必须保住** |
| 增量来源策略 `DELTA_POLICY` | `shared/src/state.ts` L68-81 | 直接扩展新来源 |
| 节点绑定的增量账本 + 季度基线 + 封印触发器 | `save-v1.sql` / `save-v2.sql` | 保留；**封印行不能改写** → 迁移只能"读时兼容"（§4.4） |
| 六路召回 / 七道闸门 / 四槽预算 / 五区布局 + BP1-3 缓存断点 | `context/*` | 召回引擎保留，改为**先喂各探针**，再把筛选结果完整交给主笔 |
| 模型路由：三家原生适配、结构化输出降级、优先级队列、P3 可抢占、裁判保守降级、token 估算器 | `infra/router/*`、`infra/tokens.ts` | 保留；改绑定解析、逐通道并发、模型窗口元数据 |
| 季度推演插件：`layer/dependsOn` 拓扑、`maxConcurrency`、`sim_steps` 断点（inputHash） | `engine/season/index.ts` | 保留 DAG 调度器内核；改为**动态规划步骤图** + 放开并发 |
| 意图本地正则先判，`daily` 直接 `not_needed` | `engine/intent-gate.ts`、`judge.ts` L40 | 保留 |
| 每用户节点冻结裁定与组装上下文 | `verdicts`、`turn_contexts` | 扩展为冻结"简报" |

### 1.2 核心瓶颈（按影响排序，均已对照源码）

| # | 瓶颈 | 证据 | 后果 |
|---|---|---|---|
| B1 | **单窗口多职、多主体混装**：主笔 profile 直接开 6 路召回，多人多地多势力的资料一起进主笔窗口 | `context/profiles/index.ts` L57-64；`context/index.ts` L46-52 | 注意力稀释、串戏 |
| B2 | **季度推演设计为"批"**：`season_director.npc_batch` 一窗写一批人；`chief` 一窗合议全部 | `profiles/index.ts` L41-48 | 世界一大就串戏、合议窗口爆满 |
| B3 | **预算以字数硬卡且过小**：`BudgetCharsSchema` 8k..32k；主笔四槽 15k 字 | `common.ts` L11；`profiles` L26、L61 | 与"Token 不是问题"冲突 |
| B4 | **前台串行** | `engine/turn.ts` L158-210 | 多路专员接入后若仍串行，延迟线性叠加 |
| B5 | **表里同行、布尔取里层** | `world-v1.sql` L30-31；`lore-index.ts` L292-303 | 防剧透靠自觉 |
| B6 | **关系边不分表/里章节** | `world-v1.sql` L67-76；`activate/index.ts` L214-234 | 图谱隐性剧透 |
| B7 | **Z2 混入每回合召回，BP2 被冲碎** | `layout/index.ts` L189-196 | 大窗口下前缀缓存失效代价极高 |
| B8 | **绑定只认 7 个 ProfileId、无全局默认** | `router.ts` L299-302；`common.ts` L14-17 | 不满足逐角色选配与回落 |
| B9 | **并发上限全局一个数（4）** | `queue.ts` L21；`router.ts` L93 | 大规模并发一上来就排队 |
| B10 | **整档互斥、无提案队列、无场景锁** | `engine/index.ts` L161-170 | 后台与前台抢写 |
| B11 | **后台任务不持久** | `engine/index.ts` L295-304 | 重启丢任务 |
| B12 | **季度插件静态、默认空跑、并发钳 1..8、步骤图固定** | `season/index.ts` L77-80；`contracts` `SeasonPlugin.steps` | 无法按"本季活跃者"动态扇出 |
| B13 | **境界口径过时** | `realm.ts`、`body.ts` L7、`pace-table.json` | 与正典冲突 |
| B14 | **正典无法直接入库**（大写 ID、14 家族码 vs 24 品类） | `lore.ts` L35；`taxonomy.ts` | 需导入映射 |
| B15 | **没有"作用域"概念**：无地点总管、宗门总管的数据锚点，`Region` 只是 6 值枚举 | `taxonomy.ts` L35 | 宏观层级无处挂靠 |

> 附带提醒：`ledger-writer.ts`、`intent-rules/index.ts` 的中文在 PowerShell `Get-Content` 下显示乱码，但已用 `node` 以 UTF-8 核实文件正常。Codex **不要顺手"修复"编码**。

---

## 2. 多层大规模并发总体蓝图

### 2.1 第一性原理（写进代码注释、角色注册表与 Inspector）

1. **纯净度优先于一切**：每个 AI 窗口有且只有一个**作用域**（一个人 / 一个地点 / 一个宗门 / 一个域 / 天道 / 一个冲突簇 / 一种探查职责）。窗口里只放属于这个作用域的资料；属于本作用域的资料**给全、给深、不切碎**。
2. **能拆就拆，用并发换纯净**：当一个窗口开始需要容纳第二个主体时，就拆成两个窗口并行。不以"省调用次数"为由合并窗口。
3. **Token 宽松，聚焦有度**：默认按 100 万 Token 窗口建模；每个角色有"聚焦推荐预算"（默认 15 万–50 万），它是防噪声的提示性上限，可调，不是省钱手段。
4. **里层是能力不是参数**：读里层必须持有能力对象（全里 / 域里 / 自身里三种），依赖巡检强制。
5. **AI 只提案，代码才落笔**：所有输出都是提案 → 冲突检测 → 分区仲裁 → 单写者原子落账。
6. **上行下行有契约**：上层只向下发"大势、信号、约束"（不发下层的私密资料）；下层只向上交"打算、提案、摘要"（不交原始窗口）。
7. **动态内容永远在缓存断点之后**；同一作用域的窗口跨回合 / 跨季度复用稳定前缀（每个人物、每个地点有自己的"常驻块"）。
8. **前台默认等齐**，30 秒安全兜底；单路出错只降级该路。

### 2.2 作用域树（宏观 → 微观的骨架）

作用域树是 world 库中的静态数据（C2 由正典与映射表生成），存档侧只记录各作用域的动态报告。

```
heaven                                   L0  天道（三界总势 / 灵历天象 / 域外寂潮节律 / 九真仙微息 / 跨界机缘大潮）
├─ region:dongcang                       L1  域级总管（东苍）
│   ├─ location:<大区/名城/秘境>…         L2  地点总管（每个活跃地点一个）
│   ├─ faction:<宗门/世家/圣地>…          L2  势力总管（每个活跃势力一个）
│   └─ actor:<人物>…                     L3  个体（每个活跃人物一个）
├─ region:xihuang / nanman / beihai      L1  （同上结构）
├─ region:zhongtian                      L1  中天仙界
│   ├─ subregion:tianting                L1' 天庭（分管）
│   └─ subregion:difu                    L1' 地府（分管）
├─ region:waihai                         L1  无尽外海 / 四极外海（独立域，含东溟龙宫等）
└─ （万妖圣庭、东溟龙宫等跨域势力：挂在其本部所在域下的 faction 节点，并以"跨域势力"标记参与跨域合议）
```

- 地点与势力是 L2 平级兄弟：一个人物同时属于"所在地点"和"所属势力"，两条指令都下达给他。
- `region:waihai` 与 `subregion:*` 是作用域节点，不改动 `lore_entries.region` 的 6 值枚举（作用域通过 `scopes` 表映射到词条与区域，见 §4.2）。
- **活跃度**决定哪些 L2/L3 节点本轮开窗（§2.6），不活跃的节点不开窗而不是拼进别人的窗口。

### 2.3 三条运行路径总览

```mermaid
flowchart LR
  subgraph FG["前台（每回合，等齐）"]
    U["玩家输入"] --> RC["确定性召回（宽候选池）"]
    U --> IG["意图分诊"]
    RC --> PL["probe.lore ×分片 世界观探针"]
    RC --> PU["probe.undercurrent 暗线探针"]
    U --> PM["probe.memory 记忆伏笔探针"]
    U --> SS["steward.scene 地点氛围总管"]
    U --> NI["npc_intent ×在场人数（一人一窗）"]
    IG --> TJ["tiandao_judge（非日常）"]
    PL & PU & PM & SS & NI & TJ --> BC["简报装配器（代码）"]
    BC --> NA["narrator 主笔"]
    NA --> LG["剧透守卫（代码）"]
  end
  subgraph ON["在线后台（仅玩家在线）"]
    LIFE["npc_life ×活跃人物（一人一窗）"] --> MQ["提案合并队列"]
    AMB["macro.location 地点常态总管"] --> MQ
    EX["extractor"] --> MQ
    MC["memory_compactor"] --> MQ
    CP["npc_companion 传音（一人一窗）"]
  end
  subgraph SE["渡过本季（全层级并发）"]
    L0["macro.tiandao"] --> L1["macro.region ×域"]
    L1 --> L2a["macro.location ×活跃地点"]
    L1 --> L2b["macro.faction ×活跃势力"]
    L2a & L2b --> L3["actor.npc ×活跃人物（一人一窗）"]
    L3 --> K["冲突簇计算（代码）"]
    K --> C1["council.cluster ×冲突簇"]
    C1 --> C2["council.region ×域"]
    C2 --> C3["council.world（只读摘要）"]
    C3 --> H["chronicle.historian ×作用域 ∥ 传音草稿 ×人"]
    H --> CM["单写者原子落账"]
  end
```

### 2.4 前台路径：更细的纯净并行探针

| 探针 / 角色 | 作用域 | 为什么单独成窗 |
|---|---|---|
| `probe.lore` ×分片 | 一个知识主题分片（默认按五纲 + 正典家族自动分片：法则 / 山河势力 / 众生 / 百艺灵物 / 岁月风云 / 正典各卷） | 地理、功法、人物史料混在一窗会互相干扰相关度判断；分片后每窗只判断一类知识与本场的相关性 |
| `probe.undercurrent` | 本场相关的里层（全里视野） | 只有它看未解锁真相；与表层挑选分开，避免"挑表层时被里层带偏" |
| `probe.memory` | 玩家与在场人物的长线记忆、羁绊、未了伏笔、过往传音 | 记忆检索是时间维度，与世界观检索是知识维度，混窗会稀释 |
| `steward.scene` | 当前地点 | 只描绘此地此时的环境、人群、节气、已到达传闻、离场事件，给主笔"活的布景" |
| `npc_intent` ×在场人数 | 一个在场人物 | 一人一窗，杜绝串戏 |
| `tiandao_judge` | 本回合的规则裁定 | 已有；只在非日常意图时调用 |

```mermaid
sequenceDiagram
  autonumber
  participant P as 玩家
  participant T as TurnOrchestrator
  participant L as 各并行探针/人物/裁判
  participant BC as 简报装配器
  participant NA as narrator
  P->>T: POST /turns
  T->>T: 确定性召回（宽候选池）+ 本地意图
  par 同一 tick 全部扇出
    T->>L: probe.lore×k、probe.undercurrent、probe.memory、steward.scene、npc_intent×N、(tiandao_judge)
  end
  L-->>T: 各路结果（出错的路立刻降级，不拖其他路）
  Note over T: wait_all：等全部 settled；超过 safetyTimeoutMs（默认 30s）的路被中止并降级
  T->>BC: 汇流
  BC-->>T: NarratorBrief v3（冻结到 turn_briefs）
  T->>NA: 稳定前缀(BP1/BP2/BP3) + 动态尾部
  NA-->>P: 流式 token（剧透守卫同步扫描）
```

**调度规则**（`engine/pipeline/front.ts` 纯函数，单测）：

```
lanes = loreShards(k) ∪ {undercurrent, memory, scene} ∪ { intent(npc) | npc ∈ presentActors }   // 无人数上限
      ∪ (intent ∉ {daily, ooc} ? {judge} : ∅)
deadline = t0 + frontPipeline.safetyTimeoutMs                           // 默认 30_000，可配 5_000..300_000

wait_all（默认）:      narratorStartAt = min(max(每路 settledAt), deadline)
soft_deadline（可选）: narratorStartAt = max(judgeSettledAt ?? t0, min(其余最慢 settledAt, t0 + softDeadlineMs))
// judge 在任何模式下都等到 settled 或 deadline；超时中止的路其迟到结果写入 agent_tasks 供 swipe 复用
```

### 2.5 在线后台路径（仅玩家在线时运行，离线温柔暂停）

- **门控（硬规则）**：存在有效在线会话（心跳间隔 ≤60s，沿用 `maxHeartbeatGapMs`）才调度；离线即停，不提供离线开关。
- `npc_life`：**每个活跃人物一个窗口**，按 `npcLife.perActorIntervalMin`（默认 30 分钟）轮转；全档不设封顶（`globalPerHour` 默认 `null`，可自行设定）；并发度 `concurrency.backgroundMaxParallel`（默认 16）。
- `macro.location`（常态模式）：玩家所在域内的活跃地点，按 `ambient.locationIntervalMin`（默认 30 分钟）各自推演市井异动与传闻发酵，产出新闻与地方覆盖提案；`steward.scene` 读取所在地点最近一份报告作为底色。
- `extractor` / `memory_compactor` / `npc_companion` 同 r2：持久任务、可续跑、走合并队列。
- 在线期间的冲突由合并队列的确定性规则解决（§5.4），不调用合议 AI；合议 AI 只在季度推演中使用。

### 2.6 季度全层级并发推演（渡过本季）

#### 2.6.1 动态步骤图

季度任务开始时，代码先做**活跃度扫描**，生成本季步骤图并持久化（`sim_jobs.plan_json`），重启续跑时按原图继续：

| 层 | 角色 | 扇出规则（默认，可配） | 依赖 |
|---|---|---|---|
| L0 | `macro.tiandao` | 1 | — |
| L1 | `macro.region` | 作用域树中全部 L1/L1' 节点（默认 8：四域、中天、天庭、地府、外海） | L0 |
| L2 | `macro.location` | 活跃地点：玩家所在地点；有 S/A 档人物驻留的地点；L1 指令点名的地点；本季有事件抵达的地点 | 所属 L1 |
| L2 | `macro.faction` | 活跃势力：玩家所属；有 S/A 档成员的；L1 指令点名的；跨域势力（万妖圣庭、东溟龙宫等）恒活跃 | 所属 L1 |
| L3 | `actor.npc` | 活跃档 ≥ `world.actorTierFloor`（默认 `B`）的每个人物各一窗；`C` 档按确定性"安稳度日"（设为 `C` 则全员开窗） | 其所在地点 + 所属势力的 L2（**按依赖起跑，不等整层**） |
| L4a | 冲突簇计算 | 代码 | 全部 L1–L3 |
| L4b | `council.cluster` | 每个需 AI 仲裁的冲突簇一窗 | L4a |
| L4c | `council.region` | 每个 L1 一窗：本域通过的提案摘要 + 本域簇裁决 → 域摘要与新闻 | 本域相关的 L4b |
| L4d | `council.world` | 1：只读各域摘要 + 跨域簇裁决 + 事实账本 | 全部 L4c |
| L5 | `chronicle.historian` | 每作用域一窗：世界天机录、各域天机录、玩家个人天机录 | L4d |
| L5 | `npc_companion`（季末传音） | 每位要写传音的人物一窗 | L4d |
| 落账 | 代码 | 单写者一次事务 | 全部 L5 |

- 调度用现有 DAG 内核（`dependsOn` + `maxConcurrency`），并发上限 `concurrency.seasonMaxParallel`（默认 64，可配到 1024）；**L3 按自身依赖就绪即起跑**，不必等全部 L2 完成。
- 步骤 ID 规则：`L2.location.<loreId>`、`L3.actor.<entityId>`、`L4.cluster.<hash8>`，满足现有 `^[a-zA-Z0-9_.-]{1,80}$` 校验。

#### 2.6.2 上下行数据契约

```ts
// 下行：上层 → 下层（只含大势与约束，不含任何下层不该知道的私密资料）
export const ScopeDirectiveSchema = z.strictObject({
  from: ScopeIdSchema, to: ScopeIdSchema, season: count,
  signals: z.array(z.strictObject({
    kind: z.enum(['climate','omen','tide','event','policy','arc','rumor']),
    text: z.string(), refs: z.array(LoreIdSchema).default([]),
  })),
  constraints: z.array(z.string()).default([]),   // 例："本季东苍不得发生宗门覆灭级事件"
});
// 上行：下层 → 上层 / 合议
export const ClaimSchema = z.strictObject({
  id: text, op: DeltaOpSchema, keys: z.array(text),           // keys 由代码按 §2.7 规则推导，模型给出的仅作参考
  confidence: z.number().min(0).max(1), rationale: z.string(),
  atomicGroup: text.optional(),                               // 同组提案要么全过要么全拒
});
export const ScopeReportSchema = z.strictObject({
  scope: ScopeIdSchema, season: count,
  digest: z.string(),                                         // 本作用域本季叙述摘要（供上层与下季自身延续）
  claims: z.array(ClaimSchema),
  news: z.array(NewsDraftSchema).default([]),
  jadeSeeds: z.array(z.strictObject({ sender: text, gist: z.string() })).default([]),
  upward: z.array(z.strictObject({ to: ScopeIdSchema, text: z.string() })).default([]),  // 需上层知晓的事
});
export const ActorPlanSchema = ScopeReportSchema.extend({ intent: z.string(), mood: MoodStateSchema.optional() });
```

- 每个作用域本季的 `ScopeReport` 存入 `scope_reports`（save-v4），下季同一作用域的窗口读取**自己**上一季的报告作为延续记忆——每个作用域有独立、纯净的历史。

### 2.7 分区并行合议（防止全天下提案塞爆一个窗口）

```mermaid
flowchart TD
  A["全部 L1–L3 Claim"] --> B["策略校验（DELTA_POLICY、节奏表、作用域权限）"]
  B --> C["按资源键分组（代码）"]
  C --> D{"同键是否不可交换冲突？"}
  D -- 否 --> E["确定性合并：可交换累加/封顶、追加去重"]
  D -- 是 --> F["并查集聚成冲突簇"]
  F --> G{"确定性优先级能否裁决？"}
  G -- 能 --> E
  G -- 不能 --> H{"簇的作用域最近公共祖先"}
  H -- 某个域 --> I["council.cluster（域内视野）"]
  H -- 天道根 --> J["council.cluster（世界视野）"]
  I --> K["council.region ×域（并行）：域摘要 + 新闻"]
  J --> L["council.world：只读各域摘要 + 跨域簇裁决 + 事实账本"]
  E --> K
  K --> L
  L --> M["chronicle ∥ 传音 → 单写者原子落账"]
```

**资源键推导**（`domain/world/claims.ts`，纯函数）：

| 操作 | 资源键 | 可交换？ |
|---|---|---|
| `location.move` | `ent:<id>:loc` | 否 |
| `realm.set` | `ent:<id>:realm` | 否 |
| `life.end` | `ent:<id>:alive` | 否 |
| `item.add` / `item.remove`（唯一物品） | `item:<id>:owner` | 否 |
| `item.add`（可叠加物品） | `inv:<owner>:<item>` | 是（累加） |
| `overlay.set` | `lore:<id>:<field>` | 否 |
| `flag.set` | `flag:<key>` | 否 |
| `relation.step` | `rel:<a>|<b>` | 是（同季累计封顶 ±2） |
| `mood.shift` | `ent:<id>:mood` | 否（但按优先级确定性裁决） |
| `bond.add` | `bond:<a>|<b>|<kind>` | 追加去重 |
| `entity.spawn` | — | 追加 |

**确定性优先级**（能裁就不调 AI）：已冻结的前台裁定事实 > `macro.tiandao` 约束 > 本人 `actor.npc` 对**自身**的提案（他人对其不可交换字段的提案需仲裁）> L1 > L2。同级、跨主体的不可交换冲突才进 `council.cluster`。

**簇窗口纯净度**：`council.cluster` 只含本簇涉及的主体资料、相关 Claim 原文与理由、相关作用域的 directive；域内簇只给域里视野，跨域簇给全里视野。`council.world` **永远只读摘要**，因此世界规模增长不会让它变脏。

---

## 3. 并发 AI 角色谱系与窗口契约

### 3.1 角色注册表（`packages/shared/src/agents.ts`，新增；21 个角色）

```ts
export const AGENT_ROLES = [
  // 前台（8）
  'intent_gate', 'probe.lore', 'probe.undercurrent', 'probe.memory', 'steward.scene', 'npc_intent', 'tiandao_judge', 'narrator',
  // 记忆（2）
  'extractor', 'memory_compactor',
  // 陪伴（2）
  'npc_companion', 'npc_life',
  // 世界推演（9）
  'macro.tiandao', 'macro.region', 'macro.location', 'macro.faction', 'actor.npc',
  'council.cluster', 'council.region', 'council.world', 'chronicle.historian',
] as const;
export const AGENT_FAMILIES = {
  front: ['intent_gate','probe.lore','probe.undercurrent','probe.memory','steward.scene','npc_intent','tiandao_judge','narrator'],
  memory: ['extractor','memory_compactor'],
  companion: ['npc_companion','npc_life'],
  world: ['macro.tiandao','macro.region','macro.location','macro.faction','actor.npc',
          'council.cluster','council.region','council.world','chronicle.historian'],
} as const;
export const LEGACY_ROLE_ALIAS = {   // 旧绑定 / 旧子 profile 兼容
  season_director: 'family:world', 'season_director.region': 'macro.region',
  'season_director.npc_batch': 'actor.npc', 'season_director.chief': 'council.world',
  'season_director.historian': 'chronicle.historian', workshop_writer: null, workshop_critic: null,
} as const;
```

每个角色一条 `RoleSpec`：`{ role, family, nameZh, scopeKind, secret: 'none'|'unlocked'|'self'|'region'|'full', lane: 'gate'|'wait'|'none', priority, defaults: { focusTokens, maxOutputTokens }, output, cachePlan, purity: ScopeRule, fallback }`。**唯一权威**：路由、调度、纯净度守卫、Inspector、设置页都从它派生。

### 3.2 角色契约总表

> 视野：**表** / **已解锁** / **自身里**（本人秘密）/ **域里**（本域 + global）/ **全里**。
> 预算：所有角色**窗口默认 1,000,000 Token**（受所选模型实际窗口钳制）；表中为"聚焦推荐预算 / 输出上限"默认值，均可配。
> 前台等待：**等齐** = 默认模式主笔等它 settled；**门** = 前置门；**—** = 不参与前台。

| 角色 | 作用域与职责 | 输入白名单（属于本作用域的给全，其余一律不放） | 视野 | 聚焦 / 输出 | 输出契约 | 前台 | 失败降级 |
|---|---|---|---|---|---|---|---|
| `intent_gate` | 意图分诊（本地正则不确定时） | Z1 精简 + 近 2 楼 + 输入 | 无词条 | 20k / 320 | `IntentProposal` | 门 | `daily` |
| `probe.lore` ×k | 一个知识分片：判定该分片中哪些条目与本场相关、给多完整 | 本分片候选（默认总池 300 条按分片切分）的完整表层 + 场景戳 + 输入 + 近 6 楼 | 表 + 已解锁 | 300k / 8k | `LorePicks {picks:[{id, granularity, relevance, why}]}`（无条数上限） | 等齐 | 确定性排序 + 相关度门槛 |
| `probe.undercurrent` | 本场暗线：读相关里层，写暗线引导；提出可解锁建议 | 候选池中 has_secret 条目的完整里层；在场人物 / 当前地点经 `canon_refs` secret 段相连的里层；盲盒弧状态；已解锁表 | **全里** | 300k / 8k | `Undercurrent {hint: string（不设上限）, sourceIds, unlockSuggest[], arcClues[]}` | 等齐 | `hint=null` |
| `probe.memory` | 长线记忆与伏笔回溯 | 摘要金字塔（L1–L3）、玩家与在场人物的羁绊 / 事实 / 情节记忆、未了盲盒线索、相关历史传音 | 表 | 300k / 8k | `Recall {callbacks:[{ref, text, why}], continuity:[warning]}` | 等齐 | 空回溯 |
| `steward.scene` | 当前地点的此时此景 | 地点完整表层卡；所在地点最近 `scope_reports`；节气 / 时辰 / 天象；本地已到达新闻；离场事件 | 表 + 已解锁 | 150k / 4k | `SceneAmbience {sensory, crowd, weather, rumors[], offstage[]}` | 等齐 | 由地点卡静态生成 |
| `npc_intent` ×N（N = 在场活跃人物数，**无上限**） | 一个在场人物此刻的立场、想要、情绪 | 本人完整卡（表 + 自身里）；本人与玩家及在场他人的关系阶段（他人只给"名 + 表层名片"）；本人情节记忆；本人上次 `ActorPlan`；近 6 楼；输入 | 自身里 | 150k / 2k | `NpcIntent {npcId, stance, desire, beat, emotion, withhold}` | 等齐 | 由人设卡生成默认意图 |
| `tiandao_judge` | 本回合天道裁定（已有）+ 解锁提案 | 现有输入 + 与裁定相关的完整里层 + undercurrent 的 `unlockSuggest`（若已到） | 全里 | 300k / 4k | `RulingProposal` + `unlock?[]` | 等齐（非日常） | 保守 `soften` |
| `narrator` | 写玩家可感知的正文 | Z1 + 场景稳定块 + 历史 + 选中完整摘录 + 简报 + 输入 | 表 + 已解锁 + 暗线引导 | 200k / 8k | `quote_speaker` 流式 | 首字 | 错误流可重试 |
| `extractor` | 选定回复后抽取增量与记忆 | 输入 + 定稿回答 + 冻结裁定 + 状态快照 | 表 | 100k / 4k | `Extraction` | — | 记录失败 |
| `memory_compactor` | 场景 / 季度 / 一世摘要；人物情节记忆 | 一段原始楼层 + 既有摘要 + 相关人物表层卡 | 表 | 300k / 8k | `MemoryDraft` | — | 保留原楼层、重试 |
| `npc_companion` | 一人一窗写传音 | 本人完整卡（表 + 自身里）+ 双方共同经历 + 本人所在地已到达新闻 | 自身里 | 150k / 2k | 文本 | — | 跳过、重试 |
| `npc_life` | 一人一窗在线日常 | 本人完整卡、本人记忆、本人上次 `ActorPlan`、所在地已到达新闻、所在地点最近报告、场景锁状态 | 自身里 | 150k / 2k | `LifeTick {log, mood?, contact, jadeSeed?, proposals[]}` | — | 无操作 |
| `macro.tiandao` | 三界总势、灵历天象、域外寂潮节律、九真仙微息、跨界机缘大潮 | 上季世界天机录与自身上季报告、全局 flag、盲盒弧、天魔事件链、事实账本、正典总纲 / 纪元 / 真仙相关里层 | 全里 | 500k / 16k | `ScopeReport` + `directives[]`（发往 L1） | — | 平稳一季默认计划 |
| `macro.region` ×域 | 一域总势 | 天道 directive；本域总纲与地理 / 势力史料；本域上季报告；本域已到达新闻；本域覆盖层 | 域里 | 400k / 16k | `ScopeReport` + `directives[]`（发往本域 L2） | — | 本域平稳空报告 |
| `macro.location` ×活跃地点 | 一地风物、市井异动、传闻发酵 | 域 directive；本地完整卡与相邻地名；本地上季 / 上次报告；本地驻留人物的**表层名片**；本地已到达新闻 | 表 + 本地相关里层（域里子集） | 150k / 8k | `ScopeReport` + `directives[]`（发往驻留人物） | — | 空报告 |
| `macro.faction` ×活跃势力 | 一个宗门 / 圣地 / 世家的山门事务 | 域 directive；本势力完整卡与秘辛；本势力上季报告；成员**表层名片**与职位；本势力相关关系边 | 本势力里层 | 200k / 8k | `ScopeReport` + `directives[]`（发往成员） | — | 空报告 |
| `actor.npc` ×活跃人物 | 一人一窗的本季行动 | 本人完整卡（表 + 自身里）；本人记忆与上季 `ActorPlan`；所在地点与所属势力的 directive；所在地已到达新闻；关系对象只给"名 + 表层名片 + 阶段" | 自身里 | 150k / 8k | `ActorPlan` | — | 空计划（安稳度日） |
| `council.cluster` ×冲突簇 | 仲裁一个冲突簇 | 本簇 Claim 原文与理由；涉及主体的资料；相关 directive；事实账本相关行 | 域里或全里（按簇作用域） | 150k / 8k | `ClusterRuling {accepted[], rejected[{id, reason}], amended[]}` | — | 按确定性优先级裁决 |
| `council.region` ×域 | 域内小合议：汇总本域已通过提案与簇裁决 | 本域通过 Claim 摘要、本域簇裁决、本域 L1–L3 `digest` | 域里 | 300k / 16k | `RegionDigest {digest, news[], upward[]}` | — | 代码拼接摘要 |
| `council.world` | 总合议：跨域一致性 | 各域 `RegionDigest` + 跨域簇裁决 + 事实账本 + 天道报告 | 全里 | 400k / 16k | `WorldDigest {digest, vetoes[{claimId, reason}], facts[]}` | — | 整季 `failed`，断点重跑 |
| `chronicle.historian` ×作用域 | 世界 / 各域 / 个人天机录 | 对应作用域定稿事件的**表层口径** + 玩家可见范围 | 表 + 已解锁 | 200k / 16k | 文本 | — | 结构化条目列表 |

> 纯代码组件：确定性召回、简报装配器、剧透守卫、纯净度守卫、信息差投递、活跃度扫描、步骤图规划、冲突簇计算、合并队列、预算钳制器。

### 3.3 简报 v3（主笔唯一的资料入口，取消一切长度死限）

```ts
export const NarratorBriefSchema = z.strictObject({
  v: z.literal(3), userNodeId: text, sceneEpoch: count,
  verdict: z.strictObject({ verdict: VerdictEnum, guidance: z.string() }).nullable(),
  lore: z.array(z.strictObject({ id: LoreIdSchema, granularity: GranularitySchema, relevance: z.number() })),
  cast: z.array(NpcIntentSchema),                 // 在场多少人就多少条
  ambience: SceneAmbienceSchema.nullable(),
  recall: z.array(z.strictObject({ ref: text, text: z.string(), why: z.string() })),
  hint: z.string().nullable(),                    // 暗线引导：单回合次抛、不进长期历史、不设字数上限
  news: z.array(z.strictObject({ newsId: text, text: z.string() })),
  arcClues: z.array(z.strictObject({ arcId: text, clue: z.string() })),
  degraded: z.array(z.string()),                  // 例 'probe.lore#2:timeout'、'npc_intent:<id>:error'
});
```

- 简报冻结到 `turn_briefs`（swipe / continue 复用，零次重算）；**暗线引导只存在于简报与本回合主笔窗口，不写入 `nodes`、摘要或记忆**（次抛），Inspector 可查看。
- `lore[]` 正文由代码经 `publicBody()` / `unlockedSecret()` 取出；主笔路径不存在取未解锁里层的 API。
- 装配按 relevance 降序直到 `narrator.focusTokens`；被聚焦预算挡下的条目记 `focus_clamped`（提示可调，不是错误）。

### 3.4 主笔窗口布局（防碎缓存）

| 顺序 | 区 | 内容 | 缓存 | 变化频率 |
|---|---|---|---|---|
| 1 | Z1 | z1-core + 角色职责 + 静态模板 + 常驻法则 | **BP1** | 几乎不变 |
| 2 | Z2 | **场景稳定块**：地点完整卡 + 所在域概况 + 在场人物完整表层卡（及已解锁里层），按 `sceneEpoch` 生成 | **BP2** | 换地点 / 换人时 |
| 3 | history | 阶梯历史（宽预算下可放宽楼数） | **BP3** | 尾部增长 |
| 4 | injection d1 | 状态行 + 选中完整摘录（扣除 Z2 已有）+ 已到达传闻 + 记忆回溯 | 无 | 每回合 |
| 5 | user | 本次输入 | 无 | 每回合 |
| 6 | injection d0 | 天道接梗 + 地点氛围 + 全部在场人物意图卡 + 暗线引导 + 盲盒线索 + 输出规则 | 无 | 每回合 |

**同作用域跨调用复用前缀**：每个作用域窗口 = `Z1(角色职责，同角色完全一致)` → `BP1` → `作用域常驻块(本人/本地/本宗的完整卡与长期记忆，按 scopeEpoch 稳定)` → `BP2` → 动态段。于是同一人物的 `npc_intent`、`npc_life`、`actor.npc` 多次调用都能命中自己的常驻块缓存。

### 3.5 逐角色模型配置 Schema 与路由改造

#### 3.5.1 本地配置 v2（`data/config.json`）

```ts
const TargetSchema = z.strictObject({ channel: text, model: text });
const BindingSchema = TargetSchema.extend({ fallback: z.array(TargetSchema).default([]) });
const Tokens = (min: number, max: number) => z.int().min(min).max(max);

export const RoleContextSchema = z.strictObject({
  windowTokens: Tokens(8_000, 2_000_000).optional(),       // 缺省 = context.defaultModelWindowTokens
  focusTokens: Tokens(0, 2_000_000).optional(),            // 聚焦推荐预算；缺省 = RoleSpec.defaults（§3.2）
  maxOutputTokens: Tokens(64, 128_000).optional(),
});
export const ContextConfigSchema = z.strictObject({
  defaultModelWindowTokens: Tokens(32_000, 2_000_000).default(1_000_000),   // 默认按 100 万窗口建模
  roles: z.partialRecord(AgentRoleSchema, RoleContextSchema).default({}),
  lorePool: z.int().min(20).max(20_000).default(300),       // 确定性召回交给 probe.lore 的总候选数
  loreShards: z.union([z.literal('auto'), z.int().min(1).max(64)]).default('auto'),
  minRelevance: z.number().min(0).max(1).default(0.35),
});
export const FrontPipelineConfigSchema = z.strictObject({
  mode: z.enum(['wait_all', 'soft_deadline']).default('wait_all'),
  safetyTimeoutMs: z.int().min(5_000).max(300_000).default(30_000),
  softDeadlineMs: z.int().min(0).max(30_000).default(1_800),
  // 无 npcIntentMax：在场多少人就开多少路
});
export const LocalConfigV2 = z.strictObject({
  configVersion: z.literal(2),
  channels: ChannelSettingsRequestSchema.default([]),     // 新增可选 maxConcurrent（1..1024）与 models[].contextWindowTokens
  defaults: BindingSchema.nullable().default(null),
  families: z.partialRecord(z.enum(['front','memory','companion','world']), BindingSchema).default({}),
  roles: z.partialRecord(AgentRoleSchema, BindingSchema).default({}),
  roleTuning: z.partialRecord(AgentRoleSchema, z.strictObject({
    enabled: z.boolean().optional(),                      // 可关：npc_life、macro.location 常态模式、memory_compactor；前台与季度主干不可关
    temperature: z.number().min(0).max(2).optional(),
    thinking: z.enum(['off','low','medium','high']).optional(),
  })).default({}),
  context: ContextConfigSchema.default({}),
  frontPipeline: FrontPipelineConfigSchema.default({}),
  concurrency: z.strictObject({
    perChannelDefault: z.int().min(1).max(1_024).default(32),
    seasonMaxParallel: z.int().min(1).max(1_024).default(64),
    backgroundMaxParallel: z.int().min(1).max(1_024).default(16),
    // 前台不设单独上限：全部 lane 同时发出，只受通道上限约束
  }).default({}),
  npcLife: z.strictObject({
    enabled: z.boolean().default(true),                   // 仅在线运行是硬规则，不提供离线选项
    perActorIntervalMin: z.int().min(1).max(1_440).default(30),
    globalPerHour: z.int().min(1).max(100_000).nullable().default(null),  // null = 不封顶
    actorTierFloor: z.enum(['S','A','B','C']).default('A'),
  }).default({}),
  ambient: z.strictObject({
    enabled: z.boolean().default(true),
    locationIntervalMin: z.int().min(1).max(1_440).default(30),
    scope: z.enum(['current_region', 'all_active']).default('current_region'),
  }).default({}),
  world: z.strictObject({
    actorTierFloor: z.enum(['S','A','B','C']).default('B'),   // 季度一人一窗的活跃门槛；C = 全员开窗
    regionScopes: z.array(ScopeIdSchema).optional(),          // 缺省取作用域树全部 L1/L1'
  }).default({}),
  budgetChars: BudgetCharsSchema.default(15_000),           // 旧字段，仅 v1 兼容换算
});
```

- `BudgetCharsSchema` 放宽为 `z.int().min(8_000).max(4_000_000)`，降级为 v1 兼容字段（升级时若用户改过，换算为 `context.roles.narrator.focusTokens`）。
- **v1 → v2 自动升级**：`bindings.narrator` → `defaults`（无则取第一个绑定）；`bindings.<profile>` 同名 → `roles`；`bindings.season_director` → `families.world`；`workshop_*` 丢弃并记日志。`PUT /api/profiles/:id/binding` 保持可用。

#### 3.5.2 解析与钳制

```
模型解析：roles[role] → families[familyOf(role)] → defaults → RouterError('param', { hint: 'no_model_for_role' })
窗口钳制：effectiveWindow = min(role.windowTokens ?? defaultModelWindowTokens,
                               channels[].models[].contextWindowTokens ?? defaultModelWindowTokens) − maxOutputTokens − 2%
聚焦钳制：effectiveFocus  = min(role.focusTokens, effectiveWindow − 固定区实际占用)
```

- 返回 `{ chain, source }`；钳制发生时 Inspector 记 `clampedTo` 与不确定项 `window_clamped_by_model`（复用 P4），设置页提示"所选模型窗口小于设定"。
- `ModelCall` 新增必填 `role` 与可选 `scope`（写入遥测）；裁判保守降级改按 `RoleSpec.fallback === 'conservative'`。
- `PriorityQueue` 改逐通道上限函数，`updateSettings` 热更新不清队；同一调用的 `priority` 透传。
- 预算单位：配置与 Inspector 用 Token；装配器内部按字数分配，换算用 `estimateInputTokens`（`router.ts` L133），未知模型按 1 字 ≈ 1 Token。`ProfileSpec.budget` 四槽改按 `effectiveFocus` 比例缩放。

#### 3.5.3 公开 API 与设置页两层结构（D5）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/settings/roles` | `{ defaults, groups:[{family, nameZh, binding, roles:[{role, nameZh, advanced:true, scopeKind, lane, secret, effective:{channel, model, source}, context:{windowTokens, focusTokens, maxOutputTokens, clampedTo?}, tuning}]}] }`（永不含密钥） |
| PUT | `/api/settings/defaults` | 全局默认模型 |
| PUT | `/api/settings/families/:family` | 一组（`null` = 回落默认） |
| PUT | `/api/settings/roles/:role` | 单个角色（`null` = 回落所在组 → 默认） |
| PUT | `/api/settings/context` | `context` + `frontPipeline` |
| PUT | `/api/settings/concurrency` | `concurrency` + `npcLife` + `ambient` + `world` |

首屏：全局默认模型 + 前台 / 记忆 / 陪伴 / 世界推演 4 组；"高级"折叠区展开全部 21 个角色，各显示生效来源。

### 3.6 纯净度守卫（把"不串戏"做成代码约束）

- 每个装配出的窗口携带 `scope` 与 `ScopeRule`（来自 `RoleSpec.purity`）。装配器在发送前调用 `assertPurity(window)`：
  - 列出窗口内引用的所有词条 ID、实体 ID、作用域 ID；
  - 对照规则计算允许集合（如 `actor:<x>` 允许：本人全部资料、关系对象的表层名片、所在地点 / 所属势力的 directive 文本、所在地已到达新闻）；
  - 出现不在允许集合内的**私密资料**（他人自身里、他地 / 他宗里层、他人情节记忆）→ 抛错（测试与开发模式）/ 剔除并记 Inspector 不确定项 `purity_violation`（生产模式）。
- 守卫作用于全部 21 个角色，C4 / C5 / C6 都有对应测试。

---

## 4. 母库表里分层导入器、引用图谱、作用域树与新境界口径

### 4.1 正典结构事实（导入器的输入契约）

- `canon_index.json`：`entries[262]` 含 `id`（`WY-V01-COS-001`）、`title`、`volume`、`file`、`category`（14 家族：COS/REL/CUL/PAT/ERA/IMM/ART/RLM/GEO/CAL/FAC/FIG/PRV/LEX）、`category_label`、`layer_mode`、`has_surface/has_inner/has_expansion_block`、`vol11_fields`、`refs[]`、`slots[]`、`line_start/line_end`、`entry_sha256`；`slot_registry`；`volume_stats[].sha256`。
- 章节头 15 种，归一规则（**未知章节头 = 导入失败，不猜**）：

| 章节头 | 归入 | 次数 |
|---|---|---|
| 【表 · 公开传闻 / 当代流传】、【表 · 俗世认知】、【表层流传原句 / 奇闻】、【流传地域】 | `public` | 137 / 25 / 44 / 44 |
| 【里 · 真史密档 / 大道本相】、【里 · 大道实相】、【里 · 真史密档 / 宗门秘辛】、【里 · 真史密档 / 渊源实录】、【里层对应真史密档真相】 | `secret` | 115 / 25 / 20 / 2 / 44 |
| 【大道实相】、【规则详述】、【体系详述】、【词条详述】 | 按 `layer_mode` + 映射表 | 22 / 13 / 12 / 9 |
| 【脉络与扩写留白】、【关联卷册与伏笔用途】 | `meta` | 218 / 44 |

- `规范词条`（卷十二）与无表层 `正文实录` 默认详述归 `public`、`normative=1`，受映射表覆写。**卷十二默认归属（定稿）**：LEX-001～005（古神道统 / 十二纪年表 / 九尊真仙 / 九器 / 九境秘境）→ `secret`，表层由导入器生成"标题 + 归属"一行；LEX-006～010（舆图消歧 / 势力名录 / 境界品阶 / 灵历泉货 / 红线铁律）→ `public`。

### 4.2 world-v2 结构

> world 库不承载玩家数据，可由 `content/seeds` + `世界观正典/` 完整重建：`migrateWorldMaster` 对 v1 执行 SQLite 12 步表重建（单事务）；`pnpm world:build` 全量生成并原子替换。

```sql
-- 1) 表里物理分层
CREATE TABLE lore_secrets (
  entry_id   TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  gate_json  TEXT NOT NULL CHECK (json_valid(gate_json)),
  leak_terms TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(leak_terms)),
  body_len   INTEGER GENERATED ALWAYS AS (length(body)) STORED
) STRICT;
-- lore_entries 重建：去掉 content_secret / secret_gate / secret_len；新增
--   source ('seed'|'canon')、canon_id UNIQUE、has_secret、normative、content_hash、public_tokens

-- 2) 品类扩容：lore_categories.ord 放宽到 1..40，division 增 'canon'；新增 14 个 canon_* 品类（CanonBodySchema）

-- 3) 分层引用边
CREATE TABLE canon_refs (
  src TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  dst TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('index','public','secret','meta')),
  occurrences INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (src, dst, section)
) STRICT;
CREATE INDEX idx_canon_refs_dst ON canon_refs(dst, section);

-- 4) 扩写槽位与导入账本
CREATE TABLE canon_slots (slot_id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, direction TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled')),
  filled_by TEXT REFERENCES lore_entries(id)) STRICT;
CREATE TABLE canon_imports (batch_id TEXT PRIMARY KEY, index_sha256 TEXT NOT NULL, plan_sha256 TEXT NOT NULL,
  added INTEGER NOT NULL, changed INTEGER NOT NULL, removed INTEGER NOT NULL, unchanged INTEGER NOT NULL,
  lore_revision_after INTEGER NOT NULL, imported_at TEXT NOT NULL) STRICT;

-- 5) 作用域树（宏观层级的静态骨架）
CREATE TABLE scopes (
  id        TEXT PRIMARY KEY,                    -- 'heaven' / 'region:dongcang' / 'subregion:difu' / 'location:<loreId>' / 'faction:<loreId>'
  level     INTEGER NOT NULL CHECK (level BETWEEN 0 AND 2),
  kind      TEXT NOT NULL CHECK (kind IN ('heaven','region','subregion','location','faction')),
  parent    TEXT REFERENCES scopes(id),
  lore_id   TEXT REFERENCES lore_entries(id),
  region    TEXT NOT NULL,                       -- 映射回 lore_entries.region 的 6 值（外海 → 'global' + scope 区分）
  cross_region INTEGER NOT NULL DEFAULT 0 CHECK (cross_region IN (0,1))   -- 万妖圣庭、东溟龙宫等
) STRICT;
CREATE TABLE scope_members (                     -- 哪些词条属于哪个作用域（纯净度守卫与窗口装配的依据）
  scope_id TEXT NOT NULL REFERENCES scopes(id) ON DELETE CASCADE,
  lore_id  TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  role     TEXT NOT NULL CHECK (role IN ('self','resident','member','landmark','history','secret_lore')),
  PRIMARY KEY (scope_id, lore_id, role)
) STRICT;
CREATE INDEX idx_scope_members_lore ON scope_members(lore_id);
```

- FTS 仍只索引表层；里层不建全文索引。`relations(sections)`：表层视野只遍历 `index/public` 段；元数据索引中未在表层出现的引用保守降级为 `secret` 段并列入导入报告。
- 作用域树生成：L1/L1' 来自 `content/scope-tree.json`（四域、中天、天庭、地府、外海）；L2 地点来自 GEO 与 `location_city`/`secret_realm` 词条，L2 势力来自 FAC 与 `sect_force` 词条（含万妖圣庭、东溟龙宫，标 `cross_region`）；`scope_members` 由 `location_id/faction_id`、`canon_refs` 与映射表推导。导入报告列出无法归属的词条。

### 4.3 导入器规格（`domain/lore/write/canon-import.ts` + `pnpm canon:import [--dry-run] [--rebuild]`）

1. **校验**：`validate_canon.mjs --json` 必须 `ok`；每卷 `sha256` 与 `volume_stats` 一致。
2. **解析**：按行区间切条 → 元数据块 → 章节分流 → `[[ref:ID]]` 及所在章节 → `SLOT:` 与扩写方向。
3. **映射**（`content/canon-mapping.json`，可单条覆写）：`id = canonId.toLowerCase()`；`category = 'canon_' + family`；`region` 按 `category_label` 前缀；`importance`、`activation`、`keys`（标题 + 卷十二消歧义别名）、`summary_compact`、`realm_visibility`（中天默认 9 = 人仙，实现"中天事件按境界解锁"）、`public_tokens`；里层 `gate_json = {"flags":["secret.<id>"]}`，解锁即 `flag.set secret.<id> = 'full'`（复用 `flag.set` 与 `gates.ts`，随分支回滚）。
4. **`leak_terms` 精准抽取**：候选为里层中 `**加粗**` / `「」` / `《》` 标出的专名；必须 ① 不在本条表层、② 不在全库任何表层（含卷十一古谚原句）、③ ≥3 字、④ 非通用高频词（全库文档频率 ≥5% 剔除）；每条至多 12 个；报告列全量供抽查；映射表可加白 / 加黑。
5. **增量**：按 `entry_sha256`；变更 `version+1` + `lore_history`；消失置 `deprecated`；单事务；有变化才 `lore_revision+1`；引擎经 `refreshLore()` 热感知。作用域树随之增量更新。
6. **规模**：离线 CLI；游戏进程只读。

### 4.4 新境界口径与平滑迁移（D2：13 大境 × 4 小期）

```ts
export const REALM_MAJORS = ['lianqi','zhuji','jindan','yuanying','huashen','lianxu','heti','dacheng','dujie',
  'renxian','dixian','tianxian','zhenxian'] as const;                 // rank 0..12 = realm_visibility 0..12，DB CHECK 不动
export const REALM_PHASES = ['early','middle','late','peak'] as const; // 初期/中期/后期/圆满
export const RealmStageSchema = z.preprocess(normalizeLegacyRealm, z.enum(REALM_MAJORS));
// EntityState 增 realmPhase；REALM_LADDER 含寿元 / 九问 / lethal（合体起），数据取自 WY-V12-LEX-008
export const CRAFT_RANKS = ['chukui','qiaoshou','dajia','zongshi','shengshou','xianshi'] as const;  // 百艺六阶（以正典为准）
export const ART_GRADES = ['fanfa','lingfa','xuanfa','daofa','xianfa','taigu'] as const;
export const TREASURE_GRADES = ['fanqi','lingqi','fabao','tongtian','xianqi','zhenjie'] as const;
export const VEIN_GRADES = ['fanmai','lingmai','baomai','shengmai','zumai'] as const;
export const YAO_STAGES = ['kailing','tongmai','yaodan','huaxing','yaowang','yaozun','yaosheng','yaoxian'] as const;
export function realmLabel(major, phase) // '金丹后期'；zhenxian 显示 '真仙·超脱'（不分小期）
```

| 旧值 | 新大境 | 小期 | 旧可见度 → 新 |
|---|---|---|---|
| `lianqi_1..3` / `4..6` / `7..8` / `9` | `lianqi` | early / middle / late / peak | 0 / 1..3 / 4..5 / 6 → 0 |
| `zhuji` / `jindan` / `yuanying` | 同名 | early | 7/8/9 → 1/2/3 |
| `renxian` / `dixian` / `tianxian` | 同名 | early | 10/11/12 → 9/10/11 |
| 法宝 `faqi`/`lingqi`/`fabao`/`natal`/`xianqi` | `fanqi`/`lingqi`/`fabao`/`fabao`+`natal:true`/`xianqi` | — | — |

- 封印数据（基线、封印增量、尝试账本）有禁止更新触发器 → `z.preprocess` 读时归一、写时只写新值；`entities.state_json` 在 save-v4 迁移中一次性归一重写；`normalizeAttemptKey` 处理冷却 key。
- `pace-table.json` v2：13 大境 × 4 小期；物品上限 炼气/筑基 `lingqi`、金丹/元婴 `fabao`、化神→渡劫 `tongtian`、四仙 `xianqi`；`zhenjie` 永不由等级放开。种子库按表改写。晋升逐小期，`realm.set` 携带 `{to, phase}`。

### 4.5 save-v4（只加表 / 加列，不改写封印数据）

```sql
CREATE TABLE agent_tasks (
  id TEXT PRIMARY KEY, role TEXT NOT NULL, scope TEXT, kind TEXT NOT NULL,
  scope_key TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, input_hash TEXT NOT NULL,
  base_head TEXT, base_seq INTEGER, priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 3),
  status TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','superseded','abandoned')),
  attempts INTEGER NOT NULL DEFAULT 0, lease_until_ms INTEGER,
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)), error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at_ms INTEGER
) STRICT;
CREATE INDEX idx_tasks_runnable ON agent_tasks(status, priority, created_at);
CREATE INDEX idx_tasks_rate ON agent_tasks(role, scope, finished_at_ms);

CREATE TABLE proposal_queue (
  seq INTEGER PRIMARY KEY, task_id TEXT REFERENCES agent_tasks(id), source TEXT NOT NULL, scope TEXT,
  ops_json TEXT NOT NULL CHECK (json_valid(ops_json)), read_set_json TEXT NOT NULL CHECK (json_valid(read_set_json)),
  status TEXT NOT NULL CHECK (status IN ('queued','applied','rebased','deferred','rejected')),
  reason TEXT, bind_node TEXT REFERENCES nodes(id), created_at TEXT NOT NULL, decided_at TEXT
) STRICT;
CREATE INDEX idx_proposals_queued ON proposal_queue(status, seq);

CREATE TABLE scene_locks (entity_id TEXT PRIMARY KEY, scene_epoch INTEGER NOT NULL, head_at_lock TEXT NOT NULL, locked_at TEXT NOT NULL) STRICT;
CREATE TABLE deferred_effects (id INTEGER PRIMARY KEY, entity_id TEXT NOT NULL, proposal_seq INTEGER NOT NULL REFERENCES proposal_queue(seq),
  release_on TEXT NOT NULL CHECK (release_on IN ('scene_exit','season_commit')), created_at TEXT NOT NULL) STRICT;
CREATE TABLE turn_briefs (user_node TEXT PRIMARY KEY REFERENCES nodes(id), brief_gz BLOB NOT NULL, created_at TEXT NOT NULL) STRICT;

-- 每个作用域独立、纯净的延续记忆
CREATE TABLE scope_reports (
  scope TEXT NOT NULL, season_index INTEGER NOT NULL, source TEXT NOT NULL CHECK (source IN ('season','ambient','life')),
  report_json TEXT NOT NULL CHECK (json_valid(report_json)), job_id TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (scope, season_index, source, created_at)
) STRICT;
CREATE TABLE scope_directives (
  job_id TEXT NOT NULL, from_scope TEXT NOT NULL, to_scope TEXT NOT NULL,
  directive_json TEXT NOT NULL CHECK (json_valid(directive_json)), PRIMARY KEY (job_id, from_scope, to_scope)
) STRICT;
CREATE TABLE season_clusters (
  job_id TEXT NOT NULL, cluster_id TEXT NOT NULL, scope TEXT NOT NULL, claim_ids_json TEXT NOT NULL CHECK (json_valid(claim_ids_json)),
  resolution TEXT NOT NULL CHECK (resolution IN ('deterministic','council','pending')), ruling_json TEXT CHECK (ruling_json IS NULL OR json_valid(ruling_json)),
  PRIMARY KEY (job_id, cluster_id)
) STRICT;
ALTER TABLE sim_jobs ADD COLUMN plan_json TEXT CHECK (plan_json IS NULL OR json_valid(plan_json));   -- 动态步骤图快照

CREATE TABLE news_ledger (
  id TEXT PRIMARY KEY, season_index INTEGER NOT NULL, origin_scope TEXT NOT NULL, origin_region TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('local','regional','world','zhongtian')),
  importance TEXT NOT NULL CHECK (importance IN ('S','A','B')),
  public_text TEXT NOT NULL, omen_text TEXT, min_realm_rank INTEGER NOT NULL DEFAULT 0,
  lore_ref TEXT, job_id TEXT, created_at TEXT NOT NULL
) STRICT;
CREATE TABLE news_receipts (news_id TEXT NOT NULL REFERENCES news_ledger(id), observer TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('jade','presence','system')), jade_id TEXT, season_index INTEGER NOT NULL,
  PRIMARY KEY (news_id, observer)) STRICT;

CREATE TABLE fortune_arcs (id TEXT PRIMARY KEY, source_ref TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('latent','noticed','active','dormant','resolved')),
  ignored_count INTEGER NOT NULL DEFAULT 0, clues_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(clues_json)),
  created_season INTEGER NOT NULL, updated_seq INTEGER) STRICT;

CREATE TABLE activity_scores (entity_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('actor','location','faction')),
  score REAL NOT NULL, tier TEXT NOT NULL CHECK (tier IN ('S','A','B','C')), season_index INTEGER NOT NULL) STRICT;
ALTER TABLE entities ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE llm_calls ADD COLUMN role TEXT;
ALTER TABLE llm_calls ADD COLUMN scope TEXT;
ALTER TABLE llm_calls ADD COLUMN task_id TEXT;
-- save_meta 新键：'arc_visibility' = 'blind'（默认）|'transparent'
```

- `upgradeSaveV4` 同 v2/v3 模式；`SAVE_SCHEMA_VERSION = 4`；`state_flags` 复用于解锁与设置。

---

## 5. 并发安全与状态一致性

### 5.1 风险本质：逻辑竞态，不是 SQLite 写锁

`node:sqlite` 同步事务在事件循环上原子执行，不存在交错；风险在 `await` 间隙读到旧状态。工程约束：前台流式期间合并队列每次 drain ≤1 条、单事务 <5ms；季度大落账只在季度任务中执行；大窗口组装是 CPU 工作，单窗口组装须 <50ms（C4 基准守住），数百个季度窗口的组装分批让出事件循环（每批后 `setImmediate`）。

### 5.2 三权分立 + 单写者合并

| 权 | 谁 | 怎么写 |
|---|---|---|
| 立法 | `DELTA_POLICY`、节奏表、时钟锁、封印触发器、作用域权限表 | 不变 + 扩展 |
| 裁决（前台权威） | `tiandao_judge` | 冻结裁定时同步写入，不排队 |
| 执行（提案） | extractor / memory_compactor / npc_life / macro.location(常态) / 季度全层级 | 在线：`enqueue → proposal_queue → SaveMerger.drain()`；季度：分区合议后一次性 `commitSeason` |

- `SaveMerger` 在 `ledger-writer.ts` 内（保持唯一可写入口）。
- **作用域写权限**（`DELTA_POLICY` 之上再加一层 `SCOPE_POLICY`）：`actor.npc` / `npc_life` 只能对**自身**提不可交换字段（自己去哪、自己心境）；对他人只能提可交换操作（`relation.step`）；`macro.location` 只能 `overlay.set` 本地点、`flag.set scope.<locationId>.*`、产出新闻；`macro.faction` 只能改本势力覆盖与成员的势力内职位 flag；`macro.region` / `macro.tiandao` 可提世界级事件（`entity.spawn`、`overlay.set`），但人物的 `realm.set` / `life.end` 必须经该人物所在簇仲裁或 `council.world` 确认。
- 新来源：`npc_life`（`mood.shift` 自身、`relation.step` ±1、`flag.set life.<id>.*`）、`steward`（`overlay.set content_note` 本地、`flag.set scope.<id>.*`）。

### 5.3 场景锁

- 每次主笔回合开始前，`scene.npcIds ∪ {director.main} ∪ {player}` 写入 `scene_locks`（`scene_epoch` 变化时整体替换）。
- 合并队列：触及被锁实体的内心类提案 → `deferred_effects(scene_exit)`；挪人类提案（`location.move`/`life.end`/`realm.set`，来源非季度）→ 拒绝 `scene_locked`。
- 季度：`commitSeason` 同事务先释放全部场景锁再落账（渡过本季即场景收束）。
- 新 `scene_epoch` 时释放离场者，其 `deferred_effects` 重新入队；下一回合 `steward.scene` 的 `offstage[]` 可带出"离场后近况"。

### 5.4 乐观版本与在线冲突消解（确定性，不调 AI）

| 操作 | 版本未变 | 版本已变 |
|---|---|---|
| 可交换（`relation.step`、可叠加 `item.add`、`mood.shift`） | 应用 | 自动变基 `rebased` |
| 不可交换（`location.move`、`realm.set`、`life.end`、唯一物品、`overlay.set`） | 应用 | 拒绝 `stale_base`；后台任务可按新快照重跑一次 |
| 追加（`bond.add`、`entity.spawn`） | 应用 | 应用 + 去重 |
| `flag.set` | 应用 | 前台写过的 key 前台优先，否则后写覆盖 |

优先级：前台裁决 > 季度定稿 > 抽取 > 地点常态总管 > 后台活人；同级按 `seq`。`entities.version` 由 `appendDeltas` 统一 +1。

### 5.5 持久任务与断点续跑

| 任务类 | 重启时 |
|---|---|
| 前台并行 lane | `abandoned`；swipe 时复用已 `done` 的输出 |
| 前台回合 | 维持现状：`streaming` → `failed: turn_interrupted` |
| memory_compactor / npc_companion | 租约过期 → `pending`；`base_head` 失效 → `superseded` |
| npc_life / macro.location(常态) | 同上，**且无在线会话不调度**；节奏按 `finished_at_ms` 延续 |
| 季度步骤 | `sim_jobs.plan_json` 恢复原步骤图；`sim_steps` + inputHash 断点；已完成的 L0–L5 步骤不重算；`season_clusters` 保留已裁决簇 |

幂等键 `sha256(role, scope_key, input_hash)`；调度器 `engine/tasks/index.ts` 每档一个循环，按 `priority, created_at` 取任务。

### 5.6 前缀缓存（大规模并发下的成本与延迟生命线）

1. 三层有序：静态（角色职责）→ 作用域常驻块（本人 / 本地 / 本宗完整资料 + 长期记忆，按 `scopeEpoch` 稳定）→ 动态段；断点打在前两层末尾。
2. 同角色 × 同作用域跨回合 / 跨季复用常驻块；同角色不同作用域共享 Z1。
3. 主笔 Z2 = 场景稳定块，同一场景内逐字节稳定。
4. 易变量（时辰、节气）只在动态段。
5. Inspector：`cache.stableHash`、`cacheReadRatio`（按角色 / 作用域聚合）；前缀变化记 `cache_prefix_changed`。

### 5.7 信息差（中等强度）与盲盒

```
区域邻接（content/region-graph.json，定稿）：四域环形 dongcang—beihai, dongcang—nanman, xihuang—beihai, xihuang—nanman；
  中天（含天庭、地府）与四域不连通，走境界门；外海与四域的连通以卷七舆图为准写入同一文件
hops = 最短路；arrival = season + min(hops, 2)                         // 每跨一域 +1 季，最多 +2
local 级新闻：同地点当季、同域其他地点 +0（同域内不延迟）
visible(news, observer) = receipt 存在 || (now ≥ arrival && (scope ≠ zhongtian || observerRealmRank ≥ min_realm_rank))
中天事件未达境界只见 omen_text
```

- 破延迟：`daolv` / `qingxin` 阶段的核心人物传音可附带其所在域新闻 → `news_receipts(via='jade')` 立即可见。
- NPC 同样受信息差约束：`actor.npc` / `npc_life` / `npc_companion` / `macro.location` 的输入只含**该作用域所在地**已到达的新闻。
- 盲盒弧：`macro.tiandao` 依正典槽位与事件词条开启；永不限时；忽略 3 次 → `dormant`（不罚、可唤醒清零）；默认 `blind`，透明模式可切。

### 5.8 剧透守卫（克制精准）

- 只对本回合**未解锁**条目的 `leak_terms` 做精确匹配；已解锁豁免；不做模糊 / 语义判断，不拦意象与诗意伏笔。
- 暗线引导：命中只删含硬词的那一句；**不做任何长度截断**。
- 主笔正文：命中只标记（`taint='spoiler_risk'` + Inspector `spoiler_term_hit` + 抽取器跳过该句），默认不中断、不自动重写（`autoRegenerateOnLeak` 默认关）。
- 古谚表层原句与表层意象词永不进入 `leak_terms`（C2 测试锁定）。

---

## 6. 面向 Codex CLI 的分阶段垂直切片（6 片）

### 6.0 通用施工约定

- 执行命令：`codex exec -m gpt-6.2-sol -c model_reasoning_effort="max" -C <项目根目录> -s workspace-write`。
- 每片开工前 `pnpm verify` 记基线（预期 360/360）；完工全绿，测试数只增不减；只改本项目目录；不联网调真实模型（cassette）；不 `git push`；不碰 `素材/` 与 `世界观正典/` 正文。
- 修改既有测试的唯一合法理由：断言了被替换的旧枚举 / 旧预算 / 旧接口 / 旧批处理 profile。每处列"旧断言 → 新断言（语义等价）"并补"旧值兼容读"测试。已知受影响：`tests/shared.test.ts`、`s5.test.ts`、`context-assembly.test.ts`、`context-fixture.ts`、`context-budget.test.ts`、`db.test.ts`、`s5-acceptance.test.ts`、`context-activation.test.ts`、`s6-settings.test.ts`、`p3-season-parallel.test.ts`（仅 `maxConcurrency` 上限断言）、`content/seeds/seed-entries.json`、`content/pace-table.json`。
- 依赖巡检新增：① 里层能力模块 `domain/lore/read/secret.ts` 只能被 `engine/judge.ts`、`engine/pipeline/undercurrent.ts`、`engine/world/**`（季度与常态总管）、`engine/pipeline/npc-intent.ts` / `engine/life/**` / `engine/companion/**`（仅 `SelfSecretCapability`）导入；② `context/layout/**`、`engine/narrator/**`、`engine/pipeline/probe-lore.ts`、`probe-memory.ts`、`scene.ts` 禁止导入。

### C1 · 口径底座（境界 13×4 / 品阶 / 节奏表 / 旧值兼容）

范围与断言同 r2（无变化）：`realm.ts` 重写、`body.ts`、`state.ts`、`readPace` v2、`normalizeAttemptKey`、`gates.ts`、`realmLabel`、`pace-table.json` v2、种子库改写。

| 测试 | 断言 |
|---|---|
| 枚举 | 13 大境、rank 0..12、4 小期；6 / 6 / 6 / 5 / 8 阶 |
| 旧值归一 | 旧 15 境 / 5 法宝等级按表归一（fast-check：`(rank, phase)` 单调不减） |
| 可见度 | 旧 0..12 按表换算；种子库 ≤12 |
| 晋升 | 逐小期；跨级被拒；`zhenxian` 无下一级 |
| 显示 | `金丹后期`、`真仙·超脱` |
| 节奏表 | v2 通过、v1 兼容、`zhenjie` 不可由等级获得、合体起 `lethal` |
| 旧回放 | `lianqi_3` 增量重放 → `lianqi/early` |

### C2 · 母库导入（world-v2 + 表里分层 + 分层引用 + 作用域树）

范围：`world-v2.sql` + `master.ts`、`canon-import.ts`、`secret.ts`（`FullSecretCapability` / `RegionSecretCapability` / `SelfSecretCapability`）、`lore-index.ts`（`publicBody / unlockedSecret / relations(sections) / scopeMembers`）、CLI `canon:import` / `world:build`、`content/canon-mapping.json`、`content/region-graph.json`、`content/scope-tree.json`、依赖巡检。

| 测试 | 断言 |
|---|---|
| 全量导入 | 262 条；`canon_id`↔`id`；14 品类；262 槽位 `open` |
| 章节分流 | 15 种全归类；未知章节头 → 失败不写库 |
| 卷十二归属 | LEX-001～005 secret（表层仅"标题 + 归属"）；006～010 public；覆写生效 |
| 引用边 | 每条 `refs[]` 入边；仅里层出现的引用不在 `public/index` 段 |
| 表里隔离 | FTS 搜 `leak_terms` → 0；无能力对象取不到里层；主笔组装（未解锁）不含里层子串；解锁后出现 |
| 三种里层能力 | `RegionSecretCapability('dongcang')` 取不到西荒里层；`SelfSecretCapability(x)` 只取 x 自身里层 |
| 作用域树 | 生成 L0 / 8 个 L1·L1' / L2 地点与势力；万妖圣庭、东溟龙宫 `cross_region=1`；每个 S/A 级人物至少归属一个地点或势力作用域；报告列出未归属词条 |
| `leak_terms` | ≤12、≥3 字、无全库表层词、古谚表层词 0 入选、高频词 0 入选 |
| 增量 | 无变化 revision 不变；改一条只该条 `version+1`；删一条 `deprecated`；作用域树同步 |
| 校验门 | `validate_canon.mjs` 非 ok 拒绝 |
| v1→v2 | 种子里层迁入 `lore_secrets`、FTS 一致、`public_tokens` 已填 |
| 性能 | 1 万条合成导入 <60s；召回 p95 <20ms |

### C3 · 角色谱系（21）+ 逐角色模型配置 + 预算 / 并发配置 + save-v4

范围：`agents.ts`、`common.ts`（`BudgetCharsSchema` 放宽、ProfileId 增补、旧子 profile 别名）、`config.ts`（v2 全量 Schema + 自动升级）、`context/budget/clamp.ts`、`router.ts`（`#resolve`、`role/scope`、逐通道并发、模型窗口元数据）、`queue.ts`、`api/http`（新端点）、`save-v4.sql` + `upgradeSaveV4`。

| 测试 | 断言 |
|---|---|
| 注册表 | 21 角色、4 家族、每角色 `RoleSpec` 完整；旧 `season_director.*` 别名映射正确 |
| 解析顺序 | role > family > defaults；皆无 → `param` + hint；`source` 正确；只配 defaults 时 21 角色全可调用 |
| 旧配置升级 | narrator→defaults、season_director→`families.world`、workshop 丢弃、`budgetChars` 换算；旧绑定接口不变 |
| 窗口默认 | 未配置时每角色 `effectiveWindow` 基于 1,000,000；`focusTokens` 等于 §3.2 默认表 |
| 钳制 | 模型声明 200k 窗口时主笔钳到 `200k − 输出 − 2%` 并返回 `clampedTo`；未声明时按 1M |
| 无人为上限 | 配置中不存在 `npcIntentMax`、hint 长度字段；`npcLife.globalPerHour` 可为 `null`；`perActorIntervalMin=1` 合法 |
| 在线硬规则 | 配置 Schema 不存在离线运行选项 |
| 设置目录 | 4 组 + 21 角色、`advanced:true`、生效来源；永不含密钥 |
| 逐通道并发 | A 上限 2、B 上限 50 → 峰值 2 / 50；默认 32；热更新不丢排队 |
| 保守降级 | 按 `RoleSpec.fallback` 判定，裁判失败仍 `soften` |
| save-v4 | v3 → v4；新表齐全；封印行字节不变；`entities` 归一；幂等 |

### C4 · 前台多路纯净并行（探针分片 + 每人一窗 + 等齐编排 + 简报 v3 + 缓存分层 + 守卫）

范围：`engine/pipeline/{front,probe-lore,undercurrent,probe-memory,scene,npc-intent,brief,leak-guard,purity}.ts`、`engine/turn.ts`、`context/layout`（Z2 场景稳定块、作用域常驻块、动态尾部、相关度装配）、`context/profiles`（新 profile）、`ledger-writer`（`turn_briefs`、前台 lane 的 `agent_tasks`）、`judge.ts`（`unlock`）、Inspector。

| 测试（假时钟 + cassette） | 断言 |
|---|---|
| 扇出规模 | 在场 9 位人物 → 同一 tick 发出 9 路 `npc_intent`；`probe.lore` 按分片数发出；无任何人数 / 条数截断 |
| 等齐时序 | 各路 300 / 900 / 2400 ms 完成 → 主笔 2400 ms 启动；日常意图不发裁判 |
| 单路出错 | 某路 200 ms 出错 → 立即降级，不拖其他路 |
| 安全超时 | 某路 35 s 不返回 → 30 s 中止降级，主笔 30 s 启动；可配生效 |
| 极速模式 | `soft_deadline` 公式；裁判永不被跳过 |
| 迟到复用 | 超时后到达的结果写入 `agent_tasks`；swipe 读冻结简报，零次 lane 调用 |
| 相关度装配 | 选中 40 条全部 `granularity 3` 完整进入；`relevance < minRelevance` 0 条进入；有余量也不补塞 |
| 暗线次抛 | 3000 字暗线引导原样进入主笔窗口；不出现在 `nodes`、`memory_*`、下一回合窗口 |
| 纯净度 | `npc_intent:<a>` 窗口不含 b 的自身里层 / 情节记忆；`probe.lore` 各分片只含本分片条目；`steward.scene` 不含他地点卡正文；违规在测试模式抛错 |
| 视野 | 主笔不含未解锁里层；`probe.undercurrent` 含相关里层；`probe.memory` 无里层 |
| 剧透守卫 | 硬词句被删、其余保留；纯意象 / 古谚暗线原样通过；已解锁词不拦；主笔命中只标记不中断 |
| 解锁闭环 | `unlock` → `flag.set` → 下一回合可见；切回旧分支失效 |
| 缓存 | 同场景 3 回合 Z1 / Z2 哈希不变；同一人物两次 `npc_intent` 常驻块哈希相同 |
| 性能 | 单窗口 1M 级（合成）组装 <50 ms |
| 回归 | s5 / s6 原测试语义不变 |

### C5 · 在线后台并发底座（合并队列 / 场景锁 / 乐观版本 / 续跑 / 活人一人一窗 / 地点常态总管 / 信息差 / 盲盒）

范围：`ledger-writer.ts`（`SaveMerger`、`SCOPE_POLICY`、场景锁、`deferred_effects`、版本）、`engine/tasks`、`engine/life`、`engine/world/ambient.ts`（`macro.location` 常态）、`engine/companion`（任务化 + 破延迟）、`domain/world/{news,arcs}.ts`、`shared/state.ts`（新来源）。

| 测试 | 断言 |
|---|---|
| 单写者 | 只能 `enqueue`；`check-writer-exports` 通过；越权（`npc_life` 挪他人）拒绝 |
| 作用域写权限 | `actor`/`npc_life` 对他人不可交换字段的提案被拒；`macro.location` 只能改本地 |
| 场景锁 | 挪在场人物拒绝；内心类延后；离场后应用 |
| 乐观版本 | 可交换 `rebased`、不可交换 `stale_base`；版本单调 |
| 续跑 | 租约过期重排；`base_head` 失效 `superseded`；幂等 |
| 在线门控 | 无在线会话 → `npc_life` 与常态总管 0 调度；心跳中断 >60 s 停止 |
| 一人一窗 | 20 位活跃人物 → 20 个独立 `npc_life` 窗口，按 `perActorIntervalMin` 轮转；`globalPerHour=null` 时不封顶，设值时生效；并发峰值 = `backgroundMaxParallel` |
| 地点常态 | 当前域活跃地点各自一窗；产出 `scope_reports(ambient)` 与 `local` 新闻；`steward.scene` 读取最近报告 |
| 信息差 | 同域不延迟；相邻 +1；对角 +2；中天未达境界只见 `omen_text`；`daolv`/`qingxin` 破延迟、`xindong` 不破；NPC 只见所在地已到达新闻 |
| 盲盒 | 无超时失败；忽略 3 次 `dormant`；唤醒清零；`blind` 不返回阶段名 |

### C6 · 季度全层级并发与分区合议（天道 → 域 → 地点 / 势力 → 一人一窗 → 冲突簇 → 域合议 → 总合议 → 史官）

范围：`engine/world/season-plan.ts`（活跃度扫描 + 动态步骤图 + `plan_json`）、`engine/world/{tiandao,region,location,faction,actor}.ts`、`domain/world/claims.ts`（资源键 + 并查集 + 确定性优先级）、`engine/world/council.ts`（cluster / region / world）、`engine/world/chronicle.ts`、`engine/season/index.ts`（`SeasonPlugin.plan()` 动态规划、`maxConcurrency` 读配置上限 1024）、`contracts`（`ScopeDirective / ScopeReport / ActorPlan / Claim` Schema）、`commitSeason`（分块落账）。

| 测试 | 断言 |
|---|---|
| 动态规划 | 夹具世界（8 域、12 活跃地点、7 活跃势力、40 活跃人物）生成步骤图：1 + 8 + 19 + 40 + 簇 + 8 + 1 + 史官 / 传音；`plan_json` 持久化；重启按原图续跑 |
| 一人一窗 | 40 个 `actor.npc` 各自独立窗口；不存在任何含 ≥2 个人物自身里层的窗口 |
| 依赖起跑 | 某人物在其地点与势力 L2 完成后立即起跑，不等其他 L2 |
| 上下行契约 | 下行 directive 不含下层私密资料；上行只含 `ScopeReport`（不含原窗口）；`scope_reports` 按作用域存储，下季同作用域读到自己的上季报告 |
| 分域视野 | `macro.region:dongcang` 不含他域里层；`macro.faction:x` 不含他势力秘辛 |
| 冲突簇 | 构造：两人互争唯一法宝（同域）→ 1 个域内簇进 `council.cluster`；跨域势力与他域宗门争地 → 世界视野簇；可交换 `relation.step` 不成簇、累计封顶 ±2；确定性优先级可裁的簇不调 AI |
| 合议规模 | `council.world` 输入只含各域摘要 + 跨域簇裁决（不含任何 L3 原始 Claim 列表）；世界人物数 ×5 时其输入规模增长 < 线性的 10% |
| 并发 | `seasonMaxParallel=64` 峰值 64；=3 时峰值 3 |
| 失败与重跑 | 某 actor 失败 → 按重试后空计划；某簇仲裁失败 → 确定性优先级兜底；`council.world` 失败 → 整季 `failed`，重跑时已完成步骤与簇裁决不重算 |
| 落账 | `commitSeason` 单事务（分块）落账；释放场景锁；新闻按信息差入 `news_ledger`；史官按作用域各成一卷 |
| 回归 | `p3-season-parallel.test.ts` 原断言（除上限值）通过；`pnpm verify` 全绿 |

### 6.7 切片依赖

```mermaid
flowchart LR
  C1["C1 口径底座"] --> C2["C2 母库+作用域树"]
  C1 --> C3["C3 角色谱系+配置+save-v4"]
  C2 --> C4["C4 前台纯净并行"]
  C3 --> C4
  C3 --> C5["C5 在线后台并发底座"]
  C4 --> C5
  C2 --> C6["C6 季度全层级+分区合议"]
  C5 --> C6
```

C2 与 C3 可并行施工（文件不重叠）；C4 需二者；C5 需 C3/C4；C6 最后（依赖作用域树与合并底座）。

---

## 7. 驾驶员拍板决议（2026-11-28，定稿锁定）

| 编号 | 议题 | 结论 | 落点 |
|---|---|---|---|
| **R3-0** | 第一性原理 | **Token 不是瓶颈；单 AI 上下文注意力与纯净度才是瓶颈**。删除一切为省 Token 的拼盘 / 砍人数 / 死卡上限；宁可多开并行 AI 各守纯净小天地 | §0、§2.1、§3.6、全章 |
| **R3-1** | 模型窗口 | 默认按 **1,000,000 Token** 建模；保留各角色可配"聚焦推荐预算"防噪声，不被老式上限截断 | §3.2、§3.5 |
| **R3-2** | 人物数量 | 前台 `npc_intent` **无上限、一人一窗**；季度 `actor.npc` 与在线 `npc_life` **一人一窗**；`npc_life` 仅在线（硬规则），节奏与并发宽松可配，取消全档封顶（覆盖 r2 的 D4 锁定上限） | §2.4–§2.6、§3.5.1、C4/C5/C6 |
| **R3-3** | 暗线提示 | **不设字数上限**（单回合次抛、不进长期历史）；只保留精准硬密辛防线 | §3.3、§5.8、C4 |
| **R3-4** | 多层并发 | L0 天道总管 → L1 域级总管（四域 / 中天 / 天庭 / 地府 / 外海）→ L2 地点总管 ∥ 势力总管 → L3 一人一窗个体 → L4 分区并行合议（冲突簇 → 域合议 → 总合议只读摘要）→ 单写者原子落账；前台拆为世界观探针分片 ∥ 暗线探针 ∥ 记忆伏笔探针 ∥ 地点氛围总管 ∥ 每人一窗意图 ∥ 天道裁判 | §2.2–§2.7、§3.1–§3.2、C4/C6 |
| D1 | 前台时序 | 默认等齐全部并行 lane；安全超时 30s 可配；单路出错或超时才降级；可选软截止极速模式 | §2.4、C4 |
| D2 | 境界粒度 | 13 大境 × 4 小期 | §4.4、C1 |
| D5 | 设置页 | 全局默认 + 4 组；"高级"展开全部 21 角色 | §3.5.3、C3 |
| 小 1–3 | 邻接 / 破延迟 / 卷十二 | 四域环形 + 中天独立；`daolv` + `qingxin`；LEX-001～005 secret、006～010 public | §4.1、§5.7、C2/C5 |
| ~~D4 上限~~ | ~~人 ≤2/h、全档 ≤12/h 锁死~~ | **已被 R3-2 取代**：仅保留"只在线运行"硬规则；默认每人 30 分钟一次，全档不封顶 | §2.5、§3.5.1 |

---

## 8. 边界与未验证项（如实保留）

- 本规格所有"应改为"均未实现；时序、性能、扇出规模都是设计目标。
- 自动化测试基于离线录放夹具。**真实模型下**：百万级窗口的预填充耗时、数十路并行时服务商的速率限制（429）表现、等齐模式下的实际首字等待、每季数百次调用的真实花费与前缀缓存命中率，**均未验证**；建议 C4、C6 完成后各做一次驾驶员授权的真机测试，据 Inspector 报表回调 `safetyTimeoutMs`（百万窗口下可能需要调到 60–120s）与各角色聚焦预算。
- 默认窗口 100 万是"建模假设"；若所选模型实际窗口更小，会被自动钳制并在设置页提示，不报错。
- 作用域树对正典的归属（尤其外海、跨域势力、无地点归属人物）、`leak_terms` 抽取效果、卷十二消歧义词表可解析性，需 C2 实跑后出报告确认。
- 驾驶员验收（`driver-accepted`）仍只能由驾驶员亲口确认；本文与任何测试通过都不构成验收。
