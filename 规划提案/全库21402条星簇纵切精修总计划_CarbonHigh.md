# 《五域万世纪》全库 21,402 条「星簇纵切交织与精修」总计划（Option 3 · V2 定稿版）

> **文档编号**：`LORE-POLISH-OPTION3-V2-CARBON-HIGH`  
> **文档状态**：`v2-redteam-hardened`（已全量闭合 `@carbon-reviewer` 9 大源码级红队审计项，并配套通过 `795` 星簇 / `20,500` 条全量 Dry-Run 与故障注入验证）  
> **架构主责**：`carbon-architect`（`Gemini 4 Carbon High`）｜**独立红队审计**：`carbon-reviewer`（`Gemini 4 Carbon High`）  
> **主干与合规声明**：严格遵循 [AGENTS.md](../AGENTS.md) **A2 独立应用单账本**与 [内容创作与词条写作规范.md](./内容创作与词条写作规范.md) 权威定规；全流程严禁触碰 `tavern-cards-forge.mjs` / `创作规划.yaml` / `tavern-cards-state.json` / `tavern-card-builder`；确定性工具链与 `795` 份星簇规格书统一存放于 `scratch/polish/`，在正式波次合入前对 `content/lore-packs/` 与 `data/world_master.db` 保持 **100% 零字节改动**；全仓零明文 API Key、零明文密档落盘。

---

## 零、一页执行摘要与 V1 → V2 红队加固总账

### 0.1 为什么要做「Option 3 全库星簇纵切交织精修」？

截至 M4 终盘封箱，《五域万世纪》已完成 **`21,402` 条**词条（`262` 条十二册正典母库 + `21,140` 条 24 批词条包 / `527` 个分片）、**`68,636` 条** 22 标准谓词图谱边、**`34,071` 条** V2.4 跨品类语义桥与 **100% 原生 4,096 维满血向量化**，G1–G8 八道工程门禁全部通过。

然而，对 `data/world_master.db` 与 `content/lore-packs/` 的全量只读扫描揭示了由**按波次与里程碑单向扩产（`W1 → W6`、`M1 → M4`）**造成的三大结构性断层：
1. **上游严重「反向失明」**：在 `67,878` 条词条包间图谱边中，下游词条（`src`）提及上游目标（`dst`）达 **`68.72%`**，但**上游目标（`dst`）反向提及下游词条（`src`）仅 `2.55%`（`1,730 / 67,878`）**；在拥有入边的 `4,265` 条上游基础词条（`B01–B11` 法则/习俗/城坊/秘境/司署/宗门）中，能在正文中具象点名 **`>= 2` 个下游人物/特产/奇遇的比例仅 `4.17%`（`178 / 4,265`）**！玩家走进 `B07` 街坊，街坊正文几乎不认识后来住进来的 `B21` 掌柜、`B20` 核心男女主与 `B22` 奇遇。
2. **80.11% 同地跨品类邻居互不相识**：全库 `2,140` 处具体地点（`1,600 B07 + 540 B08`）内共有 `59,336` 对同驻一地但不同品类的词条对，其中 **`80.11%`（`47,535` 对）在正文中零互相提及**；`2,450` 位 `B21` 常驻人物中仅 **`2.00%`（`49` 人）**与同街同行邻居相连。
3. **1,981 条（`9.37%`）正文零邻居孤岛**：集中在 `B01–B06`（零提及率 **`63.5%–83.6%`**）、`B09–B10`（**`44.6%–60.4%`**）及 `220` 处沉默 `B07` 街坊。

**Option 3 核心解法（已实跑生成并通过 Dry-Run 验真）**：
- 将 **`262` 条正典母库 + `640` 位纯血六组件 `B20` 核心人物（共 `902` 条）设为 100% 字节级只读上下文锚点**；
- 由确定性纵切分簇器 `build_clusters.mjs` 将全部 **`20,500` 条可精修词条（`B01–B19` + `B21–B24`，`503` 个分片）** 100% 无遗漏、0 重叠地切分为 **`795` 个活世界叙事星簇**（实测每簇 **`20–30` 条**、均长 `25.79` 条、`B21 <= 7`、`B22+B23 <= 8`、正文总长 `<= 13,931` 字、每簇至少横跨 **`>= 4` 个品类**）；
- 采用紧凑 **Delta Output Envelope** 由 48–64 并发纯净上下文代理分 6 波精修织网，经与引擎 100% 同源的 `validate_polish_cluster.mjs` 逐簇校验并签发哈希绑定凭证 `.verified.json`，最后由单写者 `merge_polish.mjs` 原子回填分片、增量重算 4,096 维向量并跑通全套 G1–G8 + 58 文件回归测试。

### 0.2 V1 → V2 红队 9 项源码级漏洞闭环台账（`@carbon-reviewer` 审计落实表）

