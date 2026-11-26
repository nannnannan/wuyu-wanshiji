# 《五域万世纪》后端核心架构规划：酒馆上下文机制改造（Opus 5.5）

> **文档性质**：施工级后端规划提案（不是权威文件，不授权开工）。权威仍以 [总设计案.md](../总设计案.md) 和 [五域万世纪_完整项目计划书.md](./五域万世纪_完整项目计划书.md) 为准。  
> **已锁定前提**（来自融合定案，本文不再争论）：每周业余 10–15 小时；T 型咬合路线；5 纲 24 品类 Taxonomy；双 SQLite（母库 + 存档）+ 本机原生 `node:sqlite` + 内存 `Float32Array` 向量；三权分立；`[正式长情档]` / `[试剑沙盒档]` 物理隔离；凌晨 04:00 换日；四槽预算默认 15,000 字。  
> **参考依据**：本机 TavernWeave 酒馆手册 `sillytavern-runtime-foundations`、A3/A4/A5/A6/B1/D2/D3/E1/E2（基于 SillyTavern v1.14.0 源码与生产卡）。  
> **本机实测**（2026-11-26，`Node v24.15.0`，内置 SQLite `3.51.3`）：`node:sqlite` 可建 `FTS5 trigram` 表；**三字及以上中文能命中，两字词（如"东苍"）查不到、也不报错**；`json_extract` 可用；`loadExtension` 可用。两字名召回的设计（§4.3）就是根据这条实测定的。另外，§3 的两套 DDL 已在本机 `node:sqlite` 上整体建表通过，并逐条验证了 6 类触发器和约束：存档模式不可改、同一天第二次推季被唯一索引拒绝、正式档拨钟被拒、账本只能追加、已封存的羁绊和节点不能改、只能有一个活动分支头。

---

## 0. 一页纸结论

| 问题 | 结论 |
|---|---|
| **这个后端到底是什么** | 一台"**确定性的上下文装配机**"加上一套"**只认账本的状态机**"。酒馆里由用户手动拖、随机抽、宏偷偷写的东西，在这里都改成：**代码按规则装配、同样的输入一定得到同样的提示词、状态只能由裁判签字后入账**。 |
| **酒馆的哪些东西留下** | 蓝灯 / 绿灯 / 次级关键词 / 受控递归 / 互斥组 / 定时效果 / 深度注入 / 尾置指令 / "给模型看"和"给人看"分开处理 / 楼层操作。这些是酒馆十几年社区摸出来的精华，全部保留思想。 |
| **哪些要升级** | 关键词扫描换成 Aho-Corasick 一次扫完万条；单一 Token 总闸换成四槽保底 + 借调 + 逐条四级降级；随机抽签换成种子化确定抽签；定时效果改为"回合 + 修仙季"两种单位；聊天历史改成阶梯滑窗 + 三级记忆金字塔。 |
| **哪些直接砍掉** | 自由拖拽的槽位顺序、Position 0–7 自由位置、Outlet、Min Activations、全词匹配（对中文有害）、带副作用的宏（setvar）、Automation ID 脚本、**模型在回复里顺手写状态补丁（MVU 带内写）**。 |
| **防口胡的工程落点** | ① 主笔没有任何写状态的通道；② 状态变化都是类型化的 `DeltaOp`，每种操作写明谁有权提出；③ 裁判结论**冻结在玩家那一楼**，刷重生成也不会重新掷骰；④ 时钟、突破尝试、季度落定写进**不随分支回滚的账本**；⑤ "每现实日最多推 1 季"由**数据库唯一索引**兜底，代码写错了也推不了第二次。 |
| **跨模型适配** | 内部只有一种"标准消息"格式；system 只允许出现在开头；中途插入的内容统一叫 `injection`，由三家适配器各自渲染（Claude/Gemini 并进 user 轮，OpenAI 兼容按通道能力决定）。缓存断点、结构化输出、流式取消、用量字段都在适配器里抹平。 |
| **第一阶段排期** | 6 个垂直切片 S1–S6，每片约一周（10–15 小时），每片结束都有能单独跑的测试和演示。基准 **66–81 小时**，含 20% 缓冲 **79–97 小时**，按业余节奏约 **6–9 周**。S4 做完就可以开始做 `/workshop` 工坊。 |
| **与融合计划书的工时差** | 同样范围的活，计划书约 36–45 小时（BP-01.1 + BP-01.2，再加上 S5/S6 提前做掉的那部分 BP-02），本文估 66–81 小时，**净多约 30–36 小时**。如果 S4 一完成就并行做工坊，G2 约晚 2 周；G3 约晚 2–3 周，或者用掉 G3 之前大部分的 20% 缓冲（见 §7.3）。 |

---

## 1. SillyTavern 上下文机制全景拆解 → 《五域万世纪》改造对照

### 1.1 先用大白话走一遍：酒馆的一轮 vs 我们的一轮

**酒馆的一轮**：玩家发一句话 → 酒馆把"总规矩 + 世界书命中条目 + 角色卡 + 示例对话 + 最近 N 楼聊天 + 尾部提醒"按 Prompt Manager 的顺序拼成一条请求 → 模型生成一段文字 → 正则把文字分别改成"存档版 / 显示版 / 下轮给模型版" → 如果装了 MVU，模型回复末尾的 `<UpdateVariable>` 补丁被脚本解析，直接改变量。  
**问题**：一是"拼什么"靠关键词逐条扫，万条扫不动；二是模型自己写补丁改状态，等于让说书人自己给自己发奖；三是随机抽签和逐楼滑窗让每一轮的提示词前缀都不一样，提示缓存基本用不上；四是 swipe/编辑/分支可以反复刷，直到刷出想要的结果。

**我们的一轮**：

```mermaid
sequenceDiagram
    participant P as 玩家
    participant API as 后端 API
    participant G as 意图分诊
    participant J as 天道裁判
    participant C as 上下文装配机
    participant R as 模型路由
    participant L as 账本与状态
    P->>API: 发送一句话（创建用户节点）
    API->>G: 本地规则 5ms 内（拿不准再调快模型）
    alt 日常闲聊
        G-->>C: 直接放行
    else 越界 / 突破 / 斗法 / 重大因果
        G->>J: 同步裁决（代码先按种子掷骰）
        J-->>L: 冻结裁定到该用户节点
        J-->>C: 温柔接梗指引
    end
    C->>C: 五路召回、闸门、预算、五区布局、Inspector 快照
    C->>R: 标准消息 + 缓存断点
    R-->>P: SSE 流式出字
    R-->>API: 生成完成
    API->>L: 异步：抽取器提案、裁判校验、DeltaOp 入账、记忆压缩
```

### 1.2 逐项改造对照表

> 列说明："酒馆里是什么"用大白话；"放到万条 + 活世界会怎样"写为什么要改；"处置"只有四种：**保留 / 升级 / 改造 / 砍掉**。

| # | 酒馆机制 | 酒馆里是什么（大白话） | 放到万条 + 活世界会怎样 | 处置 | 《五域万世纪》实现 |
|---|---|---|---|---|---|
| 1 | **Prompt Manager 槽位顺序**（main → WI↑ → 角色描述 → 性格 → 场景 → WI↓ → 示例 → 聊天 → PHI） | 一张"拼提示词的顺序表"，用户可以拖 | 这张表是按"一个角色 + 一本书"设计的；多个 NPC 同场、多种 Agent、提示缓存都没考虑；拖一下缓存就失效 | **升级** | 固定的**五区布局** Z1–Z5（§4.2），顺序由代码锁死；每种职责 Profile 自己选用哪几区、各给多少预算 |
| 2 | **Main Prompt / 卡内 system_prompt 覆盖** | 总规矩，卡里可以覆盖 | 所有职责共用一份总规矩，主笔和裁判想要的东西完全不同 | **升级** | 天道总纲共享（Z1 前半）；每个 Profile 有自己的职责指令（Z1 尾部） |
| 3 | **Post-History Instructions（jailbreak 槽）** | 贴在聊天记录之后的"临门一脚"提醒，离生成最近，模型最听 | 很有用。但 Claude 会把中途的 system 静默转成 user（A4 §10） | **保留并升级** | Z5 尾置指令区：输出契约 + 天道接梗指引 + 文风提醒；统一渲染进最后一条 user 消息，用标签包住，三家行为一致 |
| 4 | **角色卡 description / personality / scenario** | 一张角色说明书 | 在万条库里人物只是 24 个品类之一；一场戏可能三四位 NPC 同时在场 | **升级** | `npc_core` 品类的结构化字段（外在风姿 / 内在执念 / 隐秘软肋 / 语感样本 / 传音口癖 / 好感弧光）；NPC 在场就硬绑定进 Z2 |
| 5 | **mes_example 示例对话** | 让模型看"这个人怎么说话" | 效果很好，但很占字数 | **保留并压缩** | `voice_samples` 3–5 句；本轮主要回应者给全量，其他在场者各给 1 句 |
| 6 | **Persona 玩家人设** | 玩家自己的设定 | — | **保留** | 由状态库实时生成的"道果卷轴摘要"（境界 / 执念 / 道心 / 前世碎片），放在 Z2 开头；玩家不能手改 |
| 7 | **Author's Note** | 隔几楼插一段作者便条 | 有"频率设成 0 就静默失效"的坑（A3 §6） | **改造** | 并入深度注入：每轮由代码生成"当前状态块"，固定放在 depth=1；没有频率这个概念 |
| 8 | **世界书蓝灯（Constant）** | 永远会进提示词的设定 | 蓝灯一多就把触发条目挤掉（社区经验 ≤5 条，D2 §5） | **保留并限额** | Z1 固定前缀；工坊发布时校验总量 ≤2,000 字；顺便作为提示缓存的稳定前缀 |
| 9 | **世界书绿灯（关键词触发）** | 聊天里出现关键词才进来 | 万条关键词逐条正则扫描太慢；中文误触多 | **升级** | 用全部 key 建一台 **Aho-Corasick 自动机**，一次扫完，耗时只跟文本长度和命中数有关；别名单独建表；两字名专走 key 表（因为 FTS trigram 搜不到两字） |
| 10 | **次级关键词（selectiveLogic 四种）** | 主词命中后再看副词：AND_ANY / AND_ALL / NOT_ANY / NOT_ALL | 很实用；但酒馆的 NOT 系列有历史 bug、计分口径也有争议（A3 §5、§21） | **保留** | `match.secondary` 四种逻辑全保留，语义在我们代码里写死并配单测，不再有"文档说一套、源码做一套"的问题 |
| 11 | **Scan Depth** | 往回看几楼找关键词 | — | **保留** | 默认扫"本轮输入 + 最近 4 条"；条目可以单独改，上限 12 |
| 12 | **Match Whole Words** | 只认完整单词 | 中文没有空格分词，**这个开关对中文是破坏性的**（A3 §4.3） | **砍掉** | 改为：key 最短 2 字 + "易误触词黑名单"（例如"天下""一时"） |
| 13 | **正则关键词 / 大小写** | key 可以写正则 | 万条正则成本高、容易写崩 | **收紧** | 正则 key 只允许工坊白名单添加，全库不超过 50 条，启动时预编译 |
| 14 | **`\x01` 消息边界限定发言者** | 用正则技巧实现"只有玩家说出来才触发" | 属于黑魔法，没人记得住 | **升级** | `match.speaker: player / npc / any` 做成正式字段 |
| 15 | **递归扫描**（+ 不可递归 / 阻断后续 / 延迟到递归层） | 已激活条目的正文里提到的东西，也能再激活别的条目 | 万条规模下会连锁爆炸（D2：高递归 + 大书 = 严重卡顿） | **保留但限深** | 最多 2 层；只扫 `content_core`；递归带进来的条目分数 ×0.5，默认只给摘要；三个控制选项全部保留（`non_recursable / no_further / delay_l1 / delay_l2`） |
| 16 | **Inclusion Group 互斥组**（权重随机 / 优先胜出） | 同组多条命中时只选一条，没设优先就按权重随机抽 | **随机 = 同一个场景每次提示词不一样**，没法复现、调试，也吃不到缓存 | **升级** | 确定性规则：先看优先胜出，再比分数，平分时用"存档 + 回合 + 组名"做种子加权抽签；swipe 时种子不变 |
| 17 | **Group Scoring** | 命中词越多越容易胜出 | — | **保留** | 并入召回分数 |
| 18 | **Probability 触发概率** | 命中后再按百分比随机决定进不进 | 随机让结果没法复现 | **改造** | 只允许 `rumor_lore` 这类闲笔品类使用，并且种子化；跟裁决有关的东西绝不随机 |
| 19 | **Sticky / Cooldown / Delay** | 激活后黏住 N 楼 / 冷却 N 楼 / 聊够 N 楼才可用 | 单位是"消息条数"，跟修仙时间对不上；swipe 或删楼会清掉效果（A3 §10） | **升级** | 两种单位："回合"和"修仙季"；效果从**当前分支上的激活历史**推导出来，切换分支后自动一致 |
| 20 | **Insertion Order / Position 0–7** | 条目插在提示词的哪个位置，order 越大越靠后、影响越强（方向反直觉） | 位置语义复杂，作者记不住，方向还反直觉 | **砍掉自由位置** | 位置由"品类 → 槽位"决定；槽内按"品类分组 + 分数 + id"稳定排序 |
| 21 | **@D 深度注入 + role** | 把一段内容插进聊天记录倒数第 N 楼 | 很好用；但三家模型对中途 system 的处理不一样 | **保留并规范** | 只保留两个固定注入点：depth=1（状态块 + 本轮动态词条）、depth=0（尾置指令）；统一用 `injection` 类型，由适配器渲染 |
| 22 | **Outlet 命名插槽** | 条目先存进插槽，再用宏取出来 | 本质是为了绕开位置限制 | **砍掉** | 我们的槽位体系本身就是插槽 |
| 23 | **世界书预算（百分比 / 绝对上限）** | 世界书总共最多占多少 Token | 只有一个总闸，没有分区保底，蓝灯一多触发条目就被挤掉 | **升级** | 四槽预算 + 保底 + 借调 + 逐条四级降级（§4.4） |
| 24 | **Min Activations** | 命中不够数就往更早的聊天记录里找 | — | **砍掉** | 召回不足由向量和关系两路补齐 |
| 25 | **Vector Storage 向量激活** | 按语义相似度激活 | 酒馆文档自己承认它跟提示缓存不兼容（A3 §14.3） | **升级** | 向量只是第 6 路召回，结果只进槽 C；槽 C 位于缓存前缀之后，不会破坏缓存；超时就跳过 |
| 26 | **Character Filter / Triggers（按生成类型）** | 只对某些角色或生成类型生效 | — | **升级** | `profiles` 字段（按职责生效）+ 场景硬绑定 |
| 27 | **多本书的优先级**（聊天书 > 人设书 > 角色书 / 全局书） | — | — | **映射** | 存档动态词条 `dynamic_lore` > 玩家前世 / 命格 > 母库 |
| 28 | **Automation ID / `@@activate` 装饰器** | 条目激活时顺带跑脚本，或无条件强制激活 | 副作用藏在条目里，很难查 | **砍掉** | 激活只读不写；需要强制激活就用 `activation='bound'` 显式声明 |
| 29 | **聊天历史 + 摘要扩展** | 塞最近 N 楼，太长了靠扩展做摘要 | 长存档一定会失忆；逐楼往前滑导致每轮缓存都失效 | **升级** | 阶梯滑窗（保留 10–14 轮原话，一次丢 4 轮）+ 三级记忆金字塔 + 永久羁绊 `immutable_bonds` |
| 30 | **宏**（`{{char}} {{user}} {{getvar}} {{setvar}} {{random}} {{pick}} {{if}}`） | 文本里的占位符 | `setvar` 有副作用；找不到变量时**静默原样返回**（A5 §10）；新旧宏引擎行为不一 | **收紧** | 只读白名单宏；未知宏在工坊发布时直接报错；不提供任何写入类宏；`pick` 种子化 |
| 31 | **正则三态**（只改提示词 / 只改显示 / 写回存档） | 同一段文字给模型看、给人看、存档各一份 | 思想非常对 | **保留思想** | 存三个版本：`content_raw`（原样）/ `content_canon`（清洗后用于后续上下文）/ 显示由前端按结构化片段渲染；规则写成 JSON，启动时预编译（酒馆是每次重编，A6 §8） |
| 32 | **MVU `<UpdateVariable>` JSONPatch** | 模型在回复末尾顺手写状态补丁，脚本解析后改变量 | **违背三权分立**（说书人给自己发奖）；吃 Token；旧楼层还要正则清掉 | **砍掉"带内写"，保留 Schema 思想** | 带外流程：抽取器提出提案 → 裁判校验 → 类型化 `DeltaOp` → Zod 校验 → 进事件账本（§2.4） |
| 33 | **楼层级变量跟着 swipe 走** | 状态挂在每个 swipe 上 | — | **升级** | 状态增量绑定到消息树节点；季度落定后封存，不能再改 |
| 34 | **群聊**（Swap / Join / Natural Order / talkativeness / `/trigger`） | 多个角色轮流说话 | Join 模式会让角色个性互相混（E1 §4.2）；一次生成只有一个人说话 | **改造** | 一次叙事生成渲染整场戏；生成前由代码里的"场景导演"决定主回应者（被点名 > 主动性 > 种子随机）；后台传音用 Swap 式单人视图，避免个性混淆 |
| 35 | **Swipe / Edit / Branch / Checkpoint / Hide / Continue** | 楼层操作 | 可以反复刷来钻空子 | **保留便利 + 加锁** | 见 §6 |
| 36 | **Claude 消息转换 / 后处理五模式 / prefill** | 酒馆服务端的格式整理 | — | **内化** | 全部在适配器层统一处理（§5） |

