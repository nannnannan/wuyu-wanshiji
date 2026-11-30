# 《五域万世纪》后端架构 V2 优化方案：弹性并发、极简高密上下文与三账长期记忆

> **文档定位**：面向 Codex CLI 分切片施工的完整工程设计规格（Backend Architecture V2 · **`locked-for-codex`**）  
> **驾驶员拍板（2026-11-30）**：`D1 = 选项 2`（`adaptive` 分级弹性截止，且刚性组硬兜底 `safetyTimeoutMs` 默认保持 **`0` 不强杀高思考模型**，仅对百科宏桶启用长尾放行兜底）；`D2 = 默认推荐`（常态 `P2` 精切、1v1 高光回升 `P3` 全文）；`D3 = 默认推荐`（完稿 `800ms` 即刻异步抽取并推 SSE）。  
> **编制角色**：后端架构优化总师 `arch-carbon-v2`（Gemini 4 Carbon High）· 2026-11-29  
> **继承基线**：完整继承 [施工规格_上下文管理与多路并发架构_Opus5.5.md](./施工规格_上下文管理与多路并发架构_Opus5.5.md)（r3 定稿）确立的「三权分立单写者、表里物理分表与能力对象、单窗口单作用域防串戏、节点绑定增量回放」四大优良底座；在此之上针对首次真实模型联调跑团（本地 `8045` 反代 + DeepSeek `deepseek-flash` + M1 `2,362` 条正式世界库）暴露的五大真机痛点，做从第一性原理出发的工程升级。  
> **核查范围**：全部现状判断均实读并精确对齐现有源码（`packages/shared/src/*`、`apps/server/src/{infra/router,context,engine,domain,infra/db}`、`.dependency-cruiser.cjs`、`scripts/check-*.ts` 及 [内容创作与词条写作规范.md](./内容创作与词条写作规范.md)）。  
> **硬边界声明**：本文档仅作架构与施工规划；离线自动化检查与单元测试通过不代表真实模型体验达标，更不代替驾驶员最终验收（`driver-accepted`）。

---

## 1. 一页大白话总览与核心取舍

先把复杂术语放一边，直接回答驾驶员最关心的五个核心问题：刚刚真机跑团为什么会卡、会限流、会吃太多字、会不换地图，以及长局玩上千回合以后数据到底往哪放。

### 1.1 五大真机痛点的一句话病因与 V2 根治药方

| 真机痛点 | 源码级真实病因（实读定位） | V2 根治方案与预期体感 |
|---|---|---|
| **① 一回合拆 19–21 路并发，打爆本地 8045 反代 `429`；DeepSeek 14 路缓存 `0%`；1 片慢 32s 拖慢整轮到 37s** | 1) `probe-lore.ts` L10 把正典 14 个子分类各自拆片，哪怕某类仅 2 条词条也单开 1 路 HTTP 请求；<br>2) `queue.ts` 默认并发高达 `32`，既无每分钟请求数（RPM）限流，也无通道级 `429` 全局刹车（1 路撞 `429` 时其余 18 路照撞不误）；<br>3) `probe-lore.ts` L56–59 把每轮都变的「玩家输入」拼在万字词条**前面**且全标为非稳定段，前缀缓存被当场冲成 `0%`；<br>4) `settings.ts` L111 将 `safetyTimeoutMs` 默认值写成了 `0`（无限死等），任何 1 个边缘百科分片卡壳就绑架整轮主笔。 | **通道弹性限流 + 3 宏桶摘要探针 + 分级截止**：<br>1) 路由升级 **AIMD 自适应并发窗 + 平滑令牌桶 + 通道级 429 共享冷却闸门**，一遇限流全通道自动收油门排队，本地低 RPM 反代稳跑零雪崩；<br>2) `probe.lore` 从 14 碎分片合并为 **1–3 个语义宏桶**，探针只看「百字浓缩探针卡」，且把「固定准则 + 本场景常驻候选」放最前、`玩家输入` 放最后，前缀缓存命中率拉升至 **65%–85%**；<br>3) 前台默认改为 **`adaptive` 分级截止**：裁判与主回应人物必等，百科分片满足 `≥2/3` 完成且过宽限期即放行，37s 长尾直接砍回 **4–5s**。 |
| **② 3 位核心人物六组件（均 5,720 字/人）+ 15 条词条直接灌进主笔 2 万字，未来扩到 2.1 万条怕撑爆、走神、串戏** | 1) `context/layout/front.ts` L61–75 把在场人物 **5,720 字六组件全文**原样塞进主笔 `Z2`，连「第三阶段·道侣倾心」和「深夜独处第三面」都在初见街头一股脑喂给主笔，既费窗口又容易诱发“刚认识就演老夫老妻”；<br>2) `probe-lore.ts` L63 写死 `granularity: 3`，`front.ts` L239 无视粒度把选中的 15 条周边词条全部全文直灌，且漏掉了 `world_overlay` 动态状态批注。 | **「专员吃全席，主笔吃精切净菜」**：<br>1) 每位在场人物独立的 `npc_intent` 窗口照常读本人 **100% 六组件全文 + 自身里层**（跨轮命中专属 `BP2` 缓存，一字不浪费），消化出当轮潜台词与行动卡；<br>2) 给主笔的则由代码按四章标题确定性解剖为 **P0–P3 四级人设切片**：常态主咖只喂 `基础外貌 + 底色 + 当前关系阶段那一档调色盘 + 当轮触发的那一张面（含纯对话原句）+ 防演歪底线`，单人从 **5,720 字压到 ~1,350 字（省 76%）**，物理杜绝跨阶段早熟，仅在告白/问心等 1v1 高光回自动全开 P3；<br>3) 周边词条恢复真实 **L1 名片 / L2 核心段 / L3 全文** 三级注入，主笔总窗口稳控在 **6.5k–9k Tokens** 黄金区间。 |
| **③ 长局几百上千回合，剧情、足迹、关系、承诺、宝物、心事、自创势力到底存世界书、变量还是表格？** | 1) `domain/memory/index.ts` L55–68 每轮把全表历史记忆捞进内存硬塞给 `probe.memory`，上千回合必爆；<br>2) 缺少独立的「承诺/约定」状态表，放文本里履约后无法消账；<br>3) `dynamic_lore` 未建 FTS5 全文索引且 `location_id` 写死为 `null`（`lore-index.ts` L235），玩家造的新地标或结识的野生散修离开后再回来搜不到；<br>4) `memory_facts` 若原地改 `retracted=1` 会污染历史分支。 | **「三账分流」各司其职、联合检索、分支零污染**：<br>1) **能算、有唯一当前值、要防作弊或消账的**（位置、真正在场人、修为、行囊功法、关系阶段、**承诺/欠债状态**）→ 进 **① 结构化状态表 + 增量账本**；<br>2) **发生过的故事、重逢谈资、待回收悬念** → 进 **② 分层情景记忆树 + 存档记忆 FTS5 / 实体倒排索引**（千回合毫秒级召回 Top-K，绝不全表硬塞）；<br>3) **改变了世人公共认知或词条永久定义的**（自创宗门/名号、城池损毁易主、NPC 永久身份转折）→ 进 **③ 存档侧动态世界书（`world_overlay` + `dynamic_lore` + 存档 FTS5 联合检索）**，叠在只读母库之上，永不污染母库。 |
| **④ 玩家已走到千镜湖桥头见垂钓翁，底层地点仍在白虹城、在场仍是林霁川+范疏瑶** | 源码查出 **4 处连锁断层**：<br>1) `extractor.ts` 仍是 35 行“等待 X 时辰”占位正则；<br>2) `engine/index.ts` L138 只认 `location_city` 为合法地点，进秘境或正典山水（`secret_realm`/`canon_geo`）直接拒写；<br>3) `createSave` 只加载出生城 NPC 到 `entities`，去新地点无人可显；而在大城里又把全城 NPC 都算成“同场在场”（`state/read` L219）；<br>4) 抽取器延迟 `60s` 才跑（`ledger-writer.ts` L34）。 | **LLM 异步抽取器 V2 + 空间双层流转**：<br>1) 区分「同城驻留」与「当场在场（`presentNpcIds` + 子场景 `subLocation`）」，支持秘境/山水正典地点与母库 NPC 到场懒加载、同伴随行移动；<br>2) 代码先用词条自动机预扫正文生成「提及实体标准 ID 对照表」喂给 `extractor`，杜绝瞎编 ID；<br>3) 主笔完稿 **800ms 防抖即刻异步抽取**，逐项验权落账在回复节点上，SSE 实时刷新前端状态栏，玩家读完前状态已同步到千镜湖与垂钓翁。 |
| **⑤ `npc_intent` 因 `npcId` 校验误杀 200 OK 结果；失败回合留下 8 遍重复 `user` 节点** | 1) `npc-intent.ts` L49 要求 `known.npcId === 'archetype.dongcang.fan_shuyao'` 逐字相等，模型填中文名 `"范疏瑶"` 或尾段 `"fan_shuyao"` 即被当解析失败杀掉；且 `structured.ts` 未剥离 `<think>` 标签；<br>2) `reserveNew` 先把 `head` 推到新 `user` 节点，`fail()` 失败未回退 `head`，重试 8 次串成 `user_1→...→user_8`；且正式档有 `formal_no_node_delete` 触发器禁删节点。 | **容错归一 + 三道防线无损隔离**：<br>1) 单人意图窗由代码绑定目标 ID，兼容模型填中文名/短代号/省略，仅在串成别的在场人时拦截；`repairJson` 自动剥离 `<think>` 与前后缀散文；<br>2) 失败且无冻结裁定时自动 `hidden=1` 并回退 `head` 到父节点（零 `DELETE` 完美兼容正式档触发器）；有裁定时重试原位复用 `user` 节点；`promptPath` 读时自动遮蔽历史悬空失败输入，旧档即刻自愈。 |

---

### 1.2 核心设计结论：长局记忆到底放“世界书 / 变量表 / 情景记忆”哪一个？

驾驶员在跑团后专门追问了这个问题。工程上最忌讳“什么都往摘要里塞”或者“什么都往动态世界书里写”。V2 确立一条极好记、零模糊的分流铁律：

1. **看「要不要算、会不会过期消账」→ 放【变量与结构化状态表】**
   - 位置在哪、面前站着谁、几点几刻、什么境界、兜里几块灵石几件法宝、学了哪门剑诀、和谁处到哪一层关系、**答应了谁什么事（还差几季到期、履约了没有）**。
   - 这些是**活的账本**：代码能直接拿它做门槛判断、右侧栏能直接渲染，承诺兑现了状态就从 `open` 变成 `fulfilled`，绝不会出现“债还清了 AI 还追着要”的幻觉。
2. **看「是不是一段共同经历的往事与伏笔」→ 放【分层情景记忆与伏笔索引】**
   - 三年前春雨夜在千镜湖桥头共饮、某次斗法替对方挡下一剑、老翁鱼篓底下没看清的半枚残纹。
   - 这些是**按时间与缘分唤醒的回忆**：近期留原文，换场压成「场幕摘要（L1）」，过季压成「季度纪要（L2）」，跨大境压成「生平长卷（L3）」，全部挂上「人物 ID + 地点 ID + 全文检索索引」。玩家三年后再踏上千镜湖石桥，或者再见这位故人，系统 3 毫秒把当年那场雨捞出来喂给 AI，平时绝不占一分一毫窗口。
3. **看「是不是改写了世人对某人/某地/某物的词条定义」→ 放【存档侧动态世界书】**
   - 玩家自创了「镜湖剑庐」、闯出了「青萍散人」的名号传遍东苍、白虹城北门牌坊在妖潮中坍塌、或者某位散修从一面之缘的路人晋升成了长期往来的新道友。
   - 这些是**属于这个存档平行宇宙的“新百科”**：对母库已有词条的修改写进 `world_overlay`（覆盖层），全新诞生的人地物写进 `dynamic_lore`（派生词条），外加存档自己的 FTS5 搜索索引。母库 `world_master.db` 全程锁死只读，不同存档、不同分支互不串味。

---

## 2. 并发控制与多通道弹性调度架构（Concurrency V2）

### 2.1 现状源码级瓶颈复盘