| 编号 | 红队审计发现（对应仓库真实源码位置） | V2 计划与 `scratch/polish/` 代码级闭环方案 |
|---|---|---|
| **#1** | **G6 `secretWindows(8)` 盲区**（`smoke.ts:46-60, 148-155`）：`427` 条可精修词条含 `content_secret`，且 `assembleContext` 会拼入同城/1跳邻居；任意 8 字符窗口重合即报 `G6.secret_visible` | `clusters/*.json` 继续 100% 剥离密档；`build_clusters.mjs` 提取全库 **`964` 条密档（717 包 + 247 正典）全部 8 字符窗口的双重哈希指纹**写入 `g4_compiled_lexicon.json`（零明文落盘！）；`validate_polish_cluster.mjs` 逐字滑窗拦截一切本条密档 8 字重合与新增全局密档 8 字重合。 |
| **#2** | **G8.3 容器节点检查总度数 `degree > 85` + 共享锚点扇入风险**（`validate_vector_rerank_g8.mjs:625`）：因果边同样推高容器总度数，跨簇共享 `B07/B11` 锚点可能叠加越界 | ① 容器节点在 **`baselineDegree >= 40`** 即标 `degreeFrozen: true`（`M1_TOP10_HUBS` 全冻，非容器 `>= 50` 冻）；② **硬性禁止 `new_relations` 指向任何 `B07/B11/canon` 只读锚点**（彻底清零跨簇共享容器扇入）；③ 新边上限收紧至 **`<= 8` 条/簇、`<= 2` 条/词条**，并强制执行 `(srcCat, rel, dstCat)` 方向矩阵；④ `merge_polish.mjs` 写盘前内存预跑全局 `evaluateG8_3` 确认 `0` 错 `0` 警。 |
| **#3** | **跨簇关系边写冲突与 `B20` 分片边冻结**（`merge.ts:58-63`, `g2-refs.ts:18-25`）：`3,608` 条边物理存于 `B20` 分片，且跨簇边若双簇改 `note` 会冲突 | ① 存于 `B20` 分片的 **`3,608` 条边 100% 只读冻结**；② 其余 **`65,028` 条边精确唯一归属单个 `ownerClusterId`**（按 `homeBatch` 端点唯一映射，0 重叠）；③ `new_relations` 宿主分片仅允许落在**同簇 `editableEntries`** 内满足 `g2ReferenceOrder === null` 的分片，0 跨簇写冲突、0 `G2.topology` 报错。 |
| **#4** | **反 G8.2 存量 `(0.84, 0.88]` 贴线对与 `(M1, M2+)` 非豁免对**（`validate_vector_rerank_g8.mjs:514-561`）：92 对贴近 `0.88`，且双胞胎可能在异簇 | `build_clusters.mjs` 内置 Wasm SIMD `f32x4` 内积核扫描全部 `21,402` 条 4,096 维向量，为受影响词条挂载同簇及跨簇 `highRiskCosinePeers`（同类 `>= 0.82`、同槽 `>= 0.74` 及其基线 Bigram 集）；`validate_polish_cluster.mjs` 强制对 `>= 0.845`（同槽 `>= 0.76`）近邻执行 **`deltaBigramOverlap <= 0`（重叠度严禁上升）**。 |
| **#5** | **G4 隐形雷区**：`ascii_abbrev` 扫正文与 `note`（禁裸 ID / `[[ref:]]` / `NPC`）、密档守卫词、`admin_division`（`得省/极省/反省`）、`0` `banned_soft` | 提示词严禁暴露任何密档词表；`validate_polish_cluster.mjs` 对全部公开字段 **及所有 `lore_relations[*].note`** 执行完整 G4 扫描（含 37 旧种子、`得省` 等行政区划正则、英文缩写/裸 ID、双哈希密档词滑窗、`0` `banned_soft`、`0` `——`），仅回显助手自身提交文本中的命中片段供自修。 |
| **#6** | **`B21 parsePersona` 行级陷阱与 `B20` 二阶段/温柔面防漏**（`persona-slicer.ts:26-42, 127-135`） | ① `B21` 强检 5 个 `【...】` 标题独占一行、模块五 `>= 5` 句无编号无尾注零括号纯 `「...」` 对话及纯对话 `body_json.voice`；② `B20` 只读锚点仅投影 `【一·角色基础信息】`（`basics + appearance`），**彻底剥离第二/三阶段调色盘、三面性、`tenderness`、`arc`、`uniquenessTag` 与 `content_secret`**，且拦截任何照抄 `B20 uniquenessTag` 的行为。 |
| **#7** | **`AGENTS.md` 微批子配额、防缩水下限与 Delta 输出信封** | ① `build_clusters.mjs` 硬卡 **`B21 <= 7`/簇**、**`B22+B23 <= 8`/簇**、**基线正文总长 `<= 17,500` 字/簇**（实测最高仅 `13,931` 字）；② 防缩水收紧至 `<1200` 字词条 **`>= 0.95x` 原长**（`>=1200` 字 `>= 0.88x`）+ 真实品类底线；③ 采用 **Delta Output Envelope** 节省约 35% 输出 Token 并物理阻断不可变字段误改，同时允许将超长 `aliases` 修剪至 `<= 38` 字。 |
| **#8** | **大城拆分兄弟簇反向失明 + §7.1 KPI #1/#2 数学防报菜名校准** | ① 为每条词条挂载最多 `8` 个跨簇 1 跳邻居摘要 `crossClusterGraphNeighbors`（优先 `B21/B22`），让拆分后的 `B07/B11/B04` 仍能反向点名兄弟簇居民；② 重构 §7.1 KPI：以**「上游节点反向落地率（`B01–B11` 点名 `>=2` 下游实体：`4.17% → >=85%`）」+「分配织网目标命中率 `>=80%`」+「非报菜名自然边级反向率 `2.55% → >=22%`」**取代易诱发机械点名册的 45% 边分母指标。 |
| **#9** | **断点续跑 `.verified.json` 哈希防篡改绑定** | 凭证文件绑定 `{ clusterId, validatorVersion, clusterSpecSha256, lexiconSha256, outSha256 }`；规格书、词表或校验器任一升版即自动失效重验。 |