---

## 2. 核心后端分层架构与 Monorepo 模块边界

### 2.1 分层与严格单向依赖

```mermaid
flowchart TD
  L5["L5 api：Hono 路由、SSE、请求校验"] --> L4
  L4["L4 engine：回合编排、意图分诊、天道裁判、传音、季度推演、工坊作业"] --> L3
  L3["L3 context：召回、闸门、预算、五区布局、宏、提示词清洗、Profile、Inspector"] --> L2
  L2["L2 domain：词条仓储、存档状态、消息树、记忆、账本、时钟规则"] --> L1
  L1["L1 infra：Db 封装、迁移、模型路由与适配器、配置、日志、种子随机"] --> L0
  L0["L0 shared：Zod Schema、类型、常量（24 品类、境界阶梯、DeltaOp）"]
```

**铁律**：上层只能 import 下层；同层模块之间只能通过 `index.ts` 暴露的接口互相调用；L3 context **不允许 import 任何写库函数**（装配机只读）；L4 里只有 `engine/ledger-writer.ts` 可以写状态表。用 `dependency-cruiser` 在 `pnpm verify` 里强制检查：

```js
// .dependency-cruiser.cjs（节选）
forbidden: [
  { name: 'no-upward', from: { path: '^apps/server/src/(infra)' }, to: { path: '^apps/server/src/(domain|context|engine|api)' } },
  { name: 'context-readonly', from: { path: '^apps/server/src/context' }, to: { path: 'domain/.*/(write|mutate)' } },
  { name: 'single-ledger-writer', from: { pathNot: 'engine/ledger-writer\\.ts$' }, to: { path: 'domain/state/write' } },
  { name: 'narrator-no-write', from: { path: 'engine/narrator' }, to: { path: '(domain/state/write|engine/ledger-writer)' } },
]
```

最后一条就是"**主笔没有任何写状态的通道**"在代码层面的落点：主笔模块连写库函数都 import 不到。

### 2.2 目录结构

```text
wuyu-wanshiji/
├─ packages/shared/src/
│  ├─ taxonomy.ts          # 24 品类编码、纲目、默认槽位
│  ├─ lore.ts              # LoreEntry / MatchRule / BindRule / SecretGate 的 Zod Schema
│  ├─ realm.ts             # 境界阶梯序数、可见性等级
│  ├─ state.ts             # EntityState / RelationStage / MoodState / DeltaOp
│  ├─ messages.ts          # 标准消息 CanonicalMessage、InspectorSnapshot
│  └─ api.ts               # REST 与 SSE 契约
├─ apps/server/src/
│  ├─ infra/
│  │  ├─ db/               # node:sqlite 薄封装（Db 接口）、迁移器、两套 DDL
│  │  ├─ router/           # ModelRouter、优先级队列、能力表、结构化输出兜底
│  │  │  └─ adapters/      # openai-compat.ts / gemini.ts / anthropic.ts / sse.ts
│  │  ├─ rng.ts            # 种子随机（xoshiro128**）
│  │  ├─ tokens.ts         # 字数 / Token 估算 + 按模型校准
│  │  └─ config.ts         # data/config.json（通道、密钥引用、Profile 绑定）
│  ├─ domain/
│  │  ├─ lore/             # 母库读取、内存索引（AC 自动机、向量矩阵）、覆盖层合并
│  │  ├─ tree/             # 消息树、活动路径、swipe 组
│  │  ├─ state/            # 物化状态、DeltaOp 校验与重放（read/ 与 write/ 分目录）
│  │  ├─ memory/           # 三级摘要、事实三元组、情节记忆
│  │  ├─ ledger/           # 时钟账本、尝试账本（不随分支）
│  │  └─ clock/            # 双层时钟纯函数（时钟注入，可测）
│  ├─ context/
│  │  ├─ activate/         # 六路召回 + 闸门 + 递归 + 互斥组
│  │  ├─ budget/           # 四槽分配器
│  │  ├─ layout/           # 五区布局、阶梯滑窗、深度注入
│  │  ├─ render/           # 只读白名单宏、提示词阶段清洗规则
│  │  ├─ profiles/         # 7 个 Profile 的声明式配置
│  │  └─ inspector/        # 快照生成与差异对比
│  ├─ engine/
│  │  ├─ turn.ts           # 回合编排（前台快路径）
│  │  ├─ intent-gate.ts    # 两级意图分诊
│  │  ├─ judge.ts          # 天道裁判（同步 / 回合后）
│  │  ├─ dice.ts           # 代码掷骰（斗法、奇遇、天魔频率）
│  │  ├─ extractor.ts      # 回合后状态提案
│  │  ├─ ledger-writer.ts  # 唯一的状态写入口
│  │  ├─ companion/        # 传音玉简、活跃圈
│  │  ├─ season/           # 季度推演 DAG（BP-02.5，本阶段只留接口）
│  │  └─ workshop/         # 工坊作业（BP-01.3，本阶段只留接口）
│  └─ api/                 # routes/*.ts、sse.ts、error.ts
├─ content/                # 纳入 Git：Z1 模板、Profile 指令、清洗规则、禁词表、节奏表、物价表
└─ data/                   # 不进 Git：world_master.db、saves/、backups/、config.json
```

**刻意不做的抽象**：不做 Repository 泛型基类，不上 ORM（SQL 手写，并用 Zod 校验每一行读出来的 JSON 列），不搞依赖注入容器，不搞插件系统，不引入 LangChain 一类的 Agent 框架。**唯一值得做的抽象是 `Db` 接口**：`node:sqlite` 在 Node 24 仍是活跃开发中的模块，万一遇到阻塞问题，可以只改一个文件换成 better-sqlite3。

### 2.3 核心 TypeScript 契约（节选，施工时以 `packages/shared` 为准）

```ts
// ---------- L0 词条 ----------
export const CATEGORY_CODES = [
  'law_cosmology','realm_tribulation','obsession_heart','calendar_custom',
  'sect_force','location_city','secret_realm','celestial_court','underworld_reincarnation',
  'npc_core','npc_archetype','spirit_beast',
  'art_technique','treasure_artifact','herb_flora','material_ore','pill_medicine',
  'formation_array','talisman_puppet_gu','natal_talent','currency_trade',
  'event_adventure','event_tianmo','rumor_lore',
] as const;
export type CategoryCode = typeof CATEGORY_CODES[number];
export type Region = 'global'|'dongcang'|'xihuang'|'nanman'|'beihai'|'zhongtian';
export type SlotId = 'A'|'B'|'C'|'D';
export type Granularity = 3 | 2 | 1 | 0;   // 3 全文(含已解锁里层) 2 公开层 1 百字名片 0 名录行

export interface MatchRule {
  scanDepth?: number;                         // 默认 4，上限 12
  speaker?: 'any'|'player'|'npc';
  secondary?: { logic: 'AND_ANY'|'AND_ALL'|'NOT_ANY'|'NOT_ALL'; keys: string[] };
}
export interface BindRule { locations?: string[]; npcs?: string[]; seasons?: (0|1|2|3)[]; solarTerms?: number[]; events?: string[]; }
export interface SecretGate { relationMin?: RelationStage; flags?: string[]; profiles?: ProfileId[]; }
export interface TimedRule { stickyTurns?: number; cooldownTurns?: number; delayTurns?: number; cooldownSeasons?: number; }

// ---------- L3 装配 ----------
export type ProfileId = 'narrator'|'intent_gate'|'tiandao_judge'|'npc_companion'
  |'season_director'|'workshop_writer'|'workshop_critic';
export type GenType = 'normal'|'swipe'|'continue'|'after_edit'|'background';

export interface ContextRequest {
  profile: ProfileId; subProfile?: string;     // season_director.region 等
  saveId: string; headNodeId: string;          // 以哪条分支的哪一楼为准
  input?: string; genType: GenType;
  focus?: { npcId?: string; region?: Region; entryIds?: string[] };
  seed: number;                                // 由 saveId + 用户节点 id 推出；swipe 不变
  budgetChars?: number;                        // 默认 15000，设置页可调 8000–32000
}

export interface ChannelHit {
  channel: 'constant'|'bound'|'keyword'|'fts'|'relation'|'recursion'|'vector';
  detail: string;                              // 命中的词 / 绑定原因 / 相似度
  raw: number;
}
export interface GateResult { gate: string; pass: boolean; reason?: string }
export interface Candidate {
  id: string; source: 'master'|'dynamic'; category: CategoryCode;
  tier: 0|1|2|3; score: number; hits: ChannelHit[]; gates: GateResult[];
  group?: string; recursionDepth: 0|1|2;
}
export interface Placement { id: string; slot: SlotId; granularity: Granularity; chars: number; trimmedFrom?: Granularity; }

export type CanonicalMessage =
  | { kind: 'system'; zone: 'Z1'|'Z2'|'Z3a'; text: string; cacheBreakpoint?: boolean }
  | { kind: 'turn'; role: 'user'|'assistant'; text: string; nodeId?: string; cacheBreakpoint?: boolean }
  | { kind: 'injection'; depth: 0|1; label: 'state'|'lore'|'tail'; text: string };

export interface AssembledContext {
  messages: CanonicalMessage[];
  contextHash: string;                          // 对 messages 做稳定哈希，用于确定性测试
  inspector: InspectorSnapshot;
}

// 装配机是纯函数：读快照，不写库
export type Assemble = (req: ContextRequest, snap: ReadSnapshot) => Promise<AssembledContext>;
```

