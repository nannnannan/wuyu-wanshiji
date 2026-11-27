# 《五域万世纪》手写思路与五个参考项目评估报告（Opus 5.5）

> **文档性质**：评估提案，只读结论，不改代码、不改权威文件。  
> **评估输入**：驾驶员手写笔记转录（2026-11-27）、5 个 GitHub 参考仓库（元数据、目录树，以及只读拉取的关键文件）、本项目 `NEXT.md`、《后端架构规划》以及已落地的 `apps/server/src`（S1–S6，245 项测试全绿）。  
> **证据说明**：下文凡写"依据"的，都来自实际读到的源码或文档。`AlbusKen/shujuku` 的 `API_DOCUMENTATION.md` 两次拉取都因网络超时失败，对它的评审依据是 `package.json`、`AGENTS.md`、目录树，以及 `outline-planner.ts`、`table-edit-parser.ts`、`plot-logic.ts`、`injection-engine.ts` 的签名和注释。  
> **一条总原则**：五个参考项目**全部只借设计、不抄代码**。它们都是 SillyTavern 宿主内的扩展，代码里绑满了宿主 API、iframe、DOM 补丁；另外 LittleWhiteBox 带有 `LICENSE / COPYRIGHT / NOTICE`，其余几个许可证未核实。所以我们只复刻"契约和数据模型"，代码一行不搬。

---

## 1. 一页纸总评

**一句话结论**：手写笔记的方向是对的，而且正好补上了我们现在最缺的两块——"**世界从哪来、长在哪**"（神话、编年、地图）和"**世界怎么在玩家看不见的地方活着**"（分级推演、信息差）。S1–S6 底座**不需要推翻**，只需要加几张轻量表、给季度推演引擎加"分层并行"、给装配机加一道"认知闸"。

**五个参考项目的价值排序**（按对我们的实际用处）：

1. **LittleWhiteBox**：分级世界推演（L1–L5 不同更新强度）、洋葱式真相分层揭示、陌路人晋升联络人。直接喂给 BP-02.5。
2. **yuzi-phone 玉子手机**：面板注册契约、"与今天的关系"派生字段、公共黄历规则、表格事实源格式。直接喂给 BP-03 和工坊。
3. **story-oracle 故事神谕**：弧线 / 序列 / 落拍感应 / 下一拍建议。直接喂给"非强迫式机缘弧线"。
4. **fish-memory 鱼忆**：回合后整理节奏、选材结果复用缓存、工作集、作者规则小语言。补强记忆维护。
5. **shujuku 龙血玄黄**：大纲节奏控制（连续高压上限）、ID 由运行时分配、缺字段修补轮、记忆索引注入。补强工坊和推演；它的"模型写 SQL 改表"**坚决不学**。

### 1.1 采纳 / 改造 / 拒绝总表

| # | 来源 | 内容 | 结论 | 落在哪 |
|---|---|---|---|---|
| 1 | 手写 ①–⑤ | 神话 → 编年 → 上下界与天魔起源 → 地图划区 → 填色工坊 | **采纳**：作为 Batch 0 的五步向导 + `/workshop` 主界面 | BP-01.3 |
| 2 | 手写 ⑤ | "填色游戏"式工坊 | **采纳并强化**：舆图上每个区块就是一格待填的色块，配额矩阵直接画在地图上 | BP-01.3 |
| 3 | 手写 Q1 | 是否全知 / 信息差 | **采纳**：三层真相（天道真相 / 江湖传闻 / 个体认知）+ 装配机第 8 道"认知闸" | BP-02.5 |
| 4 | 手写 Q2 | 天道 → 域 → 宗门按大小分 → 活跃才激活 | **采纳**：活跃度 LOD 调度 + 冷实体"惰性补算" | BP-02.5 |
| 5 | 手写 Q3 | 主会话按数据库形式 | **已经是了**：消息树 + 事件账本 + 物化状态，不需要改 | — |
| 6 | 手写 Q3 | agent 代世界书推进 | **改造**：Agent 只负责"写路径的维护"，并且必须经账本写入口；"读路径"仍用确定性引擎 | BP-02 / 02.5 |
| 7 | 手写 Q4 | 内置线路 vs 自由度 | **采纳**：机缘弧线（盲盒式迹象 + 不过期 + 玩家忽略即休眠） | BP-02.5 / BP-03 |
| 8 | LittleWhiteBox | L1–L5 分层更新强度、Stage 揭示真相层、陌路人→联络人 | **采纳** | BP-02.5 / BP-03 |
| 9 | LittleWhiteBox | "推演会覆盖当前世界数据" | **拒绝**：我们是事件溯源，推演只追加 | — |
| 10 | yuzi-phone | 面板 / 小剧场注册契约（冻结对象 + 作用域样式 + 契约检查） | **采纳** | BP-03 |
| 11 | yuzi-phone | 纪要"与今天的关系"由前端派生、AI 不填 | **采纳**：改由后端渲染层统一派生"相对修仙时间" | 现在就做 |
| 12 | yuzi-phone | 小日历（7 天窗口、每天一件公共事件、只写公共不写私人） | **改造**：变成"季内黄历" | BP-02.5 / BP-03 |
| 13 | yuzi-phone | 表格事实源：Markdown + JSON 代码块 → 生成物 + 新鲜度检查 | **采纳**：用于工坊品类脚手架和金标样本 | BP-01.3 |
| 14 | yuzi-phone / shujuku | AI 直接输出 SQL 或 insertRow 改表 | **拒绝**：违背三权分立 | — |
| 15 | story-oracle | 弧线 / 序列 / 落拍感应（证据句必须在正文里找得到）/ 不自动推进 | **采纳**：改成带外检测，不让主笔在正文里藏一行汇报 | BP-02.5 |
| 16 | story-oracle | 下一拍建议（4–7 条可点选台词） | **采纳为可选功能**："灵感签"，默认关闭，绝不自动发送 | BP-03 |
| 17 | story-oracle | 小剧场 IF 平行线 | **改造**：只在试剑沙盒档开"镜花水月"，永不写正式档 | Growth |
| 18 | fish-memory | 每 N 次回复整理一次、暂缓最新 1 条、按用户 + 回复成对分批 | **采纳**：用于记忆提炼的节流 | BP-02 收尾 |
| 19 | fish-memory | 每轮发送前让 LLM 选材 | **拒绝作为默认**：多一次调用、不确定、破坏缓存；只保留为可选的"AI 精选"第 7 路 | 可选 |
| 20 | fish-memory | 选材结果"先暂存、宿主接受后才提交"的缓存 | **采纳**：任何可选 LLM 通道都照这个模式缓存 | 可选 |
| 21 | shujuku | 大纲节奏：上一阶段形态 + 连续高压轮上限 | **采纳**：给机缘弧线和季度推演定节奏 | BP-02.5 |
| 22 | shujuku | 模型不输出 id，结构标识全部由运行时生成 | **采纳** | BP-01.3 / 02.5 |
| 23 | shujuku | 纪要导出时额外生成"索引条目"（编码 + 时间关系 + 概览） | **采纳**：记忆索引行 | 现在就做 |
| 24 | 全部 | 宿主扩展外壳（悬浮窗、iframe、Slash 命令、TavernHelper / MVU 桥） | **拒绝** | — |