---

## 一、全库 21,402 条实盘基线与 `795` 星簇实测总账

### 1.1 全库宏观盘面与 7 大地域桶分簇实跑结果（`cluster_manifest.json` 实测）

- **SQLite 主库基线**：总词条 **`21,402`**（正典 `262` + 词条包 `21,140`）；标准图谱边 **`68,636`**（`B20` 分片冻结边 `3,608` + 星簇可维护 `note` 边 `65,028`）；原生 `4,096` 维满血向量 **`21,402 / 21,402`**；V2.4 语义桥 **`34,071`**；里层密档 **`964`**（正典 `247` + `B20` `290` + 可精修词条 `427`）。
- **`build_clusters.mjs` 实跑产出的 7 大地域桶精确分簇表**（100% 覆盖全部 `20,500` 条可精修词条，`0` 重叠）：

| 执行波次 / 地域桶 | 全包词条 (`21,140`) | `B20` 只读锚 (`640`) | **可精修词条 (`20,500`)** | **实产星簇数 (`795`)** | 簇大小区间 (`[20, 32]`) | 平均条数/簇 | 簇内最高 `B21` (`<=7`) | 簇内最高 `B22+B23` (`<=8`) | 簇内最高基线字数 (`<=17,500`) |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|
| **Wave 1 · `dongcang`（东苍）** | 4,172 | 140 | **4,032** | **154 簇** | `20 – 30` | 26.18 | 7 | 8 | 13,818 字 |
| **Wave 2 · `xihuang`（西荒）** | 4,024 | 140 | **3,884** | **150 簇** | `20 – 30` | 25.89 | 7 | 8 | 13,144 字 |
| **Wave 3 · `nanman`（南蛮）** | 4,429 | 132 | **4,297** | **165 簇** | `20 – 30` | 26.04 | 7 | 8 | 13,395 字 |
| **Wave 4 · `beihai`（北海）** | 3,704 | 124 | **3,580** | **139 簇** | `20 – 30` | 25.76 | 7 | 8 | 13,931 字 |
| **Wave 5 · `zhongtian`（中天）** | 1,978 | 71 | **1,907** | **76 簇** | `20 – 30` | 25.09 | 5 | 8 | 11,699 字 |
| **Wave 6A · `waihai`（外海）** | 1,025 | 7 | **1,018** | **40 簇** | `20 – 30` | 25.45 | 5 | 8 | 11,911 字 |
| **Wave 6B · `global`（全域）** | 1,808 | 26 | **1,782** | **71 簇** | `20 – 30` | 25.10 | 7 | 8 | 12,882 字 |
| **全库总计 / 极值** | **21,140** | **640** | **20,500** | **795 簇** | **`20 – 30`** | **25.79** | **7** | **8** | **13,931 字** |

> **跨品类混合度实测**：全部 `795 / 795` 个星簇中，**单簇最少横跨 `4` 个不同品类（`minCatsSeen = 4`）**，彻底消灭单品类百科抽屉。

### 1.2 全 24 批基线结构、字长区间与互提盲区对照表