### 2.4 状态写入：类型化 DeltaOp + 来源权限表（三权分立的代码形态）

```ts
export type DeltaOp =
  | { op: 'time.advance'; shichen: number }                                  // 微观时辰，封顶季末
  | { op: 'location.move'; target: EntityId; to: string }
  | { op: 'mood.shift'; target: EntityId; to: MoodState; why: string }       // 澄明/微澜/偏执/化魔/圆融
  | { op: 'relation.step'; a: EntityId; b: EntityId; dir: 1 | -1; why: string }   // 每回合最多一级
  | { op: 'item.add'; target: EntityId; item: ItemRef; provenance: string }
  | { op: 'item.remove'; target: EntityId; itemId: string; why: string }
  | { op: 'realm.set'; target: EntityId; to: RealmStage }
  | { op: 'flag.set'; key: string; value: string | number | boolean }
  | { op: 'bond.add'; bond: BondDraft }                                      // 初遇/护道/誓约/告白…
  | { op: 'entity.spawn'; draft: DynamicLoreDraft }                         // 无限动态生灵
  | { op: 'overlay.set'; loreId: string; field: OverlayField; value: string }
  | { op: 'life.end'; cause: 'lifespan'|'sacrifice'|'battle' };

type Source = 'extractor'|'judge'|'season_sim'|'system'|'sandbox';

export const DELTA_POLICY: Record<DeltaOp['op'], readonly Source[]> = {
  'time.advance':   ['extractor','judge','system'],
  'location.move':  ['extractor','judge'],
  'mood.shift':     ['judge','season_sim'],
  'relation.step':  ['extractor','judge','season_sim'],
  'item.add':       ['judge','season_sim'],          // 抽取器不能凭空给东西
  'item.remove':    ['extractor','judge'],           // 吃掉一颗丹药之类的消耗可以由抽取器提出
  'realm.set':      ['judge','season_sim'],          // 境界只认裁判和季度推演
  'flag.set':       ['judge','season_sim','system'],
  'bond.add':       ['judge'],
  'entity.spawn':   ['judge','season_sim'],
  'overlay.set':    ['season_sim','system','sandbox'],
  'life.end':       ['judge','season_sim'],
} as const;
// 叙事主笔（narrator）不在任何一行里 → 主笔说什么都改不了状态
```

`ledger-writer.ts` 的写入步骤固定为：Zod 校验结构 → 查 `DELTA_POLICY` 看来源有没有权限 → 领域规则校验（时辰封顶季末；`relation.step` 每回合最多一级；`item.add` 的品阶不能超过节奏表允许的上限；`realm.set` 只能前进一个小境界，并且对照 `attempt_ledger` 的冷却）→ 写进 `state_deltas` → 更新物化表。任何一步失败都整笔回滚，并记入 Inspector。

---

## 3. 双 SQLite 数据模型（DDL 级）

> 约定：所有表用 `STRICT`；JSON 列一律加 `CHECK(json_valid(...))`；时间用 ISO8601 文本；id 用可读 slug（母库）或 ULID（存档）。两个库之间没有外键，由加载器在打开存档时校验引用。  
> 打开方式：`world_master.db` 在游戏运行时用**只读连接**打开；工坊用另一条写连接，靠 WAL 并发读写。存档库每档一个文件，单写连接。

### 3.1 `world_master.db`（五域母库，只放正典）

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,       -- schema_version / lore_revision / taxonomy_version / embedding_model / embedding_dim
  value TEXT NOT NULL
) STRICT;

CREATE TABLE lore_categories (
  code         TEXT PRIMARY KEY,                       -- 'npc_core'
  ord          INTEGER NOT NULL UNIQUE CHECK (ord BETWEEN 1 AND 24),
  division     TEXT NOT NULL CHECK (division IN ('law','realm_force','beings','arts_items','events')),
  name_zh      TEXT NOT NULL,
  default_slot TEXT NOT NULL CHECK (default_slot IN ('A','B','C')),
  body_schema  TEXT NOT NULL CHECK (json_valid(body_schema))   -- 该品类 body_json 的 JSON Schema（由 Zod 导出）
) STRICT;

CREATE TABLE lore_entries (
  id               TEXT PRIMARY KEY,                   -- 'npc.dongcang.su_wanqing'
  category         TEXT NOT NULL REFERENCES lore_categories(code),
  title            TEXT NOT NULL,
  region           TEXT NOT NULL CHECK (region IN ('global','dongcang','xihuang','nanman','beihai','zhongtian')),
  location_id      TEXT REFERENCES lore_entries(id),
  faction_id       TEXT REFERENCES lore_entries(id),
  alignment        TEXT NOT NULL DEFAULT 'none'
                   CHECK (alignment IN ('zheng','zhongli','mo','tianting','difu','none')),
  importance       TEXT NOT NULL DEFAULT 'B' CHECK (importance IN ('S','A','B')),
  activation       TEXT NOT NULL DEFAULT 'keyword'
                   CHECK (activation IN ('constant','bound','keyword','vector_only','manual')),
  priority         INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  realm_visibility INTEGER NOT NULL DEFAULT 0 CHECK (realm_visibility BETWEEN 0 AND 12), -- 境界序数：多高境界才"知道"
  summary_compact  TEXT NOT NULL CHECK (length(summary_compact) BETWEEN 10 AND 120),     -- 百字名片
  content_core     TEXT NOT NULL,                      -- 公开表层
  content_secret   TEXT,                               -- 隐秘里层（执念根源、软肋、心动底牌）
  secret_gate      TEXT CHECK (secret_gate IS NULL OR json_valid(secret_gate)),
  body_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),   -- 品类专属字段：语感样本、物价、境界、配伍…
  bind_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bind_json)),   -- 场景/人物/节气/事件硬绑定
  match_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(match_json)),  -- scanDepth / speaker / secondary
  recursion        TEXT NOT NULL DEFAULT 'normal'
                   CHECK (recursion IN ('normal','non_recursable','no_further','delay_l1','delay_l2')),
  group_key        TEXT,
  group_priority   INTEGER NOT NULL DEFAULT 0,
  group_override   INTEGER NOT NULL DEFAULT 0 CHECK (group_override IN (0,1)),
  group_weight     INTEGER NOT NULL DEFAULT 100 CHECK (group_weight > 0),
  timed_json       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(timed_json)),
  flavor_prob      INTEGER CHECK (flavor_prob IS NULL OR flavor_prob BETWEEN 1 AND 100),  -- 仅 rumor_lore 可用（应用层校验）
  profiles         TEXT NOT NULL DEFAULT '*',          -- '*' 或逗号分隔的 ProfileId
  status           TEXT NOT NULL DEFAULT 'canon' CHECK (status IN ('canon','deprecated')),
  version          INTEGER NOT NULL DEFAULT 1,
  schema_version   INTEGER NOT NULL,
  batch_id         TEXT,
  core_len         INTEGER GENERATED ALWAYS AS (length(content_core)) STORED,
  secret_len       INTEGER GENERATED ALWAYS AS (coalesce(length(content_secret),0)) STORED,
  updated_at       TEXT NOT NULL
) STRICT;
CREATE INDEX idx_entries_cat_region ON lore_entries(category, region) WHERE status = 'canon';
CREATE INDEX idx_entries_location   ON lore_entries(location_id)      WHERE location_id IS NOT NULL;
CREATE INDEX idx_entries_faction    ON lore_entries(faction_id)       WHERE faction_id IS NOT NULL;
CREATE INDEX idx_entries_activation ON lore_entries(activation)       WHERE status = 'canon';

CREATE TABLE lore_keys (
  entry_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  key      TEXT NOT NULL CHECK (length(key) >= 2),
  kind     TEXT NOT NULL CHECK (kind IN ('primary','alias','regex')),
  weight   REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (entry_id, key, kind)
) STRICT;
CREATE INDEX idx_keys_key ON lore_keys(key);

CREATE TABLE lore_relations (
  src    TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  dst    TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  rel    TEXT NOT NULL,     -- master_of / disciple_of / daolv / sworn / rival / member_of / located_in
                            -- produces / ingredient_of / crafted_from / guards / counter_of / origin_of
  weight REAL NOT NULL DEFAULT 1.0,
  note   TEXT,
  PRIMARY KEY (src, dst, rel)
) STRICT;
CREATE INDEX idx_rel_dst ON lore_relations(dst);

CREATE TABLE canon_facts (               -- 设定事实账本（主-谓-宾）
  id         INTEGER PRIMARY KEY,
  subject    TEXT NOT NULL,
  predicate  TEXT NOT NULL,
  object     TEXT NOT NULL,
  entry_id   TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  functional INTEGER NOT NULL DEFAULT 1 CHECK (functional IN (0,1)),  -- 1：同主同谓只能有一个宾语（用于冲突检测）
  locked     INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1))
) STRICT;
CREATE INDEX idx_facts_sp ON canon_facts(subject, predicate);

-- 全文索引：无内容表 + 可删除；rowid 对齐 lore_entries.rowid；不索引 content_secret（防里层被搜出来）
CREATE VIRTUAL TABLE lore_fts USING fts5(
  title, summary_compact, content_core, keys_text,
  content = '', contentless_delete = 1, tokenize = 'trigram'
);

CREATE TABLE lore_embeddings (
  entry_id  TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  model     TEXT NOT NULL,
  dim       INTEGER NOT NULL,
  text_hash TEXT NOT NULL,                              -- 嵌入源文本（标题 + 名片 + 公开层）哈希，变了就重算
  vec       BLOB NOT NULL CHECK (length(vec) = dim * 4) -- Float32 小端
) STRICT;

CREATE TABLE lore_history (               -- 每次发布的旧版本快照，用于回滚与审计
  entry_id   TEXT NOT NULL,
  version    INTEGER NOT NULL,
  snapshot   TEXT NOT NULL CHECK (json_valid(snapshot)),
  batch_id   TEXT,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (entry_id, version)
) STRICT;