1. **分片过碎（14 路探针）**：[`apps/server/src/engine/pipeline/probe-lore.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/probe-lore.ts#L10-L28) 中，`loreShardKey` 对 `division === 'canon'` 直接返回 `category`（14 个正典小类），加上 5 个扩写大纲共 **19 个分片桶**。当 `lorePool = 300`、`loreShards = 'auto'` 时，单回合实际触发 **14 路 `probe.lore`**，其中多个正典小类分片仅含 1–4 条候选，却各自发起一次完整结构化模型请求。
2. **静态大并发糊脸触发 `429` 雪崩**：[`packages/shared/src/settings.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/packages/shared/src/settings.ts#L13) 将 `DEFAULT_CHANNEL_CONCURRENCY` 设为 `32`；[`apps/server/src/infra/router/queue.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/queue.ts#L56-L83) 仅检查 `state.running.size < limit`，无 RPM 令牌桶、无并发慢启动、无通道级 `429` 冷却共享；[`apps/server/src/infra/router/router.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/router.ts#L553-L558) 在遇到 `429` 时仅单协程局部退避重试，瞬间打穿本地 `8045` 反代账号池。
3. **前缀排列颠倒导致 DeepSeek 缓存 `0%`**：[`probe-lore.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/probe-lore.ts#L54-L59) 将 `scene_stamp`、`ctx.input`（每轮必变）、`recent_6_floors` 全部以 `stable = false` 拼在 `...cards` **之前**；且 `Z1` 系统提示词不足百字，未达主流服务商缓存分块门槛（DeepSeek 64 tokens 块但系统段极短、OpenAI/Anthropic 1,024 tokens 起跳），导致万字候选词条每轮全量重算 Prefill。
4. **安全超时形同虚设导致 32s 长尾绑架全局**：[`settings.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/packages/shared/src/settings.ts#L111) 中 `safetyTimeoutMs` 默认值为 `0`（不超时），且 [`router.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/router.ts#L491) 对 `deadlineOwner === 'front'` 跳过了路由层 `#timed`，致使单路慢响应将整轮从 `2.4s` 拖到 `37s`。

---

### 2.2 通道级自适应弹性限流器（`AdaptiveChannelGovernor`）

将 [`apps/server/src/infra/router/queue.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/queue.ts) 从单纯计数信号量升级为 **「AIMD 拥塞控制 + 平滑令牌桶 + 全局 429 冷却闸门 + 子优先级微步调」** 四合一调度器：

```mermaid
flowchart TD
  REQ["ModelRouter.call(role, priority)"] --> SUB["计算复合优先级 (priority, laneTier, fifoSeq)"]
  SUB --> Q["推入通道等待队列 ChannelQueue.waiting"]
  Q --> GOV{"通道闸门检查"}
  GOV -->|"now < cooldownUntilMs (429全局冷却中)"| TIMER1["挂起定时器唤醒，不消耗单请求重试预算"]
  GOV -->|"running.size >= cwnd (AIMD动态并发窗已满)"| PREEMPT{"是否有 P0 等待且存在 P3 运行中？"}
  PREEMPT -- "是" --> ABORT_P3["抢占中止最晚启动的 P3 任务并归队"]
  PREEMPT -- "否" --> WAIT_SLOT["等待在飞请求释放槽位"]
  GOV -->|"令牌桶 tokens < 1 或距上次发包 < minPaceMs"| TIMER2["按令牌补充速率 / 微步调错峰等待"]
  GOV -->|"全部放行"| RUN["占用槽位 + 扣减令牌 + 发起 HTTP Attempt"]
  RUN -->|"200 OK"| AI["AIMD 加性增：连续成功满 cwnd 次则 cwnd = min(cwndMax, cwnd + 1)"]
  RUN -->|"HTTP 429 / 529 Overloaded"| MD["AIMD 乘性减：cwnd = max(cwndMin, floor(cwnd * 0.5))；刷新通道 cooldownUntilMs"]
```

#### 2.2.1 通道配置扩展契约（`packages/shared/src/settings.ts` & `common.ts`）

在保持现有 `ChannelSettings` 100% 向后兼容的前提下，扩展可选限流参数，并将过激的全局默认并发从 `32` 调整为更稳健的 `12`（季度高并发直连用户仍可自由调至 `64..1024`）：

```ts
// packages/shared/src/settings.ts 增量契约
export const DEFAULT_CHANNEL_CONCURRENCY = 12; // 原为 32；本地反代未显式配置时更安全

export const ChannelRatePolicySchema = z.strictObject({
  maxConcurrent: ParallelLimitSchema.optional(),          // cwndMax：并发硬上限（缺省取 perChannelDefault）
  minConcurrent: z.int().min(1).max(64).default(1),       // cwndMin：429 降速后的保底并发
  initialConcurrent: z.int().min(1).max(256).optional(),  // 慢启动初值：缺省 min(maxConcurrent, 6)
  rpmLimit: z.int().min(1).max(60_000).nullable().default(null), // 每分钟请求上限（如本地8045反代填 24 或 30）
  minDispatchGapMs: z.int().min(0).max(2_000).default(25), // 同通道连续发包最小微错峰间隔（防瞬间打爆反代连接池）
});
```

#### 2.2.2 AIMD 与 429 冷却状态机精确规则

每个 `channelId` 维护独立内存态 `GovernorState`（热更新配置时平滑夹逼 `cwnd`，不清队列）：

1. **初始窗口（Slow-Start Safe）**：
   - `cwnd = initialConcurrent ?? Math.min(cwndMax, 6)`。即使 `cwndMax = 12`，冷启动第一拍最多先放 6 路探路，避免未知反代首轮瞬间撞墙。
2. **成功反馈（`onAttemptSuccess(latencyMs)`）**：
   - `consecutive429 = 0`；
   - `successStreak += 1`；当 `successStreak >= cwnd` 时，`cwnd = Math.min(cwndMax, cwnd + 1)`，`successStreak = 0`。
3. **限流反馈（`onRateLimited(retryAfterMs?: number)`）**：
   - 触发条件：HTTP `429`、网关流内 `rate_limit_error`、或过载 `529`。
   - `consecutive429 += 1`；`successStreak = 0`；
   - **乘性减窗**：`cwnd = Math.max(cwndMin, Math.floor(cwnd * 0.5))`；
   - **全局冷却闸门**：
     $$\text{backoffMs} = \min\bigl(20000,\; 800 \times 2^{\min(\text{consecutive429} - 1,\; 4)}\bigr) \times (0.85 + 0.30 \times \text{rand}())$$
     $$\text{cooldownUntilMs} = \max\bigl(\text{cooldownUntilMs},\; \text{now} + \max(\text{retryAfterMs} ?? 0,\; \text{backoffMs})\bigr)$$
   - **关键改进（重试预算保护）**：当某路请求因首次撞上 `429` 进入重排时，将其放回通道队列头部（同优先级内保序），等通道全局 `cooldownUntilMs` 到期后再试；在队列内等待冷却期间，其余 10 路排队请求**根本不会发出去送死**，从而用 **1 次 429 探针代价保护整批 10+ 路请求全部一次成功**！
4. **前台同级子优先级（Lane Tiering within P0）**：
   - 在对外 `Priority = 0 | 1 | 2 | 3` 不变的前提下，`ModelCall` 内部按 `role` 派生子序 `subPriority`：
     - `0`（最高）：`intent_gate`、`tiandao_judge`、`narrator`
     - `1`（次高）：`npc_intent`（主回应者排首位）、`steward.scene`
     - `2`（中）：`probe.undercurrent`、`probe.memory`
     - `3`（弹性）：`probe.lore`
   - 当本地反代 `cwnd` 较小（例如 `cwnd = 3`）时，裁判与在场人物永远第一批出队，绝不被百科探针排挤。

---

### 2.3 前台分级截止与慢分片斩断（Tiered Deadlines & Straggler Cutoff）

重构 [`apps/server/src/engine/pipeline/front.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/front.ts#L88-L205) 与 `FrontPipelineConfigSchema`：

```ts
// packages/shared/src/settings.ts 更新（已按 2026-11-30 驾驶员拍板 D1=选项2 定案）
export const FrontPipelineConfigSchema = z.strictObject({
  mode: z.enum(['adaptive', 'wait_all', 'soft_deadline']).default('adaptive'), // 新增 adaptive 作为默认
  safetyTimeoutMs: z.union([z.literal(0), z.int().min(5_000).max(3_600_000)]).default(0), // D1=2：默认 0 不强杀刚性组与高思考模型；支持按需设 5s..1h
  castTimeoutMs: z.union([z.literal(0), z.int().min(2_000).max(120_000)]).default(0),     // D1=2：默认 0 不强杀场面组与高思考角色；显式设正数时启用软上限
  loreStragglerGraceMs: z.int().min(500).max(30_000).default(2_500),           // 多数百科分片完成后的长尾宽限期
  loreMinFloorMs: z.int().min(1_000).max(60_000).default(4_500),               // 触发长尾截断的最短总耗时门槛
  softDeadlineMs: z.int().min(0).max(30_000).default(1_800),                   // 兼容原 soft_deadline 模式
});
```

#### `adaptive` 模式放行判定公式（纯函数，可 100% 确定性单测）

将前台并行槽位分为三组：
- **$G_{\text{crit}}$（刚性组）**：`tiandao_judge`（非日常时）+ 主回应者 `npc_intent(mainActor)`。放行条件：全部 settled，或（当显式设置了 `safetyTimeoutMs > 0` 时）到达 `safetyTimeoutMs`；默认 `safetyTimeoutMs = 0` 不强杀慢思考模型。
- **$G_{\text{scene}}$（场面组）**：其余在场 `npc_intent` + `steward.scene` + `probe.undercurrent` + `probe.memory`。放行条件：全部 settled，或（当显式设置了 `castTimeoutMs > 0` 或 `safetyTimeoutMs > 0` 时）到达对应上限；默认不强杀。
- **$G_{\text{lore}}$（弹性百科组）**：`probe.lore` 的 $K$ 个宏桶（$K \in \{1, 2, 3\}$）。放行条件满足其一即可：
  1. $K$ 个桶全部 settled；
  2. 已完成桶数 $\ge \lceil \frac{2}{3} K \rceil$（如 3 桶完成 2 桶），**且** $\text{elapsed} \ge \max\bigl(\text{loreMinFloorMs},\; t_{\text{quorum}} + \text{loreStragglerGraceMs}\bigr)$（**D1=2 核心机制**：即使 `safetyTimeoutMs = 0`，仍只对慢百科分片触发长尾兜底放行，绝不让 1 个卡住的百科分片拖死整轮 37 秒！）；
  3. 当显式设置了 `castTimeoutMs > 0` 或 `safetyTimeoutMs > 0` 时到达该上限。

**长尾与复用处理**：
- 被长尾截断放行的那个慢分片，当轮立即采用 `fallbackLore(shard, minRelevance)`（基于六路确定性召回分数的 Top 词条，保证主笔依然拿到该桶高分设定，不留空白！），在 `NarratorBrief.degraded` 中记 `probe.lore#<id>:straggler_cutoff`。
- 若该请求已在网络接收阶段且距 `safetyTimeoutMs` 尚有余量，允许其静默收尾将结果写入 `agent_tasks`（不改已冻结 `turn_briefs`）；若仍在排队尚未发出则直接 `controller.abort()` 省下配额。

---

### 2.4 `probe.lore` 宏桶重构、浓缩探针卡与前缀缓存激活

这是解决「14 路并发 + 0% 缓存 + 21,000 条平滑扩展」的一石三鸟方案，集中修改 [`apps/server/src/engine/pipeline/probe-lore.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/probe-lore.ts) 与 [`window.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/window.ts)：

#### 2.4.1 从 19 个细类合并为 1–3 个语义宏桶（`MacroShard`）

```ts
export type MacroShardId = 'world_forces' | 'beings_events' | 'arts_treasures';

export function loreMacroBucket(category: CategoryCode): MacroShardId {
  switch (category) {
    // 桶 1：天地法则、山河城池、秘境舆图、宗门仙庭与校勘总典
    case 'law_cosmology': case 'realm_tribulation': case 'obsession_heart': case 'calendar_custom':
    case 'sect_force': case 'location_city': case 'secret_realm': case 'celestial_court': case 'underworld_reincarnation':
    case 'canon_cos': case 'canon_rel': case 'canon_era': case 'canon_rlm':
    case 'canon_geo': case 'canon_cal': case 'canon_fac': case 'canon_lex':
      return 'world_forces';

    // 桶 2：众生人物、灵兽、奇遇事件、市井传闻与万古群像
    case 'npc_core': case 'npc_archetype': case 'spirit_beast':
    case 'event_adventure': case 'event_tianmo': case 'rumor_lore':
    case 'canon_imm': case 'canon_fig': case 'canon_prv':
      return 'beings_events';

    // 桶 3：功法道途、法宝丹药、阵符百艺、灵植矿藏与灵石物价
    case 'art_technique': case 'treasure_artifact': case 'herb_flora': case 'material_ore':
    case 'pill_medicine': case 'formation_array': case 'talisman_puppet_gu': case 'natal_talent': case 'currency_trade':
    case 'canon_cul': case 'canon_pat': case 'canon_art':
      return 'arts_treasures';
  }
}
```

**`shardLore(candidates, target)` 新自适应规则**：
- 先扣除**已在主笔 `Z2` 常驻块出现过的 ID**（当前 `locationId`、本域总纲、在场 `actors`、`constant` 法则，现状 `probe-lore` 把它们也塞进分片白挑一遍，纯属浪费！）。
- 当 `target === 'auto'` 时：
  - 剩余候选总数 `≤ 48` 条 → **合并为单桶 `'unified'`**（仅 **1 路** `probe.lore` 调用！）；
  - 剩余候选总数 `49..180` 条 → 按上述 3 个 `MacroShardId` 分桶；若某桶不足 `8` 条，自动并入条目最少的主桶，保证每路都饱满且总路数 **最多 3 路**！
- **效果对比**：前台总并发路数从 `14 + 4 + N = 19~21 路` 直接收敛至 **`(1~3) + 4 + N = 6~9 路`**（请求量立减 **60%+**！）。

#### 2.4.2 浓缩探针卡（`ProbeDigestCard`）与粒度直通

探针的职责是**判断相关性与所需阅读深度**，绝不需要吞下 5,720 字的人物全文或 2,500 字的正典长文。为每条候选生成确定性的 `150–240` 字浓缩探针卡：

```
〔ID: herb.dongcang.jingshui_lotus｜灵植｜东苍·千镜湖｜召回: 地点绑定+关键词〕
【镜水白莲】生于千镜湖深水寒脉的二阶灵植，秋分前后夜吐清雾，可入清心丹与茶饮。
要点：产地=千镜湖寒潭；时令=秋分盛放；效用=宁神涤虑、压制微澜心绪；正文规模=820字（可授 L1名片/L2要点/L3全文）。
```

同时**修复 `probe-lore.ts` L63 丢弃模型粒度的缺陷**：
- 原代码：`dedupe.set(id, { id, granularity: 3, relevance })`（无视模型返回的 `granularity`）。
- V2 改为：保留模型判定的 `granularity: Math.min(candidate.maxGranularity, pick.granularity) as 1 | 2 | 3`（若 `pick.granularity === 0` 则视为不入选），直通主笔 `assembleFrontLayout` 按级渲染！

#### 2.4.3 面向高前缀缓存的消息块重排（0% → 70%+ Cache Hit）

将 `probe.lore`（及 `scopedJson` 全部探针）严格改为 **「三段式缓存对齐结构」**：

| 顺序 | 消息段 | 内容构成 | 缓存断点 | 为什么能高命中缓存 |
|---|---|---|---|---|
| 1 | `system` (`Z1`) | 完整探针审阅规范 + L1/L2/L3 粒度评判标准 + 品类取舍准则 + JSON 输出 Schema 说明（固定扩充至 **1,150–1,300 Tokens**） | `BP1` | 跨过 DeepSeek (64) / OpenAI (1024) / Anthropic (1024) 全部缓存门槛；**所有分片、所有回合 100% 字节一致**！ |
| 2 | `system` (`Z2`, `stable=true`) | **本场景常驻候选摘要池**：仅由 `(sceneEpoch, macroShardId)` 决定的场景绑定与一跳关联候选卡（按 `id` 字典序固定排列） | `BP2` | 玩家在同一地点与同一批人物交谈期间，本段跨回合 **100% 逐字节不变**，连千字候选池也直接走 `cache_read`！ |
| 3 | `user` (`tail`, `stable=false`) | 本轮新增的关键词/FTS 动态候选卡 + 场景时辰戳 + 近 6 楼对话 + **最后一行放 `本轮玩家输入：ctx.input`** | 无 | 只有最末尾 ~300–600 Tokens 每轮变化，把变化牢牢关在缓存断点之后！ |

> **附带路由细节修复（`openai-compat.ts` L108）**：现状 `openai-compat.ts` 把连续两条 `system`（`Z1` 和 `Z2`）用 `'\n\n'` 拼成单条 `system` 消息，由于 `Z1` 在前、`Z2` 紧随其后、`turns` 在后，前缀顺序天然单调稳定，OpenAI 与 DeepSeek 的自动前缀缓存（64-token block prefix matching）无需额外字段即可直接命中 `Z1 + Z2` 全部前缀！同时在 `openai-compat.ts` 的 `usage()` 中兼容读取 DeepSeek 原生字段 `prompt_cache_hit_tokens` 与 `prompt_cache_miss_tokens`（现状 L14 仅读了 OpenAI 格式的 `prompt_tokens_details.cached_tokens`，遇到只返回顶层 `prompt_cache_hit_tokens` 的 DeepSeek 反代会漏记缓存命中数！）。

---

## 3. 主笔极简高密度上下文架构 × 21,000 条世界书发力机制（Context V2）

### 3.1 核心矛盾的第一性原理解法

M1 重构后，84 位核心人物单人平均达 **5,720 字**（最高 **7,418 字**），245 位常驻人物平均 **1,322 字**，质量极高、细节极丰满。如果因为怕主笔窗口大就把人设砍短，是削足适履；如果像现状一样把 3 个人的 1.7 万字人设加 15 条全文百科一股脑倒进主笔窗口，又会导致两个严重后果：
1. **跨阶段早熟与串戏**：初见第一面时，主笔窗口里同时摆着此人「第三阶段·倾心托付/道侣私语」的宠溺描写和「第三面·深夜卸防」的私密台词，模型极易提前透支后期亲密度；3 个人的长篇「二次解释」混在一起还会互相染色。
2. **有效信噪比暴跌**：2 万字背景里真正和“眼下这一拍怎么接话”直接相关的只有 15%，其余 85% 都在抢夺主笔对玩家刚才那句话和场面微妙气氛的注意力。

**V2 的第一性原理解法：「冷库全量保真 → 专员一人一窗吃透全席 → 主笔只吃当场对症的刀工净菜」**。

```mermaid
flowchart LR
  subgraph VAULT["冷库层 (SQLite 2,362 -> 21,000 条)"]
    WM["world_master.db (只读母库)"]
    SO["save_*.db (Overlay + Dynamic Lore)"]
    PS["PersonaSlicer (确定性四章解剖 AST)"]
    WM & SO --> PS
  end

  subgraph DIGEST["专员消化层 (并行纯净小窗，命中各自 BP2 缓存)"]
    NI["npc_intent x N (读本人 5,720 字 P3 全文 + 自身里层)"]
    SS["steward.scene (读地点全文 + 地方报告 + 市井闲谈)"]
    PL["probe.lore x 1..3 (读浓缩探针卡，标定 L1/L2/L3)"]
    PU["probe.undercurrent (读关联里层 + 盲盒机缘)"]
    PM["probe.memory (查记忆 FTS5 + 承诺账本 + 伏笔表)"]
  end

  subgraph NARRATOR["主笔极简高密五区窗口 (常态 6.5k~9k Tokens)"]
    Z1["Z1 核心文风与铁律 (BP1)"]
    Z2["Z2 场景锚定块：地点 + 在场人当前阶段基底 P2-Static (BP2)"]
    Z3["Z3 阶梯历史：远期幕摘要 + 近期原文 (BP3)"]
    Z4["Z4 当轮导演简报：即时意图卡 + 当轮触发面纯对话 + L1/L2/L3 切片 + 记忆/暗线"]
    Z5["Z5 玩家本轮输入 + 极短尾置收束"]
    Z1 --> Z2 --> Z3 --> Z4 --> Z5
  end

  PS -->|"P3 全量卡"| NI
  PS -->|"P1/P2 按阶段与触发面切片"| Z2 & Z4
  WM & SO --> SS & PL & PU
  NI & SS & PL & PU & PM --> Z4
```

---

### 3.2 六组件人设的确定性解剖与四级按需注入协议（`PersonaSlicer`）

依据 [内容创作与词条写作规范.md](./内容创作与词条写作规范.md) 第四章，本项目全部 `B20_npc_core` 词条均通过机器扫雷强制具备四大标准章节标题与七字段 `body_json`，`B21_npc_archetype` 均具备五大标准模块标题与五字段 `body_json`。

我们在 `apps/server/src/domain/lore/read/persona-slicer.ts`（纯只读模块，内存 LRU 缓存，单次解析 `< 0.2ms`）中实现零 LLM 开销的确定性解剖器：

#### 3.2.1 `npc_core` 解剖映射规则

1. **章节切分**：按 `【一 · `、`【二 · `、`【三 · `、`【四 · ` 切出四大块（若遇非标旧种子或自建动态词条，自动走 `fallbackWhole` 保底，绝不抛错）。
2. **第二章「关系阶段调色盘」精准对位**：
   从 `relationships` 表读取该 NPC 与玩家的当前 `RelationStage`，**只抽取对应阶段的行为衍生**，物理屏蔽更高阶段：
   - `stranger` / `acquainted` / `estranged` / `rival` → **仅注入 `底色 + 跨阶段通用衍生 + 第一阶段（初识相逢）`**（若为 `estranged/rival` 额外高亮 `body_json.boundary`）；
   - `friendly` / `confidant` / `jiaoxin` → **注入 `底色 + 跨阶段通用衍生 + 第二阶段（熟稔同行）`**（附第一阶段一行摘要作对比）；
   - `xindong` / `qingxin` / `daolv` → **注入 `底色 + 跨阶段通用衍生 + 第三阶段（倾心托付 / 执念相照）`**（附前两阶段演进脉络）。
3. **第三章「三面性」动态选面**：
   将 `NpcIntentSchema` 升级，由读了 5,720 字全文的 `npc_intent` 专员输出两个轻量导航信号：
   - `activeFacet: 1 | 2 | 3`（本轮场面压力触发的是第几面，默认 `1`；若正处于卸防过渡瞬间可填 `transitionTo?: 1 | 2 | 3`）；
   - `guardrailTopic?: string`（本轮最需警惕主笔演歪的那一条 `关于XXX` 主题词，如 `"关于温柔"`、`"关于合欢道统"`）；
   - `escalateFullPersona?: boolean`（仅在问心、生死护道、正式告白/结契、面具彻底崩裂回置 `true`）。
   代码据此从解剖 AST 中**精准切出当轮激活的那一张面（含其 5–8 句 100% 纯对话原句、身体小动作模式）+ 1 条渗透细节 + 命中的那 1 条二次解释**放进 `Z4`！

#### 3.2.2 四级人设注入矩阵（P0 / P1 / P2 / P3）

| 级别 | 触发条件 | 进入 `Z2`（跨轮缓存稳定区） | 进入 `Z4`（当轮导演动态区） | 单人占用字数 |
|---|---|---|---|---|
| **P0 名片级** | 不在场仅被提及，或 `>4` 人大场面里的纯背景人物 | 无（不进 Z2） | `【姓名】summary_compact` + 现况覆盖批注 | **80–120 字** |
| **P1 在场配角级** | 在场（`presentNpcIds`），但非本轮主回应者且未被点名插话 | `姓名 + 外貌特征精华(appearance) + 执念底色(obsession) + 日常习惯(habit) + 当前关系阶段` | `NpcIntent` 一句话在场反应（不抢戏）+ `voice` 1 句代表口风 | **350–480 字** |
| **P2 当场主咖级（默认主力）** | 本轮主回应者 `director.main` 及主动插话者（1–3 人） | `【一·角色基础与外貌】` + `【二·底色与通用衍生 + 当前关系阶段专属调色盘】` + `底线(boundary)` | `NpcIntent` 完整意图潜台词卡 + **当轮触发的 `【三·第X面】`（含 5–8 句纯对话原句 + 肢体细节 + 1 组过渡/渗透）** + 命中的 1 条 `【四·关于XXX】` 防演歪纠偏 | **1,200–1,550 字** |
| **P3 全量深潜级** | ① `npc_intent`/`npc_life`/`npc_companion`/`actor.npc` 单人专窗恒用；<br>② **主笔仅在 1v1 重大转折回开启**：初遇首秀特写、`wenxin` 问心、告白/结契礼、或 `escalateFullPersona=true` 且在场 `≤2` 人 | P2 的 `Z2` 保持不变（**不打碎 BP2 缓存！**） | 在 `Z4` 追加其余未展开章节与已解锁里层全文 | **5,720 字（按需全开）** |

> **为什么这套切片既省 75% 窗口又比全文直灌写得更好？**  
> 因为 `npc_intent` 已经替主笔把 5,720 字全文嚼透了，而主笔眼前看到的恰好是**「这张脸长什么样 + 此刻关系该有的分寸 + 此刻压力下的真实小动作 + 8 句原汁原味的本人口吻示范 + 1 条防 OOC 警钟」**，没有任何跨阶段剧透和无关长篇议论干扰笔触！

---

### 3.3 词条三级粒度装配与 `world_overlay` 漏渲染修复

修复 [`apps/server/src/context/layout/front.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/context/layout/front.ts#L61-L75) 与 L239–266 的两处关键缺陷：

1. **强制挂载 `world_overlay` 现世变迁头**：
   无论词条出现在 `Z2` 还是 `Z4`，只要 `view.overlays(id)` 非空，统一由辅助函数 `formatOverlayBanner(id, view)` 生成醒目头注：
   `【现世变迁｜以此为准：现境界=金丹初期；现驻地=千镜湖；近况：北门斗法后闭门谢客】`
   彻底修复 C4 之后主笔看不见 `overlay.set` 动态批注的问题。
2. **恢复 `probe.lore` 的 L1 / L2 / L3 三级粒度切片（`renderLoreAtGranularity`）**：
   - **`granularity = 1`（L1 名片级，~80–130 字）**：`【标题】summary_compact` + 覆盖头注。用于顺带提及的远方宗门、背景法度、传闻出处。
   - **`granularity = 2`（L2 核心切片级，~260–450 字）**：`【标题】summary_compact` + `summarizeCategoryBody(category, body_json)`（将结构化字段转为紧凑中文要点，如功法的品阶/路径/核心效果/代价，地点的风貌/地标/生计，奇遇的触发条件与选择支）+ `cutPublic(content_core, 260)`。
   - **`granularity = 3`（L3 完整详述级）**：完整 `publicBody(id)` + 已解锁里层 `unlockedSecret(id)`。默认每轮 `Z4` 最多放行 `relevance` 最高的 **3 条非人物 L3 全文**，第 4 条起自动平滑降为 `L2`，防止某轮同时命中 15 条长词条把 `Z4` 撑到 3 万字。
   - **主笔聚焦预算调整**：将 `ROLE_SPECS.narrator.defaults.focusTokens` 的“日常推荐聚焦软顶”细化出 `narratorSoftExcerptTokens = 4_500`（可在设置页调高至 `200_000`），让常态每轮主笔输入保持在最敏捷、文笔最灵动的 **6,500–9,000 Tokens**。

---

### 3.4 2,362 → 21,000 条世界书的主动发力机制（Active Worldbook Engine）

当词条库从 M1 的 `2,362` 条扩展到 M4 的 `21,000` 条时，单纯靠“玩家输入里有没有出现词条名”会出现两极分化：**90% 的精妙风物词条一辈子触发不了，而 10% 含常见词的词条每轮捞出几百条噪音**。V2 在 [`apps/server/src/context/activate/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/context/activate/index.ts) 上升级四维主动引线与空间衰减：

1. **四路主动引线（玩家不提词条名也能自然浮现）**：
   - **空间圈层引线（Scope-Ring Seeding）**：读取 `view.scopeMembers('location:' + scene.locationId)`，自动将本地 `landmark`（地标）、`resident`（本地奇人名片）、`history`（风物掌故）及 `location_id === scene.locationId` 的本地灵植/器物/坊市物价纳入候选池；并经 `canon_refs` / `lore_relations` 向邻接 1 跳地点扩散。
   - **时令节气引线（Calendar & Solar-Term Seeding）**：匹配当前 `clock.season` 与 `clock.solarTerm`，自动唤醒本域应季 `calendar_custom`（节气民俗）、只在特定节气显迹的 `secret_realm` 征兆与应季风物。
   - **市井风味骰子（Deterministic Rumor Draw）**：每当进入新场景或每过 3 轮，用回合确定性种子 `seedDraw` 从本域 `rumor_lore`（`B24`）及正典卷十一《附册甲·古谚奇闻》（`canon_prv`）中按 `flavor_prob` 抽取 **1–2 条当地茶肆闲谈或古谚**喂入 `steward.scene` 与宽候选池，让世界处处有活人烟火气！
   - **因果伏笔引线（Arc & Hook Seeding）**：将活跃机缘弧 `fortune_arcs.source_ref`、未结清承诺关联词条、以及上一轮 `probe.undercurrent` 锁定的暗线关联词条自动注入候选种子。
2. **21,000 条规模下的空间亲和度衰减（`scopeAffinity`）与高频泛词抑噪**：
   - 在 RRF 融合得分上乘以空间亲和系数：
     - 同地点直属（`entry.location_id === scene.locationId` 或同 `location` 作用域成员）：`× 1.35`；
     - 在场人物或玩家所属宗门直属（`entry.faction_id` 匹配）：`× 1.25`；
     - 通用法则（`region === 'global'`）：`× 1.00`；
     - 同域但归属其他具体城池（`entry.location_id !== null && entry.location_id !== scene.locationId`）且无精确主名命中：`× 0.55`（防止人在白虹城喝茶，却因为“灵茶”二字召回三千里外青州城的茶楼词条！）。
   - **FTS5 Trigram 文档频率抑噪**：`LoreIndex` 构建时统计 trigram / 关键词频率，对命中超过全库 `1.5%` 词条的泛词短语降低 `fts` 通道权重，确保 21,000 条满载时确定性宽池（默认 `lorePool = 120`，最高可配 `20,000`）依然刀刀精准、CPU 召回耗时 `< 10ms`。

---

## 4. 长局记忆与动态数据“三账分流”体系（Memory & State V2）

### 4.1 现状长局瓶颈诊断（为什么玩到几百回合会失忆或爆窗？）

实读 [`apps/server/src/domain/memory/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/domain/memory/index.ts#L55-L73)、[`apps/server/src/engine/pipeline/probe-memory.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/probe-memory.ts#L20-L34) 与 [`apps/server/src/domain/lore/read/lore-index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/domain/lore/read/lore-index.ts#L228-L244) 可见四个结构性瓶颈：

1. **全表扫描 + 全量硬灌**：`readMemory()` 在每次生成快照时，无分页、无索引过滤地执行 `SELECT ... FROM memory_summaries / memory_facts / memory_episodes WHERE season_index <= ?`，随后 `probeMemory()` 把符合 `owners` 的**全部历史事实与全部历史情节**一次性拼进同一个请求。玩到 `1,000` 回合（约 25 个季度）时，单主角相关情节就会突破数千条，查询变慢且直接撑穿探针窗口。
2. **契约型数据（承诺/欠债/功法/足迹）无独立状态机**：玩家答应某人“秋分赴约”或“借三百灵石”，若只写成一条文本摘要或 `memory_facts`，履约后旧文本仍在，AI 无法消账，极易产生“债已还清仍反复催讨”的长局错乱。
3. **动态词条是“半残孤岛”**：`dynamic_lore` 表没有 FTS5 全文索引，且 `lore-index.ts` L235 将动态词条硬编码为 `location_id: null, faction_id: null, importance: 'B', activation: 'keyword', bind_json: {}`。玩家在千镜湖结识的动态散修或新建的草庐，只要下一轮玩家没在输入框敲出它的全名，连站在原地都召回不到它。
4. **旧事实修正缺乏分支安全边**：`memory_facts` 仅有布尔列 `retracted`。一旦在分支 A 执行 `UPDATE memory_facts SET retracted = 1`，切回更早的分支 B 时，该事实在分支 B 也跟着消失，造成跨分支污染。

---

### 4.2 十二类长局动态数据“三账分流”无歧义归属矩阵

**判别总纲（写进架构注释与抽取器规范）**：
- **账本一 · 结构化状态与变量账本（Facts & Variables Ledger）**：管**「此刻真值与契约状态」**。凡是有唯一当前值、需代码验权防口胡、需 UI 面板实时展示、或有明确闭环状态转换（未完成→已完成）的数据，一律进关系表 + `state_deltas`。
- **账本二 · 分层情景记忆与伏笔索引树（Episodic Memory & Hook Tree）**：管**「过往经历与未解悬念」**。凡是按时间流逝沉淀的故事画面、对话余温、人物心路与埋藏线索，一律进摘要树 + 情节/伏笔表 + 存档记忆 FTS5。
- **账本三 · 存档侧动态世界书（Dynamic Lore Overlays & Derived Entries）**：管**「平行宇宙百科变迁」**。凡是改写了母库词条公共定义，或诞生了可供日后反复检索的新人物/新势力/新地标/新功法/新名号，一律进 `world_overlay` 或 `dynamic_lore` + 存档词条 FTS5。

| # | 游戏内产生的动态数据类型 | 唯一权威归属 | 落库表与核心操作 | 何时、如何进入上下文 | 分支/换稿隔离方式 |
|---|---|---|---|---|---|
| 1 | **当前地点、子场景与当场人物**（如：千镜湖·石桥头，在场：镜水垂钓翁） | **账本一** | `entities` + `scene_state`（经 `location.move` / `scene.shift`） | 每轮直接决定 `Z2` 锚定块、`steward.scene` 与 `npc_intent` 扇出名单 | `state_deltas` 绑 `node_id`，回退重放即还原 |
| 2 | **灵历时钟、节气时辰与剩余寿元** | **账本一** | `world_clock` + `entities.state_json`（经 `time.advance` / 季度结算） | 每轮注入 `Z4` 状态头与节气主动引线 | 时钟随节点增量与季度基线精确重放 |
| 3 | **境界修为、道心五态、随身物品灵石、已学功法神通** | **账本一** | `entities.state_json`（新增 `arts: ArtMastery[]`；经 `realm.set` / `item.*` / `art.learn`） | 玩家状态进 `Z4` 与 `tiandao_judge`；所学功法自动绑定进候选池 | 严守 `DELTA_POLICY` 与节奏表，随分支重放 |
| 4 | **人际关系十阶、隐藏好感度、七类跨世永久羁绊** | **账本一** | `relationships` + `immutable_bonds`（经 `relation.step` / `bond.add`） | 决定 `PersonaSlicer` 切第几阶段调色盘；永久羁绊常驻 `Z2` | 关系随增量重放；`sealed=1` 羁绊跨世保留 |
| 5 | **许下的承诺、欠债、赴约与托付**（如：约好秋分再见、欠三百灵石） | **账本一（状态）+ 账本二（原委）** | 新增物化表 `commitments`（经 `pact.open` / `pact.settle`）+ `memory_episodes` | 遇债主/立约人或距 `due_season ≤ 1` 时，确定性注入 `Z4` 与对应 `npc_intent`；结清后自动停注 | 状态由 `state_deltas` 重放，履约/违约跨分支互不串账 |
| 6 | **NPC 短期心事、近期打算与离场动向** | **账本一（意图）+ 账本二（心事）** | `entities.state_json.moodNote` + `scope_reports` + `memory_episodes(owner=npcId)` | 单人 `npc_intent` / `npc_life` 读取本人近期报告与 Top-K 情节记忆 | `scope_reports` 验 `bind_node ∈ path`；情节记忆绑 `node_id` |
| 7 | **几百至数千回合的剧情经过与共同往事** | **账本二** | `nodes`（近 6–8 轮原文）→ `memory_summaries`（L1 场幕 / L2 季度 / L3 大境长卷） | `Z3` 挂最近场幕骨干；更久远往事由 `probe.memory` 经 `memory_fts` + 实体索引按需捞取 | 摘要记录 `(from_node, to_node)`，两端均在 `path` 上才生效 |
| 8 | **游历足迹与故地重游记忆**（如：三年前曾在千镜湖桥头避雨） | **账本一（足迹）+ 账本二（画面）** | `state_flags('visit.<locId>')` + `memory_entities(entity_id=locId)` | 重返某地时，按 `locationId` 倒排索引毫秒级唤醒当年在此地的 L1 摘要与高分情节 | 随节点路径自动过滤 |
| 9 | **未解伏笔、悬念与暗线钩子**（如：鱼篓底部的北冥残纹） | **账本二** | 新增 `memory_hooks`（状态由追加事件表演进）+ 宏观级 `fortune_arcs` | 当在场实体/地点/输入命中伏笔关联键时，喂给 `probe.memory` 与 `probe.undercurrent` | 伏笔创建与推进事件均绑 `node_id`，读时沿 `path` 折叠状态 |
| 10 | **母库既有词条的永久性现世变迁**（如：城门损毁、某核心人物破境/叛宗/封号） | **账本三 A（覆盖层）** | `world_overlay`（扩展 `OverlayFieldSchema`，经 `overlay.set`） | 自动转成 `【现世变迁｜以此为准】` 醒目头注，挂载在母库原词条顶部 | `overlay.set` 属于 `state_deltas`，切分支由 `materialize` 瞬时重建 |
| 11 | **玩家新造事物与结识的新人物**（自创宗门、新名号、新炼法宝、野生散修晋升常驻） | **账本三 B（派生词条）** | `dynamic_lore` + 新增存档级 `dynamic_lore_fts`（经 `entity.spawn` / `lore.evolve`） | 享受与母库完全同等的「地点绑定 + 关键词自动机 + FTS5 全文搜索」召回权，且优先级高于同名母库 | `created_node` 在 `path` 上才物化进 `dynamic_lore` 与存档 FTS5 |
| 12 | **被推翻的旧传闻/旧误解**（如：原以为某人是散修，后知是魔门弃徒） | **账本二（追加修正边）** | `memory_facts` + 新增 `memory_fact_retractions(fact_id, by_node_id)` | 读取时若某 `fact_id` 存在 `by_node_id ∈ path` 的撤回边则自动隐去，只呈现新认知 | **零 `UPDATE` 原表**，切回旧分支立刻恢复当时的旧认知 |

---

### 4.3 三本账联动运转与千回合毫秒级召回架构

```mermaid
flowchart TD
  TURN["定稿回复落定 (output_node)"] --> EX["Extractor V2 / Judge / SeasonSim"]
  EX -->|"客观状态 / 物品 / 功法 / 承诺"| L1["账本一：state_deltas -> 物化表 (entities, relationships, commitments)"]
  EX -->|"经历切片 / NPC心事 / 新伏笔"| L2["账本二：memory_episodes / facts / hooks -> 同步写入 memory_fts & memory_entities"]
  EX -->|"公共认知改写 / 新生事物"| L3["账本三：world_overlay / dynamic_lore -> 同步写入 dynamic_lore_fts"]

  SCENE_EXIT["换地点或累计满 8 轮未压楼层"] --> COMP["后台 memory_compactor"]
  COMP -->|"生成 L1 场幕摘要"| L2
  SEASON_END["渡过本季 / 跨大境"] --> COMP2["生成 L2 季度纪要 / L3 生平长卷"]
  COMP2 --> L2

  subgraph RECALL["第 3,000 回合时的前台召回 (< 5ms SQLite)"]
    Q["本轮上下文请求 (locationId, presentActors, input)"]
    Q -->|"主键直读 O(1)"| R1["当前状态 + 未结清承诺 commitments"]
    Q -->|"倒排索引 memory_entities + memory_fts Top-24"| R2["相关故地/故人记忆 + 开放伏笔 hooks"]
    Q -->|"母库只读 lore_fts UNION 存档 dynamic_lore_fts"| R3["静态母库词条 + 动态覆盖与派生词条"]
  end
  L1 --> R1
  L2 --> R2
  L3 --> R3
```

#### 4.3.1 分层情景记忆的自动压实节律（防爆窗核心）

现状已有 `compactMemory` 手工入口（[`apps/server/src/engine/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/index.ts#L544-L548)），但缺少自动触发器。V2 在 `ledger-writer.ts` 中加入确定性自动调度规则：
1. **L1 场幕摘要自动触发**：当 `location.move` / `scene.shift` 发生地点切换，或自上一个 L1 摘要 `to_node` 以来当前路径已累积 **≥ 8 轮（16 个问答节点）**未覆盖对话时，自动入队 `memory_compactor`（压实最早的 6–8 轮，保留最近 4–6 轮鲜活原文不压），并写入关联 `location_id` 与在场 `entity_id` 到 `memory_entities` 倒排表。
2. **L2 季度编年自动生成**：每季 `commitSeason` 时，将该季全部有效 L1 摘要与个人天机录汇总为 1 条 `level = 2` 季度摘要，并将旧 L1 标记 `superseded_by = newL2Id`（L1 不删除，退居 `memory_fts` 冷检索层，平时不再进 `Z3` 骨干，只有玩家故地重游或搜具体往事时才由 `probe.memory` 唤醒！）。
3. **L3 大境/长卷纪要**：每累计 **6 个季度**或玩家**突破大境界**时，将前序 L2 汇总为 1 条 `level = 3` 道途长卷。如此循环，哪怕玩到 **5,000 回合**，`Z3` 骨干永远只占 **~1,500–2,500 Tokens**！

#### 4.3.2 存档侧动态世界书如何安全挂载在只读母库之上？

1. **物理隔离铁律不变**：`data/world_master.db` 全程以 `SQLITE_OPEN_READONLY` 打开，任何玩家游玩行为对母库 **0 字节写入**。
2. **扩展 `OverlayFieldSchema`（账本三 A）**：
   在原 `'status' | 'alive' | 'realm' | 'location_id' | 'faction_id' | 'content_note'` 基础上，新增：
   - `'title_alias'`（新尊号/外号，如林霁川晋升剑首后追加尊号，自动注入动态关键词自动机）；
   - `'public_append'`（公开变迁续记，上限 `600` 字，如某城经历大战后的新风貌、某宗门新立门规，取代原先仅 100 字的局促限制）；
   - `'persona_shift'`（重大命运转折后的性格/态度永久补丁，供 `PersonaSlicer` 拼入底色）。
3. **升级 `dynamic_lore` + 存档 `dynamic_lore_fts`（账本三 B）**：
   - 为 `dynamic_lore` 增加可选列 `location_id`、`faction_id`、`importance ('S'|'A'|'B')`、`activation ('bound'|'keyword')`、`bind_json`、`body_json`、`updated_node`；新增增量操作 `lore.evolve`（允许当野生散修与玩家深交或自创宗门壮大时，扩充其动态词条正文！）。
   - 在存档库内建立 `dynamic_lore_fts`（FTS5 `trigram` 虚拟表，由 `materialize` / `materializeAcceptedDeltas` 触发器自动同步）。
   - `LoreIndex.view(saveLore, saveDbReader)` 在执行 `bound()` 与 `fts()` 时，同时扫描母库只读索引与存档 `dynamic_lore` 索引，合并去重后统一进入六路 RRF 排序。

---

### 4.4 SQLite 存档增量迁移草案（`save-v5.sql`，100% 兼容 v4 与封印触发器）

核查 [`save-v1.sql`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/db/migrations/save-v1.sql)、[`save-v2.sql`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/db/migrations/save-v2.sql) 与 [`save-c5.sql`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/db/migrations/save-c5.sql) 后确认：
- `state_deltas.source` 有 V1 遗留的 `CHECK (source IN ('extractor','judge','season_sim','system','sandbox'))`，且有 `sealed_delta_update / delete` 封印触发器 → **严禁重建 `state_deltas` 表**；沿用 `save-c5.sql` 已验证的 `state_delta_merge_sources` 伴随表模式，新 `DeltaOp` 均走 `payload_json`，旧列 `CHECK` 完全兼容！
- `world_overlay` 是可由 `materialize()` 全量重建的当前头物化投影表（无封印触发器），可在 `save-v5.sql` 中安全重建放宽 `field` 与 `source` 枚举！

```sql
-- apps/server/src/infra/db/migrations/save-v5.sql（增量迁移草案，零触碰任何 sealed=1 封印行）

-- 1) 账本一扩展：当前场景显式状态投影与承诺/约定物化表
CREATE TABLE IF NOT EXISTS scene_projection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sub_location TEXT,
  present_npcs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(present_npcs_json)),
  companions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(companions_json))
) STRICT;
INSERT OR IGNORE INTO scene_projection(id, sub_location, present_npcs_json, companions_json) VALUES (1, NULL, '[]', '[]');

CREATE TABLE IF NOT EXISTS commitments (
  id TEXT PRIMARY KEY,
  counterparty TEXT NOT NULL,                 -- 对方实体/人物 ID
  kind TEXT NOT NULL CHECK (kind IN ('promise', 'debt', 'rendezvous', 'quest')),
  summary TEXT NOT NULL CHECK (length(summary) <= 240),
  status TEXT NOT NULL CHECK (status IN ('open', 'fulfilled', 'broken', 'expired')),
  opened_season INTEGER NOT NULL,
  due_season INTEGER,                         -- 可选到期季
  location_id TEXT,                           -- 关联赴约地点（如有）
  source_node TEXT NOT NULL REFERENCES nodes(id),
  updated_seq INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_commitments_open ON commitments(status, counterparty, due_season) WHERE status = 'open';

-- 2) 账本二扩展：分支安全的旧事实撤回边、伏笔追踪表、实体倒排索引与记忆 FTS5
CREATE TABLE IF NOT EXISTS memory_fact_retractions (
  fact_id INTEGER NOT NULL REFERENCES memory_facts(id),
  by_node_id TEXT NOT NULL REFERENCES nodes(id),
  superseded_by_fact_id INTEGER REFERENCES memory_facts(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (fact_id, by_node_id)
) STRICT;

CREATE TABLE IF NOT EXISTS memory_hooks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) <= 80),
  summary TEXT NOT NULL CHECK (length(summary) <= 400),
  origin_node TEXT NOT NULL REFERENCES nodes(id),
  season_index INTEGER NOT NULL,
  related_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(related_ids_json)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS memory_hook_events (
  seq INTEGER PRIMARY KEY,
  hook_id TEXT NOT NULL REFERENCES memory_hooks(id),
  node_id TEXT NOT NULL REFERENCES nodes(id),
  status TEXT NOT NULL CHECK (status IN ('open', 'progressed', 'resolved', 'dormant')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_hook_events_hook ON memory_hook_events(hook_id, seq);

CREATE TABLE IF NOT EXISTS memory_entities (
  doc_kind TEXT NOT NULL CHECK (doc_kind IN ('summary', 'episode', 'fact', 'hook')),
  doc_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,                    -- 人物 ID、地点 ID 或物品/词条 ID
  season_index INTEGER NOT NULL,
  PRIMARY KEY (doc_kind, doc_id, entity_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_memory_entities_lookup ON memory_entities(entity_id, doc_kind, season_index DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  doc_ref UNINDEXED,                          -- 'summary:12' / 'episode:88' / 'hook:01J...'
  owner UNINDEXED,
  text,
  tokenize = 'trigram'
);

-- 3) 账本三扩展：重建物化表 world_overlay 放宽字段，扩展 dynamic_lore 并建存档级 FTS5
CREATE TABLE world_overlay_v5 (
  lore_id TEXT NOT NULL,
  field TEXT NOT NULL CHECK (field IN (
    'status','alive','realm','location_id','faction_id','content_note','title_alias','public_append','persona_shift'
  )),
  value TEXT NOT NULL,
  since_season_index INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('season_sim','judge','extractor','steward','reincarnation_leap','sandbox')),
  delta_seq INTEGER,
  PRIMARY KEY (lore_id, field)
) STRICT;
INSERT INTO world_overlay_v5 SELECT * FROM world_overlay;
DROP TABLE world_overlay;
ALTER TABLE world_overlay_v5 RENAME TO world_overlay;

ALTER TABLE dynamic_lore ADD COLUMN location_id TEXT;
ALTER TABLE dynamic_lore ADD COLUMN faction_id TEXT;
ALTER TABLE dynamic_lore ADD COLUMN importance TEXT NOT NULL DEFAULT 'B' CHECK (importance IN ('S','A','B'));
ALTER TABLE dynamic_lore ADD COLUMN activation TEXT NOT NULL DEFAULT 'keyword' CHECK (activation IN ('bound','keyword'));
ALTER TABLE dynamic_lore ADD COLUMN bind_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(bind_json));
ALTER TABLE dynamic_lore ADD COLUMN body_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(body_json));
ALTER TABLE dynamic_lore ADD COLUMN updated_node TEXT;