| 批次 | 品类代码 | 波次 | 分片 | 条数 | 正文均长 (最短..最长) | 含密档数 | 批内关系边 | 边 `src→dst` 提及率 | 条目 0 邻居提及数 (占比) |
|---|---|---|---:|---:|---|---:|---:|---:|---:|
| **B01** | `law_cosmology` | W1 | 4 | 140 | 328 *(239..408)* | 0 | 392 | 6.12% | **117 (83.57%)** |
| **B02** | `realm_tribulation` | W1 | 6 | 210 | 312 *(213..428)* | 3 | 590 | 8.98% | **159 (75.71%)** |
| **B03** | `obsession_heart` | W1 | 9 | 340 | 345 *(300..409)* | 14 | 860 | 7.67% | 56 (16.47%) |
| **B04** | `calendar_custom` | W1 | 10 | 420 | 317 *(226..419)* | 8 | 1,138 | 18.28% | **268 (63.81%)** |
| **B05** | `currency_trade` | W1 | 4 | 170 | 325 *(218..420)* | 2 | 501 | 15.17% | **108 (63.53%)** |
| **B06** | `natal_talent` | W1 | 8 | 280 | 314 *(221..403)* | 0 | 759 | 16.34% | **184 (65.71%)** |
| **B07** | `location_city` | W2-A | 38 | 1,600 | 304 *(220..419)* | 53 | 4,694 | 50.11% | **220 (13.75%)** |
| **B08** | `secret_realm` | W2-B | 14 | 540 | 297 *(222..410)* | 27 | 1,674 | 65.71% | 43 (7.96%) |
| **B09** | `celestial_court` | W2-B | 8 | 280 | 299 *(243..383)* | 12 | 826 | 25.79% | **125 (44.64%)** |
| **B10** | `underworld_reincarnation` | W2-B | 8 | 280 | 284 *(225..361)* | 11 | 819 | 15.75% | **169 (60.36%)** |
| **B11** | `sect_force` | W3-A | 28 | 1,120 | 301 *(203..432)* | 56 | 3,495 | 61.12% | 90 (8.04%) |
| **B12** | `herb_flora` | W3-A | 24 | 1,040 | 275 *(202..406)* | 28 | 3,048 | 77.20% | 30 (2.88%) |
| **B13** | `spirit_beast` | W3-A | 24 | 980 | 289 *(195..400)* | 31 | 2,758 | 72.92% | 35 (3.57%) |
| **B14** | `material_ore` | W3-B | 23 | 960 | 275 *(189..416)* | 16 | 2,926 | 74.37% | 39 (4.06%) |
| **B15** | `art_technique` | W4 | 39 | 1,680 | 268 *(184..419)* | 70 | 4,972 | 67.36% | 127 (7.56%) |
| **B16** | `treasure_artifact` | W4 | 30 | 1,260 | 286 *(184..415)* | 46 | 3,638 | 70.53% | 98 (7.78%) |
| **B17** | `pill_medicine` | W4 | 24 | 1,020 | 280 *(184..419)* | 29 | 3,155 | 80.63% | 2 (0.20%) |
| **B18** | `formation_array` | W4 | 20 | 840 | 282 *(191..419)* | 34 | 2,694 | 83.56% | 22 (2.62%) |
| **B19** | `talisman_puppet_gu` | W4 | 24 | 1,000 | 282 *(187..416)* | 23 | 3,032 | 83.48% | 3 (0.30%) |
| **B20** | `npc_core` *(100%只读)* | W5-A | 24 | **640** | 4,473 *(2115..7336)* | **290** | 3,608 | 67.27% | 5 (0.78%) |
| **B21** | `npc_archetype` | W5-B | 56 | 2,450 | 995 *(631..1794)* | 0 | 8,071 | 97.84% | 2 (0.08%) |
| **B22** | `event_adventure` | W6 | 46 | 1,890 | 352 *(237..551)* | 0 | 8,463 | 82.38% | 0 (0.00%) |
| **B23** | `event_tianmo` | W6 | 11 | 400 | 336 *(261..497)* | 0 | 1,436 | 50.56% | 14 (3.50%) |
| **B24** | `rumor_lore` | W6 | 38 | 1,600 | 311 *(243..414)* | 0 | 5,087 | 54.47% | 65 (4.06%) |
| **合计** | **24 品类** | **9 波** | **527** | **21,140** | 非B20均长 **382 字** | **717** | **68,636** | **68.56%** | **1,981 (9.37%)** |

---

## 二、`B20`（640 位核心人物）处置决策：100% 字节级只读冻结 + 初见安全锚点投影

1. **为什么 `B20` 必须保持 100% 只读冻结？**
   - **体量与防缩水红线**：`B20` 单人平均 `4,473` 字（最高 `7,336` 字），`AGENTS.md` 硬规约要求核心人物 `<= 4 人/批`。将其混入 26 条星簇会导致单代理输出暴涨，诱发压缩退化。
   - **六组件切片与余弦零退化**：当前 `640 / 640` 100% 通过 `parsePersona('npc_core') === 'core'`，355 位核心女主 `b20FemaleMaxCosine = 0.8390 <= 0.86`（0 错 0 警），且 `B20` 自身邻居提及率已达 `99.22%`。真正的短板是**邻接的 `442` 处 `B07` 街坊中 `83.26%` 未提 `B20`、`356` 个邻接 `B11` 宗门中 `58.99%` 未提 `B20`**。