-- 工坊暂存区（BP-01.3 详细设计；这里只占位，游戏运行时完全不读）
-- ws_batches / ws_drafts / ws_reviews / ws_qa_reports
```

**发布（publish）规则**：工坊审稿通过的草稿，在**一个事务**里写入 `lore_entries` / `lore_keys` / `lore_relations` / `canon_facts` / `lore_fts`，旧版本进 `lore_history`，最后执行 `meta.lore_revision += 1`。游戏进程每轮开始前比对 revision，发现变化就重建内存索引（自动机、向量矩阵、id 映射；1 万条约 1–2 秒，在后台线程完成后原子替换）。

**内存索引**（启动时一次性加载）：
- `AhoCorasick`：全部 `primary + alias` key → `entryId[]`；
- `Float32Array(N × D)` 归一化向量矩阵 + `ids: string[]` + 按"区域 / 境界可见性"预计算的位图，用于向量召回前先过滤；1 万条 × 1024 维约 40 MB；
- `Map<id, EntryLite>`：不带正文的元数据；正文按需用 prepared statement 读，并做 LRU 缓存。

### 3.2 `save_<id>.db`（每个存档一份）

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ===== 存档元信息与双档隔离 =====
CREATE TABLE save_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
-- 必备键：mode('formal'|'sandbox')、schema_version、world_master_revision、created_at、tz、day_boundary_hour('4')
CREATE TRIGGER save_mode_immutable BEFORE UPDATE ON save_meta
  WHEN OLD.key = 'mode' BEGIN SELECT RAISE(ABORT, 'save mode is immutable'); END;
CREATE TRIGGER save_mode_undeletable BEFORE DELETE ON save_meta
  WHEN OLD.key = 'mode' BEGIN SELECT RAISE(ABORT, 'save mode is immutable'); END;

-- ===== 双层时钟 =====
CREATE TABLE world_clock (
  id                     INTEGER PRIMARY KEY CHECK (id = 1),
  era_name               TEXT NOT NULL,
  year                   INTEGER NOT NULL,
  season                 INTEGER NOT NULL CHECK (season BETWEEN 0 AND 3),
  season_index           INTEGER NOT NULL CHECK (season_index >= 0),   -- 单调递增
  day_in_season          INTEGER NOT NULL CHECK (day_in_season BETWEEN 1 AND 90),
  shichen                INTEGER NOT NULL CHECK (shichen BETWEEN 0 AND 11),
  solar_term             INTEGER NOT NULL CHECK (solar_term BETWEEN 0 AND 23),
  last_advance_local_day TEXT,                 -- 'YYYY-MM-DD'，按 04:00 换日计算
  monotonic_anchor_ms    INTEGER NOT NULL,     -- 见过的最大现实时间，用来发现系统时钟回拨
  updated_at             TEXT NOT NULL
) STRICT;

CREATE TABLE clock_ledger (                    -- 只追加，不随分支回滚
  seq               INTEGER PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('season_advance','reincarnation_leap','sandbox_dial','rollback_detected')),
  from_season_index INTEGER NOT NULL,
  to_season_index   INTEGER NOT NULL,
  real_local_day    TEXT NOT NULL,
  real_ts_ms        INTEGER NOT NULL,
  job_id            TEXT
) STRICT;
-- 数据库兜底的"一天最多推进一季"：普通推进和轮回跃迁共享同一天的额度
CREATE UNIQUE INDEX uq_one_advance_per_day ON clock_ledger(real_local_day)
  WHERE kind IN ('season_advance','reincarnation_leap');
-- 正式档禁止拨钟
CREATE TRIGGER formal_no_dial BEFORE INSERT ON clock_ledger
  WHEN NEW.kind = 'sandbox_dial' AND (SELECT value FROM save_meta WHERE key = 'mode') = 'formal'
  BEGIN SELECT RAISE(ABORT, 'formal save cannot dial the clock'); END;
CREATE TRIGGER clock_ledger_append_only_u BEFORE UPDATE ON clock_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER clock_ledger_append_only_d BEFORE DELETE ON clock_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;

-- ===== 玩家多世与道果 =====
CREATE TABLE lives (
  life_no            INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  origin_region      TEXT NOT NULL CHECK (origin_region IN ('dongcang','xihuang','nanman','beihai')),
  past_life_refs     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(past_life_refs)),  -- 前世碎片（母库 underworld_reincarnation 或自编）
  obsession          TEXT NOT NULL,                     -- 执念陈述
  path               TEXT NOT NULL DEFAULT 'undecided' CHECK (path IN ('zheng','mo','undecided','yuanrong')),
  start_season_index INTEGER NOT NULL,
  end_season_index   INTEGER,
  end_cause          TEXT CHECK (end_cause IN ('lifespan','sacrifice','battle','ascension')),
  legacy_json        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(legacy_json))      -- 遗泽、记忆碎片、带入下一世的羁绊
) STRICT;

-- ===== 物化状态（当前活动路径的结果，可由基线 + 增量重放得到） =====
CREATE TABLE entities (
  id            TEXT PRIMARY KEY,               -- 'player' / 母库 id / 'dyn.<ulid>'
  kind          TEXT NOT NULL CHECK (kind IN ('player','core_npc','archetype_npc','dynamic')),
  lore_id       TEXT,                           -- 指向母库或 dynamic_lore
  name          TEXT NOT NULL,
  state_json    TEXT NOT NULL CHECK (json_valid(state_json)),   -- 境界、执念、道心、寿元、物品、位置（Zod: EntityState）
  active_circle INTEGER NOT NULL DEFAULT 0 CHECK (active_circle IN (0,1)),  -- 活跃圈 Top 5–8
  updated_seq   INTEGER,                        -- 最后一次影响它的 state_deltas.seq
  updated_at    TEXT NOT NULL
) STRICT;

CREATE TABLE relationships (
  a               TEXT NOT NULL,
  b               TEXT NOT NULL,
  stage           TEXT NOT NULL CHECK (stage IN
                  ('stranger','acquainted','friendly','confidant','jiaoxin','xindong','qingxin','daolv','estranged','rival')),
  affinity_hidden INTEGER NOT NULL DEFAULT 0 CHECK (affinity_hidden BETWEEN -100 AND 100),  -- 内部刻度，永不展示给玩家
  notes           TEXT NOT NULL DEFAULT '',
  updated_seq     INTEGER,
  PRIMARY KEY (a, b),
  CHECK (a < b)                                  -- 规范化：一对关系只存一行
) STRICT;

CREATE TABLE immutable_bonds (                   -- 永久羁绊：初遇 / 护道 / 誓约 / 告白 / 结契
  id           INTEGER PRIMARY KEY,
  a            TEXT NOT NULL,
  b            TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('first_meet','rescue','vow','confession','daolv_rite','parting','reunion_promise')),
  summary      TEXT NOT NULL CHECK (length(summary) <= 150),
  season_index INTEGER NOT NULL,
  life_no      INTEGER NOT NULL,
  source_node  TEXT,
  sealed       INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1))   -- 季度落定后 =1：永不压缩、永不删除、跨世继承
) STRICT;
CREATE TRIGGER bonds_sealed_no_delete BEFORE DELETE ON immutable_bonds
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed bond cannot be deleted'); END;
CREATE TRIGGER bonds_sealed_no_update BEFORE UPDATE ON immutable_bonds
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed bond cannot be changed'); END;

CREATE TABLE world_overlay (                     -- 对母库的动态覆盖：某宗门被灭、某人已飞升…
  lore_id            TEXT NOT NULL,
  field              TEXT NOT NULL CHECK (field IN ('status','alive','realm','location_id','faction_id','content_note')),
  value              TEXT NOT NULL,
  since_season_index INTEGER NOT NULL,
  source             TEXT NOT NULL CHECK (source IN ('season_sim','judge','reincarnation_leap','sandbox')),
  delta_seq          INTEGER,
  PRIMARY KEY (lore_id, field)
) STRICT;

CREATE TABLE dynamic_lore (                      -- 存档内的动态生灵与临时设定（相当于酒馆的 Chat Lore，优先级最高）
  id                   TEXT PRIMARY KEY,         -- 'dyn.<ulid>'
  category             TEXT NOT NULL,
  title                TEXT NOT NULL,
  region               TEXT NOT NULL,
  summary_compact      TEXT NOT NULL CHECK (length(summary_compact) <= 120),
  content_core         TEXT NOT NULL,
  keys_json            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keys_json)),
  promoted             INTEGER NOT NULL DEFAULT 0 CHECK (promoted IN (0,1)),   -- 投缘晋升为常驻道友
  created_node         TEXT,
  created_season_index INTEGER NOT NULL
) STRICT;

-- ===== 消息树（第一层记忆：原始楼层） =====
CREATE TABLE nodes (
  id            TEXT PRIMARY KEY,                -- ULID
  parent_id     TEXT REFERENCES nodes(id),
  role          TEXT NOT NULL CHECK (role IN ('user','narrator','system_note')),
  speaker       TEXT,                            -- 'player' 或主回应 NPC id
  season_index  INTEGER NOT NULL,
  scene_id      TEXT,
  content_raw   TEXT NOT NULL,                   -- 原样
  content_canon TEXT NOT NULL,                   -- 输出清洗后版本，后续上下文只用它
  summary       TEXT,                            -- 单楼摘要（深层历史压缩时使用）
  swipe_group   TEXT,                            -- 同一个用户节点下的叙事候选属于同一组
  swipe_index   INTEGER,
  hidden        INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  edited        INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0,1)),
  taint         TEXT,                            -- 编辑被判为越权时的标记
  sealed        INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0,1)),   -- 季度落定后冻结
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX idx_nodes_parent ON nodes(parent_id);
CREATE TRIGGER nodes_sealed_immutable BEFORE UPDATE OF content_raw, content_canon, parent_id ON nodes
  WHEN OLD.sealed = 1 BEGIN SELECT RAISE(ABORT, 'sealed node'); END;

CREATE TABLE heads (
  branch    TEXT PRIMARY KEY,
  node_id   TEXT NOT NULL REFERENCES nodes(id),
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1))
) STRICT;
CREATE UNIQUE INDEX uq_one_active_head ON heads(is_active) WHERE is_active = 1;

CREATE TABLE checkpoints (name TEXT PRIMARY KEY, node_id TEXT NOT NULL REFERENCES nodes(id), created_at TEXT NOT NULL) STRICT;

-- ===== 回合运行、裁定、激活历史 =====
CREATE TABLE verdicts (                          -- 冻结在用户节点上：swipe 复用，不重新掷骰
  id          INTEGER PRIMARY KEY,
  user_node   TEXT NOT NULL UNIQUE REFERENCES nodes(id),
  intent      TEXT NOT NULL,                     -- daily / time_skip / realm_claim / item_claim / duel / karma / god_mode / ooc
  verdict     TEXT NOT NULL CHECK (verdict IN ('not_needed','allow','soften','reject')),
  dice_json   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dice_json)),  -- 代码掷骰结果（种子、赔率、结果）
  ruling_json TEXT NOT NULL CHECK (json_valid(ruling_json)),             -- 世界内理由、接梗指引、增量提案
  model       TEXT,
  created_at  TEXT NOT NULL
) STRICT;

CREATE TABLE turn_runs (
  id           TEXT PRIMARY KEY,
  user_node    TEXT NOT NULL REFERENCES nodes(id),
  output_node  TEXT REFERENCES nodes(id),
  gen_type     TEXT NOT NULL CHECK (gen_type IN ('normal','swipe','continue','after_edit')),
  seed         INTEGER NOT NULL,
  verdict_id   INTEGER REFERENCES verdicts(id),
  context_hash TEXT NOT NULL,
  inspector_gz BLOB,                             -- gzip 压缩的 Inspector 快照（每档保留最近 300 回合）
  status       TEXT NOT NULL CHECK (status IN ('streaming','done','aborted','failed')),
  ttft_ms      INTEGER,
  total_ms     INTEGER,
  usage_json   TEXT CHECK (usage_json IS NULL OR json_valid(usage_json)),
  created_at   TEXT NOT NULL
) STRICT;

CREATE TABLE turn_activations (                  -- 定时效果（sticky/cooldown）从这里沿活动路径推导
  turn_id     TEXT NOT NULL REFERENCES turn_runs(id) ON DELETE CASCADE,
  lore_id     TEXT NOT NULL,
  granularity INTEGER NOT NULL CHECK (granularity BETWEEN 0 AND 3),
  PRIMARY KEY (turn_id, lore_id)
) STRICT;

-- ===== 事件账本（绑定节点） + 季度基线 =====
CREATE TABLE state_deltas (
  seq          INTEGER PRIMARY KEY,
  node_id      TEXT NOT NULL REFERENCES nodes(id),     -- 绑定在哪一楼：切分支时随路径生效 / 失效
  season_index INTEGER NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('extractor','judge','season_sim','system','sandbox')),
  op           TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  verdict_id   INTEGER REFERENCES verdicts(id),
  created_at   TEXT NOT NULL
) STRICT;
CREATE INDEX idx_deltas_node ON state_deltas(node_id);

CREATE TABLE season_baselines (                  -- 每季落定时的全量状态快照；同时作为滚动备份
  season_index   INTEGER PRIMARY KEY,
  snapshot_gz    BLOB NOT NULL,
  committed_head TEXT NOT NULL,
  committed_at   TEXT NOT NULL
) STRICT;

-- ===== 不随分支回滚的尝试账本 =====
CREATE TABLE attempt_ledger (
  id                    INTEGER PRIMARY KEY,
  kind                  TEXT NOT NULL CHECK (kind IN ('breakthrough','wenxin','duel','fortune')),
  subject               TEXT NOT NULL,
  key                   TEXT NOT NULL,           -- 例如 'lianqi_3->lianqi_4'
  season_index          INTEGER NOT NULL,
  outcome               TEXT NOT NULL CHECK (outcome IN ('success','fail','deferred')),
  cooldown_until_season INTEGER,
  verdict_id            INTEGER,
  created_at            TEXT NOT NULL
) STRICT;
CREATE INDEX idx_attempt_subject_key ON attempt_ledger(subject, key);
CREATE TRIGGER attempt_append_only_u BEFORE UPDATE ON attempt_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER attempt_append_only_d BEFORE DELETE ON attempt_ledger BEGIN SELECT RAISE(ABORT,'append only'); END;

-- ===== 第二层记忆：摘要金字塔；第三层：长期事实三元组 =====
CREATE TABLE memory_summaries (
  id            INTEGER PRIMARY KEY,
  level         INTEGER NOT NULL CHECK (level IN (1,2,3)),   -- 1 场景摘要  2 季度摘要  3 一世摘要
  owner         TEXT NOT NULL DEFAULT 'world',               -- 'world' 或 NPC id（NPC 视角记忆）
  from_node     TEXT,
  to_node       TEXT,                                        -- 绑定节点区间：不在活动路径上就忽略
  season_index  INTEGER NOT NULL,
  text          TEXT NOT NULL,
  superseded_by INTEGER REFERENCES memory_summaries(id),
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX idx_mem_sum ON memory_summaries(owner, level, season_index);

CREATE TABLE memory_facts (
  id           INTEGER PRIMARY KEY,
  subject      TEXT NOT NULL,
  predicate    TEXT NOT NULL,
  object       TEXT NOT NULL,
  node_id      TEXT,
  season_index INTEGER NOT NULL,
  confidence   REAL NOT NULL DEFAULT 1.0,
  retracted    INTEGER NOT NULL DEFAULT 0 CHECK (retracted IN (0,1))
) STRICT;
CREATE INDEX idx_mem_facts_sp ON memory_facts(subject, predicate) WHERE retracted = 0;

CREATE TABLE memory_episodes (                   -- NPC 各自的情节记忆（传音和重逢时用）
  id           INTEGER PRIMARY KEY,
  owner        TEXT NOT NULL,
  node_id      TEXT,
  season_index INTEGER NOT NULL,
  text         TEXT NOT NULL,
  importance   INTEGER NOT NULL CHECK (importance BETWEEN 1 AND 10),
  vec          BLOB,
  created_at   TEXT NOT NULL
) STRICT;

-- ===== 传音玉简、在线时长、天机录 =====
CREATE TABLE jade_messages (
  id                      TEXT PRIMARY KEY,
  sender                  TEXT NOT NULL,
  thread_id               TEXT NOT NULL,
  season_index            INTEGER NOT NULL,
  kind                    TEXT NOT NULL CHECK (kind IN ('scheduled','reactive','player_reply','npc_reply')),
  content                 TEXT NOT NULL,
  deliver_after_online_min INTEGER,                 -- 按"本季累计在线分钟"投递
  status                  TEXT NOT NULL CHECK (status IN ('queued','delivered','read','expired')),
  delivered_at            TEXT,
  read_at                 TEXT,
  created_at              TEXT NOT NULL
) STRICT;
CREATE INDEX idx_jade_queue ON jade_messages(status, deliver_after_online_min);

CREATE TABLE online_sessions (
  id             INTEGER PRIMARY KEY,
  season_index   INTEGER NOT NULL,
  started_at     TEXT NOT NULL,
  ended_at       TEXT,
  online_minutes INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE chronicle (
  id           INTEGER PRIMARY KEY,
  season_index INTEGER NOT NULL,
  scope        TEXT NOT NULL,                     -- 'world' / 'dongcang' / … / 'personal'
  title        TEXT NOT NULL,
  text         TEXT NOT NULL,
  job_id       TEXT,
  created_at   TEXT NOT NULL
) STRICT;

-- ===== 季度推演 Checkpoint（BP-02.5 使用，本阶段建表） =====
CREATE TABLE sim_jobs (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('season_advance','reincarnation_leap','prewarm')),
  from_season_index INTEGER NOT NULL,
  real_local_day    TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL UNIQUE,         -- save_id + from_season_index + kind
  status            TEXT NOT NULL CHECK (status IN ('pending','running','awaiting_commit','committed','failed','abandoned')),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
) STRICT;
CREATE TABLE sim_steps (
  job_id      TEXT NOT NULL REFERENCES sim_jobs(id),
  step        TEXT NOT NULL,                      -- 'L1.region.dongcang' / 'L2.chief' / 'L3.historian' …
  status      TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','skipped')),
  input_hash  TEXT,
  output_json TEXT CHECK (output_json IS NULL OR json_valid(output_json)),
  attempts    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (job_id, step)
) STRICT;

-- ===== 遥测（按档裁剪） =====
CREATE TABLE llm_calls (
  id          INTEGER PRIMARY KEY,
  turn_id     TEXT,
  profile     TEXT NOT NULL,
  channel     TEXT NOT NULL,
  model       TEXT NOT NULL,
  ttft_ms     INTEGER,
  total_ms    INTEGER,
  in_tokens   INTEGER,
  out_tokens  INTEGER,
  cache_read  INTEGER,
  cache_write INTEGER,
  status      TEXT NOT NULL,                      -- ok / aborted / refused / error:<class>
  created_at  TEXT NOT NULL
) STRICT;
```