---

## 2. 手写上半页评估：V0.1 混沌 / 演化与"填色游戏式 Workshop"

### 2.1 这套顺序对不对？

**对，而且比我们原来的"第 0 批总纲"更好。** 原计划里第 0 批是一锅端地写"五域总纲 + 境界 + 哲学 + 天庭地府 + 天魔规律"。手写笔记把它拆成了有先后依赖的五步：

```mermaid
flowchart LR
  A["① 世界起源 神话（含部分法宝与秘境）"] --> B["② 境界 编年史"]
  B --> C["③ 下界与上界 → 域外天魔起源"]
  A -- both --> D["④ 设计地图 大划地点"]
  C --> D
  D --> E["⑤ 填色工坊：多样例图 + SQL 入库"]
  E --> F["UI 白盒：工坊界面即建世界界面"]
```

| 步 | 产出什么 | 落到哪些品类 / 表 | 我的补充意见 |
|---|---|---|---|
| ① 神话 | 天地开辟、执念之源、正魔同根的上古事件；**上古遗留的法宝和秘境**（笔记里特意标了） | `law_cosmology`、`rumor_lore`、`treasure_artifact`（上古神器）、`secret_realm`（上古遗迹）+ 新表 `world_eras` | 神话必须服从已锁定的哲学：执念为源、正魔一体。工坊在这一步强制挂载哲学宪章，生成后先过"违宪检查"再往下走 |
| ② 编年 | 从上古到"当下"的纪元划分、各境界的开创者和典故 | `realm_tribulation`、`world_eras` | **境界阶梯本身已经写死在代码里**（`REALM_LADDER`），编年只给它补典故和风味，不能改阶梯 |
| ③ 上下界与天魔起源 | 中天天庭和地府的来历、凡仙两界的分隔、域外天魔从哪来、为什么周期性入侵 | `celestial_court`、`underworld_reincarnation`、`event_tianmo`（起源和阶段链） | 天魔起源要写成"多阶段状态机"的第 0 阶段，给季度推演的天魔掷骰提供阶段表 |
| ④ 地图划区 | 五域 → 州 / 大区 → 地点三级骨架、路线、气候带、危险度、推荐境界带 | 新表 `map_nodes`、`map_edges`；`location_city` 只写骨架 | 笔记里"① 与 ④ both"非常关键：**神话事件要落在地图上**（某上古战场就是今天的某秘境）。实现上就是 `world_eras` 里的事件可以引用 `map_node_id` |
| ⑤ 填色 | 在地图格子上按"品类 × 阵营"配额批量填词条 | 全部 24 品类 + 新表 `fill_quotas` | 见 §2.2 |

### 2.2 "填色游戏"为什么是好设计

它一次解决了三个老问题：

1. **"我不懂修仙世界怎么写"**：创作者不需要面对 24 个品类的空白表单，只需要在地图上点一块"空白的东苍南境"，看到"宗门 0/3、坊市 1/4、灵草 0/6、秘境 0/1"，挑一张风味卡（"清雅剑修""药香山野""湿瘴蛊林"），点"上色"。
2. **"4:1:2 配额和地域风格怎么保证"**：配额矩阵不再是一张抽象表格，而是**画在地图上**的进度。东苍正派宗门已满、魔道还空着，一眼就看得到。
3. **"世界有没有铺匀"**：地图按填充度着色（空白 → 骨架 → 已填 → 正典），哪里稀薄一目了然。这张图同时就是 BP-03 水墨舆图的数据源，**一份事实，两处使用**。

**交互草图（工坊主界面）**：
- 左：舆图画布（五域 → 州 → 地点，可缩放；格子颜色 = 填充度）；
- 中：选中格子的"色块清单"（按品类分组的配额槽 + 已有词条卡片）；
- 右：风味卡 + "上色"按钮（触发 `workshop_writer`）+ 审稿队列；
- 顶部切换："舆图填色"视图 / "品类矩阵"视图（同一份配额数据的两种看法）。

### 2.3 需要补的轻量表和字段（`world_master.db` 迁移 `world-v2`）