2. **V2 升级版「初见级无剧透 `B20` 锚点投影」**：
   - `build_clusters.mjs` 在构造 `readOnlyAnchors` 时直接调用 `parsePersona('npc_core', entry.content_core)`，**仅抽取 `【一 · 角色基础信息】` 的 `basics + appearance` 前 260 字与 `body_json.{gender, tierRole, appearance, obsession, habit}`**；
   - **物理剥离**：`content_secret`、`secret_gate`、**第二阶段与第三阶段调色盘**、**人物三面性（尤其第三面私密面）**、`body_json.tenderness`、`body_json.arc` 以及 `body_json.uniquenessTag` 原句（并在 `validate_polish_cluster.mjs` 中通过双哈希滑窗拦截任何照抄 `B20 uniquenessTag` `>=10` 字的行为），彻底杜绝初见期早熟亲密感外泄与向量撞车！
   - **工程双锁**：`B20` 全部 24 个分片、`bundle.json`、`pack-meta.json` 及 `B20` 分片承载的 `3,608` 条关系边在 `merge_polish.mjs` 中强制逐文件校验 SHA-256 零变动。

---

## 三、确定性星簇纵切算法（`build_clusters.mjs` 实装规范）

算法在 7 个互不相交的有效地域桶内独立确定性运行（零 `Math.random()`，全流程 UTF-16 字典序决胜）：

1. **Stage 1–2（四级亲和归拢）**：
   - 以桶内 `B07` 城坊与 `B08` 秘境建立父子地标树 → `P1` 直接 `location_id` 精确落位（`55.1%`）→ `P2` `B11` 宗门种子与 `faction_id` 归拢（`3.3%`）→ `P3` 两轮带权因果图谱亲和度 + 负载阻尼分母 `1 + 0.055 * |g|` 均衡吸附无地标百艺/节气/域级传闻（`37.2%`）→ `P4` 剩余 `4.4%` 纯母题词条按 `facet:*`、境界段、天庭司署、地府十驿建立跨品类主题微组。
2. **Stage 3（四重硬上限拆分、亲和凝聚与尾数池精确重平衡）**：
   - 同时锁定四条硬约束：**`20 <= size <= 32`**、**`B21 <= 7`**、**`B22 + B23 <= 8`**、**`sum(content_core) <= 17,500` 字**、且 **`distinctCategories >= 3`**（实测全 795 簇达 `>= 4`）；
   - 超限组按「`B21` → `B22/B23` → `B07/B08` → `B11` → `B24` → 其余百科」分层轮询（Stratified Round-Robin）均衡切分；不足 20 条的微组按「同母城 +25 分 → 跨组因果边权重 ×3 → 品类互补」自底向上凝聚，末尾残余微组通过多簇合池分层重切与 1-for-1 同域置换修复，数学确保 100% 达标。
3. **Stage 4（跨簇兄弟视野 + 错位织网配额矩阵）**：
   - **共享容器与人物只读锚点（`<= 12` 个/簇）**：自动挂载本地 `B20` 核心人物、关联 `262` 正典及拆分兄弟簇共享的母城/母宗门公开卡；
   - **兄弟簇反向视野（`crossClusterGraphNeighbors`，`<= 8` 个/条）**：当大城拆分为兄弟簇 A 与 B 时，为簇 A 内的 `B07/B11/B04` 词条附上簇 B 内 1 跳居民/奇遇的 `id + title + category + 32字摘要钩子`，解决拆分边界上的反向失明；
   - **同品类错位织网目标（`assignedWeaveTargets`，`3` 个/条）**：按同品类兄弟序号 `rank * 3` 步长轮转分配**跨品类**织网目标，从源头防止同簇同类词条引用同一批热词。

---

## 四、刚性结构不可变契约与 Delta Output Envelope

### 4.1 紧凑增量输出信封（`out/C_<region>_<nnn>.out.json`）

精修助手**不再重复输出整条 `SeedEntry` 的 28 个机械字段**，仅输出以下纯净增量信封（节省约 35% 输出 Token，物理隔绝机械字段手误）：

```json
{
  "cluster_id": "C_dongcang_001",
  "entries": [
    {
      "id": "loc.dongcang.xxx",
      "summary_compact": "48–86字高辨识度摘要，前七成本位特征，末句自然勾连1处本地人或事",
      "content_core": "精修织网后的完整正文（B21须严格保留五大独占行标题与>=5句无编号纯对话）",
      "editable_body": {
        "landscape": "...",
        "landmarks": ["..."],
        "livelihoods": ["..."],
        "hospitality": "..."
      },
      "aliases": ["可选短别名1", "可选短别名2"]
    }
  ],
  "relation_note_updates": [
    { "src": "...", "dst": "...", "rel": "...", "note": "12–60字具象因果说明（严禁裸ID与英文缩写）" }
  ],
  "new_relations": [
    { "src": "...", "dst": "...", "rel": "produces", "weight": 1, "note": "12–60字具象因果说明" }
  ]
}
```

### 4.2 代码级双重锁死清单（`polish_common.mjs` + `validate_polish_cluster.mjs` + `merge_polish.mjs`）