**季度落定（commit）在一个事务里完成**：`sim_jobs` 状态变为 `committed` → 往 `clock_ledger` 插入一行（唯一索引兜底）→ `world_clock` 推进 → 当前活动路径上本季所有节点、羁绊、摘要设为 `sealed=1` → 写 `season_baselines` → 生成下一季传音日程。**任意一步失败整体回滚，当天额度不扣**（对应计划书风险 R6）。

**没有放进库的东西**（放在 `content/` 目录、纳入 Git）：Z1 模板、各 Profile 职责指令、清洗规则 JSON、禁词表、进境节奏表、灵石物价表。原因是这些属于"代码级配置"，需要做版本对比和评审，放文件比放数据库更合适。

---

## 4. 核心引擎：确定性上下文装配流水线

### 4.1 总流程（S0–S13）

> **确定性承诺**：同一个 `(ContextRequest, ReadSnapshot, 母库 revision)` 一定得到同一个 `contextHash`。流水线里唯一的"随机"来自 `seed`（由存档 id + 用户节点 id 推出），所以 swipe 重生成拿到的是**一字不差的同一份上下文**，变化的只有模型自身的采样。

| 步 | 名称 | 做什么 | 关键规则 |
|---|---|---|---|
| S0 | 请求规范化 | 校验 `ContextRequest`；按 Profile 读取配置 | 未知 Profile 直接报错 |
| S1 | 读快照 | 时钟、玩家物化状态、场景（地点 / 在场 NPC / 活跃事件）、活动路径节点列表 | 只读；以 `headNodeId` 为准，不是"最新" |
| S2 | 建扫描缓冲 | 本轮输入 + 最近 N 条 `content_canon`，每段带发言者标签 | 发言者是独立字段，不靠 `\x01` 技巧 |
| S3 | 六路召回 | constant / bound / keyword / fts / relation / vector（vector 与前五路并行） | §4.3 |
| S4 | 闸门过滤 | 境界可见性、区域、覆盖层、里层解锁、定时效果、Profile、闲笔概率 | 每个闸门的结果都写进 Inspector |
| S5 | 受控递归 | 最多 2 层，只扫已激活条目的 `content_core` | 递归分数 ×0.5，默认粒度为名片 |
| S6 | 互斥组裁决 | override → 分数 → 种子加权抽签 | 多组成员在工坊里给警告（A3 §9.4 的级联禁用坑） |
| S7 | 排序融合 | 分层（Tier 0–3）+ 层内 RRF 加权 | §4.3 公式 |
| S8 | 四槽预算分配 | A/B/C/D 保底、上限、借调、逐条降级 | §4.4 |
| S9 | 记忆与历史 | 永久羁绊、摘要金字塔、阶梯滑窗原话 | 原话保留 10–14 轮，一次丢 4 轮 |
| S10 | 深度注入 | depth=1：状态块 + 槽 C 词条；depth=0：尾置指令 | 只有这两个注入点 |
| S11 | 宏渲染 | 只读白名单宏 | 未知宏在工坊发布时就会报错 |
| S12 | 提示词阶段清洗 | 去掉展示用标记、深层旧楼换成单楼摘要 | 相当于酒馆的 promptOnly + minDepth |
| S13 | 输出 | 标准消息 + 缓存断点 + Inspector 快照 + contextHash | 交给路由层渲染成各家格式 |

### 4.2 五区布局（提示词最终长什么样）

```text
┌ [system] Z1 静态前缀（槽 A ≈2,000 字）  天道总纲｜文风宪章正反例｜灵石物价与境界基准｜本 Profile 职责与输出契约   ◀ 缓存断点 BP1
├ [system] Z2 场景人物区（槽 B ≈4,000 字） 玩家道果摘要｜当前地点卡｜在场 NPC 人设（按解锁给里层）｜相关永久羁绊    ◀ 缓存断点 BP2（换场景才变）
├ [system] Z3a 长期记忆（槽 D 的一部分）   一世摘要｜近两季季度摘要｜相关事实三元组（按场景人物过滤）
├ 聊天历史（槽 D 主体）                   阶梯滑窗原话 10–14 轮 + 窗口外第一段场景摘要                              ◀ 缓存断点 BP3（稳定段末尾）
├ [injection depth=1] 本轮状态与修仙百科（槽 C ≈4,500 字） 当前时辰/节气/地点/境界（以此为准）｜动态召回词条
├ [user] 玩家本轮输入
└ [injection depth=0] Z5 尾置指令       天道接梗指引（如有）｜场景导演：本轮主回应者｜输出格式｜文风提醒
```

**为什么动态词条放在聊天历史之后**：酒馆把世界书放在角色卡前后，结果每轮命中的条目一变，后面的整段历史全部吃不到缓存。我们把**每轮都会变的东西挪到最后**，前面的 Z1、Z2、历史稳定段可以连续多轮命中缓存。代价是动态词条离"系统提示"远一些，但它紧挨玩家输入，模型反而更重视（跟酒馆 PHI 的原理一样）。

**阶梯滑窗**：原话超过 14 轮时一次丢掉最旧的 4 轮（丢掉的部分交给后台写成一条场景摘要），回到 10 轮。这样历史前缀能连续稳定 4 轮，BP3 断点有意义。这也正好解释了计划书里"最近 10–14 轮原话"的区间。

### 4.3 万条级世界书激活算法

**六路召回**

| 通道 | 来源 | 规则 | 默认权重 |
|---|---|---|---|
| ① constant | `activation='constant'` | 进槽 A；发布期保证总量 ≤ 槽 A | — （Tier 0） |
| ② bound | `bind_json` 对上当前地点 / 在场 NPC / 季节节气 / 活跃事件；玩家所属宗门；`activation='bound'` | 进槽 B（人、地）或槽 C（节气、事件） | — （Tier 0） |
| ③ keyword | AC 自动机扫描缓冲；再按 `match` 过滤（scanDepth / speaker / secondary 四逻辑） | 主名命中 1.0，别名 0.8；同一条目多次命中取最大 + 0.1×(次数−1)，封顶 1.3 | 1.0 （Tier 1） |
| ④ fts | 本轮输入中 ≥3 字的片段跑 `lore_fts MATCH`，取 bm25 前 10 | 补充 key 表没覆盖到的说法；**两字词不走这一路**（本机实测查不到） | 0.4 （Tier 3） |
| ⑤ relation | 从 Tier 0/1 中分数最高的 6 条出发，沿 `lore_relations` 走一跳 | 师徒 / 道侣 / 宿敌 ×1.0，所属 / 位于 ×0.7，产出 / 配伍 / 炼制 ×0.6 | 0.6 （Tier 2） |
| ⑥ vector | 嵌入"本轮输入 + 场景一句话摘要"，先用位图过滤区域和可见性，再暴力余弦取 top-8 | 余弦 ≥0.35 才收（阈值用评测集调）；**600 ms 内没返回就跳过** | 0.5 （Tier 3） |

**闸门（任何一道不过就出局，并在 Inspector 记录原因）**

1. **状态闸**：`status='canon'`；覆盖层 `alive=false` / `status=destroyed` 的条目不删除，改成"名片 + 覆盖说明"（例如"该宗门已于天衍三年秋覆灭"），防止模型把死人写活。
2. **区域闸**：`region ∈ {当前域, global}`；别的域只有在被点名（keyword 命中主名）时才放行，并降为名片。
3. **境界可见性闸**：`realm_visibility ≤ 玩家境界序数 + 1`（防止炼气弟子随口问出天庭机密）。裁判 Profile 不受此闸限制。
4. **里层解锁闸**：`content_secret` 只有在 `secret_gate` 满足时才给（关系阶段达到 `jiaoxin` 及以上 / 特定 flag / 正在问心劫 / Profile 是裁判）。不满足时最多给到粒度 2。
5. **定时闸**：沿活动路径读 `turn_activations` 推导 sticky（黏住的直接进 Tier 1）、cooldown、delay；`cooldownSeasons` 按 `season_index` 判断。
6. **Profile 闸**：`profiles` 不含当前职责就出局。
7. **闲笔概率闸**：只有 `rumor_lore` 品类可以设 `flavor_prob`，用 `rng(seed, entryId)` 判定。

**受控递归**：对通过闸门的 Tier 0/1 条目，取其 `content_core` 再跑一次 AC 扫描（排除已在集合里的、`non_recursable` 的；`no_further` 的条目正文不参与扫描）。第 1 层放行 `delay_l1`，第 2 层放行 `delay_l2`，最多 2 层，每层新增最多 8 条。递归带进来的条目分数 ×0.5，进槽 C 时默认用粒度 1。

**互斥组**：同一 `group_key` 有多条候选时：有 `group_override=1` 的按 `group_priority` 取最高；否则取分数最高；分数差小于 0.05 时，用 `rng(seed, group_key)` 按 `group_weight` 加权抽一条。

**打分公式**

```text
fused(e) = Σ_c  w_c / (60 + rank_c(e))                 // 层内 RRF；rank 是该条目在通道 c 里的名次
score(e) = fused(e) × (1 + 0.15·[importance=S] + 0.05·[importance=A])
         + 0.002 × priority(e)                          // 0–100 → 最多 +0.2
         + 0.10 × [sticky]
最终排序：Tier 升序 → score 降序 → id 升序（保证稳定）
```

**伪代码**