```sql
-- 神话纪年 / 编年史：纪元与大事件
CREATE TABLE world_eras (
  id          TEXT PRIMARY KEY,                    -- 'era.hundun' / 'era.shanggu' / 'era.tianyan'
  ord         INTEGER NOT NULL UNIQUE,
  kind        TEXT NOT NULL CHECK (kind IN ('myth','history','current')),
  name        TEXT NOT NULL,
  start_year  INTEGER,                             -- 相对"当下元年"的年份，上古可为负；神话纪元可为空
  end_year    INTEGER,
  summary     TEXT NOT NULL CHECK (length(summary) <= 300),
  entry_id    TEXT REFERENCES lore_entries(id)     -- 详述放在 law_cosmology / rumor_lore 词条里
) STRICT;

CREATE TABLE era_events (
  id          TEXT PRIMARY KEY,
  era_id      TEXT NOT NULL REFERENCES world_eras(id),
  year        INTEGER,                             -- 神话事件可为空
  title       TEXT NOT NULL,
  map_node_id TEXT REFERENCES map_nodes(id),       -- 手写的 ①④ both：事件落在地图上
  entry_id    TEXT REFERENCES lore_entries(id),
  ord         INTEGER NOT NULL
) STRICT;

-- 舆图：五域 → 州/大区 → 地点 → 场景
CREATE TABLE map_nodes (
  id          TEXT PRIMARY KEY,                    -- 'map.dongcang.yunmeng'
  parent_id   TEXT REFERENCES map_nodes(id),
  level       TEXT NOT NULL CHECK (level IN ('domain','zone','site','scene')),
  region      TEXT NOT NULL CHECK (region IN ('dongcang','xihuang','nanman','beihai','zhongtian')),
  name        TEXT NOT NULL,
  lore_id     TEXT REFERENCES lore_entries(id),    -- 填色前为空；填色后指向 location_city / sect_force / secret_realm
  x REAL NOT NULL CHECK (x BETWEEN 0 AND 1),       -- 在父节点画框内的归一化坐标
  y REAL NOT NULL CHECK (y BETWEEN 0 AND 1),
  shape       TEXT,                                -- 区块的粗略多边形（SVG path，归一化坐标），地点可空
  climate     TEXT,                                -- 湿瘴 / 冰渊 / 荒漠 / 云海…
  danger      INTEGER NOT NULL DEFAULT 1 CHECK (danger BETWEEN 1 AND 5),
  realm_band  TEXT,                                -- 推荐境界带，如 'lianqi-zhuji'
  fill_state  TEXT NOT NULL DEFAULT 'blank' CHECK (fill_state IN ('blank','skeleton','filled','canon'))
) STRICT;
CREATE INDEX idx_map_parent ON map_nodes(parent_id);

CREATE TABLE map_edges (                           -- 路线：官道 / 水路 / 海路 / 古传送阵
  a TEXT NOT NULL REFERENCES map_nodes(id),
  b TEXT NOT NULL REFERENCES map_nodes(id),
  kind        TEXT NOT NULL CHECK (kind IN ('road','river','sea','teleport','secret_path')),
  travel_days INTEGER NOT NULL CHECK (travel_days >= 0),
  PRIMARY KEY (a, b, kind), CHECK (a < b)
) STRICT;

-- 填色配额：地图格子 × 品类 × 阵营
CREATE TABLE fill_quotas (
  map_node_id TEXT NOT NULL REFERENCES map_nodes(id),
  category    TEXT NOT NULL REFERENCES lore_categories(code),
  alignment   TEXT NOT NULL DEFAULT 'none',
  target      INTEGER NOT NULL CHECK (target >= 0),
  flavor_tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(flavor_tags)),   -- 风味卡
  PRIMARY KEY (map_node_id, category, alignment)
) STRICT;
-- 已填数量不存，查询时实时统计 lore_entries.map_node_id，避免双账本

ALTER TABLE lore_entries ADD COLUMN map_node_id TEXT REFERENCES map_nodes(id);
ALTER TABLE lore_entries ADD COLUMN origin_era_id TEXT REFERENCES world_eras(id);
ALTER TABLE canon_facts  ADD COLUMN valid_from_year INTEGER;   -- 编年一致性：某宗门建于何年、某人卒于何年
ALTER TABLE canon_facts  ADD COLUMN valid_to_year   INTEGER;
```

**与现有代码的咬合点**：
- 召回引擎新增一条"地理硬绑定"：玩家所在 `map_node` 及其父节点挂的词条进入 Tier 0；相邻节点（`map_edges` 一跳）的词条以名片粒度进入 Tier 2。只是在 `bound` 通道上多一种来源，不需要新通道。
- `canon_facts` 加上年份以后，事实账本就能查"时间穿帮"（例如某宗门创立前其开山祖师已经飞升）。
- 存档里的 `world_overlay` 天然可以覆盖地图状态（某秘境坍塌、某路线被天魔截断），覆盖对象就是 `map_nodes.lore_id` 指向的词条，不需要新表。

**工作量**：迁移 + 读仓储 + 绑定通道改动约 6–8 小时；地图画布和填色界面计入工坊（§8）。

---

## 3. 手写下半页：核心架构四问

### 3.1 Q1：大世界如何同步推进？是否全知？信息差怎么建？

**结论**：只有**天道（裁判 + 季度推演）是全知的**；主笔、NPC、玩家都**不是**。信息差用"三层真相"来建，扩散时间由代码根据地图距离计算，扩散内容由 AI 写。

| 层 | 是什么 | 谁能看 | 存在哪 |
|---|---|---|---|
| **天道真相层** | 母库正典 + 覆盖层 + 季度推演的完整输出 | `tiandao_judge`、`season_director` | 现有 `lore_entries`、`world_overlay`、`sim_steps` |
| **江湖传闻层** | 某件事"传到哪里了、传成什么样了" | 按地域可见：本域当季可知，远域按地图跳数延迟 | 新表 `rumors` |
| **个体认知层** | 某个人（玩家或 NPC）知道什么、怎么知道的 | 该个体自己的视图 | 新表 `knowledge` |

```sql
-- save_<id>.db 新增
CREATE TABLE rumors (
  id            TEXT PRIMARY KEY,
  truth_ref     TEXT NOT NULL,              -- 指向真相：chronicle 行 / sim 输出事件 id / lore id
  origin_node   TEXT NOT NULL,              -- 发生地（map_node）
  born_season   INTEGER NOT NULL,
  fidelity      TEXT NOT NULL CHECK (fidelity IN ('true','partial','distorted','false')),
  text          TEXT NOT NULL,              -- 传成了什么样（AI 写）
  reach_json    TEXT NOT NULL CHECK (json_valid(reach_json))   -- {region: visible_from_season}（代码算）
) STRICT;

CREATE TABLE knowledge (
  holder        TEXT NOT NULL,              -- 'player' / NPC id
  subject       TEXT NOT NULL,              -- lore id / rumor id / 事实 key
  level         TEXT NOT NULL CHECK (level IN ('heard','knows','witnessed')),
  source        TEXT NOT NULL,              -- 'jade:<id>' / 'rumor:<id>' / 'scene:<node>' / 'realm'
  since_season  INTEGER NOT NULL,
  node_id       TEXT,                       -- 剧情中当场得知的：绑定节点，随分支生效
  PRIMARY KEY (holder, subject)
) STRICT;
```

**扩散规则（代码，确定性）**：发生地所在域当季可见；沿 `map_edges` 每跨一个域延迟 1 季，最多 2 季；中天事件只有境界够的人才可见（复用 `realm_visibility`）。`fidelity` 由代码按"跳数越多越可能走样"的种子化概率决定，AI 只负责把走样后的版本写成茶肆口吻。

**跟现有表的咬合**：