CREATE VIRTUAL TABLE IF NOT EXISTS dynamic_lore_fts USING fts5(
  lore_id UNINDEXED,
  title,
  summary_compact,
  content_core,
  keys_text,
  tokenize = 'trigram'
);
```

> **升级回填**：`upgradeSaveV5(db, at)` 在单事务内将既有 `memory_summaries` / `memory_episodes` 回填进 `memory_fts`，将既有 `dynamic_lore` 回填进 `dynamic_lore_fts`，更新 `save_meta.schema_version = '5'` 与 `PRAGMA user_version = 5`。全部 `sealed = 1` 旧表一行不改，100% 通过封印触发器校验。

---

## 5. LLM 异步账本抽取器与场景实时流转（Extractor V2）

### 5.1 真机断层的四重源码根因

玩家从白虹城走到千镜湖桥头遇见镜水垂钓翁，后台仍停在「白虹城 + 林霁川 + 范疏瑶」，并非单一模块问题，而是四处代码叠加所致：
1. **抽取器仍是规则占位**：[`apps/server/src/engine/extractor.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/extractor.ts#L22-L35) 仅在输入精确匹配 `^我在这里等两时辰$` 时产出 `time.advance`，其余一切剧情一律返回 `{}`。
2. **合法地点白名单漏掉秘境与正典山水**：[`apps/server/src/engine/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/index.ts#L136-L139) `locationRegion` 仅允许 `entry?.category === 'location_city'`。一旦千镜湖归属 `canon_geo`（山海舆图）或 `secret_realm`（秘境洞天），`location.move` 直接被 `WriteRejected('unknown_location')` 拒绝。
3. **「同城驻留」与「当场在场」混为一谈，且非出生城母库人物未懒加载**：
   - [`apps/server/src/engine/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/index.ts#L229-L231) `createSave` 仅把出生城市的 NPC 插入存档 `entities` 表，其他城市与山水的母库 NPC 尚未入表，移过去后 `entities` 查无此人；
   - [`apps/server/src/domain/state/read/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/domain/state/read/index.ts#L219-L220) `publicState` 把 `entities` 中所有 `locationId === player.locationId` 的人全算作在场 `scene.npcIds`，导致在白虹城客栈关门独处时全城 NPC 都在场，而玩家带同伴出城时 [`domain/state/write/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/domain/state/write/index.ts#L137) 又禁止 `extractor` 移动同伴（`requireWrite(op.target === 'player')`）。
4. **60 秒等待窗口造成状态滞后**：[`apps/server/src/engine/ledger-writer.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/ledger-writer.ts#L34) 设置 `delay = 60_000`，主笔写完一分钟内不跑抽取器。

---

### 5.2 空间与在场人物双层状态模型

1. **合法地点扩容**：
   将 `PLACE_CATEGORIES` 统一定义为 `['location_city', 'secret_realm', 'canon_geo', 'canon_rlm']`，同时支持 `dynamic_lore` 中的同品类派生词条。
2. **显式当场舞台（`scene.shift`）与同伴随行**：
   在 `DeltaOpSchema` 中新增专供 `extractor` 与 `judge` 调用的场景流转原语：
   ```ts
   // packages/shared/src/state.ts 新增 DeltaOp 分支
   z.strictObject({
     op: z.literal('scene.shift'),
     locationId: text.optional(),               // 跨地点移动时填入新地点标准 ID（同时更新 player 及 companions 的 locationId）
     subLocation: text.nullable().optional(),   // 城内/地标子场景，如 "千镜湖·石桥头"、"白虹城·听雨轩二楼"
     enter: z.array(EntityIdSchema).default([]),// 本轮新进入同场对话/视野的人物 ID（未入 entities 表的母库人物自动懒加载！）
     leave: z.array(EntityIdSchema).default([]),// 本轮告辞离场或因玩家独自离开而退出同场的人物 ID
     companions: z.array(EntityIdSchema).optional(), // 与玩家结伴同行的人物 ID（随 player 同步更新 locationId）
   })
   ```
   **`publicState` 派生规则升级**：
   - 若当前路径已有显式 `presentNpcIds`（来自 `scene.shift` 或开局初始化），则 `scene.npcIds = presentNpcIds`（过滤掉 `alive === false` 者）；
   - 当玩家跨 `locationId` 移动且未在 `companions` 列出原在场人时，原地点未同行人物**自动移出 `presentNpcIds`**（解决“走到千镜湖，白虹城的林霁川还挂在在场栏”！）；
   - 当玩家首次踏入某新 `locationId` 且正文中点名了母库人物（如 `镜水垂钓翁`），`scene.shift.enter` 将其标准词条 ID 懒加载进 `entities` 并加入 `presentNpcIds`！

---

### 5.3 LLM 抽取器契约与「预扫锚定 + 两阶段防连坐验权」

#### 5.3.1 预扫实体锚定表（Entity Linker Grounding，杜绝瞎编 ID）

LLM 最容易犯的错是看到正文写“千镜湖”和“镜水垂钓翁”，自己猜一个 `"location.qianjing_lake"`（真实 ID 可能是 `"location.dongcang.qianjing_lake"` 或 `"wy-v07-geo-012"`），导致校验被拒。

在调用 `extractor` 模型前，代码先用内存中现成的 `LoreIndex.scan(input + '\n' + acceptedText)` 与本域地点/人物索引做一次 **`< 1ms` 的确定性预扫**，把文中出现的所有真实词条列成一张精确对照菜单喂进提示词：

```
【正文命中标准词条菜单（填 ID 时必须优先从本表及当前状态表精确选用，严禁自造拼音）】
- 地点候选：「千镜湖」→ location.dongcang.qianjing_lake (location_city, 东苍)；「白虹城」→ location.dongcang.baihong_city
- 人物候选：「镜水垂钓翁」→ archetype.dongcang.jingshui_angler (npc_archetype)；「范疏瑶」→ archetype.dongcang.fan_shuyao
- 灵物/功法候选：「镜水白莲」→ herb.dongcang.jingshui_lotus (herb_flora)
```

#### 5.3.2 `Extractor V2` 模型输出契约（`RawExtractionProposalSchema`）

```ts
export const RawExtractionProposalSchema = z.strictObject({
  scene: z.strictObject({
    changed: z.boolean(),
    movedToLocationId: z.string().nullable().optional(),
    subLocation: z.string().max(60).nullable().optional(),
    enteredNpcIds: z.array(z.string()).max(8).default([]),
    departedNpcIds: z.array(z.string()).max(12).default([]),
    companionNpcIds: z.array(z.string()).max(6).default([]),
    confidence: z.number().min(0).max(1),
    evidenceQuote: z.string().max(160).optional(),
  }).optional(),
  timeAdvanceShichen: z.int().min(0).max(12).default(0),
  stateProposals: z.array(z.strictObject({
    op: DeltaOpSchema,
    confidence: z.number().min(0).max(1),
    evidenceQuote: z.string().max(160),
  })).max(16).default([]),
  memory: z.strictObject({
    sceneBeat: z.string().max(300).optional(),
    episodes: z.array(z.strictObject({
      owner: z.string(), text: z.string().max(400), importance: z.int().min(1).max(10),
      relatedIds: z.array(z.string()).max(8).default([]),
    })).max(8).default([]),
    facts: z.array(z.strictObject({
      subject: z.string(), predicate: z.string(), object: z.string().max(400),
      supersedesFactId: z.int().positive().optional(), confidence: z.number().min(0).max(1),
    })).max(8).default([]),
    hooks: z.array(z.strictObject({
      action: z.enum(['open', 'progress', 'resolve']),
      hookId: z.string().optional(),
      title: z.string().max(80), summary: z.string().max(300),
      relatedIds: z.array(z.string()).max(8).default([]),
    })).max(4).default([]),
  }).default({}),
});
```

#### 5.3.3 两阶段验权、置信度分级与 `800ms` 快速流转时序

```mermaid
sequenceDiagram
  autonumber
  participant NA as narrator 主笔
  participant LW as ledger-writer.ts
  participant EX as Extractor V2 (P1)
  participant SAN as sanitizeExtraction (代码两阶段验权)
  participant UI as 前端状态栏 (SSE)

  NA->>LW: 流式结束 finish()，落定 output_node
  LW->>LW: 设 response_effects.due_ms = now + 800ms（取代原 60,000ms）
  Note over LW,EX: 800ms 防抖后异步唤醒（不阻塞流式完成响应）
  LW->>EX: 输入 + acceptedText + 冻结 verdict + 预扫标准词条菜单
  EX-->>SAN: RawExtractionProposal JSON
  SAN->>SAN: Stage 1 逐项独立过滤（剔除低置信度 <0.72、无原文引用、违反 verdict/DELTA_POLICY 的单条提案，不连坐合法项）
  SAN->>LW: Stage 2 单写者事务绑定 output_node 落账 + 更新物化表与 scene_locks
  LW-->>UI: emitGlobal('state_updated', { saveId, headNodeId, scene })
  Note over UI: 玩家刚读完前两行，右侧地点已切至「千镜湖·石桥头」，在场刷新为「镜水垂钓翁」
```

**关键工程护栏**：
1. **逐条防连坐过滤（Item-Level Sanitization）**：现状 `mergeRow` 只要数组里有 1 条 `DeltaOp` 校验不通过，整包抛 `WriteRejected` 连带把地点移动和记忆全部丢弃。V2 在 `sanitizeExtraction` 中先对每条提案做预检（名称反查标准 ID、检查 `evidenceQuote` 是否出现在正文中、检查 `confidence ≥ 0.72`、检查不违背 `verdict`），有瑕疵的单条记入 Inspector `extraction_item_dropped` 并剥离，其余合法的 `scene.shift`、`time.advance`、`pact.*` 与记忆照常进入 `ledger-writer.ts` 原子落账！
2. **严守三权分立**：`realm.set`（破境）、高阶法宝获取、`life.end`、`secret.*` 解锁依然 **100% 仅限 `tiandao_judge` 或 `season_sim`**，即使抽取器误提也会被 `DELTA_POLICY` 当场拦下。
3. **快速防抖与 Swipe 零冲突**：`due_ms` 从 `60,000ms` 缩至 `800ms`（可配）。因为所有抽取增量都绑定在 `output_node` 上，倘若玩家 10 秒后点 Swipe 换稿，`reserveReplay` 从父节点 `user_node` 重新计算状态，原 `output_node` 上的抽取结果自动脱离活动路径，零污染！而若玩家在 800ms 内极速发下一轮对话，`createTurn` 入口原有的 `await flushSelected(saveId)` 自动同步等完本轮抽取再发下一轮探针，确保顺序严丝合缝。

---

## 6. 真机已知瑕疵顺手闭环

### 6.1 `npc_intent` 角色 ID 容错归一化与 JSON 解析抗噪加固

#### 6.1.1 修复 `npc-intent.ts` 误杀有效意图卡

定位 [`apps/server/src/engine/pipeline/npc-intent.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/pipeline/npc-intent.ts#L49)：
`if (known.npcId !== npcId) throw new RouterError('parse');`
真机中 `npcId` 为 `'archetype.dongcang.fan_shuyao'`，而模型常返回中文名 `'范疏瑶'`、短尾名 `'fan_shuyao'` 或省略前缀，导致连续两轮 `200 OK` 被误杀降级。

**V2 修复规约**：
1. 线面接收 Schema `NpcIntentWireSchema` 将 `npcId` 设为 `.optional()`，新增可选导航字段 `activeFacet`、`guardrailTopic`、`escalateFullPersona`。
2. 归一化校验函数 `normalizeIntentActorId(rawId: string | undefined, targetNpcId: string, ctx: FrontContext): string`：
   - 若 `!rawId` → 直接返回 `targetNpcId`；
   - 令 `clean = rawId.trim()`；计算本角色合法别名集合 `selfAliases = { targetNpcId, ownEntityId, card?.title, targetNpcId.split('.').at(-1) }`；
   - 若 `selfAliases.has(clean)`（大小写与首尾空白不敏感）→ **合法通过，统一归一为 `targetNpcId`**；
   - 若 `clean === 'player'` 或命中**本场其他在场人物**的 `id / title / slug` → 确认为单窗串角，抛 `RouterError('parse')` 降级并记录 `npc_intent_actor_mismatch`；
   - 其他轻微格式偏差（如带书名号/括号包裹本人姓名 `「范疏瑶」`）剥离标点后命中 `selfAliases` 同样放行。

#### 6.1.2 加固 `structured.ts` 与 `openai-compat.ts`

定位 [`apps/server/src/infra/router/structured.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/structured.ts#L46-L73)：
原 `repairJson` 的代码块正则 `^\x60{3}(?:json)?...\x60{3}$` 要求首尾顶格，一旦本地反代或 `deepseek-flash` 在 JSON 前吐出 `<think>...</think>` 或一句 `"好的，输出如下："`，直接解析失败。

**V2 修复规约（纯语法剥离，绝不伪造业务字段）**：
1. 剥离推理块：`source = source.replace(/<(?:think|analysis)\b[^>]*>[\s\S]*?<\/(?:think|analysis)>/giu, '').trim()`；
2. 非顶格代码块提取：若全文不是直接以 `{` 或 `[` 开头，匹配任意位置的 ```` ```(?:json)?\s*([\s\S]*?)``` ````；
3. 平衡括号切片：若仍含前后缀说明文字，扫描字符串引号与转义状态，截取第一个顶层 `{`（或 `[`）到与之配对的闭合 `}`（或 `]`）之间的精确 JSON 子串，再执行尾逗号清理与控制字符转义；
4. 对 `mode === 'tools'` 下 `typeof tool.input === 'string'` 的参数串同步启用 `repairJson` 语法修复；
5. 在 [`openai-compat.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/router/adapters/openai-compat.ts#L11-L16) `usage()` 中兼容 `count(obj(data.prompt_tokens_details).cached_tokens) || count(data.prompt_cache_hit_tokens)`，准确采集 DeepSeek 原生缓存命中指标。

---

### 6.2 失败回合 `user` 节点零污染三道防线（严守 `formal_no_node_delete` 触发器）

定位 [`apps/server/src/engine/ledger-writer.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/engine/ledger-writer.ts#L316-L338) 与 L1026–1034，并结合 [`save-v2.sql`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/infra/db/migrations/save-v2.sql#L21-L23) 的硬触发器约束：
> **触发器红线警告**：`formal_no_node_delete` 禁止在正式档执行 `DELETE FROM nodes`！任何试图在失败时 `DELETE` 节点的改法都会在正式档直接触发 SQLite `ABORT` 崩溃！

**V2 三道防线无损闭环设计**：

1. **防线一 · 失败当场自动隐藏并回退无裁定头指针（`ledger-writer.ts` `fail()`）**：
   在 `fail(run, ...)` 单事务内检查 `userNode = node(run.userNodeId)`：
   - 若该 `userNode` **尚无冻结裁定**（`!readVerdict(db, userNode.id)`，即死在 `intent_gate` / `front` / `tiandao_judge` 阶段）、且名下无任何 `narrator` 子节点：
     - 执行 `UPDATE nodes SET hidden = 1, taint = 'turn_failed' WHERE id = ?`（`nodes_sealed_immutable` 允许更新未封印节点，且 `hidden` 即使封印也可改，零触发器冲突！）；
     - 若当前 `head() === userNode.id` 且 `userNode.parentId !== null`，调用 `setHead(userNode.parentId, clock.now(), false)` 并 `materialize(db, replay(userNode.parentId).state)`，使存档 `activeHead` 干净回落到上一楼正常叙事节点！
2. **防线二 · 已冻结裁定后的重试原位复用 + 严禁 `user → user` 串联（`reserveNew` & `POST /turns/:id/retry`）**：
   - 若 `tiandao_judge` **已完成裁定并写入了 `verdicts` / `attempt_ledger` 冷却**，随后在 `narrate` 流式阶段因 `429` 失败：此时绝对不能丢弃该 `userNode`（否则玩家重试会白白损失本季突破机会并撞上冷却锁！）。
   - 当客户端再次发起 `createTurn(saveId, fromHead, input)` 且 `node(fromHead).role === 'user'`（悬空未回复的用户节点）时：
     - **同文重试**：若 `input.trim() === node(fromHead).content.trim()` 且 `readVerdict(db, fromHead)` 存在 → **不新建第二个 `user` 节点**，直接在该 `userNode` 下创建新的 `turn_runs`（等同复用 `verdict` 与 `turn_briefs` 重跑主笔，既省全部探针调用又保住突破骰结果！）；
     - **改文重发**：若玩家修改了输入内容 → 新 `user` 节点的 `parent_id` **强制挂到 `node(fromHead).parentId`（作为兄弟分支）**，并将旧悬空 `fromHead` 置 `hidden = 1`，从数据结构上 **永久消灭 `user → user` 父子串联**！
   - 同步新增便捷接口 `POST /api/turns/:id/retry` 供前端报错条一键原位重试。
3. **防线三 · 读时自愈遮蔽（`domain/tree/index.ts` `promptPath()`）**：
   在 [`apps/server/src/domain/tree/index.ts`](file:///c:/Users/huang/Desktop/南南南制卡/五域万世纪/apps/server/src/domain/tree/index.ts#L64-L72) `promptPath(path, currentUserNodeId)` 中增加一行纯函数守卫：
   凡是 `node.role === 'user' && node.id !== currentUserNodeId && path[i + 1]?.role !== 'narrator'`（即路径中间夹着的任何无叙事回复的孤立历史 `user` 节点），一律视同 `concealed = true`（映射为 `role: 'system_note', contentCanon: ''`）。**哪怕测试旧档里已经攒了 8 条重复输入，升级后无需改库，第一轮对话即刻 100% 清零自愈！**

---

## 7. 分切片可施工开发路线（面向 Codex CLI 的垂直切片清单）

### 7.0 全局施工铁律与红线检查单（每片必守）

- **执行命令**：`codex exec -m gpt-6.2-sol -c model_reasoning_effort="max" -C <项目根目录> -s workspace-write`
- **架构与静态巡检红线（`pnpm verify` 必须零错误全绿）**：
  1. **单写者铁律**：仅 `apps/server/src/engine/ledger-writer.ts` 可导入 `domain/state/write/*` 或打开可写库（`scripts/check-writer-exports.ts` + `.dependency-cruiser.cjs` `single-ledger-writer`）；任何 `domain/` 下新文件严禁命名含 `write/writer/mutate/mutation` 除非归属 `domain/state/write` 或 `domain/lore/write`。
  2. **里层能力铁律**：`domain/lore/read/secret.ts` 严禁被 `context/**`、`engine/narrator/**`、`engine/extractor*`、`probe-lore.ts`、`probe-memory.ts`、`scene.ts` 直接或间接导入（`scripts/check-secret-imports.ts`）。
  3. **同层公共入口铁律**：同层跨模块导入必须走对方模块的 `index.ts`（`.dependency-cruiser.cjs` `same-layer-index-*`），且严禁在 `infra/db/node-sqlite.ts` 之外直接导入 `node:sqlite`。
  4. **数据库封印与只读母库铁律**：不修改 `世界观正典/`、`素材/`、`content/lore-packs/` 已审词条正文；不触发 `formal_no_node_delete` 与任何 `sealed = 1` 禁止更新/删除触发器；测试全部基于确定性假时钟与离线 Cassette / Mock Fetch，测试总数只增不减（基线 `646` 项）。

---

### 7.1 推荐落地顺序总览（P0 立刻止血提速 → P1 实时流转与长局三账 → P2 两万条满载）

```mermaid
flowchart LR
  S1["V2-S1 (P0-A)\n弹性限流 x 分级截止\nx 探针宏桶缓存 x 瑕疵闭环"] --> S2["V2-S2 (P0-B)\n六组件 PersonaSlicer\nx 主笔极简高密装配"]
  S2 --> S3["V2-S3 (P1-A)\nLLM 异步抽取器 V2\nx 空间双层场景流转"]
  S3 --> S4["V2-S4 (P1-B)\nsave-v5 三账分流\nx 记忆/动态词条双 FTS5"]
  S4 --> S5["V2-S5 (P2)\n21,000 条四维主动引线\nx 空间衰减与泛词抑噪"]
```

---

### 7.2 五个独立可测垂直切片规格

#### 切片 `V2-S1`（P0-A · 立刻见效）：弹性限流路由 × 探针宏桶缓存 × 前台分级截止 × 真机瑕疵闭环

- **目标**：第一刀彻底解决本地反代 `HTTP 429` 雪崩、`32s` 慢分片拖死整轮、`14` 路探针 `0%` 缓存、`npc_intent` 角色名误杀与失败回合 8 重 `user` 节点污染。
- **修改文件边界**：
  - `packages/shared/src/{settings.ts,common.ts,front.ts}`
  - `apps/server/src/infra/router/{queue.ts,router.ts,structured.ts,adapters/openai-compat.ts}`
  - `apps/server/src/engine/pipeline/{front.ts,probe-lore.ts,npc-intent.ts,window.ts}`
  - `apps/server/src/engine/{turn.ts,ledger-writer.ts}`、`apps/server/src/domain/tree/index.ts`、`apps/server/src/api/`（补 `POST /api/turns/:id/retry`）
- **核心契约与实现要点**：
  1. `queue.ts` 实现 AIMD 动态窗口 `cwnd`、可选 `rpmLimit` 平滑令牌桶、`minDispatchGapMs` 微错峰、通道级 `cooldownUntilMs` 共享 `429` 冷却栅栏（排队等冷却不扣单请求 `transient` 重试次数）及 P0 内部角色子优先级；`DEFAULT_CHANNEL_CONCURRENCY` 设为 `12`（保留旧测试显式传参兼容）。
  2. `FrontPipelineConfigSchema` 新增默认 `'adaptive'` 模式，`safetyTimeoutMs` 与 `castTimeoutMs` 默认保持 `0`（D1=选项2：不强杀刚性组/场面组与高思考模型，仅显式设正数时生效）；实现刚性组 / 场面组 / 弹性百科组分级放行（弹性百科组完成 `≥ 2/3` 宏桶且超过 `max(loreMinFloorMs, t_quorum + loreStragglerGraceMs)` 即放行并用确定性高分兜底）。
  3. `probe-lore.ts` 合并为 3 个语义宏桶（`≤48` 条自动合为 1 桶，扣除已在 `Z2` 的常驻词条），改喂浓缩探针卡，透传真实 `granularity (1|2|3)`，并将消息重排为 `Z1 (≥1,100 tokens, BP1) → Z2 常驻候选 (BP2) → 动态尾部 (input 置底)`；`openai-compat.ts` 兼容读取 `prompt_cache_hit_tokens`。
  4. `npc-intent.ts` 实现 `normalizeIntentActorId` 容错归一；`structured.ts` `repairJson` 支持剥离 `<think>`、非顶格代码块与平衡 JSON 切片。
  5. `ledger-writer.ts` + `domain/tree/index.ts` 落地失败回合 `user` 节点三道防线（无裁定失败自动 `hidden=1` 并回退 `head`、同输入有裁定重试原位复用、改输入挂父节点禁 `user→user`、`promptPath` 遮蔽悬空历史 `user`）。
- **量化验收指标与新增单测（`tests/v2-s1-concurrency-robustness.test.ts`）**：
  - 模拟本地反代（并发上限 3，第 4 路起返 `429 + Retry-After: 1`）：20 路前台+后台并发下，通道自动降窗排队，**最终业务失败率 `0%`**，429 撞击次数 `≤ 2` 次；
  - 3 路 `probe.lore` 中 2 路 `400ms` 返回、1 路卡 `30s`：`adaptive` 模式下主笔在 **`≤ 4.6s`** 准时开写，慢分片自动回退确定性排序；
  - 同场景连续 3 轮对话：`probe.lore` 的 `Z1` 与 `Z2` `stableHash` **100% 字节恒定**，DeepSeek `prompt_cache_hit_tokens` 正确计入 `cacheReadRatio`；
  - `npc_intent` 返回 `"范疏瑶"`、`"fan_shuyao"` 或省略 `npcId` 均 `ok` 归一，返回另一在场人名则拦截降级；`<think>...</think>` 包裹的 JSON 一次解析成功；
  - 正式档连续模拟 5 次网络失败再成功：树中**零 `DELETE`**（不触发 `formal_no_node_delete`），最终组装上下文中玩家输入仅出现 **1 次**；突破骰通过后流式失败重试，原位复用同一 `verdict` 不撞冷却。

---

#### 切片 `V2-S2`（P0-B · 核心瘦身提质）：六组件确定性解剖器 × 主笔极简高密装配（Context V2）

- **目标**：不改 M1 任何词条一字，让 `npc_intent` 吃全席、主笔吃按关系阶段与触发面精切的净菜，主笔上下文减少 **65%–75%** 且杜绝初识串阶段与漏渲染 `world_overlay`。
- **修改文件边界**：
  - `packages/shared/src/front.ts`
  - `apps/server/src/domain/lore/read/{persona-slicer.ts,index.ts}`
  - `apps/server/src/context/layout/{front.ts,index.ts}`
  - `apps/server/src/engine/pipeline/{npc-intent.ts,brief.ts}`
- **核心契约与实现要点**：
  1. 新增纯只读 `persona-slicer.ts`：无损解析 `npc_core` 四章（基础外貌 / 调色盘三阶段 / 三面性五部件与纯对话语料 / 二次解释）与 `npc_archetype` 五模块，带非标文本优雅回退与 LRU 缓存。
  2. `NpcIntentSchema` 扩展可选字段 `activeFacet (1|2|3)`、`transitionTo`、`guardrailTopic`、`escalateFullPersona`。
  3. 重构 `context/layout/front.ts` 的 `frontScenePrefix` 与 `assembleFrontLayout`：
     - 在场人物按 P0/P1/P2/P3 协议分层注入：`Z2` 放入阶段稳定基底（初识期物理屏蔽第二、三阶段文本！），`Z4` 放入当轮触发的那一张面（含纯对话原句）与防演歪纠偏；1v1 高光转折回按需在 `Z4` 展开 P3 全文且不破坏 `Z2` 缓存哈希；
     - 补齐 `formatOverlayBanner` 将 `world_overlay` 现世变迁强制渲染到词条头部；
     - 按 `brief.lore` 的 `granularity (1|2|3)` 分级渲染周边词条（默认非人物 L3 全文每轮上限 3 条，超出自动降 L2）。
- **量化验收指标与新增单测（`tests/v2-s2-persona-context.test.ts`）**：
  - 用真实 M1 `data/world_master.db`（或同结构 6,000 字六组件夹具）测试「3 位核心人物在场 + 15 条命中词条 + 8 轮历史」：主笔窗口总字符数从 `> 20,000 字` 降至 **`≤ 9,500 字`**（降幅 `> 55%`），单窗口组装耗时 `p95 < 25ms`；
  - 当关系为 `stranger` 时，断言主笔组装消息中**绝对不含**该人物「第三阶段」独有词句，而 `npc_intent` 专窗仍含 100% 完整六组件；
  - 当关系升至 `qingxin` 时，`sceneEpoch` 自动刷新，`Z2` 切换为第三阶段调色盘；
  - 对地点或人物写入 `overlay.set` 后，主笔窗口 100% 可见 `【现世变迁｜以此为准】` 批注。

---

#### 切片 `V2-S3`（P1-A · 丝滑流转）：LLM 异步账本抽取器 × 空间双层场景实时流转（Extractor V2）

- **目标**：彻底解决“剧情走到千镜湖见垂钓翁，系统还卡在白虹城”的割裂，上线真正的结构化 LLM 抽取器与 `800ms` 完稿即刻流转。
- **修改文件边界**：
  - `packages/shared/src/{state.ts,agents.ts}`
  - `apps/server/src/domain/state/{read/index.ts,write/index.ts}`
  - `apps/server/src/engine/{extractor.ts,index.ts,turn.ts,ledger-writer.ts,contracts/index.ts}`
- **核心契约与实现要点**：
  1. 扩容 `catalog.locationRegion` 支持 `location_city`、`secret_realm`、`canon_geo`、`canon_rlm` 及动态地点词条。
  2. 新增 `scene.shift` DeltaOp 与 `ReplayState.scene` 显式 `subLocation` / `presentNpcIds` / `companions`：区分「同城驻留」与「当场在场」；跨城未同行人物自动退场；支持同伴随行 `location.move` 与新地点母库 NPC 到场懒加载。
  3. 重写 `engine/extractor.ts` 为完整 LLM 抽取管线：先由 `LoreIndex.scan` 生成「正文提及标准词条菜单」防幻觉 ID，再经 `sanitizeExtraction` 做逐条防连坐验权（单条越权/低置信度仅剥离该条，不连坐合法移动与记忆）。
  4. 将 `response_effects` 默认 `due_ms` 从 `60_000ms` 调整为可配 `extractionDelayMs`（默认 `800ms`），落账后推送全局事件 `state_updated`。
- **量化验收指标与新增单测（`tests/v2-s3-extractor-scene-flow.test.ts`）**：
  - 回放真机复现用例：「白虹城（林霁川、范疏瑶在场）→ 玩家独自出城至千镜湖桥头遇镜水垂钓翁」：完稿后抽取器自动将 `scene.locationId` 切至千镜湖、`subLocation = '千镜湖·石桥头'`、`scene.npcIds` 变为 `['archetype.dongcang.jingshui_angler']`（懒加载入 `entities`），林霁川与范疏瑶留在白虹城不再误触发下一轮 `npc_intent`；
  - 结伴同行用例：玩家携林霁川同往千镜湖，林霁川同步移动并保留在场，范疏瑶留守白虹城；
  - 防越权与防连坐用例：模型同时返回合法 `scene.shift` + 非法 `realm.set`（试图偷升金丹）+ 幻觉物品 ID，后两项被剥离并记入 Inspector，合法 `scene.shift` 照常原子落账；
  - Swipe 隔离用例：回复 A 抽取移至千镜湖后，玩家点 Swipe 选回复 B（留在白虹城），状态 100% 还原为白虹城。

---

#### 切片 `V2-S4`（P1-B · 千回合不失忆）：长局“三账分流”存储升级（`save-v5` + 承诺账本 + 双 FTS5 索引）

- **目标**：落地完整三账分流体系，支持承诺立结消账、旧事实分支安全修正、动态世界书全功能绑定与全文检索，以及 5,000 回合毫秒级记忆召回。
- **修改文件边界**：
  - `apps/server/src/infra/db/migrations/{save.ts,save-v5.sql}`、`apps/server/src/infra/db/database-version.ts`
  - `packages/shared/src/{state.ts,lore.ts,messages.ts}`
  - `apps/server/src/domain/memory/index.ts`、`apps/server/src/domain/lore/read/lore-index.ts`
  - `apps/server/src/domain/state/{read/index.ts,write/index.ts}`
  - `apps/server/src/engine/{ledger-writer.ts,pipeline/probe-memory.ts}`
- **核心契约与实现要点**：
  1. 落地 `save-v5.sql` 与 `upgradeSaveV5`（兼容旧 v2–v4 存档升级，封印行零改动）。
  2. 新增 `pact.open` / `pact.settle`、`art.learn`、`lore.evolve` DeltaOp 与 `OverlayFieldSchema` 新字段（`title_alias`、`public_append`、`persona_shift`）。
  3. 重构 `readMemory` 与 `probeMemory`：彻底移除全表扫描，改走 `memory_entities` 倒排 + `memory_fts` Top-K 召回 + `memory_fact_retractions` 路径感知过滤 + 未结清 `commitments` / `memory_hooks` 直读。
  4. `LoreIndex.view` 接入存档 `dynamic_lore_fts` 与 `location_id / faction_id / bind_json` 完整绑定召回；换场景或累计满 8 轮自动排队 `memory_compactor` 生成 L1 场幕摘要。
- **量化验收指标与新增单测（`tests/v2-s4-long-memory-v5.test.ts`）**：
  - 合成 **3,000 回合（60 季、4,000 条情节、2,000 条事实、150 条动态词条）** 存档压测：单轮 `snapshot + memory recall` SQLite 耗时 **`p95 < 8ms`**，`probe.memory` 输入稳定 `< 6,000 tokens`；
  - 承诺生命周期测试：第 1 季立下秋分之约 → 重逢自动注入提醒 → 履约 `pact.settle` 后提醒自动消失 → 切回未履约旧分支时约定重新变为 `open`；
  - 动态世界书双库联合检索：玩家在千镜湖自创宗门并离开，20 季后重返千镜湖或提及宗门别称，无需敲全名即由 `bound` / `dynamic_lore_fts` 召回，且只读 `world_master.db` 文件哈希与修改时间纹丝不动。

---

#### 切片 `V2-S5`（P2 · 万条满载发力）：21,000 条四维主动引线 × 空间距离衰减 × 高频泛词抑噪

- **目标**：迎接 M2–M4 全量 `21,000` 条世界书，让庞大设定库“平时不吵闹、到地儿有烟火、提话有回响”。
- **修改文件边界**：
  - `apps/server/src/context/activate/{index.ts,keywords.ts,gates.ts}`
  - `apps/server/src/domain/lore/read/{lore-index.ts,automaton.ts}`
  - `tests/lp-bench.test.ts`（扩展满载前台召回与组装基准）
- **核心契约与实现要点**：
  1. 实现空间 `scopeMembers` 圈层扩散、节气 `calendar_custom` 时令唤醒、本域 `rumor_lore` / `canon_prv` 确定性风味抽签、活跃 `fortune_arcs` / `memory_hooks` 因果引线四路主动召回。
  2. 在 `activate()` RRF 计分中实装 `scopeAffinity` 空间亲和乘数（本地直属 `×1.35`，同域异城无主名命中 `×0.55`）。
  3. `LoreIndex` 预计算高频泛词降权表（`df > 1.5%` 压低 FTS 裸分），避免两万条规模下常见双字/三字修仙词汇冲垮相关性排序。
- **量化验收指标与新增单测（`tests/v2-s5-active-worldbook-21k.test.ts`）**：
  - 在 `21,262` 条满载库上：确定性六路宽池召回 `p95 < 12ms`，整轮主笔上下文组装 `p95 < 35ms`；
  - 玩家在白虹城只输入日常短句「去街口茶摊坐坐」，无需提任何专名，自动召回白虹城本地地标、当季东苍节气风俗与 1–2 条东苍茶肆传闻，且排名前 20 中异城无关词条占比 `< 5%`。

---

## 8. 需驾驶员拍板的 3 个关键设计取舍点（D1–D3）

以下三项均已在规格中留好配置开关并给出工程推荐默认值，驾驶员拍板确认后即可交由 Codex CLI 从 `V2-S1` 起逐片施工：

| 编号 | 决策议题 | 推荐默认方案（已写入本文契约） | 备选方案（一键改配置即可切换） | 为什么推荐默认方案 |
|---|---|---|---|---|
| **D1** | **前台慢分片的等待策略** | **`adaptive` 分级弹性截止**：天道裁判与主回应者意图必等（硬上限 `25s`）；百科分片完成 `≥2/3` 且超出宽限期（总耗时 `≥4.5s`）即放行，慢分片当轮用确定性高分排序兜底、迟到结果存库供换稿复用。 | **`wait_all` 严格全等齐 + `15s` 硬超时**：每一轮都死等所有百科分片返回，直到 15s 超时。 | 真机证明本地反代偶发单路卡顿高达 30s+；分级放行能把体感稳控在 `3–5s` 内，且因确定性召回分兜底，几乎不损正文质量。 |
| **D2** | **核心人物 5,720 字六组件进主笔的默认尺度** | **常态 `P2` 按关系阶段与当轮触发面精切（~1,350 字/人），1v1 问心/告白/高光转折自动全开 `P3` 全文**：`npc_intent` 专员恒读 100% 全文；主笔只拿当前关系阶段与当前触发面。 | **宽松模式（在场 `≤2` 人时主笔也恒给 `P3` 全文，`≥3` 人再切 `P2`）**。 | `P2` 不仅省下 76% 窗口和缓存开销，更关键的是**物理隔离了尚未解锁的后期亲密阶段**，能立竿见影治好 AI“刚初见就按第三阶段道侣语气说话”的通病。 |
| **D3** | **异步抽取器（Extractor V2）的起跑时机** | **主笔完稿后 `800ms` 快速防抖即刻异步起跑**（绑定在具体回复节点 `output_node` 上，落账后 SSE 实时刷新右侧状态栏）。 | **延后抽取（等 `15s–30s` 或等玩家发下一句前再抽）**。 | 因为增量已严格绑在具体回复节点而非用户节点上，哪怕玩家事后点 Swipe 换稿也 100% 零污染；而 `800ms` 即刻抽取能让玩家刚读完正文，右侧地点和在场人物就丝滑跳到「千镜湖 · 镜水垂钓翁」，彻底消灭滞后感，仅在频繁换稿时多耗一次极廉价的 Flash 小调用。 |