```ts
async function activate(req: ContextRequest, snap: ReadSnapshot, idx: LoreIndex): Promise<Candidate[]> {
  const buf = buildScanBuffer(req, snap);                         // S2
  const vecP = withTimeout(idx.vectorTopK(buf.query, snap.filters, 8), 600).catch(() => []);
  const c = new CandidateSet();
  c.addAll(idx.constants(req.profile), 'constant', 0);
  c.addAll(idx.bound(snap.scene, snap.clock, snap.player), 'bound', 0);
  c.addAll(idx.ac.scan(buf).filter(h => matchRule(h, buf)), 'keyword', 1);
  c.addAll(idx.fts(buf.trigramPhrases, 10), 'fts', 3);
  c.addAll(idx.relationsOf(c.top([0, 1], 6)), 'relation', 2);
  c.addAll(await vecP, 'vector', 3);
  c.applyGates(snap, req);                                        // S4
  for (let depth = 1 as 1 | 2; depth <= 2; depth++) {             // S5
    const fresh = idx.ac.scanTexts(c.recursableBodies(), { exclude: c.ids(), level: depth }).slice(0, 8);
    if (!fresh.length) break;
    c.addAll(fresh, 'recursion', 2, { depth, decay: 0.5 });
    c.applyGates(snap, req);
  }
  c.resolveGroups(req.seed);                                      // S6
  return c.rank();                                                // S7
}
```

### 4.4 确定性 Token 预算分配、保底与优雅裁剪

**单位**：预算按**汉字字符**计（创作者看得懂），发送前再用 `tokens.ts` 换算成 Token，校验不超过模型上下文。换算系数先用保守值（中文 1 字 ≈ 1 Token），之后用接口返回的 `usage` 对每个模型做滑动平均校准。

| 槽 | 默认 | 保底（无论如何都给） | 上限 | 可借给 |
|---|---|---|---|---|
| A 固定前缀 | 2,000 | 全额（发布期已校验） | 2,000 | 不借（这是缓存前缀） |
| B 场景人物 | 4,000 | 玩家道果摘要 + 每位在场 NPC 至少粒度 2 + 当前地点名片 | 5,500 | C |
| C 修仙百科 | 4,500 | 所有 Tier 1 命中至少粒度 1 | 6,500 | D |
| D 记忆对话 | 4,500 | 最近 4 轮原话 + 相关永久羁绊 | 6,500 | C |

总量随设置等比缩放（8k–32k）。**借调顺序**：B 用不完借给 C；C 和 D 互相借；A 永远不动。

**逐条四级降级**：粒度 3（全文，含已解锁里层）→ 2（公开层，按句子边界截断，单条最多 900 字）→ 1（百字名片）→ 0（名录行：只出现在一行"另有相关：玄霄宗、青霜断剑、云梦泽……"里，最多 20 个名字，让模型知道它们存在）。

```ts
function allocate(cands: Candidate[], slots: SlotBudget[]): Placement[] {
  const out: Placement[] = [];
  placeFloors(cands, slots, out);                                   // 先放保底
  for (const tier of [0, 1, 2, 3] as const) {
    for (const e of cands.filter(x => x.tier === tier && !placed(out, x))) {
      const slot = slotOf(e);
      for (const g of maxGranularity(e) >= 3 ? [3, 2, 1] as const : [2, 1] as const) {
        const size = charsAt(e, g);
        if (slots[slot].remaining >= size || borrow(slots, slot, size)) { take(out, e, slot, g, size); break; }
      }
      if (!placed(out, e)) indexLine(slot).push(e.id);              // 粒度 0
    }
  }
  return stableSort(out, byCategoryThenScoreThenId);
}
```

**在场 NPC 太多时**（超过 4 位）：只有本轮主回应者和被点名者保持粒度 3/2，其他人降到粒度 1，并在尾置指令里写明"其余在场者仅作背景，不抢戏"。

**两条硬保证（性质测试覆盖）**：① 任何输入下各槽实际字数都不超过上限之和；② 保底项无论预算多紧都会出现。

### 4.5 Context Inspector（上下文透视快照）

每次装配都产出一份快照，写进 `turn_runs.inspector_gz`，调试抽屉和命令行 `pnpm inspect <turnId>` 都能看。

```json
{
  "turnId": "01JH…", "profile": "narrator", "seed": 1938475, "contextHash": "b3:9f2c…",
  "loreRevision": 42, "budget": { "total": 15000, "A": [1987, 2000], "B": [3620, 4000], "C": [4730, 4500, "borrowed 230 from B"], "D": [4410, 4500] },
  "timingsMs": { "scan": 2.1, "keyword": 1.4, "fts": 3.8, "relation": 0.9, "vector": 212, "gates": 0.6, "budget": 0.8, "total": 231 },
  "candidates": [
    { "id": "npc.dongcang.su_wanqing", "tier": 0, "score": 1.0, "hits": [{ "channel": "bound", "detail": "在场 NPC" }],
      "gates": [{ "gate": "secret", "pass": false, "reason": "关系=friendly < jiaoxin" }],
      "placed": { "slot": "B", "granularity": 2, "chars": 812 } },
    { "id": "pill.qi_gathering_pill", "tier": 1, "score": 0.0331,
      "hits": [{ "channel": "keyword", "detail": "聚气丹@玩家输入:12" }, { "channel": "relation", "detail": "ingredient_of←herb.cloud_grass" }],
      "placed": { "slot": "C", "granularity": 1, "chars": 96, "trimmedFrom": 2 } },
    { "id": "sect.xihuang.blood_moon", "tier": 1, "gates": [{ "gate": "region", "pass": true, "reason": "被点名，跨域降为名片" }] },
    { "id": "court.thunder_ministry", "tier": 3, "gates": [{ "gate": "realm_visibility", "pass": false, "reason": "需金丹，玩家炼气三层" }] }
  ],
  "groups": [{ "key": "dongcang_weather_spring", "winner": "cal.spring_rain_qingming", "rule": "score", "losers": ["cal.spring_sunny"] }],
  "indexLine": { "C": ["玄霄宗", "云梦泽"] },
  "history": { "rawTurns": 12, "windowStart": "01JG…", "summariesUsed": [17, 18] },
  "cache": { "breakpoints": ["Z1", "Z2", "history@01JG…"], "providerCacheRead": 6120, "providerCacheWrite": 0 },
  "verdict": { "intent": "realm_claim", "verdict": "soften", "id": 233 }
}
```

`pnpm inspect <turnId> --diff <prevTurnId>` 会列出两轮之间"新进来的 / 被挤掉的 / 降级的"条目和原因，这是调文风和召回最常用的工具。

### 4.6 宏渲染与"提示词 / 展示"双阶段清洗

**宏**：只读白名单，编译期检查。

| 宏 | 含义 |
|---|---|
| `{{player}}` `{{player.realm}}` `{{player.region}}` | 玩家名 / 境界中文名 / 所在域 |
| `{{npc}}` `{{npc.title}}` | 当前主回应 NPC |
| `{{season}}` `{{solar_term}}` `{{shichen}}` `{{era_year}}` | 修仙历 |
| `{{location}}` | 当前地点名 |
| `{{#if cond}}…{{else}}…{{/if}}` | 条件只能引用上面这些只读值 |
| `{{pick::a::b::c}}` | 种子化挑选（种子 = 存档 + 条目 + 季），同一季内稳定 |

没有任何写入类宏（`setvar` 之类）；出现未知宏时，工坊发布直接失败（酒馆是静默原样输出，A5 §10）。

**清洗分三个阶段**（规则 JSON：`{id, stage, pattern, flags, replace, minDepth?, maxDepth?, enabled}`，启动时预编译）：

| 阶段 | 时机 | 作用 | 对应酒馆 |
|---|---|---|---|
| output | 生成结束、写库前 | 去掉泄漏的思考内容和残留标签、统一标点；硬禁词命中时记录，可选择静默重生成 1 次 | 默认写回型正则 |
| prompt | 每次装配读取历史时 | 去掉展示标记（如心境涟漪标签）；`depth > 12` 的旧楼用单楼摘要替换 | promptOnly + minDepth |
| display | 前端 | 后端只输出结构化片段 `{type: narration/dialogue, speaker}`，由 React 渲染；不拼 HTML，所以不存在 DOMPurify 改 class 的问题 | markdownOnly |

主笔的输出约定为轻量标记：对白用「」，并在前面标发言者 id（例如 `@su_wanqing「……」`）。output 阶段把它解析成片段存进 `content_canon`，前端直接拿片段渲染。

### 4.7 多 Agent 上下文 Profile

同一套流水线，不同 Profile 只是配置不同：

| Profile | 用途 | 使用的区 | 召回通道 | 里层 | 历史 | 预算 | 输出 | 流式 | 缓存策略 |
|---|---|---|---|---|---|---|---|---|---|
| `narrator` | 前台叙事主笔 | Z1–Z5 全部 | 六路 | 按闸门 | 10–14 轮 + 摘要 | 15k | 文本（「」标记） | 是 | BP1 + BP2 + BP3 |
| `intent_gate` | 意图分诊（规则拿不准时） | Z1-lite（约 600 字分类规则） | 无 | 否 | 最近 2 轮 + 输入 | 2k | JSON `{intent, confidence, spans}` | 否 | BP1 |
| `tiandao_judge` | 天道裁判 | Z1（规则 + 节奏表 + 物价表）+ 玩家完整状态 + 涉事 NPC 状态 | bound + keyword + 涉事实体的事实三元组 | **全开** | 最近 6 轮 + 尝试账本摘录 | 8k | JSON 裁定（Zod） | 否 | BP1 |
| `npc_companion` | 传音玉简、NPC 视角记忆 | Z1-lite + **单个 NPC** 完整卡 + 与玩家的羁绊 + 该 NPC 的情节记忆 | bound（该 NPC）+ relation | 按闸门 | 传音线程最近 10 条 + 季度摘要 | 6k | 文本或 JSON | 回复时流式 | BP1 跨 NPC 共享，BP2 按 NPC |
| `season_director.region` | 季度推演：某一域局势 | Z1 + 该域宗门 / 势力名片 + 覆盖层 + 上季天机录 | bound（区域）+ relation | 是 | 无 | 10k | JSON | 否 | BP1 |
| `season_director.npc_batch` | 5–8 名活跃 NPC 行动 | Z1 + 这批 NPC 粒度 2 卡 + 各自执念目标 | bound | 是 | 无 | 10k | JSON | 否 | BP1 |
| `season_director.chief` / `.historian` | 总裁判合议 / 史官成书 | 各步输出 + 事实账本 + 玩家状态 | 事实三元组 | 是 | 本季场景摘要 | 12k / 8k | JSON / 文本 | 史官流式 | BP1 |
| `workshop_writer` | 工坊生成 | 品类脚手架 + 金标范文 + 父条目 + 邻近条目 + 涉及主体的事实 | relation + vector | 是 | 无 | 12k | JSON 草稿（Zod） | 否 | **BP1 = 脚手架 + 范文**（同品类连批生成，缓存命中极高） |
| `workshop_critic` | 异构毒舌质检 | 评分细则 + 草稿 + 事实 + 相似条目 | vector | 是 | 无 | 8k | JSON 打分 | 否 | BP1 |

Profile 用声明式配置写在 `context/profiles/*.ts`：

```ts
export const narrator: ProfileSpec = {
  id: 'narrator',
  zones: ['Z1', 'Z2', 'Z3a', 'history', 'inj_state_lore', 'user', 'inj_tail'],
  channels: ['constant', 'bound', 'keyword', 'fts', 'relation', 'vector'],
  secretAccess: 'gated',
  history: { minTurns: 10, maxTurns: 14, dropChunk: 4, deepSummaryAfterDepth: 12 },
  budget: { total: 15000, A: 2000, B: 4000, C: 4500, D: 4500 },
  output: { type: 'text', markup: 'quote_speaker' },
  stream: true,
  modelTier: 'prose',
  cache: ['Z1', 'Z2', 'history_stable'],
};
```

**场景导演**（代替酒馆群聊的 Natural Order）：生成前用代码决定本轮主回应者，规则依次为：玩家点名的 NPC → 上一轮被提问的 NPC → 在场 NPC 中"主动性"最高且最近两轮没说过话的 → 用种子随机兜底。结果写进 Z5："本轮主回应者：苏晚晴；可插话：顾长渊；其余在场者只作背景"。这样既保留了多人同场，又避免了 Join 模式的个性混淆。

---

## 5. 跨模型 API 适配与统一路由层

### 5.1 统一调用契约

```ts
export interface ModelCall {
  profile: ProfileId;
  messages: CanonicalMessage[];
  output: { type: 'text' } | { type: 'json'; schema: z.ZodTypeAny; name: string };
  stream: boolean;
  maxOutputTokens: number;
  sampling?: { temperature?: number; topP?: number };      // 只是"希望值"，适配器按能力表过滤
  thinking?: 'off' | 'low' | 'medium' | 'high';
  priority: 0 | 1 | 2 | 3;                                 // 0 前台叙事/分诊/裁判 1 传音回复 2 回合后提交 3 预推演/工坊
  signal?: AbortSignal;
}
export interface ProviderAdapter {
  readonly kind: 'openai_compat' | 'gemini' | 'anthropic';
  build(call: ModelCall, spec: ModelSpec, caps: ModelCaps): { url: string; init: RequestInit };
  stream(res: Response): AsyncIterable<StreamEvent>;       // 统一事件
  final(json: unknown): FinalResult;
  classify(status: number, body: unknown): RouterError;    // retryable / param / auth / refusal / quota
}
export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'stop'; reason: 'end' | 'length' | 'refusal' | 'safety' | 'aborted' };
export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
```

适配器手写，不依赖各家 SDK，只用 `fetch` 加一个约 80 行的 SSE 解析器。原因：我们需要精确控制缓存断点位置、角色合并方式和取消行为，SDK 会把这些藏起来。