| 现有 | 改造 |
|---|---|
| `realm_visibility` | 保留，仍然是"静态常识"的门槛（多高境界才知道天庭设了哪些司） |
| `secret_gate` | 保留，仍然是"关系够深才知道这个人的软肋" |
| **新增第 8 道"认知闸"** | 对**事件类**内容（`chronicle`、`rumors`、覆盖层变化）按 `knowledge` + 传闻可见性过滤；`ContextRequest` 加一个 `viewer` 字段：`'tiandao' | 'player' | <npcId>` |
| `chronicle`（天机录） | 拆成两种视图：**真相卷**（只给天道）和**见闻卷**（玩家看到的天机录 = 本域真相 + 远域传闻） |
| `jade_messages`（传音玉简） | 变成**信息扩散的正式渠道**：远方道友的传音会捎来他所在域的新鲜事，玩家因此提前一季知道远域消息，写入 `knowledge(source='jade:…')`。这让传音不只是"问候"，而是有用的 |
| `npc_companion` Profile | `viewer = npcId`：NPC 只知道自己见过、听过的事，不会知道玩家在别处干了什么，除非有人告诉他 |

**为什么主笔不能全知**：主笔一旦看到真相卷，就会在叙事里"顺嘴"透露。现在 `tiandao_judge` 的 `secretAccess: 'judge'` 已经开了全知通道，只需要把 `narrator` 的事件类内容也接到 `viewer='player'` 上。裁判如果决定"该埋伏笔了"，会通过接梗指引给主笔一句**经过裁剪的**暗示，而不是把真相整段交出去。

### 3.2 Q2：层级并发与活跃度激活（BP-02.5 的 LOD 调度）

手写笔记的三句话——"多路并发 + 上方管理（群像）""天道（最上）+ 域级 + 宗门按大小分 + 判断是否活跃激活""每季一次总推，对话时按需激活"——合起来就是一套标准的**分级细节（LOD）调度**。LittleWhiteBox 的世界推演"L1/L2 大幅更新、L3/L4 适度调整、L5 保持不变"是同一个思路的简化版，可以作为佐证。

**四层结构**：

```mermaid
flowchart TD
  T["L0 天道：全局局势 + 代码掷骰（天魔、奇遇频率）· 1 次调用"] --> D
  D["L1 域级：东苍 / 西荒 / 南蛮 / 北海 / 中天 · 5 路并行"] --> S
  S["L2 势力：大宗各 1 次；中小宗按域打包；散修凡俗走规则不调模型"] --> P
  P["L3 人物：热（活跃圈 5–8 人）完整推演；温（核心未活跃）一句话打包；冷 不调用"] --> C
  C["总裁判合议：对照事实账本消冲突、结算玩家修为与问心劫"] --> H
  H["史官：真相卷 + 见闻卷 + 传闻扩散 + 下季传音日程 + 季内黄历"]
```

**活跃度评分**（每季开始时由代码计算，不调模型）：

```text
A(e) = 0.35·关系强度(与玩家)  + 0.20·近期互动(按季衰减, 半衰期 2 季)
     + 0.15·地理接近(同 map_node=1, 同域=0.6, 相邻域=0.3)
     + 0.15·卷入活跃事件或机缘弧线 + 0.10·势力规模 + 0.05·驾驶员置顶
热：A ≥ 0.6 或在活跃圈（上限 8 人 / 6 个势力）
温：0.3 ≤ A < 0.6（打包推进，每批 8–12 个，只产出一句近况 + 可选 1 条事实）
冷：A < 0.3（本季不推，记录"沉睡起点季"）
```

**"对话时按需激活" = 惰性补算**：玩家遇到一个冷 NPC，或者走进一个冷了很久的地方时，后台立刻跑一次小型补算（快模型、小上下文）："从第 X 季到现在，他大概过得怎样"。输入是该域这几季的真相卷摘要、该势力的季度输出和该 NPC 的卡片；输出是 1–3 条事实 + 一段近况。补算结果按"实体 + 补到第几季"写进**不随分支回滚**的表（防止玩家切分支刷出不同的过往），并在叙事开始前完成（目标 ≤ 2 秒；超时就先用"久别未见，近况不明"的保守版本，补算完成后再生效）。

```sql
CREATE TABLE entity_catchup (                 -- 只追加
  entity_id     TEXT NOT NULL,
  through_season INTEGER NOT NULL,
  facts_json    TEXT NOT NULL CHECK (json_valid(facts_json)),
  summary       TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (entity_id, through_season)
) STRICT;
CREATE TABLE activity_scores (entity_id TEXT NOT NULL, season_index INTEGER NOT NULL, score REAL NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('hot','warm','cold')), PRIMARY KEY (entity_id, season_index)) STRICT;
```

**控制并发与连贯性**：

| 关注点 | 做法 |
|---|---|
| 调用量 | 每季约 15–20 次：L0 ×1、L1 ×5、L2 ×6–10、L3 ×1–3、总裁判 ×1、史官 ×1；冷实体 0 次 |
| 延迟 | 层内并行，层间串行；L0–L2 中跟玩家无关的远域可以在玩家聊天的空闲时预跑（规划书已有）；p50 目标 ≤ 90 秒 |
| 连贯 | **上层给下层发"季度纲要"**作为硬约束（比如天道定了"北海本季天魔裂隙扩大"，北海各宗的推演都必须在这个前提下展开）；下层的冲突上报给总裁判，按事实账本裁决 |
| 节奏 | 借鉴 shujuku 的节奏控制：记录"上一季形态（平静 / 酝酿 / 高潮 / 余波）"和"连续高压季数"，连续 2 季高压后，天道必须给出平静季。这对"慢热温馨"的基调非常重要 |
| 随机 | 天魔、奇遇的**发生频率**仍由代码按种子掷骰决定（规划书已定），AI 只写内容 |

**对现有代码的具体改动**：`engine/season/index.ts` 目前是 `for (const step of steps)` **顺序执行**每个步骤。需要给 `SeasonStep` 加 `layer` 或 `dependsOn`，同层用 `Promise.all` 并行；每个步骤已经有独立的 checkpoint（`readStep / beginStep / finishStep`），并行化很顺。`SeasonProposalSchema` 单步最多 32 条增量，打包推进时够用。估计 4–6 小时。

**"上方管理（群像）"怎么落地**：它就是 L0 天道加上总裁判这对组合——一个负责定纲、一个负责收口——不需要再造第三个"总管 Agent"。

### 3.3 Q3："主会话按数据库形式" + "agent 代世界书推进"，与 S1–S6 确定性引擎的关系

**先说结论**：
- "**主会话按数据库形式**"：**我们已经是了**。消息树（`nodes`）、事件账本（`state_deltas`）、物化状态（`entities`、`relationships`）、季度封存——主会话本来就不是一串聊天记录，而是一个数据库。
- "**agent 代世界书推进**"：思路对，但必须分清**读**和**写**。