1. **词条顶层锁死字段（27 项 100% 字节锁死）**：`id`, `title`, `category`, `region`, `location_id`, `faction_id`, `alignment`, `importance`, `activation`, `priority`, `realm_visibility`, `content_secret`, `secret_gate`, `bind_json`, `match_json`, `recursion`, `group_key`, `group_priority`, `group_override`, `group_weight`, `timed_json`, `flavor_prob`, `profiles`, `status`, `version`, `schema_version`, `batch_id`；以及 `keys` 中原有的全部 `primary` 与 `regex` 键。
2. **`body_json` 机械字段逐品类锁死**：`B02 {stage, phase, lifespanYears}`、`B04 {season, solarTerm}`、`B05 {unit, rates, anchors[*].min/max & length}`、`B08/B17 {entryRealm, entryPhase, grade}`、`B15 {path, entryRealm, entryPhase, grade}`、`B16 {grade, natal}`、`B18 {grade}`、`B19 {art, grade}`、`B21 {gender}`、`B24 {certainty}`。
3. **关系边（`lore_relations`）六重安全锁**：
   - `B20` 分片内的 `3,608` 条边 **100% 冻结**；其余 `65,028` 条既有边的 `(src, dst, rel, weight)` 不可删改，仅唯一归属簇 `ownerClusterId` 可更新 `note`；
   - 可选 `new_relations` 严格限制 **`<= 8` 条/簇、`<= 2` 条/词条**；
   - `rel` 仅限 **12 个横向因果谓词**（`produces, hinges_on, involves_actor, seeds_event, branches_to, rumor_of, verifies, seasonal_echo, omen_of, ripples_to, sworn, rival`），且必须通过 `isValidNewRelationDomainRange(srcCat, rel, dstCat)` 方向矩阵校验（严禁新增任何容器边，`deltaContainerDegree === 0`）；
   - **大枢纽与共享锚点扇入锁**：凡容器节点 `baselineDegree >= 40`、`M1_TOP10_HUBS`、非容器节点 `baselineDegree >= 50` 全部 `degreeFrozen = true`；**严禁向任何 `B07/B11/canon` 只读锚点新增边**（未冻结 `B20` 锚点每簇至多收 `1` 条新边）；
   - **G2 同簇合法宿主锁**：`resolveNewRelationHost` 要求新边必须能合法落入同簇 `editableEntries` 内的 `src` 分片（或同簇可精修 `dst` 分片）且 `g2ReferenceOrder === null`，否则一律只做正文织网 + V2.4 语义桥，确保 `0` 跨簇写冲突、`0` `G2.topology / milestone_order` 错误！

---

## 五、反 G8.2 语义收敛 + G8.1 + G4 + G6 + `parsePersona` 全门禁防线

`validate_polish_cluster.mjs`（缓存词表后单簇仅需 **`~300ms`**，零 SQLite 锁竞争）执行九道硬核检查：

1. **反 G8.2 四层防撞脸门禁**：
   - **存量高危近邻锁（含跨簇双胞胎与 `(M1, M2+)` 对）**：对 `highRiskCosinePeers` 中 `baselineCosine >= 0.845`（或同 `adv_slot:` `>= 0.76`）的近邻，强制精修后 1,200 字向量卡片的 CJK Bigram Jaccard **`newJaccard <= baselineBigramJaccard + 0.002`（重叠度零增长）**；
   - **簇内同品类经验标定上限（基于 `Qwen3-Embedding-8B` 实测刻度校准）**：经对真库 `cos >= 0.85` 近邻对实测，中文修仙语料在 `cos = 0.875–0.879` 临界区的 CJK Bigram Jaccard 仅为 **`0.074–0.134`**（绝非英文分词下的 `0.33`！）。因此校准为：簇内任意同品类对 `(a, b)` 若 `(newJaccard > 0.125 且增幅 > +0.015)` 或 **`单次重叠增幅 > +0.055`** 立即阻断；同 `adv_slot:` 的 `B22` 对若 `(newJaccard > 0.090 且增幅 > +0.010)` 或 **`单次重叠增幅 > +0.035`** 立即阻断；
   - **本位保真下限**：精修前后自身 Bigram 重合度必须 **`>= 0.30`**，严防推翻重写漂移到外簇向量领地；
   - **85/15 写作纪律**：`body_json` 85% 聚焦本位独有器物/手艺，`summary_compact` 仅末句轻钩 1 处邻居。
2. **G8.1 420 字精排黄金窗门禁**：直接调用真实 `buildPublicEmbeddingText(..., { maxCoreChars: 220, maxTotalChars: 420 })`，强检 `摘要：` 与 `正文：` 100% 存活、`B22` 前 2 条 `portals` 零截断、`别名 <= 45` 字、`B01–B19/B24` 精排存活正文 `>= 80` 字、零摘要套话。
3. **G4 零明文双哈希词表 + 全字段（含 `note`）反污染门禁**：
   - 覆盖 `summary_compact`、`content_core`、`aliases`、`editable_body` 全部叶子字符串 **及所有 `relation_note_updates` / `new_relations` 的 `note`**；
   - 拦截全部正典 `leak_term`、词条包 `guard_term`（双哈希滑窗）、37 个旧种子原型名（`炼气入门/留一盏灯/雨水借篾/渡棚留碗` 等）、`admin_division`（含句尾/标点前的 `得省/极省/轻省/自省/反省/俭省/不省`）、`numeric_grade`、`xuanhuang_grade`、`ascii_abbrev`（含裸词条 ID `loc.xxx` 与 `NPC/TA/AI`）、`collocations`、`themePatterns`、**`0` `banned_soft`**、**`0` 破折号 `——`**、**`0` 高频 AI 词/元叙事词/万能美人词**。