### 5.2 三家差异的统一处理规范

| 事项 | OpenAI 兼容（含各类中转） | Gemini 原生 | Claude 原生 |
|---|---|---|---|
| **system 位置** | 开头的 `role:system` 消息 | `systemInstruction.parts[]` | 顶层 `system: [{type:'text', text, cache_control?}]`（必须用数组才能挂缓存，D3 §4.1） |
| **Z1/Z2/Z3a 渲染** | 合并为 1–2 条开头 system | 合并进 `systemInstruction` | 拆成 2–3 个 system 文本块，在 Z1、Z2 末尾挂断点 |
| **助手角色名** | `assistant` | `model`（写 `assistant` 会被拒，D3 §11.4） | `assistant` |
| **连续同角色** | 合并（防止部分中转报错） | 合并（必须严格交替） | 合并（必须严格交替） |
| **`injection` 中途注入** | 通道能力 `midSystem=true` 时渲染成 system；否则并进相邻 user，用 `【天道】…【/天道】` 包住 | 并进相邻 user 轮，用标签包住 | 并进相邻 user 轮，用标签包住（避免被静默转 user 后跟玩家原话混在一起，A4 §10） |
| **首条必须是 user** | 不要求 | 要求：历史第一条如果是 model，前面补一条占位 user | 要求：同上 |
| **缓存** | 主流实现对 ≥1024 Token 的相同前缀自动缓存；我们只负责前缀稳定；用量看 `usage.prompt_tokens_details.cached_tokens` | 2.5 及以后有隐式缓存；Z1+Z2 足够长时可选用显式 `cachedContent` + TTL；用量看 `usageMetadata.cachedContentTokenCount` | 最多 4 个 `cache_control: {type:'ephemeral'}` 断点：Z1 末尾、Z2 末尾、历史稳定段末尾；低于模型最小可缓存长度时把 Z1+Z2 合成一个断点（D3 §10.1）；用量看 `cache_read_input_tokens` / `cache_creation_input_tokens` |
| **结构化输出** | `response_format: {type:'json_schema', json_schema:{name, schema, strict:true}}`；中转不支持时降级 | `responseMimeType:'application/json'` + `responseSchema` | 强制工具调用：定义单个工具 `input_schema = schema`，`tool_choice:{type:'tool', name}`，读 `tool_use.input` |
| **采样参数** | 按能力表：o 系列推理模型不发 `temperature` | `generationConfig.temperature/topP/topK` | 按能力表：Opus 4.7+ **不发** `temperature/top_p/top_k`（发了直接 400）；Sonnet 4.5/4.6、Haiku 4.5 只发二选一（D3 §4.2） |
| **输出上限字段** | `max_completion_tokens`（老中转可能只认 `max_tokens`，按能力表切换） | `generationConfig.maxOutputTokens` | `max_tokens`（**必填**） |
| **思考控制** | `reasoning_effort` | `thinkingConfig.thinkingBudget` 或 `thinkingLevel`（按模型系列，属待验证项） | `thinking:{type:'adaptive'}` + `output_config.effort`；Opus 4.7+ 不能用旧的 `budget_tokens` 格式 |
| **prefill** | 不支持真正的续写起点（D3 §8.2），不使用 | 不使用 | 我们**统一不用 prefill**：输出格式靠尾置指令约束，避免与思考模式冲突 |
| **SSE 流** | `data: {choices[0].delta.content}`，以 `data: [DONE]` 结束；`stream_options.include_usage` 拿用量 | `:streamGenerateContent?alt=sse`，每块读 `candidates[0].content.parts[].text`，最后一块带 `usageMetadata` | 事件 `message_start` → `content_block_delta(text_delta)` → `message_delta(usage, stop_reason)` → `message_stop` |
| **拒答 / 安全拦截** | `finish_reason: content_filter` | `finishReason: SAFETY` 或 `promptFeedback.blockReason` | `stop_reason: refusal` |
| **取消** | `AbortController.abort()` 断开 fetch；已生成部分照常落库，标记 `aborted` | 同左 | 同左 |

### 5.3 路由层工程规范

1. **模型能力表**（`content/model-caps.json`，按模型名模式匹配）：`{temperature, topP, exclusiveTempTopP, topK, maxOutputField, thinkingStyle, minCacheTokens, jsonMode, midSystem}`。设置页的"探活"按钮会对每个通道跑一组极小请求，自动探测能力并写回覆盖表；遇到 400 参数错误时，自动去掉出错参数重试一次，并把结果记进覆盖表（自学习）。
2. **优先级队列 + 每通道并发信号量**（默认并发 4）：优先级 0 永远先拿令牌；通道被后台占满时，优先级 0 的请求可以抢占（取消一条优先级 3 的请求，被取消的稍后重排）。
3. **重试**：429 / 5xx / Claude 529 过载 → 指数退避加抖动，最多 2 次；超时（前台首字 8 秒、后台 60 秒）→ 切到降级链里的下一个模型。
4. **结构化输出四级兜底**：原生 Schema → 工具调用 → 提示词约束 + `jsonrepair` + Zod 校验 → 带着错误信息重试 1 次 → 换降级模型。**裁判全部失败时的默认结论是"保守：不改状态 + 温和接梗"**，绝不因为解析失败就放行。
5. **拒答处理**：识别到拒答时记 `status=refused`，按降级链换通道重试一次；同一职责拒答率超过 2% 时在设置页告警（对应计划书风险 R8）。
6. **用量归一与校准**：四个字段统一成 `Usage`，写入 `llm_calls`；按模型对字数→Token 换算系数做滑动平均。
7. **录放夹具（Cassettes）**：测试环境下按"规范化请求哈希"回放录制好的 HTTP 响应（含 SSE 原始字节）；录制模式只在设置了环境变量时开启。自动化测试零 Token、结果稳定。
8. **密钥**：只存在 `data/config.json`（不进 Git），后端只监听 `127.0.0.1`，任何 API 响应里都不回传密钥。

---

## 6. 酒馆楼层交互与"防口胡 + 时间锁"的边界设计

### 6.1 两类状态：跟着分支走的 vs 不跟分支走的

| 类别 | 包含 | 存储 | 切换分支时 |
|---|---|---|---|
| **随节点状态**（剧情内的小变化） | 位置、时辰、日常物品消耗、关系阶段的小步变化、心境微澜、未封存的羁绊、本季摘要与事实 | `state_deltas.node_id`、`memory_*.node_id` | 只有活动路径上的增量生效，物化表由"本季基线 + 路径增量"重放得到（一季最多几百条，毫秒级） |
| **账本状态**（不可回滚） | 时钟推进、当日额度、季度落定结果、突破 / 问心劫 / 斗法尝试及冷却、已投递的传音、已封存的羁绊与节点 | `clock_ledger`、`attempt_ledger`、`season_baselines`、`sealed=1` 的行 | 完全不变（表层有触发器禁止改删） |

**季度落定是硬检查点**：一旦"渡过本季"成功，本季活动路径上的所有节点和状态都被封存；正式档里不能再分支回到落定之前。

### 6.2 交互权限矩阵

| 操作 | 正式长情档 | 试剑沙盒档 | 对状态的影响 | 天道裁判 / 时钟的介入 |
|---|---|---|---|---|
| **Swipe 重生成叙事** | ✅ 不限次数 | ✅ | 只换文字；用户节点上冻结的裁定和掷骰结果**原样复用**；上下文完全相同（同种子） | 不重新裁决、不重新掷骰 |
| **选定某个 swipe** | ✅ | ✅ | 回合后抽取**只对被选中的那条**运行，并且延迟提交：玩家发下一句话、或停留 60 秒后才提交 | 抽取结果仍需过来源权限表和裁判规则 |
| **Continue 续写** | ✅ | ✅ | 同一回合的延续，沿用同一裁定 | 续写完成后对整段重新抽取 |
| **编辑 AI 回复** | ⚠️ 只允许润色：改动比例不超过 20%，且改动部分过意图分诊没有状态声明 | ✅ 自由 | 只改 `content_canon`；**不会重新抽取状态**；状态块里写"以此为准"，权威在状态库 | 改动里出现"突破 / 得宝 / 跳时间"之类的声明时：正式档拒绝，提示"天道不认此改动，境界以道果卷轴为准"；沙盒档允许，但给节点打 `taint` |
| **编辑玩家过往发言** | ✅ 但不是原地改：会在同一父节点下新建一个兄弟节点，也就是开一条新分支 | ✅ | 旧分支原样保留；新分支从这一楼重新走 | 新的用户节点重新做意图分诊和裁定（如果是同一突破关卡，受 `attempt_ledger` 冷却约束） |
| **隐藏楼层（Hide）** | ✅ | ✅ | 只是不进提示词；**已经产生的状态不回滚** | — |
| **删除** | ❌ 不提供物理删除（只能隐藏） | ✅（季度未封存的部分） | — | — |
| **分支 / 回档到本季内更早的一楼** | ✅ | ✅ | 该节点之后的增量失效（不删除，可以再切回来） | **时钟额度、尝试账本不退还** |
| **回档到上一季或更早** | ❌（季度已落定） | ✅ 从 `season_baselines` 恢复 | — | 沙盒档会记一条 `sandbox_dial` 账目 |
| **命名存档点（Checkpoint）** | ✅ | ✅ | 只是书签 | — |
| **AI 代笔玩家发言（Impersonate）** | ✅ 只作为输入框里的建议文字，不自动发送 | ✅ | 发送后按普通玩家输入处理 | 正常分诊 |
| **渡过本季** | 每现实日（04:00 换日）1 次 | 每现实日 1 次 + 可以手动拨钟 | 封存本季 | 代码校验 + 数据库唯一索引双保险 |

### 6.3 "钻空子"场景与对应防线

| # | 玩家想怎么钻 | 防线 | 落在哪里 |
|---|---|---|---|
| 1 | 突破被拒，反复 swipe 想刷出"突破成功" | 裁定和掷骰冻结在用户节点上，swipe 只换文字 | `verdicts.user_node UNIQUE` |
| 2 | 斗法输了，重新生成想赢 | 胜负由代码按种子提前掷好，写进 `dice_json`；裁判只负责定性，主笔只负责写 | `engine/dice.ts` |
| 3 | 把 AI 的回复改成"你已突破筑基" | 编辑不触发状态抽取；状态块注明"以此为准"；正式档直接拒绝这种编辑 | 编辑闸 + `nodes.taint` |
| 4 | 突破失败后回档到失败之前再试一次 | 尝试和冷却记在不随分支回滚的账本里 | `attempt_ledger`（只追加触发器） |
| 5 | 改一句自己过去说的话来开新分支，想重新掷骰 | 新分支会重新裁定，但同一关卡受冷却约束，掷骰种子也包含关卡 key | `attempt_ledger` + 种子规则 |
| 6 | 隐藏或删除"倒霉"的楼层来躲后果 | 隐藏不回滚状态；正式档没有物理删除 | 交互矩阵 |
| 7 | 把系统时间往后调一天再推一季 | 单调时间锚：当前时间早于见过的最大时间超过 10 分钟就锁住推进按钮；往后调确实能多推，但这是单机自欺，不做对抗（定位：时钟锁防的是叙事口胡，不是防黑客） | `world_clock.monotonic_anchor_ms` |
| 8 | 同一天连点两次"渡过本季"，或推演中途崩溃再点 | 幂等键 + 唯一索引；推演中途失败不扣额度，从断点续跑 | `sim_jobs.idempotency_key`、`uq_one_advance_per_day` |
| 9 | 把沙盒档里刷出来的结果搬进正式档 | 档案模式建档后就不能改；两种档没有任何互相导入的接口 | `save_mode_immutable` 触发器 |
| 10 | 在对话里口头宣布"三年后" | 微观时辰单回合最多推进 3 日、并封顶本季末；分诊识别到时间跳跃就交给裁判温柔接梗 | `time.advance` 领域规则 |

---

## 7. 后端第一阶段施工排期、API 契约与测试矩阵

### 7.1 S1–S6 垂直切片（每周 10–15 小时）