| 路径 | 交给谁 | 理由 |
|---|---|---|
| **读**：这一轮该给模型看哪些设定 | **确定性 6 路引擎**（现状） | 1 万条 p95 4.7 ms；同输入同哈希；前缀缓存稳定；swipe 可复现；零额外调用。鱼忆式"每轮先让 LLM 选材"要多等一次调用（它自己默认给选材留 5 分钟超时），每次结果还不一样，缓存也会被打碎 |
| **写**：世界书（动态部分）随剧情更新 | **Agent 维护**，但只能通过 `ledger-writer` 写入，受 `DELTA_POLICY` 约束 | 这正是"agent 代世界书推进"的合理形态。我们已经有回合后抽取器、季度推演、`world_overlay`、`dynamic_lore`，只是还没把"维护"做成定期作业 |

**可以从鱼忆 / 龙血吸收的增强**（全部不破坏三权分立）：

| 增强 | 来源依据 | 落地方式 | 何时做 |
|---|---|---|---|
| **相对时间字段** | yuzi 纪要表：`today_relation` 由前端派生，AI 不填，目的是"减少 AI 把所有过去都当成昨天" | 后端渲染层统一把 `season_index` 差值转成"上季 / 去年冬 / 三年前 / 前世"，附在记忆摘要、天机录、羁绊、情节记忆前面。纯代码，零调用 | **现在**（2–3 小时） |
| **记忆索引行** | shujuku 纪要导出：完整条目按关键词触发 + 额外一条"索引条目"（编码 + 时间关系 + 概览）常驻 | 季度摘要编号（例如"天衍三年秋·#12"），Z3a 常驻一行精简索引；完整摘要作为存档内的动态条目，由同一台 AC 自动机在编号或关键词命中时召回 | **现在**（约 3 小时） |
| **动态副本 = 覆盖层 + 动态词条** | 鱼忆：为原世界书建"随存档更新的动态副本"，原书不改 | 我们的 `world_overlay` + `dynamic_lore` 已经是同一个设计。补一个 `current_state` 覆盖字段：由季度推演维护"这个人 / 这个地方现在的状况"，正典原文保持不动 | BP-02.5 |
| **回合后整理节奏** | 鱼忆 `maintenance-policy.js`：每 N 次 AI 回复整理一次（默认 3），暂缓最新 1 条及其对应的玩家发言；按"玩家 + 回复"成对分批 | 记忆提炼（场景摘要、情节记忆、事实）从"每回合"改为"每 3 回合一批"，省约 2/3 的后台调用；暂缓最新一条，正好和现有"选定 swipe 后 60 秒才提交"的逻辑配合 | BP-02 收尾（2–3 小时） |
| **工作集** | 鱼忆 `focus.js`：最近 3 次维护写过的条目保持在焦点里，场景延续时名字不重复也不掉 | 召回加一个小加分项：最近 2 季被覆盖层或推演更新过的条目在 Tier 2 加 0.05（性质和现有 sticky 一样） | BP-02.5 |
| **可选"AI 精选"第 7 路** | 鱼忆前置选材 + `selection-reuse.js`（复用键 = 会话 + 路径身份 + 最近消息 + 材料；"先暂存，宿主接受后才提交"，迟到或取消的结果不会污染缓存） | 默认关。只在候选溢出（Tier 1 超过槽 C 容量的 2 倍）时，用快模型从前 40 个候选里精选；与意图分诊并行，800 ms 内不返回就跳过；结果按复用键缓存，暂存→提交，swipe 时直接复用 | 可选，Growth |
| **作者规则小语言** | 鱼忆 `[DWM Rules]`：`when … => lock / maxChars / always / trigger / gate`，没有 unlock，约束只增不减 | 工坊里每个品类可以挂规则（例如"所有 S 级道侣卡 lock""rumor_lore maxChars 200"），编译成我们已有的字段（`canon_facts.locked`、`activation`、长度检查）。不在运行期解释执行 | BP-01.3 |
| **缺字段修补轮** | shujuku `outline-planner.ts`：缺失标记先发起"修补轮"补齐，不整份重来；修补用尽后由运行时按规则补默认值 | 工坊生成和季度推演的结构化输出，Zod 报"缺字段"时只让模型补缺的部分，省 Token | BP-01.3 |
| **ID 由运行时分配** | shujuku 注释："模型不再输出 id，结构标识全部由运行时生成" | 工坊草稿、推演事件、传闻的 id 全由代码分配，模型只写内容。杜绝撞号、跳号、编造引用 | BP-01.3 / 02.5 |

**明确不学的**：shujuku 和 yuzi 都让模型在回复里输出 `insertRow / updateRow / deleteRow` 或 SQL 语句去改表（yuzi 纪要表的提示词里直接给了 `INSERT INTO chronicle …` 示例）。这就是规划书里砍掉的"MVU 带内写"换了个壳。我们的类型化 `DeltaOp` + 来源权限表比它安全得多，不退回去。

### 3.4 Q4：内置线路 vs 自由度——非强迫式"机缘弧线"

**原则**：有牵引，不按头。世界里永远"有事可做"，但没有一件是"必须做"的；没有限时，不会错过（跟离线温柔暂停的原则一致）。

**设计：机缘弧线（Fate Threads）**

| 要素 | 设计 | 借鉴 |
|---|---|---|
| **来源** | ① 建角时由玩家的**执念**和**前世碎片**生成 1 条"执念弧"（软主线）；② 工坊预制的弧线模板（挂在地图格子和品类上）；③ 季度推演可以播下新弧线；④ 核心道侣的"心结弧"（帮 TA 解开心结） | LittleWhiteBox 故事模式的"核心真相 + 洋葱式秘密 + 时间线" |
| **结构** | 拍列表：每拍有目标、起始迹象、契合点、可选分支；无截止期 | story-oracle 序列："每一拍都有自己的目标、起始迹象和契合点" |
| **注入** | 只在 Z5 尾置指令里给一句低强度的"此地此时可以自然出现的机缘迹象"，由主笔决定要不要织进去；**不允许强行推进** | story-oracle"悄悄引导"，但我们在 Inspector 里完全透明 |
| **落拍检测** | 由**回合后抽取器**带外报告 `arc_signal {beat, evidence}`，代码校验证据句**确实出现在**本轮正文里，再交裁判确认推进 | story-oracle 落拍感应："引用的那句原文真的能在回复里找到"才提示，绝不自动推进。我们不让主笔在正文里藏一行汇报 |
| **玩家忽略** | 迹象出现 3 次都被玩家忽略 → 弧线休眠（冷却 4–8 季），之后可能换一种形式重新出现 | — |
| **节奏** | 同时最多 1 条主要弧 + 2 条次要弧在"活跃"；高潮拍受"连续高压上限"约束 | shujuku 的节奏控制 |
| **可见度** | 默认盲盒：侧栏"命运簿"只列出玩家**已经察觉**的弧线，标题含糊（"雨夜那把断剑"），不剧透后续；设置里可以切成透明模式 | story-oracle 弧线有"透明 / 盲盒"两种模式 |