4. **G6 8 字符密档滑窗防漏锁（与 `smoke.ts` 100% 同源）**：对全库 `964` 条密档的全部 8 Unicode 字符窗口做双哈希比对，本条密档 8 字重合 **0 容忍**，新增全局密档 8 字重合 **0 容忍**。
5. **`B21` 纯血 `npc.md` 与 `parsePersona` 行级强锁**：强检 `parsePersona('npc_archetype') === 'archetype'`、5 个 `【...】` 标题各自独占一行、模块五 `>= 5` 句无序号（禁 `1.`/`①`）无尾注零括号纯 `「...」` 对话、`body_json.voice` 纯净无括号无破折号、正文 `>= 550` 字且不低于原长 `0.95x`。

---

## 六、高并发执行架构（48–64 Helpers · 零写冲突 · 幂等断点续跑）

```text
C:\Users\huang\.gemini\antigravity\brain\f049623e-5c5a-4078-9e54-132e23b367a2\scratch\polish\
├── polish_common.mjs              # 共享不可变契约、Delta 重建器、G2 拓扑宿主求解器与双哈希工具
├── diagnose_baseline.mjs          # 全库只读诊断脚本（已产出 baseline_diagnosis.json）
├── build_clusters.mjs             # 确定性 795 星簇生成器 + G4/G6 零明文词表 + Wasm SIMD G8.2 预扫器
├── validate_polish_cluster.mjs    # 单簇 ~300ms 全门禁校验器（签发哈希绑定 .verified.json）
├── merge_polish.mjs               # 单写者原子合片器（支持 --dry-run / --region / --cluster / --all）
├── test_polish_tooling.mjs        # 795 簇全量往返 Dry-Run + 9 大红队故障注入单测套件
├── g4_compiled_lexicon.json       # 零明文密档双哈希 + G4 全规则快照
├── cluster_manifest.json          # 795 星簇总索引与 SHA-256 清单
├── clusters/C_<region>_<nnn>.json # 795 份只读自包含星簇规格书
└── out/C_<region>_<nnn>.out.json  # 并发写区（每 Helper 仅写自身 1 个文件 + .verified.json）
```

1. **波次并发模型（48–64 纯净上下文 `gemini-4-neon-xhigh` Helpers）**：
   - 按 6 大波次（东苍 154 → 西荒 150 → 南蛮 165 → 北海 139 → 中天 76 → 外海+全域 111）通过 `run_workflow` 分阶段扇出，并发度 `48–64`；
   - 每个 Helper **只读** `clusters/C_xxx.json`（及 [内容创作与词条写作规范.md](./内容创作与词条写作规范.md) 精要），**只写** `out/C_xxx.out.json`，随后在本地执行 `node --disable-warning=ExperimentalWarning validate_polish_cluster.mjs C_xxx`；若报任何行级错误则在当轮上下文内立即定点自修直至输出 `PASS` 并落盘 `out/C_xxx.verified.json`（最多 3 次校验闭环）。
2. **断点续跑与防篡改凭证**：
   - 调度器启动前扫描 `out/*.verified.json`，核对 `clusterSpecSha256 + lexiconSha256 + outSha256 + validatorVersion` 四重签名一致即自动跳过，支持随时暂停、跨夜续跑、零 Token 浪费。
3. **分波次 / 终盘单写者原子合库**：
   - 每完成 1–2 个地域波次（或全部 795 簇完工后），由主控单线程执行：
     1. `node --disable-warning=ExperimentalWarning scratch/polish/merge_polish.mjs --region <wave> --allow-missing --dry-run`（预检内存 `mergeBatch` + 全局 `G7` + 全局 `G8.3` 100% 通过）；
     2. 去掉 `--dry-run` 原子写回分片、`bundle.json`、`pack-meta.json` 与 `_index/*`；
     3. 运行 `pnpm lore:index --check` → `pnpm lore:validate --all --milestone M4 --json` → `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`；
     4. 运行 `pnpm world:build` → `pnpm world:embed --dim 4096 --no-send-dim`（增量重算变更向量并自动重建 V2.4 跨品类语义桥）→ `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --strict`（若有极少数跨簇边缘对越过 `0.88`，按精确 ID 对做单次靶向去重）。

---

## 七、量化验收标准与前后对比 KPI（V2 防报菜名科学校准版）

### 7.1 活世界连贯度核心 KPI（Before vs. Target After）