| 切片 | 周次 | 基准工时 | 交付物 | 本片结束能演示什么 | 验收（自动化为主） |
|---|---|---|---|---|---|
| **S1 地基** | 第 1 周 | 10–12 h | pnpm 三包骨架；`shared` 的 24 品类 / 词条 / 状态 Zod；`Db` 封装 + 迁移器；两套 DDL；30 条手写种子词条；`pnpm verify`（类型检查 + 依赖边界 + 测试） | `pnpm seed && pnpm lore:get npc.dongcang.su_wanqing` 打印词条 | 迁移可重复执行；STRICT / CHECK 拒绝坏数据；触发器测试（模式不可改、账本只追加、正式档禁拨钟、同日二推被唯一索引拒绝）；FTS trigram 三字命中、两字词走 key 表 |
| **S2 召回引擎** | 第 2 周 | 12–14 h | AC 自动机；secondary 四逻辑；七道闸门；定时效果推导；互斥组；受控递归；fts 与 relation 两路；纯函数 `activate()` | `pnpm lore:probe "师姐，聚气丹怎么炼？"` 列出命中条目和原因 | 40 条黄金激活用例（YAML：输入 + 状态 → 期望命中 / 出局原因）；性质测试：里层绝不在闸门不满足时出现、境界可见性不泄漏；1 万条合成词条 p95 < 20 ms（不含向量） |
| **S3 装配与透视** | 第 3 周 | 12–14 h | 四槽分配器；五区布局；阶梯滑窗；深度注入；白名单宏；提示词阶段清洗；Inspector 快照与差异对比；`pnpm inspect` | `pnpm ctx:build --profile narrator --input "…"` 输出完整提示词 + 快照 | 快照黄金文件对比；性质测试（预算永不超、保底必出现）；确定性测试（同输入同 contextHash，跑 100 次）；未知宏报错 |
| **S4 模型路由** | 第 4 周 | 10–13 h | 三个适配器；SSE 解析器；取消；用量归一；能力表与自学习；结构化输出四级兜底；优先级队列；录放夹具；探活 | 用驾驶员自己的 Key 跑 `pnpm router:probe`，三家各回一句话；连发两次相同请求，第二次看到缓存命中 | 适配器契约测试（录制夹具）；SSE 分块边界随机切分的模糊测试；取消测试；400 参数自学习测试；JSON 修复与重试测试 |
| **S5 消息树与账本** | 第 5 周 | 12–15 h | 消息树与活动路径；swipe 组；状态增量重放；`ledger-writer` + 来源权限表；双层时钟纯函数（时钟注入）；正式 / 沙盒双档；尝试账本；编辑闸；回合编排骨架（规则分诊 + 主笔流式 + 抽取器占位） | 命令行里完成：发言 → 流式回复 → swipe → 切分支 → 状态随路径变化 | 重放一致性测试；§6.3 十个钻空子场景逐条自动化；时钟测试（04:00 换日、离线 30 天零扣减、回拨锁、崩溃不多推）；`ledger-writer` 拒绝越权来源 |
| **S6 API 与端到端** | 第 6 周 | 10–13 h | Hono 路由 + SSE（支持 `Last-Event-ID` 断线续传）；向量通道（嵌入经路由层、Float32 矩阵、超时降级）；`tiandao_judge` / `npc_companion` Profile 与裁定 Schema；极简调试页（纯 HTML，只为验收） | 浏览器打开调试页，连真实模型聊 20 轮，抽屉里能看到每轮召回和预算 | API 测试（`app.request()`）；SSE 流测试；录放驱动的整回合端到端；真机冒烟；**驾驶员 20 分钟灰盒试聊**（只确认"召回对不对、上下文透视看不看得懂"，不评美术） |
| **合计** | 6 周 | **66–81 h** | | | 含 20% 缓冲 **79–97 h ≈ 业余 6–9 周** |

**切片之间的依赖**：S1 → S2 → S3 →（S4 可与 S2/S3 并行，Vibe Coding 时可以交给另一个 Agent）→ S5 → S6。**S4 做完就可以开始 BP-01.3 `/workshop` 工坊**：工坊的生成和质检就是 `workshop_writer` / `workshop_critic` 两个 Profile，复用同一条装配流水线和路由层。

### 7.2 API 契约清单（第一阶段）

| 方法 | 路径 | 请求 | 响应 | 说明 |
|---|---|---|---|---|
| GET | `/api/health` | — | `{ok, loreRevision, node, sqlite}` | |
| GET / PUT | `/api/settings/channels` | `ChannelConfig[]`（不含明文 Key 回显） | 同左 | 密钥只写不读 |
| POST | `/api/channels/:id/probe` | — | `{caps, latencyMs, cacheProbe}` | 探活 + 能力探测 |
| GET / PUT | `/api/profiles/:id/binding` | `{channel, model, fallback[]}` | 同左 | 职责 → 模型绑定 |
| POST | `/api/saves` | `{name, mode:'formal'|'sandbox', character: CharacterDraft}` | `{saveId}` | 建档时确定模式，之后不可改 |
| GET | `/api/saves` / `/api/saves/:id` | — | `SaveSummary[]` / `SaveDetail` | |
| GET | `/api/saves/:id/state` | `?head=` | `{clock, player, scene, relations}` | 物化状态 |
| GET | `/api/saves/:id/tree` | `?from=&depth=` | `TreeSlice` | 消息树片段 |
| POST | `/api/saves/:id/turns` | `{headNodeId, input}` | `{turnId, userNodeId}` | 创建回合 |
| GET | `/api/turns/:turnId/stream` | SSE，支持 `Last-Event-ID` | 事件：`verdict` / `token` / `segment` / `done` / `error` / `heartbeat` | 用 GET 是为了能直接用 EventSource；断线后后端照常生成完并落库 |
| POST | `/api/turns/:turnId/abort` | — | `{ok}` | 玩家主动"停笔" |
| POST | `/api/nodes/:nodeId/swipe` | — | `{turnId}` | 复用冻结裁定 |
| POST | `/api/nodes/:nodeId/select` | — | `{ok}` | 选定 swipe |
| POST | `/api/nodes/:nodeId/continue` | — | `{turnId}` | |
| POST | `/api/nodes/:nodeId/edit` | `{text}` | `{ok, nodeId}` 或 `{rejected, reason}` | AI 回复走编辑闸；玩家发言会开新分支 |
| POST | `/api/nodes/:nodeId/hide` | `{hidden}` | `{ok}` | |
| POST | `/api/saves/:id/branches/switch` | `{nodeId}` | `{state}` | 本季内；沙盒档可跨季 |
| POST | `/api/saves/:id/checkpoints` | `{name, nodeId}` | `{ok}` | |
| GET | `/api/inspector/:turnId` | `?diff=prevTurnId` | `InspectorSnapshot` / 差异 | 仅开发模式开放 |
| POST | `/api/lore/search` | `{query, filters}` | `Candidate[]` | 检索沙盒（工坊与调试共用） |
| GET | `/api/lore/:id` | — | `LoreEntry` | |
| POST | `/api/saves/:id/season/advance` | — | `{jobId}` 或 `{locked, reason, nextUnlockAt}` | 本阶段只实现时钟校验和锁，推演 DAG 在 BP-02.5 |
| POST | `/api/saves/:id/sandbox/dial` | `{seasons}` | `{clock}` | 正式档调用返回 403，数据库触发器再兜底 |
| GET | `/api/events` | SSE | `jade` / `job_progress` / `lore_revision` | 全局推送通道 |

所有请求和响应的类型都来自 `packages/shared/src/api.ts` 的 Zod 定义；前端用 Hono RPC 拿到类型化客户端。

### 7.3 与融合计划书的工时对账

| 本文切片 | 对应计划书 WBS | 计划书工时 | 本文工时 | 差额与说明 |
|---|---|---|---|---|
| S1–S3 | BP-01.1 双库 + 五路检索 + 四槽预算 | 12–14 h | 34–40 h | +22–26 h：计划书没算 Inspector、确定性保证、递归 / 互斥组 / 定时效果、黄金用例和性质测试 |
| S4 | BP-01.2 Model Router + 夹具 | 8–10 h | 10–13 h | +2–3 h：能力表自学习、SSE 模糊测试 |
| S5 | BP-02.1 时钟 + BP-02.2 状态机（核心子集） | 18–22 h（全量） | 12–15 h | ±0：只是提前做，Stage 2 同量减少 |
| S6 | BP-02.3 的 API 部分 + BP-01.1 的向量通道 | 约 4–6 h（按比例） | 10–13 h | +6–7 h：裁判 / 传音 Profile 与裁定 Schema、验收用调试页，计划书都没有单列 |

**净影响**：同样范围的活，计划书约 36–45 小时，本文 66–81 小时，**净增约 30–36 小时（业余约 2.5–3 周）**。
- 推荐做法：S4 一完成就并行启动工坊，S5/S6 和工坊 UI 交替推进。这样 G2 约晚 2 周；G3 约晚 2–3 周，或者用掉 G3 之前大部分的 20% 缓冲。
- 建议协调者如实上调计划书 Stage 1 的工时。理由：这台装配机是游玩、工坊、推演三条线共用的地基，在这里省下的工时，后面会在"为什么这轮召回不对"上加倍还回来。

### 7.4 自动化测试验证矩阵

| 模块 | 测试类型 | 工具 | 代表用例 | 门槛 |
|---|---|---|---|---|
| shared Schema | 单元 + 性质 | Vitest + fast-check | 24 品类 body 校验；DeltaOp 判别联合 | 100% 通过 |
| db / DDL | 迁移 + 约束 | Vitest + 临时文件库 | 重复迁移幂等；坏 JSON 被 CHECK 拒绝；6 个触发器行为 | 100% |
| 召回引擎 | 黄金用例 + 性质 + 基准 | Vitest + `vitest bench` | 40 条激活用例；里层不泄漏；境界不越级 | 召回 ≥ 90%；p95 < 20 ms（1 万条，不含向量） |
| 预算分配 | 性质 | fast-check | 随机候选集 × 随机预算：永不超上限、保底必在 | 1,000 组随机输入全过 |
| 装配 / 布局 | 快照 + 确定性 | Vitest 快照 | 同输入 100 次哈希一致；阶梯滑窗边界 | 100% |
| 宏 / 清洗 | 单元 | Vitest | 未知宏报错；规则 minDepth 生效 | 100% |
| 路由适配器 | 契约 + 模糊 | 录放夹具 | 三家流式、结构化、取消、拒答、400 自学习；SSE 随机切块 | 100% |
| 消息树 / 账本 | 重放 + 场景 | Vitest | 切分支状态一致；§6.3 十个场景 | 100% |
| 时钟 | 时钟注入 | 假时钟 | 04:00 边界；离线 30 天；回拨；崩溃续跑不多推 | 100% |
| API / SSE | 集成 | `app.request()` | 断线续传；正式档拨钟 403 | 100% |
| 端到端 | 录放 + 真机 | 夹具 / 驾驶员 Key | 整回合：分诊 → 装配 → 流式 → 抽取 → 入账 | 录放 100%；真机冒烟通过 |
| 性能回归 | 基准 | `vitest bench` | 召回、装配、重放 | 比上次基线慢超过 20% 即失败 |

`pnpm verify` = 类型检查 + 依赖边界检查 + 全部测试 + 基准阈值。每个切片完成的定义是 `pnpm verify` 全绿，加上本片的演示命令能跑通。

---

## 8. 风险与需要确认的事项

### 8.1 后端专项风险

| 风险 | 预防 | 止损线 |
|---|---|---|
| `node:sqlite` 在 Node 24 仍属活跃开发中，API 可能小幅变化 | 所有访问经 `Db` 接口；锁定 Node 小版本 | 遇到阻塞问题，只改 `infra/db/` 一处换成 better-sqlite3（失去免编译优势，但其余代码不动） |
| 两字词全文检索查不到（已实测） | 两字名、别名全部进 `lore_keys`；工坊发布时校验 S/A 级条目至少有一个主名 key | 召回评测里两字查询召回 < 95% 时，增加二元组倒排表（应用层构建） |
| 动态词条放在历史之后，部分模型可能更重视它而偏离人设 | Z5 尾置指令重申人设优先级；A/B 测试两种布局 | 评测发现人设漂移明显时，切换为"动态词条在 Z2 之后"的备选布局（代价是缓存命中率下降） |
| 中转站行为不一（不支持 JSON Schema、不回用量、中途 system 报错） | 能力表 + 探活 + 自学习 | 某通道契约测试不过就标红，不允许绑定裁判和推演职责 |
| 确定性被破坏（例如用了 `Date.now()` 或 Map 遍历顺序） | 装配层禁止读系统时间（lint 规则）；所有集合输出前稳定排序 | 确定性测试失败视同阻断性缺陷 |
| Inspector 快照占空间 | gzip 压缩 + 每档只保留最近 300 回合 | 单档超过 200 MB 时自动裁剪到 100 回合 |

### 8.2 建议向驾驶员确认的事项（均有默认推荐，不阻塞开工）

| # | 事项 | 推荐 | 不同意的话会怎样 |
|---|---|---|---|
| 1 | 正式档里编辑 AI 回复的尺度 | 只允许润色（改动 ≤20%，且不含状态声明） | 完全禁止更安全但不方便；完全放开会削弱防口胡 |
| 2 | 动态词条的位置（历史之后 vs 角色卡之后） | 历史之后（缓存优先），S6 后用评测复核 | 放在角色卡之后，人设可能略稳，但每轮缓存命中率会明显下降 |
| 3 | S4 完成后是否立刻并行启动 `/workshop` | 是：S5/S6 与工坊 UI 交替推进 | 按顺序做完 S6 再做工坊：更稳，但 G2 再晚约 2 周 |
| 4 | 本阶段工时比计划书多约 30–36 小时 | 如实上调计划书 Stage 1 工时，用掉 G3 之前的部分缓冲 | 若必须守住原日期，只能砍掉 Inspector 差异对比、SSE 断线续传和部分性质测试，约省 8–10 小时（不推荐） |

---

> **完成后停在哪里**：本文只是规划。驾驶员确认后，建议把本文第 2–7 节合并进 `BP-01` 详细执行蓝图的"后端底座"章节，然后从 S1 开工；每个切片结束时停下，由驾驶员看演示后再进入下一片。