```sql
CREATE TABLE fate_threads (
  id           TEXT PRIMARY KEY,
  template_id  TEXT,                         -- 工坊模板（母库 event_adventure 扩展），个人执念弧可为空
  kind         TEXT NOT NULL CHECK (kind IN ('obsession','companion_heart','world','local')),
  status       TEXT NOT NULL CHECK (status IN ('dormant','seeded','active','resolved','faded')),
  beat_index   INTEGER NOT NULL DEFAULT 0,
  beats_json   TEXT NOT NULL CHECK (json_valid(beats_json)),
  ignored      INTEGER NOT NULL DEFAULT 0,
  cooldown_until_season INTEGER,
  discovered   INTEGER NOT NULL DEFAULT 0 CHECK (discovered IN (0,1)),
  node_id      TEXT                          -- 推进绑定节点；季度落定后封存
) STRICT;
```

**跟三权分立的关系**：弧线推进是一种状态变化，加一个 `DeltaOp: 'thread.advance'`，来源只允许 `judge` 和 `season_sim`。主笔只是"可以写出迹象"，写了也不等于推进。

---

## 4. 五个参考项目逐项评审

### 4.1 `AlbusKen/shujuku`（龙血玄黄·数据库，TS + Vue，234★，1429 个文件）

| 项 | 内容 |
|---|---|
| **核心亮点（依据）** | ① 浏览器内用 `sql.js`（WASM SQLite）存表格数据（`package.json`）；② `table-edit-parser.ts`：解析模型输出的 `<tableEdit>` 块里的 `insertRow / updateRow / deleteRow`，注释写明"SQLite SQL tableEdit must be applied through table update commit model"；③ `outline-planner.ts`：阶段大纲带节奏上下文（"上一阶段形态 + 已连续多少轮高压"）、缺字段修补轮、"**模型不再输出 id，结构标识全部由运行时生成**"；④ `injection-engine.ts`：把大纲表、总结表、重要人物表导出成世界书条目，带位置和 order 分配；⑤ 向量嵌入 + 重排网关；⑥ `AGENTS.md` 的工程纪律："多个独立宿主保存不是跨字段事务，只有实际存在的提交原语才能称为原子提交""损坏数据不得静默伪装为空状态" |
| **可直接吸收** | 节奏控制（→ 机缘弧线、季度推演）；运行时分配 ID；缺字段修补轮；"完整条目 + 常驻索引行"的记忆注入；它的工程纪律和我们的方向一致，可以写进项目规则 |
| **坚决不照搬** | 模型带内写表（`tableEdit` / SQL）；浏览器 WASM 数据库（我们有服务端原生 SQLite）；通过"导出成世界书条目"来接入正文（我们本来就是原生装配，不需要绕世界书这一圈）；宿主生成拦截器 |
| **落地阶段** | BP-01.3（ID 分配、修补轮）· BP-02.5（节奏）· 现在（索引行） |

### 4.2 `shrink1024/fish-memory`（鱼忆，JS，199 个文件）

| 项 | 内容 |
|---|---|
| **核心亮点（依据）** | ① `selection-reuse.js`：选材复用键 = 会话 + 书名 + 已选消息身份路径 + 最近消息 + 材料哈希；结果先 `stage`，宿主接受后才 `commit`，取消或迟到的请求不会覆盖好缓存；只有在中间提交都是"自动维护 / 压缩"、并且重放补丁后记忆一致时才跨轮复用；② `maintenance-policy.js`：节奏（每 N 次回复）与批量（一次读多少）分离；暂缓最新 K 条回复时连同对应的玩家输入一起暂缓；超长回复与其前面的短输入保持在同一批；③ `focus.js`：可写记忆超过 4 万字时只给"可能被碰到"的条目全文，其余给目录；最近 3 次维护写过的条目保持在焦点；关键词最短 2 字；④ `[DWM Rules]` 小语言：`lock / maxChars / always / trigger / gate`，没有 unlock，约束只增不减，语法错误报行列而不是静默忽略；⑤ `prompt-plan.js` 的预览会**明确列出"不确定项"**（"蓝灯 / 必选只表示计划纳入，不保证实际送达"） |
| **可直接吸收** | 维护节奏 + 暂缓 + 成对分批（→ 记忆提炼）；暂存→提交的缓存模式（→ 任何可选 LLM 通道）；工作集加分；作者规则 → 工坊品类规则；Inspector 的"不确定项"栏（例如"向量通道本轮超时被跳过"） |
| **坚决不照搬** | 每轮发送前用 LLM 选材作为默认路径；接口密钥存浏览器；依赖 ST-Prompt-Template 宏 |
| **落地阶段** | BP-02 收尾（节奏）· BP-01.3（规则）· BP-02.5（工作集）· 可选（AI 精选） |

### 4.3 `namelessone88/story-oracle`（故事神谕，45★，只有 4 个文件，主体是一个大 `index.js`）

| 项 | 内容 |
|---|---|
| **核心亮点（依据，README）** | ① 独立侧窗、独立历史，"完全不碰你的主聊天"；② 剧情参谋：单拍方案、**弧线**（透明 / 盲盒）、**序列**（预写拍列表，换拍不调模型）；③ **落拍感应**：模型在回复末尾隐形汇报进度，"它引用的那句原文真的能在回复里找到"才提示，"绝不自动推进"，检测零额外调用；④ **下一拍建议**：4–7 条可点选的台词（3 条"我"、1–3 条在场角色、0–1 条时间推进），点一下填进输入框，不自动发送；⑤ 小剧场：IF 平行线（数值单独算、不影响主线）、论坛 / 朋友圈 / 日记 / 弹幕；⑥ 微谕手机支持"**世界用语**"，古风世界把"手机"换成那个世界的说法；⑦ 每个模式可以选不同连接，出错时"**停下并告诉你，绝不悄悄换回主连接**"；⑧ 角色工坊的"跨卡复读治理"（示例句被照抄、人人一道疤之类） |
| **可直接吸收** | 弧线 / 序列 / 落拍证据校验（→ 机缘弧线）；下一拍建议（→ 可选"灵感签"）；世界用语原则（我们叫"传音玉简""天机录"，不叫手机和新闻）；"降级必须可见"（路由层降级时调试抽屉和界面都要明示）；复读治理经验写进 `workshop_critic` 评分细则 |
| **坚决不照搬** | 把进度汇报藏在主笔正文里（我们走带外抽取器）；单文件巨型脚本的架构；平行线可以"存成新聊天接着玩"（在正式档里会破坏时间锁，只能放在沙盒档） |
| **落地阶段** | BP-02.5（弧线）· BP-03（灵感签、降级提示）· BP-01.3（复读治理）· Growth（镜花水月平行线） |