| 核心连贯度指标 | 当前实测基线（M4 初稿） | **Option 3 V2 验收目标** | 为什么这样设定（兼具烟火浓度与自然白描） |
|---|---:|---:|---|
| **1. 上游节点反向落地率（`B01–B11` 正文自然点名 `>= 2` 个具象下游实体）** | **`4.17%`** *(178 / 4,265)*<br>*(点名 `>=1` 为 `15.05%`)* | **`>= 85.0%`** *(提升 20 倍+)*<br>*(点名 `>=1` 达 `>= 96.0%`)* | 让每座城坊、宗门、秘境、节气习俗都在正文中自然带出 2–4 个最具代表性的本地掌柜/特产/奇遇，**既彻底消除反向失明，又绝不逼迫大城罗列 30 个人名的报菜名清单！** |
| **2. 星簇专属跨品类织网目标命中率（`assignedWeaveTargets`）** | **`~24.8%`** | **`>= 80.0%`** | 验证错位分配的跨品类伙伴真正织入彼此叙事，同时保持同品类兄弟正交区分 |
| **3. 边级反向正文提及率（`dst → src`，自然行文非清单）** | **`2.55%`** *(1,730 / 67,878)* | **`>= 22.0%`** *(提升 ~9 倍)* | 在 `B20` 只读且大枢纽不报菜名的健康前提下实现近十倍反向互认跃升 |
| **4. 边级双向互认率（`src ↔ dst` 双向均提及）** | **`1.19%`** *(805 / 67,878)* | **`>= 18.0%`** *(提升 15 倍+)* | 核心因果链条（铺面↔特产、奇遇↔地标、宗门↔真传百艺）形成双向闭环 |
| **5. 同地跨品类邻居互提率（同 `location_id` 异类对）** | **`19.89%`** *(11,801 / 59,336)* | **`>= 52.0%`** | 同街坊茶博士、铁匠、药师、灵膳与传闻真正活在同一条烟火长街上 |
| **6. 邻接 `B20` 核心人物的 `B07` 街坊 / `B11` 宗门出场率** | `B07`: **`16.74%`** *(74/442)*<br>`B11`: **`41.01%`** *(146/356)* | `B07`: **`>= 85.0%`**<br>`B11`: **`>= 85.0%`** | 640 位核心人物字节不动，但驻地街巷与宗门处处流传其日常身影与轶事 |
| **7. 全库正文零邻居提及孤岛率（`zeroCore`）** | **`9.37%`** *(1,981 / 21,140)* | **`< 0.5%`** *(可精修 20,500 条为 **`0` 孤岛**)* | 彻底消灭 W1/W2 天道法则、天庭地府与沉默街坊的词典孤岛感 |
| **8. 非 `B20` 分片图谱边具象 `note` 丰满率（`>= 12` 字）** | **`87.27%`** | **`>= 97.5%`** | 淘汰干瘪边注，补齐具象故事钩子 |

### 7.2 全链路工程与安全硬门禁（100% 必过清单）

1. **受保护资产 SHA-256 零改动铁证**：`世界观正典/`（262 条）、`content/seeds/seed-entries.json`、`content/lore-packs/B20_npc_core/`（全 24 分片 + `bundle.json` + `pack-meta.json`）字节级 100% 不变；
2. **官方六道门（G1–G6）**：`pnpm lore:index --check` + `pnpm lore:validate --all --milestone M4 --json` 退出码 `0`（`ok: true`，`0` 错误，含 G6 沙盒检索延迟与 8 字密档零泄漏）；
3. **官方图谱门禁（G7.1–G7.6）**：`node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict --json` 退出码 `0`（`0` 野谓词、`0` 孤岛、性别与地域生态 100% 绿灯）；
4. **`PersonaSlicer` 与自然中文红线**：`B20` `640/640 core`、`B21` `2,450/2,450 archetype`（全员 `>= 5` 句无编号零括号纯对话）；精修全库 `0` 破折号 `——`、`0` 高频 AI 词；
5. **满血 4,096 维增量向量化 + V2.4 语义桥 + 官方 G8**：`pnpm world:build` → `pnpm world:embed --dim 4096 --no-send-dim`（`21,402/21,402` 满血向量 + 自动重建跨品类语义桥）→ `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --strict --json` **G8.1 / G8.2 / G8.3 全 `0` 错误**（`b20FemaleMaxCosine = 0.8390`、`deltaContainerDegree === 0`、容器最大总度数 `< 85`）；
6. **整仓代码与测试回归**：`pnpm verify`（`typecheck` + `lint:deps` + `vitest` 58 文件 / 762 项测试）100% 全绿；
7. **6 大地域实时大白话召回 A/B 对比探针**：对比精修前后同一组 6 句无专名大白话查询在 `4096 维 Vector + CSR 多跳图谱 + Qwen3-Reranker-8B 420 字精排` 下的真实召回卡片，验证精排窗口内跨品类人名/地名/奇遇钩子显著增厚、`6/6 ok/ok`、**`0 / 964` 密档泄漏**（严格保留边界，最终 `driver-accepted` 由驾驶员亲测确认）。