### 4.4 `RT15548/LittleWhiteBox`（小白 X，JS，324★，3631 个文件）

| 项 | 内容 |
|---|---|
| **核心亮点（依据，docs/user）** | ① `story-outline`（小白板）故事模式：先构思"核心真相、层层揭开的秘密、时间线"，再生成世界和地图；`Stage 0–10` 决定真相揭开到第几层，并"注明不可告知玩家"；偏离分数；**世界推演按层级给更新强度：L1/L2 大幅更新、L3/L4 适度调整、L5 保持不变**；陌路人 → "重要 / 背景板"建档 → 联络人；带意图前往地点；邀请 NPC 赴约；② `xiaobai-os`：地图三级（世界图 / 地区图 / 场景图）；"世界"应用 = **镜头之外的新闻**；Dice：D20 行动检定 + 随机遭遇（轻 5% / 中 3% / 重 1%，触发后两次发言内不再触发）；**钱包不随编辑、重新生成、删楼撤销**；③ `ena-planner`：正文前由另一个模型先规划，玩家可改可重来，满意了再发送；重新生成和续写时跳过；④ `story-summary`：事件 / 人物 / 世界三分；最近几楼暂不总结；总结助手的维护记录带"修改前 / 修改后 / 查看原文"；可回退上一次总结 |
| **可直接吸收** | 分层更新强度（→ LOD）；真相分层 + Stage（→ 三层真相，揭示条件换成境界、关系、机缘弧线进度）；陌路人晋升（→ 我们的 `dynamic_lore.promoted`，补一个"重要 / 背景板"两档建档界面）；三级地图（→ `map_nodes.level`）；镜头之外的新闻（→ 见闻卷天机录）；遭遇概率 + 冷却（→ `dice.ts` 的奇遇表）；钱包不回滚（印证了我们账本状态不随分支回滚的设计）；维护记录带前后对比（→ 记忆审计界面） |
| **坚决不照搬** | 推演"覆盖当前世界数据"（我们只追加、可追溯）；倒计时用随机数决定（我们按季度固定节律）；银行、小游戏、奇物商店等扩张（不符合慢热修仙的基调，也会拖垮范围）；ena 式"每轮先规划再写"作为默认（多一次调用；最多只在问心劫、季末大场景这类少数时刻可选） |
| **落地阶段** | BP-02.5（LOD、真相层、新闻）· BP-03（晋升界面、三级地图、记忆审计）· BP-05（真相层随飞升揭开） |

### 4.5 `yuzi52/st-yuzi-phone`（玉子手机，JS，1012 个文件）——重点回应"参考小手机代码？O55"

**直接回答**：**参考它的契约和数据模型，不参考它的代码。** 它的代码是为 SillyTavern 宿主写的（悬浮手机容器、TavernHelper / MVU 桥、Slash 命令、往主世界书里写蓝灯条目、跟酒馆主题抢 CSS），这些我们一样都用不上。它真正值钱的是下面四套"契约"。

| 项 | 内容 |
|---|---|
| **核心亮点（依据）** | ① **Theater scene 注册契约**（`theater-scene-extension-spec.md`）：每个场景是一个冻结对象 `{id, appKey, tables, primaryTableRole, fieldSchema, buildViewModel, renderContent, bindInteractions, editableTables}`；核心层**禁止出现** `sceneId === 'square'` 这类分支；样式按场景作用域隔离；删除用带类型的键 `role:rowIndex:identity`；用户内容必须转义；有契约检查脚本；② **纪要表**：轮次日志，编号 AM0001 递增，`time_span`，**`today_relation` 由前端派生、AI 不填**，概览 40–60 字，纪要 300–500 字，中立客观、不修辞、不升华、开放式结尾，"重要对话"最多 5 句；导出时附带一条"纪要索引"；③ **小日历表**：以世界内的"今天"为锚的 7 天窗口；星期由前端派生；**每天必须有一件具体、有名字的公共事件**，"禁止'照常上课''秩序正常'"，7 天内主题不能扎堆，"只写公共日程，不写主角和 NPC 的私人行程"；推进一天时滑动窗口，不整表重建；④ **表格事实源格式**：Markdown + frontmatter + JSON 代码块（明确拒绝 Markdown 表格："能稳定合成比看起来漂亮更重要"）→ 生成 JSON，CI 做新鲜度深比较；⑤ QQ 是独立会话、联系人、消息存储；密钥不以明文存进普通预设；行级写入取代整表覆盖；⑥ 正文对白气泡 `「姓名|对白」`，可带语速 / 表现力参数，只美化显示、不改存档原文 |

**逐项映射到我们的模块**：

| 玉子手机 | → 《五域万世纪》 | 怎么借 |
|---|---|---|
| QQ 独立会话 / 联系人 | **传音玉简** | 联系人 = 关系表里达到"相识"以上的道友；会话 = `jade_messages.thread_id`（已有）；以后的"媒体消息"换成世界用语：符图、留影石、灵音。传音的上下文已经是独立 Profile（`npc_companion`，单 NPC 视图），这点我们比它更干净 |
| Theater scene 注册表 | **侧栏卷册 + 天机录渲染契约** | BP-03 所有侧栏（道果卷轴、舆图、传音玉简、天机录、命运簿、季内黄历）都按同一个注册契约接入：`{id, title, dataEndpoint, buildViewModel, render, interactions, styleScope}`；核心外壳不出现任何"某个面板专属"的分支。天机录的条目分"场景类型"（茶肆传闻 / 宗门告示 / 坊市榜单 / 仙盟邸报），每种类型有字段 Schema 和渲染器，由史官按类型输出结构化数据 |
| 纪要"与今天的关系" | **相对修仙时间** | 后端渲染层派生（§3.3），前端直接显示；AI 永远不写"三年前"这种相对时间，只写绝对的 `season_index` |
| 小日历 7 天窗口 | **季内黄历** | 我们是"现实 1 天 = 修仙 1 季"，季内微观日期由时辰推进。黄历展示本季剩余日子里的节气、节庆（`calendar_custom`）、公共事件（史官在季度推演时生成）和天气。**照搬它的内容规则**：每个节点一件有名字的公共事件、主题不扎堆、只写公共不写私人 |
| 表格事实源格式 | **工坊品类脚手架 + 金标样本** | `content/scaffolds/<品类>.md`：frontmatter 放品类元数据，`## 字段规则` / `## 生成规则` / `## 禁止` 等固定小节，结构化部分用 JSON 代码块；构建成 `generated/*.json`，`pnpm verify` 做新鲜度检查 |
| `「姓名|对白」` 气泡 | **对白标记** | 我们已经定了 `@npc_id「…」`；BP-03 加可选情绪参数 `@su_wanqing:smile「…」`，用来切换立绘差分 |

| 项 | 内容 |
|---|---|
| **坚决不照搬** | 宿主扩展外壳；让 AI 输出 SQL 行写库；现代社交软件的外观（QQ、直播、转账）——世界用语要改成修仙说法；跟宿主主题抢 `@font-face` 和 CSS 优先级的那套写法 |
| **落地阶段** | BP-03（注册契约、传音界面、黄历、气泡情绪）· BP-01.3（事实源格式）· 现在（相对时间） |

---

## 5. 下一步开工顺序的具体调整建议

### 5.1 调整后的顺序

```mermaid
flowchart LR
  P["P · 小补丁：相对时间 + 记忆索引行 + 推演分层并行 · 约 10–13h"] --> W
  W["W · /workshop 填色地图版：world-v2 迁移、V0.1 五步向导、舆图填色、事实源脚手架、规则、修补轮"] --> G2["G2 First Usable"]
  G2 --> L["L · BP-02.5 分级大世界：LOD、惰性补算、三层真相与认知闸、传闻扩散、机缘弧线、季内黄历"]
  W -.并行.-> F["F · BP-03 首版前端：卷册注册契约、舆图读 map_nodes、传音玉简、天机录场景渲染"]
  L --> G3["G3 First Playable"]
  F --> G3
```

| 阶段 | 内容 | 估计工时（业余） | 说明 |
|---|---|---|---|
| **P 小补丁（现在）** | 相对修仙时间派生（2–3h）；记忆索引行（约 3h）；季度推演支持 `layer / dependsOn` 并行（4–6h）；Inspector 增加"不确定项"栏（约 1h） | **10–13 h** | 都是纯后端、低风险，能马上提升长档记忆的手感；推演并行是 BP-02.5 的前置条件 |
| **W 工坊（填色地图版）** | `world-v2` 迁移（地图 / 纪年 / 配额，6–8h）；V0.1 五步向导（神话 → 编年 → 上下界与天魔 → 舆图 → 填色）；舆图填色画布；品类脚手架事实源；作者规则编译；运行时分配 ID；缺字段修补轮 | 计划书原估 16–18h → **建议 28–34h** | 多出来的是舆图画布和五步向导。理由：它同时产出 BP-03 舆图的数据，并且直接解决"不懂修仙怎么写" |
| **L 分级大世界（BP-02.5）** | 活跃度评分与 LOD；惰性补算；`rumors` / `knowledge` 与认知闸；见闻卷天机录；机缘弧线（命运簿）；季内黄历；节奏控制 | 计划书原估 14–16h → **建议 32–40h** | 这是"大世界真的在活"的核心。机缘弧线可以拆出去：第一版只做执念弧 + 心结弧（约 8h），模板化弧线放进 BP-04 |
| **F 首版前端（BP-03A）** | 卷册注册契约；舆图直接读 `map_nodes`；传音玉简会话界面；天机录按场景类型渲染；陌路人晋升界面 | 基本不变 | 契约先行，以后加面板不用改核心外壳 |

**对总工期的诚实影响**：W 多约 12–16 小时，L 多约 18–24 小时，P 新增 10–13 小时，合计 **+40–53 小时 ≈ 业余 3–4.5 周**。换来的是：世界有起源和地理骨架，远方真的在变化，玩家和 NPC 之间有信息差，故事有牵引但不强迫。如果要压工期，**优先砍"模板化弧线"和"可选 AI 精选"**，不要砍认知闸和 LOD——后两者一旦晚做，季度推演的数据结构就得返工。

### 5.2 需要驾驶员拍板的三个小分歧（附推荐）

| # | 分歧 | 推荐 | 其他选项的代价 |
|---|---|---|---|
| 1 | **舆图怎么画出来** | **AI 起草骨架 + 你在画布上拖动微调 + 可导入一张自备底图**。AI 按五域气候和神话事件给出州和地点的初稿坐标，你只管拖动、改名、连线 | 纯手绘：最贴心意，但对"不懂怎么设计"的创作者门槛高；纯 AI：快，但地理容易失去个性 |
| 2 | **信息差有多强** | **中等**：远域消息每跨一域延迟 1 季、最多 2 季；核心道侣会通过传音主动捎来消息；中天事件按境界解锁 | 强：更真实，但前期可能觉得"世界和我没关系"；弱：几乎全知，失去"道听途说"的江湖味 |
| 3 | **机缘弧线能看到多少** | **默认盲盒**：命运簿只列出已察觉的弧线，标题含糊，不剧透；设置里可以切成透明模式；**永不限时，忽略 3 次就休眠** | 透明：便于规划，但削弱惊喜；完全隐藏：玩家可能察觉不到世界在给提示 |

---

## 附：本次评估中顺带发现的现有代码事实

- `engine/season/index.ts` 的推演步骤目前是**顺序执行**，还没有层内并行（见 §3.2，已列入 P 阶段）。
- 装配机已有 7 道闸门（`context/activate/gates.ts`）：覆盖层的 `alive=false` / `status=destroyed` 判定、境界可见性、里层解锁都已实现；第 8 道"认知闸"可以沿用同一个闸门接口加进去。
- `ChronicleDraftSchema` 目前只有 `scope / title / text`；引入"见闻卷 / 真相卷"和场景类型时，需要加 `visibility` 与 `sceneType` 字段，并同步 `ledger-writer.ts` 里写 `chronicle` 的那一处。
- `world_master.db` 当前只有 8 张表，没有地图和纪年结构。§2.3 的迁移是纯增量，不影响已有 37 条种子词条和 245 项测试。
- 本报告的 4 段 SQL 已在本机 `node:sqlite` 上验证：`world-v2` 叠加在仓库现有的 `world-v1.sql` 上建表通过；`rumors / knowledge`、`entity_catchup / activity_scores`、`fate_threads` 叠加在 `save-v1.sql + save-v2.sql` 上建表通过。
