# 《五域万世纪》当前续接清单（NEXT）

> 2026-12-26　**V5.7 遗毒清零、`1,094` 条精修、`84,825` 边七大 100% 闭环、`PromptLens` 补齐六面板全双向跳转与 `vector-bridge.ts` 4.68× Wasm SIMD 加速（Wave-16/17 `1,094` 条 ＋ `REL-NEXUS-25..30` `2,505` 条边 ＋ `StoryTracePanel` 主线直跳 ＋ `3x3` 零溢出 SIMD 内核实测 `bridgeElapsedMs: 485s → 103.6s` · PR #16）** 已在 `feat/v5-wave12-relic-sweep-and-sect-quests` 完工并准备经 PR #16 合入 `main`（上游基线为 PR #15 `2284788`）。真实付费 LLM 对局、真机交互与本地物理机验收仍保留待驾驶员亲自确认（`driver-accepted: pending`）。

## V5.7 遗毒全清、七大 100% 语义闭环、六面板双向跳转收官与 `4.68×` 向量引擎提速交付事实（2026-12-26 · PR #16）

- **Wave-16/17 全库旧称与免费施舍重铸（`1,094` 条精写 ＋ `B24` 单对碰撞精确解耦）**：
  - 合入 Wave-16（`513` 条）与 Wave-17（`581` 条）共 **`1,094` 条词条**，彻底清零全库 `24` 批中残留的 `微服/体恤/暖心/摇篮/贴心/照心镜` 旧称与软化描写，并清零 `B01–B06 / B08–B10 / B20 / B22–B24` 全部福利式 `免费` 描写为料本/工价/押金/利益互换；
  - 精确修复 `event.xihuang.m2_adv_154` 单处 `C1` `proseDrifts`（`热茶锅` → `苦茶锅`）与 `rumor.xihuang.m4_b24_15_11` vs `m4_b24_09_06`（`0.8417`）`G8.2` 擦边撞车。
- **七大新增 100% 语义图谱闭环（`REL-NEXUS-25..30` 共 `2,505` 条非容器因果边，总关系跃至 `84,825` 条）**：
  - 一次性清零七大高频游玩闭环缺口：**`1,144/1,144` `B11` 宗门 100% 挂钩奇遇（`b11NoB22Count = 0`）**、**`1,600/1,600` `B24` 传闻 100% 系活人且系地标（`b24NoNpcCount = 0`、`b24NoPlaceCount = 0`）**、**`840/840` `B18` 阵法 100% 落址（`b18NoPlaceCount = 0`）**、**`1,020/1,020` `B17` 丹药 100% 锚定灵材（`b17NoRawCount = 0`）**、**`1,680/1,680` `B15` 功法 100% 归宗/归人（`b15NoSectOrNpcCount = 0`）**、**`1,000/1,000` `B19` 奇珍 100% 锚定持主（`b19NoHolderCount = 0`）**；
  - 全图维持 `c1MoDrift = 0`、`averageDegree = 7.9399`、`maxNodeDegree = 77`、`maxContainerDegree = 66`、`degLe2TotalCount = 0`。
- **`PromptLens` 六面板双向直跳收官、`world_health_check` / 编年史七 KPI 升级与 `vector-bridge.ts` `4.68×` 性能突破**：
  - `apps/web/src/lens/{PromptLens.tsx,lens.css,lens.test.tsx}` 与 `apps/web/src/stage/Stage.tsx` 为 `StoryTracePanel` 补齐「前往图鉴主线」直跳按钮，至此 **入世帖 / 舆图 / 图鉴词条 / 年鉴日录与危机 / 天机录 / 提示词透视镜全六大界面 100% 打通至「五域图鉴 · 因果主线」**；
  - `scripts/world_health_check.mjs`、`scripts/export_v5_chronicle.mjs` 及单测同步纳入上述七大闭环实时 KPI 与顶部计分卡（`529 KB`）；
  - `apps/server/src/domain/lore/read/vector-bridge.ts` 落地按 `category` 连续排布 ＋ `576 KiB` L2 驻留面板 ＋ **`3x3` 零溢出内联 WebAssembly SIMD `f32x4` 微内核**（`tests/v24-vector-bridge.test.ts` 新增 `Case 7` 逐位等价校验，`7/7 PASS`），全库 `21,514 × 4,096` 实测 `buildVectorBridges` 从 **`~485s` 暴降至 `103.6s`（`4.68×` 实测提速！）**，`pnpm world:build` 同步自 `~9.5m` 压降至 **`3m 44.8s`**。
- **全套八大门禁八连冠字面 `0 Error / 0 Warning` ＋ 工程与测试实测**：
  - `pnpm world:build`（`3m 44.8s`，`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`21,514/21,514`，`31,120` 条星簇桥梁，`bridgeElapsedMs=103.6s`）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`totalErrors=0`、`totalWarns=0`、`Canon 0/0`、`G1–G6 6/6`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0` `21,338` 条全扫，全部十三项闭环 KPI 均为 `0` 缺口）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对零错零警，`rumor_lore 0.8397`、`npc_core 0.8353`、`formation_array 0.8800`）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`353` 模块 / `1,773` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web`（`8.66s`）/ `pnpm chronicle:export`（`529 KB`）/ `@wuyu/web` 全套与服务端 9 套件 `49/49`（`[V2-S2 parser] cold n=664 p95=0.155ms`）全绿。

---

## V5.6 全库 `>= 300` 字底线、`82,320` 边全城坊/全秘境驻活人与主舞台因果引信交付事实（2026-12-26 · PR #15 已合入 `main` `2284788`）

- **Wave-15 全库 `>= 300` 字底线彻底达成（`353` 条跨 19 批精写扩实 ＋ `arcs.json` / `crisis-pools` 6 处扫雷）**：
  - 全量扩实全库最后 `351` 条 `<300` 字词条（`W15A/B/C` 各 12 批、`<= 10` 条/批，零注水、补齐物价/代价/因果勾连）并重铸最后 `2` 条严格软化残留（`formation.waihai.pebble_cove_tea_barter_array`、`rumor.xihuang.m3_b24_08_05`） → **全库 `21,252 / 21,252` 词条 100% 达成 `>= 300` 字（`shortUnder300Count = 0`）**；
  - 同步清理 `content/story-arcs/arcs.json`（`照心镜湖外岸` → `幽冥业镜湖外岸`）与 `content/crisis-pools/{periodic,irregular}.json` 全量 `5` 处福利式 `免费` 描写为料本/工账/港税公摊/铜钱茶资。
- **Wave-10 城坊与秘境双 100% 驻活人闭环（`REL-NEXUS-23/24` 共 `974` 条非容器因果边，总关系跃至 `82,320` 条）**：
  - `REL-NEXUS-23`（`574` 边）：清零最后 `574` 座无活人连接的 `B07` 城坊 → **`1,600 / 1,600` 城坊 100% 驻活人（`b07NoNpcCount = 0`）**；
  - `REL-NEXUS-24`（`400` 边）：清零最后 `400` 座无活人关联的 `B08` 秘境 → **`540 / 540` 秘境 100% 系活人（`b08NoNpcCount = 0`）**；
  - 全图维持 `c1MoDrift = 0`、`averageDegree = 7.7042`、`maxNodeDegree = 77`、`maxContainerDegree = 65`、`degLe2TotalCount = 0`。
- **主舞台侧栏 `StageArcTrigger` 活档主线引信与 `lore:health` / 编年史三 KPI 升级**：
  - `apps/web/src/stage/{Stage.tsx,stage.css,v3-1-stage.test.tsx}` 在 `scene-signature` 新增 `StageArcTrigger` 活档因果主线态势条（未入局零占位，入局后展示条数与最热主线幕次并一键直跳 `codex` `arcs` 页，零 `——`、零密层、零 React 警告）；
  - `scripts/world_health_check.mjs`、`scripts/export_v5_chronicle.mjs` 及对应单测补齐 `shortUnder300Count`（`0`）、`b07NoNpcCount`（`0 / 1,600`）、`b08NoNpcCount`（`0 / 540`）实时指标与顶部状态卡。
- **全套八大门禁七连冠字面 `0 Error / 0 Warning` ＋ 工程与测试实测**：
  - `pnpm world:build`（`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`embeddedViaApi=353`，`21,514/21,514`，`31,537` 条星簇桥梁）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`Canon 0/0`、`G1–G6 6/6`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0` `21,338` 条全扫，`shortUnder230Count=0`、`shortUnder260Count=0`、`shortUnder300Count=0`、`b07NoB22Count=0`、`b07NoNpcCount=0`、`b08NoB22Count=0`、`b08NoNpcCount=0`、`b11NoNpcCount=0`、`b23NoB20Count=0`、`degLe2TotalCount=0`）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对零错零警）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,771` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web` / `pnpm chronicle:export`（`528 KB`）/ `@wuyu/web` **`21/21` 文件 · `150/150` 用例（`0` 警告）**/ 服务端核心套件全绿。

---

## V5.5 活人角色大清洗、城坊/宗门 100% 闭环与舆图/天机录主线联动交付事实（2026-12-26 · PR #14 已合入 `main` `1698941`）

- **Wave-14 `B20/B21` 人物库深度去温情化重铸（`262` 名活态人物：`119` 名 `B20` 核心人物 ＋ `143` 名 `B21` 原型人物）**：
  - 严格按 `AGENTS.md` 纯血 `tavern-cards` 六组件（`B20` `<= 4` 人/批，`featureChars <= 385`）与 `npc.md` 五大模块（`B21` `<= 8` 人/批，`content_core <= 1,500` 字）精修 `262` 名角色，全清残余温情软化、免费施舍、安全公园与正魔和稀泥表达，并修正 `npc.nanman.m0w4_liao_zhichun` 跨词 `地品` 正则误撞；
  - 实测全库 `664` 名 `B20` ＋ `2,490` 名 `B21` 卡片经 `tests/v2-s2-persona-context.test.ts` 全数冷解析通过（`18/18 PASS`，`[V2-S2 parser] cold n=664 p95=0.120ms < 0.200ms`）。
- **Wave-9 城坊与宗门双 100% 图谱闭环（`REL-NEXUS-21/22` 共 `423` 条 G2 合规因果边，总关系跃至 `81,346` 条）**：
  - `REL-NEXUS-21`（`3` 边）：清零最后 `3` 座无 `B22` 接入的 `B07` 城坊 → **`1,600 / 1,600` 城坊地标 100% 挂钩可游玩 `B22` 奇遇（`b07NoB22Count = 0`）**；
  - `REL-NEXUS-22`（`420` 边）：清零最后 `420` 座无活人驻守的 `B11` 宗门 → **`1,144 / 1,144` 宗门势力 100% 锚定 `B20/B21` 活态人物（`b11NoNpcCount = 0`）**；
  - 全图维持 `c1MoDrift = 0`、`averageDegree = 7.6125`、`maxNodeDegree = 77`、`maxContainerDegree = 65`、`degLe2TotalCount = 0`。
- **五域舆图地标反查主线、天机录「因果主线」分栏与健康总检/年鉴 KPI 升级**：
  - `apps/web/src/atlas/{catalog.ts,Atlas.tsx,atlas.css,catalog.test.ts}` 新增 `entryStoryArcs` 与地标/人物详情「关联因果主线」区块及一键直跳图鉴因果主线；
  - `apps/web/src/almanac/{gateway.ts,index.ts}` 与 `apps/web/src/stage/{Scrolls.tsx,Stage.tsx,scrolls.css,v3-1-stage.test.tsx}` 为主舞台「天机录」新增「因果主线」第三分页（活档幕次、阶段、摘要、代价警示与一键跳转，零 `——`、零密层、零 React 警告）；
  - `scripts/world_health_check.mjs`、`scripts/export_v5_chronicle.mjs` 及对应单测新增 `b07NoB22Count`（`0 / 1,600`）与 `b11NoNpcCount`（`0 / 1,144`）双项实时指标与顶部状态卡（`528 KB`）。
- **全套八大门禁六连冠字面 `0 Error / 0 Warning` ＋ 工程与测试实测**：
  - `pnpm world:build`（`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`embeddedViaApi=262`，`21,514/21,514`，`31,541` 条星簇桥梁）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`Canon 0/0`、`G1–G6 6/6`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0` `21,338` 条全扫，`shortUnder230Count=0`、`shortUnder260Count=0`、`b07NoB22Count=0`、`b08NoB22Count=0`、`b11NoNpcCount=0`、`b23NoB20Count=0`、`lowDegCoreCount=0`、`degLe2TotalCount=0`）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对，`npc_core` max `0.8353`、`npc_archetype` max `0.8581`、全局 max `0.8800`）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,770` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web` / `pnpm chronicle:export`（`528 KB`）/ `@wuyu/web` **`21/21` 文件 · `149/149` 用例（`0` 警告）**/ 服务端核心 10 套件全绿。

---

## V5.4 全库 `24/24` 批次 `deg >= 3`、`80,923` 边与活世界全闭环交付事实（2026-12-26 · PR #13 已合入 `main` `6b544ba`）

- **Wave-12/13 全库非人物 24 批甜腻/廉价免费/安全公园彻底清零（`580` 条 ＋ `24` 组改名 `130` 处全库横扫 ＋ `B18` `0.8802` 精确解耦）**：
  - 合入 `385` 条核心批（`B01–B11/B15/B18/B22–B24`）与 `195` 条扩展批（`B12/B13/B14/B16/B17/B19`）重铸词条，将全部「廉价免费/不收分文/笑眯眯/笑盈盈/暖心暖胃/一派祥和/绝不伤人/不伤筋骨」彻底转为工本价、以工抵资、药性毒副与真实试炼损伤（含重铸 `白石云阶七星试炼塔`、`建木试炼林`、`映波剑坪`、`素雪白玉浮岛药圃`、`司牧署护鹿冰脉敕` 等关键场景）；
  - 针对 1,391.7 万对 `G8.2` 扫描检出的 `formation.nanman.m4_b18_14_03` vs `fogcliff_roast_bamboo_dry_array`（`0.8802`）单对擦边碰撞完成重构更名（`九歌崖口分风烟道挡岚阵`）并全库扫清引用。
- **Wave-7/8 史诗级图谱满贯（`REL-NEXUS-17..20` 共 `1,275` 条 G2 合规因果边，总关系跃破 `80,923` 条）**：
  - 彻底清零最后五批（`B12` 229、`B14` 216、`B16` 187、`B13` 321、`B15` 322）全部 `deg <= 2` 薄节点 → **全库 `24 / 24` 批次、`21,252 / 21,252` 词条 100% 达成 `deg >= 3`（`degLe2TotalCount: 1,292 → 0`，`averageDegree = 7.5727`，`islands = 0`，`maxNodeDegree = 77`，`maxContainerDegree = 65`）**！
- **年鉴「危机面板 ↔ 故事主干弧」直跳、年鉴全满贯徽章与全生命周期 `v5-living-world-e2e`**：
  - `apps/web/src/almanac/{Crisis.tsx,crisis.ts,workbench.css,v3-1-panels.test.tsx}` 与 `stage/Almanac.tsx` 打通 72 场危机归属主干弧印章与直跳图鉴因果主线；`scripts/export_v5_chronicle.mjs` 顶部计分卡实显 `24/24 deg >= 3` 与 `>= 260 字底线`（`527 KB`）；
  - 新增 `tests/v5-living-world-e2e.test.ts` 以生产实库完整串联 **开局首幕暗流（`createOpening`） → 回合推进与分支回退（`runFront` + `switchBranch`） → 抽签危机推演与岁末跨年（`advanceYear`） → 第 2 年跨年延续**，全链路 0 密层泄漏、0 `——`。
- **全套八大门禁五连冠字面 `0 Error / 0 Warning` ＋ 工程与测试实测**：
  - `pnpm world:build`（`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`21,514/21,514`，`31,557` 条星簇桥梁）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`Canon 0/0`、`G1–G6 0/0`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0`，`shortUnder230Count=0`、`shortUnder260Count=0`、`b08NoB22Count=0`、`b23NoB20Count=0`、`lowDegCoreCount=0`、`degLe2TotalCount=0`）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对，`globalMaxCosine=0.88`、`b20FemaleMaxCosine=0.7828`、`b22SameSlotMaxCosine=0.8049`、`m1LegacyDowngraded=0`）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,768` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web`（`7.41s`）/ `pnpm chronicle:export`（`527 KB`）/ `@wuyu/web` **`21/21` 文件 · `148/148` 用例（`0` 警告）**/ 服务端核心 10 套件全绿。

---

## V5.3 全库 `>= 260` 字底线、`79,648` 边与开局暗流/典籍双向跳链交付事实（2026-12-25 · PR #12 已合入 `main` `2fd46ee`）

- **Wave-11 全库 `>= 260` 字底线达成与 `101/101` 软化残留清零（`171` 条 ＋ `8` 项 `keys` 扫改）**：
  - 全量扩写全库最后 `70` 条 `<260` 字词条（`B03/B09/B10/B11/B12/B15/B16/B18/B22/B23/B24`），**全库 `21,252` 条词条达成字面 `0` 条 `<260` 字（`shortUnder260Count: 70 → 0`，`minCoreAliveChars: 231 → 261`）**；
  - 彻底清扫 `101/101` 常规批次软化描写（`慈悲兜底`/`保底行市`/`法外开恩`/`从轻发落`/`网开一面`/`劝和`/`轻飘飘`/`皆大欢喜`，含重铸 `secret.xihuang.m3_b08_03_14` 与 `formation.nanman.m4_b18_15_09` 两处安全公园/轻飘飘弹回残留）。
- **Wave-6 图谱加厚（`REL-NEXUS-15/16` 共 `495` 条 G2 合规因果边，总关系达 `79,648` 条）**：
  - 彻底清零 `B05`（5）、`B18`（129）、`B19`（164）与 `B17`（197）全部 `495` 个 `deg <= 2` 薄节点，使全库 **`19 / 24` 批次达 100% `deg >= 3`**，同时保持 `c1MoDrift = 0`、`maxNodeDegree = 77`、`maxContainerDegree = 65`。
- **开局首幕本域因果暗流铺垫、典籍双向跳链与 `pnpm lore:health` 全厚化追踪**：
  - `apps/server/src/domain/opening/index.ts` 与 `apps/server/src/engine/index.ts` 新增 `buildOpeningStoryArcPromptSlice`，在 `createOpening` LLM 模式经 `replayLeakGuard` 核验后注入出身地域前 1–2 条主干弧的 **第 1 幕纯公开引子/风闻**（零后幕剧透、零密层、零 `——`），保留 `curated` 本地开局确定性并新增 `tests/v5-opening-story-arc.test.ts`（`2/2 PASS`）。
  - `apps/web/src/codex/{story-arcs.ts,Codex.tsx,codex.css,story-arcs.test.tsx}` 新增 `findLinkedStoryArcsForLore` 与词条详情「关联因果主线」印章条，支持一键从任意人物/宗门/秘境/奇遇直跳对应主干弧。
  - `scripts/world_health_check.mjs` 补齐 `shortUnder260Count` 与 `degLe2TotalCount / degLe2ByBatch` 全量指标并更新 `tests/v5-world-health.test.ts`。
- **全套八大门禁四连冠保持字面 `0 Error / 0 Warning` ＋ 工程与测试实测**：
  - `pnpm world:build`（`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`embeddedViaApi=171`，`21,514/21,514`，`31,745` 条星簇桥梁）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`Canon 0/0`、`G1–G6 0/0`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0`，`shortUnder230Count=0`、`shortUnder260Count=0`、`b08NoB22Count=0`、`b23NoB20Count=0`、`lowDegCoreCount=0`）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对，`globalMaxCosine=0.88`、`b20FemaleMaxCosine=0.7828`、`b22SameSlotMaxCosine=0.8049`、`m1LegacyDowngraded=0`）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,765` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web`（`7.21s`）/ `pnpm chronicle:export`（`527 KB`）/ `@wuyu/web` **`21/21` 文件 · `147/147` 用例（`0` 警告）**/ 服务端核心 12 套件全绿。

---

## V5.2 全库零短条、零微服保姆、100% 劫潮锚定与交互升级交付事实（2026-12-25 · PR #11 已合入 `main` `4e1383c`）

- **Wave-10 全库短条清零与微服保姆旧称终极清扫（`170` 条 ＋ `18` 组标题/别名 `93` 处全库横扫）**：
  - 全量扩写全库最后 `96` 条 `<230` 字短条（`B11`×1 ＋ `B24`×95），**全库 `21,252` 条词条达成字面 `0` 条 `<230` 字短条（`shortUnder230Count: 96 → 0`，`minCoreAliveChars: 198 → 231`）**；
  - 全量清扫全库残留的「巡天微服使 / 微服下山 / 微服兜底 / 地府慈悲法度 / 温厚底色 / 照心镜共情度化」旧称与软化描写（`B01/B02/B03/B07/B09/B10/B11/B12–B24`），统一归正为冷峻 **`太微巡天缉界使` / `潜察暗使`** 与冷酷因果验罪实录（含彻底重铸 `loc.zhongtian.youming_zhaoxin_mirror_lake` 与 `underworld.zhongtian.m4_b10_05_08`）。
- **Wave-5 图谱满贯（`REL-NEXUS-13/14` 共 `374` 条 G2 合规因果边，总关系达 `79,153` 条）**：
  - 彻底清零最后 `154` 个无 `B20` 锚定的 `B23` 宏观劫潮，实现 **`400/400` `B23` 劫潮 100% 挂钩核心人物（`b23NoB20Count: 154 → 0`）**；
  - 将 `B01/B02/B04/B06/B09/B10/B24` 全七大基础/传闻批次最后 `220` 个 `deg <= 2` 薄节点全部抬升至 `deg >= 3`（`lowDegCoreCount: 220 → 0`），同时严守 **`maxNodeDegree = 77`、`maxContainerDegree = 65`**。
- **前端图鉴反查、交互式年鉴 HTML 导出与 `pnpm lore:health` 全指标**：
  - `apps/web/src/codex/{story-arcs.ts,StoryArcs.tsx,StoryArcPanorama.tsx,codex.css,story-arcs.test.tsx}` 新增「全档因果进度总览条」（入局弧数、推进幕次、危机计数与一键「聚焦最热」）及按核心人物名/宗门势力名/秘境名/危机名即时反查主线。
  - `scripts/export_v5_chronicle.mjs` 升级导出的自包含 `out/v5/chronicle.html`（`527 KB`）：内置零依赖实时搜索框、七域/双危机池交互筛选栏与全库实时健康计分卡；`scripts/world_health_check.mjs` 补齐 `b23Total`/`b23NoB20Count`/`lowDegCoreCount` 全量追踪并更新单测。
- **全套八大门禁连续维持字面 `0 Error / 0 Warning` 大满贯 ＋ 工程与测试实测**：
  - `pnpm world:build`（`warnings: []`）＋ 4,096 维增量 `Qwen/Qwen3-Embedding-8B`（`embeddedViaApi=203`，`21,514/21,514`，`31,805` 条星簇向量桥梁）；
  - `pnpm lore:health -- --quick --json`：`ok: true`（`Canon 0/0`、`G1–G6 0/0`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0`，`shortUnder230Count=0`、`b08NoB22Count=0`、`b23NoB20Count=0`、`lowDegCoreCount=0`、`crisisAttributionRate=1`）；
  - **完整 4,096 维 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`**：**`G8.1 0/0`、`G8.2 0/0`（`13,917,203` 对余弦比对，`globalMaxCosine=0.88`、`b20FemaleMaxCosine=0.7828`、`b22SameSlotMaxCosine=0.8049`、`m1LegacyDowngraded=0`）、`G8.3 0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,764` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web`（`7.15s`）/ `pnpm chronicle:export`（`527 KB`）/ `@wuyu/web` **`21/21` 文件 · `147/147` 用例（`0` 警告）**/ 服务端核心回归套件全绿。

---

## V5.1 活世界深度升级交付事实（2026-12-25 · PR #10 已合入 `main` `b89e06e`）

- **跨年活世界推演接入 30 条故事主干弧 ＋ 玩家端两处因果联动 ＋ `pnpm lore:health` 统一总检 CLI**：
  - **跨年后台演进贯通**：在 `apps/server/src/engine/world/{season-data.ts,season-plan.ts,tiandao.ts,region.ts,faction.ts,chronicle.ts}`、`apps/server/src/engine/index.ts` 与 `apps/server/src/context/profiles/world-prompts.ts` 接入只读 `storyArcs` 端口，将活档当前活跃与本域故事主干弧的纯公开态势（严守零密层、零 `——`、零迁移、维持 82 键 `API_CONTRACTS`）贯通至年度天道、域内/宗门后台演进、核心人物/宗门热表调度与史官编年卷宗；新增实库回归 `tests/v5-annual-story-arcs.test.ts`（`1/1 PASS`）。
  - **入世帖「选域因果风向」预览**：在 `apps/web/src/opening/{choices.ts,Creation.tsx,creation.css,choices.test.ts}` 复用只读 `GET /api/story-arcs?region=`，玩家切换出身五域时即时展示 2–3 张该域酝酿中的公开因果主线风向卡（支持暗夜/窄屏与离线降级）。
  - **年鉴「活档因果主线进程」联动**：在 `apps/web/src/almanac/{gateway.ts,Journal.tsx,workbench.css,batch1-panels.test.tsx}` 与 `apps/web/src/stage/{Almanac.tsx,Stage.tsx}` 嵌入可折叠活档主线进程卡（当前幕次、危机与已历因果节点，一键直跳「五域图鉴 · 因果主线」星图详情）。
  - **统一八大门禁总检 CLI**：新增 `scripts/world_health_check.mjs`（`pnpm lore:health [--quick|--full] [--json]`）与 `tests/v5-world-health.test.ts`（`2/2 PASS`），一键串联全部门禁并统计 `<230` 字短条、`B08` 无 `B22` 秘境、30 弧与 `72/72` 危机归属。
  - **冷人设解析热路径优化**：在 `apps/server/src/domain/lore/read/persona-slicer.ts` 提升正则至模块常量并补齐首字符快路与全角空白处理（零语义变动、未改测试阈值），`[V2-S2 parser] cold n=664` 自 `0.236ms` 压降至 **`p95=0.120ms < 0.200ms`**（`18/18 PASS`）。
- **Wave-9 `B09/B10` 深度脱柔重铸（`278` 条 ＋ 10 组改名 `34` 处横扫）＋ `REL-NEXUS-11/12`（`285` 条边）达成 `540/540` 秘境 100% 挂钩奇遇**：
  - 全量重铸 `120` 条 `B09` 天庭词条、`152` 条 `B10` 地府词条与 `6` 条 `B03/B20` 重合摘要清洗（清除最后一批天庭微服热茶/地府暖炕摇篮护送残余并扩充 `B09/B10` 全部 `<230` 字短条至 `>= 265` 字，将全库 `<230` 字短条自 `143` 压降至 `96` 条）；
  - 合入 `REL-NEXUS-11/12`（`285` 条 G2 合规边，总关系达 **`78,779`** 条），彻底清零全部 **`83` 个 `b08NoB22` 缺口（`540/540` 秘境 100% 挂钩可游玩 `B22` 奇遇！）** 并补织 `42` 条 `B08 ↔ B20` ＋ `160` 条 `B23 ↔ B20` 宏观劫潮核心人物桥。
- **全套八大门禁再度维持字面 `0 Error / 0 Warning` 大满贯 ＋ 工程构建与全套单测实测**：
  - `pnpm world:build`（`warnings: []`）＋ 增量 4,096 维 SiliconFlow `Qwen/Qwen3-Embedding-8B`（`embeddedViaApi=277`、`21,514/21,514`、`31,875` 条星簇向量桥梁）；
  - `pnpm lore:health -- --quick --json`（`Canon 0/0`、`G1–G6 0/0`、`G7 PASS`、`G8.1/G8.3 0/0`、`C1–C6 0/0`、`V4 Quality 0/0`、`b08NoB22Count=0`）＋ **完整 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`（`G8.2` `13,917,203` 对 4,096 维余弦对比 `0` err / `0` warn，`globalMaxCosine=0.88`、`b20FemaleMaxCosine=0.7828`、`b22SameSlotMaxCosine=0.8049`、`m1LegacyDowngraded=0`）** 全部字面 **`0/0`**；
  - `pnpm run typecheck` / `pnpm --filter @wuyu/web typecheck` / `pnpm run lint:deps`（`352` 模块 / `1,764` 依赖 / `0` 违规）/ `WUYU_ISOLATED_BUILD=1 pnpm build:web`（`7.28s`）/ `pnpm chronicle:export`（`475 KB`）/ `@wuyu/web` **`21/21` 文件 · `147/147` 用例（`0` React 警告）**/ 服务端核心回归（`v5-world-health` 2/2、`v5-annual-story-arcs` 1/1、`v5-story-arc-e2e` 7/7、`v5-story-continuity` 9/9、`v5-chronicle-export` 1/1、`c6-season-hierarchy` 15/15、`v3-year-summary-crisis` 14/14、`c4-front-pipeline` 23/23、`v2-s4-long-memory-v5` 14/14 `p95=4.795ms`、`v2-s2-persona-context` 18/18 `cold p95=0.120ms`、`v33-persona` 10/10）全绿。

---

## V5.0 Milestone 5 八大门禁字面 `0/0` 绝对大满贯与因果年鉴导出交付事实（2026-12-25 · PR #9 已合入 `main` `a37a2e1`）

- **全库最后 `42` 对 `B24` 高余弦传闻彻底解耦（`40` 条 Wave-8 重铸 ＋ `3` 条近重名标题改写与 `7` 处引用横扫）**：
  - 针对 PR #8 后仅余的 `42` 对 `B24` 同域 `G8.2` 柔提示（`(0.84, 0.88]`），逐对彻底重构讲古人身份、物证器物与利益冲突，并对最后 `3` 组近重名标题（`rumor.dongcang.m4_b24_03_14`、`rumor.nanman.m4_b24_20_04`、`rumor.zhongtian.m4_b24_31_07`）更名并全库横扫。
  - **史诗级全门禁字面 `0 Error / 0 Warning` 实测**：
    1. `node 世界观正典/validate_canon.mjs --json`：**`ok: true`（`0` err / `0` warn，12/12 卷，148,858 字，262/262 槽位）**
    2. `pnpm lore:validate --all --milestone M4`（**G1–G6**）：**`ok: true`（`0` err / `0` warn）**
    3. `validate_m1_graph_g7.mjs --all --milestone M4 --strict`（**G7**）：**`PASS`**（`21,252` 条、`78,494` 关系、`0` 孤岛、`0` `deg <= 1`、`seedCoverage=1.0000`、`branchCoverage=1.0000`）
    4. `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`（**G8.1 / G8.2 / G8.3**，基于 4,096 维 `Qwen/Qwen3-Embedding-8B` 全库 `21,514/21,514` 真实嵌入与 `31,888` 条星簇向量桥梁）：
       - **`G8.1`**：**`0` err / `0` warn**（`featureOver400=0`）
       - **`G8.2`**：**`0` err / `0` warn**（**`13,917,203` 对 4,096 维余弦对比零错误零警告**，`globalMaxCosine=0.88`、`b20FemaleMaxCosine=0.7828`、`b22SameSlotMaxCosine=0.8049`、`m1LegacyDowngraded=0`）
       - **`G8.3`**：**`0` err / `0` warn**（`maxNodeDegree=77`、`maxContainerDegree=65`）
    5. `check_story_continuity.mjs --strict`（**C1–C6**）：**`ok: true`（`0` err / `0` warn，`30/30` 弧、`72/72` 危机、`proseDrifts=0`）**
    6. `check_v4_quality.mjs --all --strict --fail-on-warn`：**`scanned=21338, 0 err / 0 warn -> PASS`**（`Q1–Q6` 全 `0/0`）
- **V5.0 因果年鉴静态导出器与「五域图鉴 · 因果主线」态势快筛/摘录复制**：
  - 新增零依赖 CLI [scripts/export_v5_chronicle.mjs](./scripts/export_v5_chronicle.mjs)（`pnpm chronicle:export`，默认导出至已忽略的 `out/v5/chronicle.html`，实测 `465 KB`，内含全部 `30` 条四幕主线、`72` 场危机、`12` 卷正典概览、宣纸/墨笺双主题与六域交互星图，严守公开层零密典泄漏与零 `——`）及回归单测 [tests/v5-chronicle-export.test.ts](./tests/v5-chronicle-export.test.ts)。
  - 在 `apps/web/src/codex/{story-arcs.ts,StoryArcs.tsx,codex.css}` 新增「全部主线 / 当前入局 / 含定期危机 / 含不定期危机」快捷态势胶囊与纯函数 `formatStoryArcChronicleMarkdown` 驱动的「复制因果摘录」按钮（零密层、零 `——`）。
  - **构建与测试实测**：`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web`（`7.32s`）/ `@wuyu/web` `21/21`（`145/145` 用例、`0` 警告）/ `v5-chronicle-export` / `v5-story-arc-e2e`（`7/7`）/ `v5-story-continuity`（`9/9`）/ `c4-front-pipeline`（`p95=22.169ms`）/ `v2-s4-long-memory-v5`（`p95=6.868ms`）/ `v2-s2-persona-context`（`cold p95=0.168ms`）全绿。

---

## V5.0 Milestone 4 `G8.2` 近邻解耦、五域 30 线全景星图与全六域四幕矩阵交付事实（2026-12-25 · PR #8 已合入 `main` `8ac6ebc`）

- **Wave-7 深度语义差异化与现代热词清零（`180` 条精修词条 ＋ 7 组标题/别名清扫）**：
  - 针对 `G8.2` 全库 1,391.7 万对 4,096 维余弦扫描检出的全部 `50` 对高余弦近邻（`2` 对 `B15` 功法、`5` 对 `B22` 同地奇遇、`8` 对 `B07` 同城地标、`35` 对 `B24` 同域传闻）逐对重构叙事切口、具体器物与利益冲突，同步清除全库最后 `131` 条现代/元叙事出戏词（`人设/圣母/加班/吐槽/真香/离谱/绷不住/安利/海王`）。
  - **4,096 维全库增量嵌入与完整 `G8` 实测**：`pnpm world:build`（`warnings: []`）＋ `Qwen/Qwen3-Embedding-8B --dim 4096 --no-send-dim` 增量新算 `174` 条达成 **`21,514/21,514`（`remainingPending: 0`，`31,894` 条星簇向量桥梁）**；完整 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict` 实测：**`G8.1` `0` err / `0` warn**、**`G8.3` `0` err / `0` warn**、**`G8.2` `0` err** 且关键指标全线突破——**`m1LegacyDowngraded: 7 → 0`**、**`globalMaxCosine: 0.8996 → 0.8800`**、**`b22SameSlotMaxCosine: 0.8519 → 0.8049`**、`b07_same_city_cos_warn: 8 → 0`、总告警自 `87` 锐减至 **`42`**（全为 `B24` 同域柔提示）；其余 **`validate_canon` / `G1–G6` / `G7`（`78,494` 关系、`seedCoverage=1`、`branchCoverage=1`）/ `C1–C6` / `check_v4_quality --all --strict --fail-on-warn`** 全部维持字面 **`0` err / `0` warn**！
- **五域 30 线全景因果星图 `StoryArcPanorama.tsx` 与全六域实库 7 用例四幕回归矩阵**：
  - 新增零外部依赖内联 SVG 组件 `apps/web/src/codex/StoryArcPanorama.tsx` 并接入 `StoryArcs.tsx`（顶部「清单详情」↔「五域星图总览」视图切换）：将全部 **30 条四幕故事主干弧** 按六域星簇排布、以贝塞尔细弧绘制全部 `crossArcLinks` 跨线因果、活档主线自带脉冲光晕与「第 X 幕」徽章，支持键盘/悬浮高亮邻接跨线与点击星点直跳详情。
  - 扩展 `tests/v5-story-arc-e2e.test.ts` 至 **全六域 7 条完整生产语料 E2E 用例**（覆盖东苍、西荒、南蛮、北海、中天、跨疆 6 条真实主线四幕递进与真实危机高潮 ＋ 同档并发双线无串味与切支回退复原），**`7/7` 全绿（`14.0s`）**。
  - **工程构建与性能复核**：`pnpm run typecheck`、`pnpm --filter @wuyu/web typecheck`、`pnpm run lint:deps`、`WUYU_ISOLATED_BUILD=1 pnpm build:web`（`8.20s`）、`@wuyu/web` 单测（`21/21` 文件 · `145/145` 用例 · `0` 警告）全绿；`[V2-S4 indexed snapshot]` **`p50=4.199ms / p95=5.005ms < 8ms`**、`[C4 window]` **`p50=22.798ms / p95=27.368ms < 50ms`**、`[V2-S2 parser]` **`cold p95=0.178ms < 0.200ms`**。

---

## V5.0 Milestone 3 全域 `G8.1` 零警、`G7.3` 双满贯与四幕实库闭环交付事实（2026-12-25 · PR #7 已合入 `main` `d601267`）

- **全库最后一批共情/劝善/热词清扫 ＋ `G8.1` 零警 ＋ `G7.3` 双 100% 满贯**：
  - 合入 Wave-6 **`286` 条**精修词条（覆盖 `B01–B24` 中 `21` 批），彻底重铸 `B10` 照心镜共情度化/劝善（`zhaoxin_mirror_empathy_protocol`、`qingchen_tea_zhaoxin_ladder`、`night_watch_envoy_mandate`、`repentant_wayfarer_leaf_sweeping_yard`）、`B09` 天庭微服劝善（`plainclothes_envoy_redline_protocol`、`plainclothes_case_chronicle`）、`B20` 崔忘川共情度化与全库 `傲娇/反差萌/软萌/萌娃/摸鱼/干饭/社恐/社牛/握手言和/冰释前嫌/化干戈为玉帛/绝不伤人/零风险/平安无事` 残留，并将全库全部 `31` 条 `G8.1 feature_over_400` 核心人物特征文本精炼压至 `<= 397` 字（完整保留纯血六组件与 `uniquenessTag`）。
  - 合入 **`REL-NEXUS-10.json`（`85` 条 G2 合规因果边）**：补齐最后 `6` 条 `B24 --seeds_event--> B22` 与 `37` 条 `B22 --branches_to--> B22|B08|B24` 及 `42` 条 `B23 --ripples_to--> B08` 跨幕天象-秘境因果桥，总关系升至 **`78,494`** 条，实现 **`G7.3` `seedCoverage = 1.0000`（`1,600/1,600`）与 `branchCoverage = 1.0000`（`1,890/1,890`）双 100% 满贯**。
  - **全门禁实测**：`validate_canon` `0` err / `0` warn；`G1–G6` `0` err / `0` warn；`G7` `PASS`（`0` 孤岛、`0` `deg <= 1`、`seedCoverage=1`、`branchCoverage=1`）；**`G8.1` `0` err / `0` warn（`featureOver400=0`）**；`G8.2`（`21,514/21,514` 4,096 维增量嵌入 `embeddedViaApi=250`、`31,919` 条星簇桥梁、`13,917,203` 对余弦比对）**`0` err `PASS`**；`G8.3` `0` err / `0` warn；`C1–C6` `0` err / `0` warn；`check_v4_quality --all --strict --fail-on-warn` `scanned=21338, 0 err / 0 warn -> PASS`。
- **实库四幕端到端演练、引擎防假跃迁修复、山河舆图↔因果主线联动与 `C4` 再提速**：
  - 新增 `tests/v5-story-arc-e2e.test.ts`：载入生产 `arcs.json`、`crisis-pools` 与东苍主线 `arc.dongcang.01_darkpeak_canal_and_silk` 真实词条闭环，验通 `Act 1 → 中立回合稳守 Act 1 → Act 2 → 真实危机 Act 3 → 余波 Act 4 → 切支回退复原`，并在演练中发现与修复了 `active_arc` 伏笔词条经 `turn_activations` 回流触发下一轮假跃迁的真实引擎漏洞（在 `story-arcs/index.ts`、`front.ts`、`engine/index.ts` 拆出分支作用域 `actSignalIds`，同时为 `preview` 补齐 `realm_visibility` 门限过滤）。
  - 打通「山河舆图 ↔ 因果主线」联动（`apps/web/src/atlas/{Atlas.tsx,catalog.ts,atlas.css}`、`apps/web/src/codex/{Codex.tsx,StoryArcs.tsx}`、`apps/web/src/stage/Stage.tsx`）：在舆图地域详情展示该域因果主线与活档「当前入局 · 第X幕」徽章，一键直跳图鉴因果主线详情并展开 `StoryArcGraph` SVG 星图。
  - 1M 字符总装热路径引入大串引用缓存与 `256KB` `encodeInto` 流式哈希（未放宽阈值）：实测 `[C4 window]` **`p50=22.384ms / p95=23.801ms < 50ms`**，`[V2-S4 indexed snapshot]` **`p50=4.239ms / p95=6.450ms < 8ms`**，`[V2-S2 parser]` **`cold p95=0.192ms < 0.200ms`**；`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web`（`8.19s`）/ `@wuyu/web` `21/21`（`145/145` 用例）/ 全仓 `103` 套件（`102/103` 混跑 + `v2-s2-persona-context` 单跑 `18/18`）全绿。

---

## V5.0 Milestone 2 全门禁字面零错零警与引擎/星图升级交付事实（2026-12-25 · PR #6 已合入 `main` `c13fd85`）

- **全库 24 批深扫重铸（累计精修 `2,133` 条词条 ＋ `1,419` 项关系补丁 ＋ `122` 条 `canon_facts` 补丁 ＋ `26` 组旧标题全库横扫）**：
  - **Wave-2/3（`1,046` 条）**：清零 `B21` 全部 `118` 条 `long_core` 与 `486` 条魔道/卫星人物词条、`B22` `173` 条奇遇与伏笔、`B20` `16` 条第四章双向互引、`B01–B19/B23` `108` 条深扫词条、`B24` `101` 条魔道传闻、`46` 条关键 `keys` 同步，补齐 `357` 条残余温情关系注记与 `515` 条 G2 合规枢纽边；
  - **Wave-4（`922` 条 ＋ `531` 条终极收口边 ＋ 正典/危机 P1 对齐）**：`CANONFIX-01..21`（`123` 条，降格柳霁衡为地仙万情研习仙官、修正 `27` 条 `B02` 地仙/天仙 `lifespanYears: null`、修正秦镇北 `faction_id: wy-v09-fac-005`、清扫 `B10` 阴司生前苦衷听证与残留 `云梦药泽`/热词）、`GEOV-01..50`（`480` 条 `B03/B07/B12/B13/B14` 深洗）、`CRAFTV-01..35`（`319` 条 `B15–B19` 深洗）、`REL-NEXUS-06..09`（`531` 条 G2 合规边，使全库 `24` 批 `21,252` 条词条达成字面 **`0` 个孤岛且 `0` 个 `deg <= 1` 单叶节点**，总关系达 **`78,409`** 条），同步修正 `世界观正典/01_`、`03_` 并以 `--build-index` 重建 `canon_index.json`，对齐 `content/crisis-pools/{periodic,irregular}.json` 三处 P1 细节；
  - **Wave-4.9 零警收官（`165` 条 ＋ 12 组改名 `378` 处横扫）**：彻底废除残余 `收孤寮`（重铸为 `寒崖铁槛童役棚`）、`孤星崖壁暖火避风客栈`（改为 `孤星崖壁收费石屋`）、`大雪融路义举`、`正魔合演/正魔并炉/把酒言欢/面冷心热/刀子嘴`、`B08` 9 条秘境温泉安全公园残留与全部 `63` 条 `C1` `proseDrifts` 警告。
- **全套内容与图谱门禁历史性「字面零错零警」实测**：
  - `node 世界观正典/validate_canon.mjs --json`：**`ok: true`（`0` err / `0` warn，12/12 卷，148,858 字，262/262 槽位）**；
  - `pnpm lore:merge --batch B01..B24 --sync-meta` `24/24` PASS ＋ `pnpm lore:index` `ok: true`（`21,514` 条、`262/262` 槽位）；
  - `pnpm lore:validate --all --milestone M4 --json`（**G1–G6**）：**`ok: true`（`0` err / `0` warn）**；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`（**G7**）：**`PASS`**（`21,252` 条、`78,409` 条关系、`0` 孤岛、`averageDegree=7.3361`、`seedCoverage=0.9963`、`branchCoverage=0.9804`）；
  - `node scripts/check_story_continuity.mjs --strict`（**C1–C6**）：**`ok: true`（`0` err / `0` warn，`proseDrifts: 0`，`B22` 铺垫率与后续链双 100%）**；
  - `node scripts/check_v4_quality.mjs --all --strict --fail-on-warn`：**`scanned=21338, errors=0, warns=0 -> PASS`**（`Q1–Q6` 全部 `0` err / `0` warn）；
  - `pnpm world:build`（`warnings: []`）＋ 增量 `4,096` 维 SiliconFlow `Qwen/Qwen3-Embedding-8B`（`--no-send-dim`）：新算 `2,106` 条、沿用 `19,408` 条，实现 **`21,514 / 21,514`（`remainingPending: 0`）** 并重筑 **`31,925` 条**跨类星簇向量桥梁；**完整 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`** **`PASS`（`G8.1` `0` err / `31` warn、`G8.2` `13,917,203` 对 4,096 维余弦对比 `0` err / `b20FemaleMaxCosine=0.7834`、`G8.3` `0` err / `0` warn / `maxNodeDegree=77`）**。
- **引擎 H1–H6 性能跃迁、PromptLens `storyTrace` 与 `StoryArcGraph` 纯 SVG 因果星图**：
  - **上下文与记忆热路径减负（未修改任何测试阈值，零语义删减，零迁移，维持 82 键 `API_CONTRACTS`）**：合并 SQL 表检与三层锚点 `UNION ALL`、FTS5 `OR` 预检快路、`WeakMap` 预编译语句、写时复制 `baselineForReplay`、BMP/ASCII `countText` 快路与 32KB 流式 `hashContext`；云端 4-vCPU 实测 `3,000` 回合记忆快照 **`p50=4.547ms / p95=6.812ms < 8ms`**（单跑 `p95=4.925ms`），1M 字符总装单跑 **`p50=26.974ms / p95=43.140ms < 50ms`**（28 文件混跑曾因 GC 抖动录得 `50.032ms`，紧接单工复测 `43.140ms` 全绿）。
  - **PromptLens `storyTrace`**：扩展 `packages/shared/src/prompt-lens.ts` 与 `apps/server/src/engine/prompt-lens.ts`，覆盖 `recorded`/`frozen`/`preview` 三态，在 `projectLens` 精确透出公开层 `【当前因果主线与势局脉络】` 并严格保持 `在场人物意图`/`未明线索` 遮蔽与字符数 100% 守恒；前端 `apps/web/src/lens/PromptLens.tsx` 新增可折叠新中式卡片「因果主线与激活追踪」。
  - **`StoryArcGraph` 区域因果星图**：新增零外部依赖内联 SVG 组件 `apps/web/src/codex/StoryArcGraph.tsx`，在「五域图鉴 · 因果主线」直观呈现中心主线、朱砂危机节点、赤金虚线跨线跳转与青碧图鉴锚点。
- **全仓构建与测试实测**：`pnpm run typecheck`、`pnpm --filter @wuyu/web typecheck`、`pnpm run lint:deps`（`351` 模块 / `1,755` 依赖 / `0` 违规）、`WUYU_ISOLATED_BUILD=1 pnpm build:web`（`1,959` 模块、`7.80s`）全通；`@wuyu/web` 单工测试 **`21/21` 文件 · `144/144` 用例全绿（0 React 警告）**；root `tests/*.test.ts` 三波单工实测覆盖全部 **`81` 文件**（Wave 2 `28/28` / `484` 过、Wave 3 `25/25` / `255` 过 `9` 跳过、Wave 1 `27/28` 仅 `c4-front-pipeline:621` `50.032ms` GC 抖动，紧接单跑 `c4-front-pipeline` `23/23` `p95=43.140ms` 全绿；含 `v5-story-continuity.test.ts` `9/9` 与 `v2-s4-long-memory-v5.test.ts` `14/14`）。

---

## V5.0 Milestone 1 故事连贯性与因果主线交付事实（2026-12-25 · PR #5 已合入 `main` `3cfb647`）

- **30 条四幕区域/跨疆故事主干弧与因果图谱贯通**：
  - 新建纯公开层故事主干弧注册表 [content/story-arcs/arcs.json](./content/story-arcs/arcs.json)：共 **30 条四幕主干弧**（东苍/西荒/南蛮/北海/中天各 5 条 + 五域跨疆 5 条），**100% 覆盖全部 `72/72` 定期与不定期危机池**（反派与势力覆盖缺口双归零），并补织 **`369` 条主干弧 CSR 图谱脊梁边**（`30/30` 弧第 1→2→3→4 幕相邻承转全贯通）。
  - 全库因果与一致性重构：合入 **`594` 条精修词条**（覆盖 `B01–B24` 全 24 批，根除角色-卫星割裂、`46` 处人物-宗门阵营倒挂、`33` 条 V1 教条旧标题及全库 `84` 处旧名引用、以及 `149` 条深层隐性「前六境缓退/双使兜底/正魔互济/同炉煮雪」残留）、**`2,653` 项关系图谱操作**（清空 `C2` 全部 `1,162` 处病边、补织六域 `1,578` 条 `B24→B22→B22→B23` 因果链 + `369` 条主干弧边 + `15` 条战力穿帮边，总关系达 `77,363` 条）与 **`27` 条 `canon_facts` 补丁**；将 `B22` 奇遇传闻铺垫率（`0.582 → 1.000`，`1,890/1,890`）与后续链率（`0.583 → 1.000`，`1,890/1,890`）双双拉满至 **100%**，`B22→B23` 宏观升级链由 `27` 增至 **`265`**。
  - 新增永久连贯性门禁 [scripts/check_story_continuity.mjs](./scripts/check_story_continuity.mjs)（`pnpm lore:continuity`，`C1–C6` 六维校验）：总错误由基线 `1,442` 项彻底清零至 **`0 error（ok=true）`**（`C2/C3/C4/C5/C6` 全 0 错误；`C1` 仅留 `48` 条非阻断关联词条提示）。
- **故事主干弧运行期引擎、开局修复与 Web UI「因果主线」页**：
  - 共享契约与引擎：新增 `packages/shared/src/story-arcs.ts` 与 `apps/server/src/domain/story-arcs/index.ts`；在 `engine/pipeline/front.ts` 将活跃危机反派/势力与命中主干弧的当前/下幕锚点合并汇入 `activate(..., { activeArcSourceRefs })`，并在 `context/layout/front.ts` 的 Z4 导演简报注入纯公开层 `【当前因果主线与势局脉络】`（含密层剥离与紧窗逐级退让，零数据库迁移、不改 82 键 `API_CONTRACTS`）；新增只读 `GET /api/story-arcs`（支持 `?region=&scope=&saveId=` 活档当前入局态）；修复 `apps/server/src/domain/opening/index.ts` 中 `npc.nanman.yan_honglian` 与 `npc.nanman.bai_zhixian` 两处地点 ID 错配并补强高危魔修过滤。
  - 前端新页面：在「五域图鉴」（`apps/web/src/codex/StoryArcs.tsx` / `Codex.tsx` / `codex.css`）新增新中式只读「因果主线」标签页，支持七域/格局/全文筛选、四幕时间轴、真实代价与跨线跳转，以及当前存档「当前入局 · 第X幕」置顶高亮。
- **全门禁、4,096 维增量嵌入与全仓单工测试实测**：
  - `pnpm lore:merge --batch B01..B24` `24/24` PASS；`pnpm lore:index` `ok: true`（`21,514` 条、`262/262` 槽位）；`pnpm lore:validate --all --milestone M4`（**G1–G6**）：**`ok: true`（`0` err）**；`validate_m1_graph_g7.mjs --all --milestone M4 --strict`（**G7**）：**`PASS`**（`77,363` 条关系、`0` 孤岛、`seedCoverage=0.9963`、`branchCoverage=0.9799`）；`check_story_continuity.mjs --strict`（**C1–C6**）：**`ok: true`（`0` err）**；`check_v4_quality.mjs --all --strict`：**`0` err**（`Q1–Q5` 全 0 err/warn，余 `118` 条 `B21` `long_core` 排入 PR #6 清零）。
  - `pnpm world:build` ＋ 增量 `4,096` 维 SiliconFlow `Qwen/Qwen3-Embedding-8B`（`--no-send-dim`）：完成 **`21,514 / 21,514`（`remainingPending: 0`）** 全库嵌入并重建 **`32,044` 条**跨类星簇向量桥梁；**完整 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`** **`ok: true`（`G8.1` `0` err、`G8.2` `13,917,203` 对 4,096 维余弦对比 `0` err / `b20FemaleMaxCosine=0.7834`、`G8.3` `0` err / `0` warn / `maxNodeDegree=77`）**。
  - 工程与测试：`pnpm run typecheck`、`pnpm --filter @wuyu/web typecheck`、`pnpm run lint:deps`（`347` 模块 / `1,735` 依赖 / `0` 违规）、`WUYU_ISOLATED_BUILD=1 pnpm build:web` 全通；`@wuyu/web` 全套前端单测（含新增 `story-arcs.test.tsx`）全绿；全仓 `tests/*.test.ts` 单工实测 **81/83 套件全过**（含新增 `v5-story-continuity.test.ts` 8/8、`v26-opening-heroine.test.ts` 4/4、`v26-opening-role-position.test.ts` 6/6、`lp-compose.test.ts` 6/6、`v33-persona.test.ts` 10/10），仅 2 条既有云端 4-vCPU 并发负载下的微基准超阈值（`v2-s4-long-memory-v5.test.ts:629` `14.08ms` vs `<8ms`、`c4-front-pipeline.test.ts:621` `63.71ms` vs `<50ms`，均未放宽阈值，已规划于 PR #6 落地上下文懒清洗与校验快路径专项减负）。

---

## V4.0 Wave-4 全库终验闭环与待驾驶员核验边界（2026-12-25 · PR #4 已合入 `main`）

- **全库 24 批词条、关系与档案事实彻底清零**：合入 Wave-4 `617` 条改写词条（含 `B20` `173/173` 与 `B21` `540/540` 全量魔道角色、非魔 V1 `嘴硬心软/护短/正魔互` 清理、非角色 `Q4b/Q2.ai_soft` 清理与 `G8.2` 碰撞词条 `rumor.beihai.m2_rum_206` 改写）及 `994` 条关系说明 / 档案事实 / `B20` 章节标题补丁。
  - `node scripts/check_v4_quality.mjs --all --strict` 实测（`21,338` 条）：**`0` error、`0` 非长度警告**（`Q1–Q5` 均归零，仅保留 `121` 条 `B21` `long_core` 非阻断长度提示）。
  - `node 世界观正典/validate_canon.mjs --json`：`ok: true`（`12/12` 册、`148,826` 字、`262/262` 槽位、`0` err / `0` warn）。
- **真实 4,096 维全库向量化、星簇桥梁与 G1–G8 全通**：
  - `pnpm world:build` ＋ `pnpm world:embed -- --channel siliconflow --model Qwen/Qwen3-Embedding-8B --dim 4096 --no-send-dim` 实测完成 **`21,514 / 21,514`（`remainingPending: 0`）** 全库 `4,096` 维真实嵌入，并重建 **`32,135` 条**跨类星簇语义桥梁。
  - `pnpm lore:merge --batch B01..B24 --check` `24/24` 通过；`pnpm lore:index --check` `ok: true`（`21,514` 条、`262/262` 槽位）；`pnpm lore:validate --all --milestone M4`（G1–G6）`ok: true`（`0` err）；`validate_m1_graph_g7.mjs --all --milestone M4 --strict` PASS（`75,432` 条关系、`0` 违规）；**完整全库 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`** **`ok: true`（`G8.1` `0` err、`G8.2` 全库 `13,917,203` 对 `4,096` 维余弦对比 `0` err / `b20FemaleMaxCosine=0.7834` / `rumorMaxCosine=0.88`、`G8.3` `0` err / `0` warn）**。
- **工程构建与 Vitest 100 套件单工全测**：
  - `pnpm run typecheck`、`pnpm run lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`7.29s`）全通。
  - `TMPDIR=/dev/shm pnpm test --maxWorkers=1`（分 3 批覆盖全仓 `100` 测试文件 / `1,159` 用例）：**`99/100` 文件全部通过（`1,149` 通过、`9` 门控跳过）**；唯一未过仍为 `tests/v2-s4-long-memory-v5.test.ts:629` 在云端 4 vCPU 共享容器上 `3,000` 回合快照 `p95 = 9.319 ms` 高于 `< 8 ms` 阈值（未篡改阈值）。
- **未代签 / 待驾驶员实机验证项**：
  1. 真实付费 LLM API 驱动的多回合开局、魔道分叉、死斗因果与长线记忆实机叙事手感抽检；
  2. 本地浏览器 / 手机端界面实机交互走查；
  3. 本地物理机复跑 `tests/v2-s4-long-memory-v5.test.ts:629`（`driver-accepted: pending`）。

---

## V4.0 Milestone 1 已交付与验证事实（2026-12-24 · PR #3 已合入 `main`）

- **13 册世界观正典 V4.0 封版**（`世界观正典/00_`–`12_.md`）：共 `148,826` 字、`262` 条目 / `262` 槽位；`node 世界观正典/validate_canon.mjs --json` 实测 `ok: true`（`0` err / `0` warn），`node scripts/check_v4_quality.mjs --canon --strict --fail-on-warn` 实测 `0` err / `0` warn。彻底确立“执念中性无善恶、天道大衡非凡界保姆、反派绝无苦衷洗白、正魔尖锐对立、冲突与日常温情各有沉重代价”。
- **V4 引擎、开局与核心文案重构**（`apps/`、`packages/`、`content/z1-core.md`、`content/pace-table.json`、`tests/v4-engine-stakes.test.ts`）：新增关系最高敌对阶梯 `nemesis`、死斗/业果双端生死同步（`life.end` ↔ `world_overlay('alive','false')`）、败北背叛/血仇记录（`betrayal`/`blood_feud`/`cost`）、真实代价预设 `realStakes` 与魔道分叉开局；`pnpm run typecheck`、`pnpm run lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）与 `pnpm build:web`（`1,955` 模块、`7.35s`）全部通过，`check_v4_quality --z1 --strict` 为 `0` err / `0` warn。
- **M1 词条与双危机池合入与全门禁复验**：合入 `1,763` 条目变更（涉及 `B01`–`B24` 共 `304` 个分片）及 `72` 条双危机池（`content/crisis-pools/` `periodic.json` / `irregular.json`），同步补齐关系说明与 G4/G6 泄漏词清理。
  - `pnpm lore:merge --batch B01..B24 --check`：`24/24` 通过；`pnpm lore:index --check`：`ok: true`（`21,514` 条、`262/262` 槽位绑定）。
  - `pnpm lore:validate --all --milestone M4 --json`（G1–G6）：**`ok: true`（`0` error）**；`validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`ok: true`（`0` 违规）**；`validate_vector_rerank_g8.mjs --all --milestone M4 --skip-vectors --strict`：**`ok: true`**（G8.1 `0` err / `41` warn，G8.2 跳过待全量 4,096 维嵌入，G8.3 `0` err / `0` warn）。
  - `check_v4_quality.mjs --all --strict`（M1 基线）：`B01–B19`、`B21–B24`、`canon`、`crises`、`z1` 均已清零（`0` err）；仅剩未轮到精修的 `B20` M3/M4 分片 `173` 个 error（`111` 处 `ch4` 标题漂移 + 少量 `Q2`/`Q4`/`ch3`）排入 Wave-4 彻底清零。
- **Vitest 全量单工实测与云端边界（100 套件 / 1,159 用例）**：
  - 在 `TMPDIR=/dev/shm pnpm test --maxWorkers=1` 下跑完 `100` 个测试文件：`99/100` 文件全部通过（`1,149` 通过、`9` 门控跳过）。
  - 唯一未通过用例：`tests/v2-s4-long-memory-v5.test.ts:629` 在当前 4 vCPU 共享云端容器上 `3,000` 回合快照 `p95 = 10.589 ms`（`p50 = 7.712 ms`）高于 `< 8 ms` 阈值（同条探针负载 `1,072 < 6,000 tokens` 及全部 13 个功能测试通过；未放宽阈值，需在本地物理机复跑该微基准）。
- **Wave-4（PR #4 待完成边界）**：完成剩余 `B20` / `B21` 魔道角色精修、配套 `lore_relations[].note` 温情残余补丁与 `B20` 全部 `173` 处残留清零；执行真实 4,096 维 `Qwen/Qwen3-Embedding-8B` 全库向量化、重筑 `world_master.db` 星簇图谱桥梁并跑通完整 G8.2 余弦碰撞校验；保留真实付费 LLM 对局与本地真机验收待驾驶员最终拍板。

---

## V3.3 当前接手点

先读[总设计案](./总设计案.md)与[原蓝图索引](./蓝图集/BLUEPRINT_INDEX.md)。本次在 BP-03 内联动 BP-02，未增设权威子蓝图。命令 `pnpm dev`，打开 [本机游戏](http://127.0.0.1:5173/)。快速入口见 [README](./README.md)，[实测图册](./out/v33/试玩图册.html)和[好友私服开服指南](./部署示例/好友私服/开服指南.md)。

| 驾驶员要求 | 实现与试用方法 |
|---|---|
| 提示词透镜 | 打开左侧「透镜」或「回合详情 → 提示词透镜」。看主笔交给通道前的分段消息，支持分类、检索、复制、用量和 22 个角色底稿。下回预览不调用模型，历史、实时检索和导演简报在真实落笔时加入。隐藏资料由服务端遮蔽。常规回合从冻结稿回读，开场和续写等无独立冻结稿的请求依赖当前进程的有界缓存。 |
| 四份指定预设 | 原件在本机 `local-presets/`，已按摘要和字节复核。Eclipse 201 项，Ny-Gemini 104 项且有两套编排，v0.85 共 104 项，我即浪潮 163 项。默认主编排分别启用 65、39、48、86 项。原件未编排的模块单列。入口在「行文预设 → 酒馆预设」及入世帖。支持开关、顺序、深度、改写、采样、常用变量、随机宏和草稿预览。每档分套保存修改。 |
| OpenAI Responses | 通道选择 `openai_responses`，生成使用 `/responses`，支持流式、非流式、结构化返回、工具参数、拒答、截断、探活、取消和降级。通道对话与向量、精排服务分开。保留另三种协议。 |
| 报错日志 | 「模型设置 → 报错日志」。本机服务最多 250 组，浏览器同标签页最近 60 组，连续同类错误合并。只写入允许的类别、状态码、角色、计时等字段，能筛选、复制、导出和清空。 |
| 五域图鉴 | 默认本局见闻，可切公开全书。只读查询、按地域和分类浏览、翻页、名称和简介检索、关联跳转。见闻以本分支已采用回复、当下场景等证据为准。公共范围受境界、剧情与密辛限制。 |
| 捏人和常驻世界书 | 独行和初见都保留。新增 17 个可选人设字段、模板导入导出和草稿接续。手写人设在建档时写到本档 `dynamic_lore` 的 `player.identity`，已有相应设定的旧档在打开时补建。该条目独立于 NPC 检索，排除普通向量任务。可从「道果心境 → 玩家世界书」或「日录与记忆 → 动态词条」查看。 |

**防失忆机制**　让原设和亲笔校准直达主笔的固定区域。司书复用已选正文的现有任务，提炼最多 6 个经原文核对的重点。短字段保留整句，避免摘掉否定和条件。经历须为主角参与、可核对的原句。主笔带入当前分支最近 12 条有效经历，隐藏、改写、切支时重核来源。手动整理会请求一次司书任务，可能产生费用。自动填词条关闭时手动整理仍可用，司书整体停用时原设仍在。普通换稿复用冻结上下文，需要立刻用新资料时选重建换稿。仅存证收到资料，不能保证线上模型永远不忘。

**适配边界**　四份附件按资料处理，未执行其 JavaScript、任意正则、EJS、远程导入或日志上传。保留五域的事实优先级、知情边界、正文对白格式。可识别正文、行动选项、时间栏、随文摘要并隔离内部草稿。插件专属界面和行为未逐项复刻。默认维持五域无额外输出上限，用户可选原件上限。换机需带上有权使用的本机原件，或用 `node scripts/import-preset-packs.ts "原件目录"` 恢复。

### 已完成验证

| 项目 | 最终实测 |
|---|---|
| [类型](./out/v33/types14.log)与[分层守卫](./out/v33/lint14.log) | `pnpm typecheck` 退出 0，`pnpm lint:deps` 检查 348 个模块和 1,741 条依赖，0 违规。共享接口 82 项。 |
| [全仓复跑](./out/v33/full-2.log) | `pnpm test --maxWorkers=1`，99/99 文件、1,150/1,150 测试通过，446.12 秒。前一轮测试过程中代码仍在改动，两个协议用例失败，一项 NPC 别名测试超时。定向和全仓复测都通过，未提高该用例时限。 |
| [长局验证](./out/v33/fresh14.log) | 3,000 回合模拟档重载后，8,192 字窗口内实际带入 8,180 字，略过 2,763 项。常驻玩家世界书 341 字，可见原设、司书提要和亲笔校准，出现一次。 |
| [完整生产构建](./out/v33/web-production.log) | `pnpm build:web` 含原有场景图。首次受系统临时文件占用影响，之后将当前命令的 TEMP、TMP 和 TMPDIR 指向项目 `out/v33/temp` 重试成功。最大脚本 275.64 kB。 |
| [词条索引](./out/v33/lore-index.log)与[公开图鉴](./out/v33/codex-bench/read-only.json) | `pnpm lore:index --check` 核对 21,514 条、24 批、262/262 槽位。隔离世界库副本的青溪书城炼气档 5 条见闻，公开 19,613 条、37 类，按每页 60 条查完 327 页并逐条核对详情。含 839 条带密档的公开部分，规则检查未发现泄漏、越权引用或重复缺项。搜索 P95 为 5.16 毫秒，详情 P95 为 0.28 毫秒。 |
| [Chrome](./out/v33/browser.json)与[Edge](./out/v33/mobile.json) | 生产前端、隔离服务、真实世界库副本与离线模拟模型。36 张截图、110 组额外页面尺寸检查，覆盖 320 至 2560 像素。Chrome 主流程包含故意让模型返回 401、本机返回 502 的日志测试。Edge 无页面错误。已核对人设与预设进入同一条 Responses 请求、回合透镜、原句续记、重载和模板导入导出。 |
| [好友私服本机演练](./out/v33/dual-evidence.json) | 两个进程、两个独立目录、模拟私网身份。44 项检查通过，包含身份不符、跨端口请求、通道设置保护、跨实例访问和事件流。两个进程各自启动峰值约 1.6 GiB。[入口补验](./out/v33/private-ingress.json)覆盖模拟 HTTPS 域名、静态资源、配置样例、请求大小限制和凭据隔离。未在服务器上线。 |

工程材料按 Gemini 插件路径核对，资料库快照 2026-08-18。路由 `orchestrate-project-blueprint`、`rewrite-natural-prose`、`worldbook-design-and-writing`，读入 ST-A0、ST-A3、ST-A4，未选用目录素材。参考[提示词编排](https://docs.sillytavern.app/usage/prompts/prompt-manager/)、[文本宏](https://docs.sillytavern.app/usage/core-concepts/macros/)、[故宫藏品总目](https://zm-digicol.dpm.org.cn/cultural/list)的目录筛选、[OpenAI Responses 协议](https://developers.openai.com/api/docs/guides/migrate-to-responses)与[流式事件](https://developers.openai.com/api/docs/guides/streaming-responses)。外部页面以文本规则和目录结构为参考，未移植其设计资产。

### 下一道门

未连接真实付费模型、未用用户正式旧档写入测试、未验证真实手机和隔夜、未在 Linux 或真实 Tailscale 网络演练、未代签驾驶员验收。未购买、部署、对外传输、提交或推送。先用两位真实账号验收私网隔离，再根据费用预算接模型。用户尚未指定模型服务商的实际额度或云主机地区。

## V3.2 续接原文

> 最后更新 2026-12-16。**V3.2（Batch 3：百万 Token 上下文与无默认输出上限、开场兜底/日志修复与过期绑定提示、独立 `scribe` 并发池与第 22 角色司书 `lore_scribe` + 执念动态流转小修）已在 V3.1 之上于本地工作区完工，零数据库迁移（维持 V9）、零新增依赖、尚未执行 Git 提交/推送（上次推送基线为 V3.0 `b1dde6f`），等待驾驶员亲测验收与授权提交**。

---

## V3.2 完工总览（2026-12-16，基于本地 V3.1）

### 1. 已交付成果
1. **Batch 3：全场景百万窗口、删除默认输出上限与独立 `scribe` 并发池（`codex-6.3-astra`, `persistent`）**：
   - **零数据库迁移**：维持 V9（不动 `save-v1..v9.sql`、`content/z1-core.md`、`content/lore-packs/`、`content/crisis-pools/`、`世界观正典/`、`data/world_master.db` 与 `data/saves/`），复用 `dynamic_lore`、`dynamic_lore_fts`、`dynamic_lore_vectors`、`world_overlay`、`agent_tasks`、`proposal_queue` 与 `state_deltas`；
   - **全场景放开至 100 万 Token**：`ASSUMED_MODEL_WINDOW_TOKENS`、`DEFAULT_MODEL_WINDOW_TOKENS`、`DEFAULT_BUDGET_CHARS`、`narratorSoftExcerptTokens` 与全部 22 个角色默认 `focusTokens` 统一为 `1,000,000`；取消人为 `.max(...)` 校验与旧配置 `budgetChars: 15000` 压窗；移除日录（100 万 / 10,000 条）、危机（100 万）、主笔历史 14 轮阶梯上限（保留每 4 轮推进的 `BP3` 缓存断点）、传音 10 封、记忆探针 5,300/5,999、传闻、年度天道、向量/精排与人物场景摘录等多处隐性截断；保留相关性筛选、关系阶段、密辛权限与送达边界；
   - **删除默认输出上限并修复开场/日志/绑定**：移除开场 `900`、精炼 `800/2000`、探活 `1024` 与全部 22 角色默认 `maxOutputTokens`（统一 `undefined`）；OpenAI 兼容与 Gemini 在未设上限时不传输出上限字段；Anthropic 因原生协议必填 `max_tokens`（缺省报 HTTP 400）发送协议回退值 `64,000`（已在代码与界面标注）；修复 `apps/server/src/engine/index.ts` 开场误拒（不再因软命中、常见词、`—` 或略短地名回退本地模板，保留拒答/空文本/`<40`/硬命中/泄密守卫），补充脱敏 `[opening]` 与 `app.onError` `[api]` 日志及 `SaveOpeningResponse.fallbackReason`；在 `Assignment.tsx` 与 `Channels.tsx` 新增过期模型覆盖提醒与一键「清除覆盖，跟随默认」；
   - **独立 `scribe` 并发池与第 22 角色 `lore_scribe`（司书·填词条）**：`scribe` 配置默认 `{ enabled: true, maxParallel: 2, autoFillTables: true, autoFillLore: true }`，同引擎跨存档共享且与前台/`backgroundMaxParallel` 隔离；`extractor`（填表）与 `lore_scribe`（填词条）共用该池，绝不阻塞聊天与跨年，跨年收束时单槽模式下 `extractor` 可优先让位；新增 `lore.create` / `lore.delete` 状态操作、保护玩家手改/删除不被晚到写入覆盖、序列化前逐字段密辛扫描；新增 4 条接口（`GET/PATCH/DELETE /api/saves/:id/dynamic-lore(/:loreId)`、`POST /api/saves/:id/lore-scribe/run`），并在 `GET /api/saves/:id/memory-tasks` 附带 `scribePool`；`Almanac.tsx` 新增第 5 页 `apps/web/src/almanac/DynamicLore.tsx`；
   - **本机模型配置清理**：按驾驶员要求清理 `data/config.json` 中残留的 `roles.narrator = deepseek-flash` 覆盖（`roles: {}`、`families: {}`、`defaults: { channel: 'main', model: 'gpt-6.3-astra', fallback: [] }`），保留通道密钥与 `siliconflow-embed`；不提交 `data/`。
2. **执念动态流转小修（主代理直接施工，零数据库迁移）**：
   - **公开流转轨迹**：`packages/shared/src/state.ts` 为 `EntityStateSchema` 新增可选 `obsessionHistory`（最多 10 条 `{ from, to, polarity? }`），并将 `'system'` 加入 `DELTA_POLICY['obsession.shift']`；`apps/server/src/domain/state/read/index.ts` 在 `obsession.shift` 文本变化时追加轨迹（绝不写入或暴露后台 `op.why`），同文改极性不重复记轨，换文且未给极性时清除旧极性；
   - **主笔上下文注入**：`apps/server/src/context/layout/front.ts` 在玩家无极性且无历史时保持原格式 `执念「...」` 不变；有极性或历史时注入 `当下执念「...」（极性；曾执：最近 3 条）`；在场 NPC 若发生过执念流转，在 `actorText` 附加 `现执念「...」（极性）`；
   - **6 处核心提示词微调**：`front-prompts.ts`（`narrator`、`npc_intent`、`tiandao_judge`）、`memory-prompts.ts`（`extractor`、`lore_scribe`）与 `world-prompts.ts`（`actor.npc`）各补 1 句明确执念会随经历动摇、深化、转向或放下（0 破折号）；`extractor` 明确正文有明证时发 `obsession.shift`，`lore_scribe` 明确已有母库人物公开转向可用 `overlays` 记入 `content_note` / `public_append`；
   - **玩家亲手改写与轨迹展示**：新增第 71 条 API `PATCH /api/saves/:id/obsession`（经 `ledger-writer.ts` 单写入口事务落账，拒绝空白输入，同文同极性跳过写入）；`apps/web/src/stage/Scrolls.tsx` 与 `Stage.tsx` 在「道果心境」执念卡新增「改写执念」内联表单（支持正/中/负极性与空输入校验）及折叠「流转轨迹（n）」。

### 2. V3.2 实测验证记录（2026-12-16）
> 说明：以下明确区分 **Batch 3 全仓验证（执念小修前）** 与 **执念小修后定向复验**，未把定向复验冒充为小修后的全仓 91 文件重跑。

| 阶段 / 验证项 | 实测结果 |
|---|---|
| Batch 3 · `pnpm typecheck` | ✅ 退出码 0（11.20s） |
| Batch 3 · `pnpm lint:deps` | ✅ 退出码 0（313 模块、1,595 依赖、0 违规，7.58s） |
| Batch 3 · `pnpm test --maxWorkers=1`（全仓） | ✅ 退出码 0（**90/90 文件、1,058/1,058 项通过**，447.61s；较 V3.1 新增 38 项：后端 32、前端 6；3,000 回合记忆快照 P95 `7.344 ms`、混合召回 P95 `1.326 ms`） |
| Batch 3 · `WUYU_ISOLATED_BUILD=1 pnpm build:web` | ✅ 退出码 0（1,932 模块，6.17s） |
| Batch 3 · `pnpm lore:index --check` | ✅ 退出码 0（21,514 条、24 批、262/262 槽位绑定） |
| 执念小修后 · `pnpm typecheck` | ✅ 退出码 0（0 错误） |
| 执念小修后 · `pnpm lint:deps` | ✅ 退出码 0（**313 模块、1,595 依赖、0 违规**） |
| 执念小修后 · 定向回归测试（15 文件） | ✅ 退出码 0（**15/15 文件、216/216 项通过**：首批 9 文件 156 项含新增 `tests/v3-2-obsession-flow.test.ts` 5 项，补跑 6 文件 60 项；其余 76 个测试文件仅在 Batch 3 全仓中跑过，小修后未重跑） |
| 执念小修后 · `pnpm build:web`（正常完整模式） | ✅ 退出码 0（含全部实景画，**2,268 模块，8.71s**；1 条 Vite 软提示：主 JS 包 `506.18 kB` / gzip `164.09 kB` 略超 500 kB 默认提示线） |
| 执念小修后 · 文风/编码/边界 | ✅ 14 个编辑与新增文件 0 破折号、0 UTF-8 BOM；0 越界改动（`save-v1..v7.sql`、`save-v10.sql`、`content/z1-core.md`、`data/`、`assets/`、`素材/`、`世界观正典/`、根 `package.json` 均未动） |

- **既有测试断言/快照变更（执念小修）**：`tests/shared.test.ts` 补入 `'PATCH /api/saves/:id/obsession'`；`tests/v3-1-presets-and-prompts.test.ts` 接口数由 `70` 改为 `71`；`tests/__snapshots__/context-assembly.test.ts.snap` 随 `narrator` 新增 54 字执念提示更新（`A` 槽 `118 → 172`、`used` `538 → 592`、`contextHash` `0bfe8e94... → 4e869e6d...`）。Batch 3 的断言与 8 份探活录制变更详见当次施工报告。

### 3. V3.2 显式未验证边界与下一道门
- **尚未验证**：① 执念小修后全仓其余 76 个测试文件未重跑（仅在 Batch 3 全仓跑过 90 文件 / 1,058 项）；② Batch 3 与执念小修后的真实浏览器视觉与交互检查（此前仅在 V3.1 做了 `http://127.0.0.1:5173/` 只读冒烟）；③ 真实付费大模型（含 `gpt-6.3-astra` 与 Anthropic `64,000` 协议回退值对个别小输出上限模型的兼容性、百万窗口长输入与自动 `lore_scribe` 费用表现）；④ 真实 `data/saves/` 历史旧档长期试玩、真实隔夜 `04:00` 切日与实体手机真机触控；⑤ 驾驶员最终亲测验收（`driver-accepted` 保持 `pending`）。
- **Git 状态**：自 V3.0 `b1dde6f` 以来，V3.1（Batch 1+2）与 V3.2（Batch 3 + 执念动态流转小修）全部改动均保留在本地工作区，**未执行 `git commit`、`git push` 或对外发布**（注意 `assets/`、`素材/`、`data/` 不应提交）；待驾驶员试玩确认并明确授权后再提交推送。

---

## V3.1 完工总览（2026-12-15 ～ 2026-12-16，基于 `b1dde6f`）

### 1. 已交付成果
1. **Batch 1：上下文管理与总结系统深度审查与 43 项修复（`codex-6.3-astra`, `max` 审查 + `persistent` 修复）**：
   - 基于只读全链路审查（总评 5.2/10，识别 2 P0 / 17 P1 / 26 P2 / 6 P3），一次性修复全部 **P0（2/2）+ P1（17/17）+ 指定 P2（18/18）+ 指定 P3（4/4）+ 额外隔离（2/2）= 43 项**；
   - 新增增量迁移 `apps/server/src/infra/db/migrations/save-v8.sql`（5 张旧表新增 16 列、新建 `memory_provenance` 表与 6 个索引；不动 `save-v1..v7.sql`）；
   - 关键修复：日录与偏好 `revision` 乐观锁（409 冲突保护与本地草稿留存/新版对照）、原始无 C5 `input_json` V4 存档兼容与单档故障隔离、跨年末轮 800ms 提取收束、跨 `04:00` 逐日补卷、手改标题后新增经历进待合并区不冻结、编辑/隐藏正文后派生记忆失效与 `spoiler_risk` 重洗、场幕压缩失败退避重试与超窗拆半、停笔半截回复统一隔离（保留合法开场白）、离线总结分桶防时间流水顶掉对话、历史传闻分级限额并移出不可裁剪固定前缀、真实主笔 `assembleFrontLayout()` 补齐最近历史硬保底、设置页区分通用额度与实际 `narratorExcerptTokens`（4,500）并拒绝零输入窗口、模型精炼改为结构化证据输入 + 确定性事实校验 + 泄漏扫描、年度天机录绑定结算节点隔离分支、年度推演补本年公开摘要与远方 NPC 独立记忆查询、年度天道世界书分项预算与降级回执、`frontScenePrefix()` 复用 `publicReferenceAllowed()`、手改日录 XML 数据围栏与边界声明、非核心前置角色显式默认超时与 `disableTimeout` 选项、日录精炼持久化到 `agent_tasks`、共享选卷/排序/截取函数、SSE `summary_updated` 与 `sessionStorage` 草稿恢复、生产版脱敏公开回合回执接口（解除 80 条映射限制）、FTS 分支补查与双字人名匹配、大词条世界书逐级降级不打断后续条目、停用记忆压实停止空转轮询、剥离公开关系 `notes` 与心境 `moodNote`、浏览器传音收件箱按 `saveId` 隔离；
   - 按约定延后项（留待后续批次）：`P2-03`（跨世 L2/L3 自动折叠）、`P2-06`、`P2-09`、`P2-18`、`P2-20`、`P2-21`、`P2-22`、`P2-25`、`P3-04`、`P3-06`（拆分 `ledger-writer.ts`）。
2. **Batch 2：模块化预设、全 21 角色提示词升级与智脑式记忆中心（`codex-6.3-astra`, `persistent`）**：
   - 新增增量迁移 `apps/server/src/infra/db/migrations/save-v9.sql`（3 张 `STRICT` 表：`npc_patches`、`daily_summary_versions`、`rebuilt_turn_contexts`；6 个新增列与 2 个索引；不动 `save-v1..v8.sql`）；`content/z1-core.md` 原文件一字未动；
   - **模块化预设与缓存分层（`packages/shared/src/presets.ts`、`apps/server/src/context/presets/`）**：3 套内置方案（`wuyu_balanced` / `slow_romance` / `sharp_qiudao`）、10 条独立叙事保真开关、共享 `PRESET_CATALOG` 只读提示词预览；默认 **第三人称（`third`）**、**开启提前熔断（温和版，不复活防口胡/修炼限制）**、**压缩总结（`compact`）**、**关闭天机切片**、**换稿沿用冻结上下文（`reuse_frozen`）**；低频预设放 `Z1/BP1`，`npc_patch` 与代码精确计算的照面时间差放 `Z4`（不插历史 `depth@4`，不击穿 `BP3`），`Z5` 替换为 92 码点极短贴底动态锚点；补充 8K/16K/32K 小窗口保护；
   - **原生结构化通道与重建重 roll**：路由器支持 `structuredModePreference`（`auto / tools / schema / prompt`）与 `retryMaxAttempts`（0–3）；主笔维持流式输出与 `@人物ID「对白」`；`POST /api/nodes/:nodeId/swipe` 支持可选 `rebuildContext: true`（不重复分诊/裁定/掷骰/记账，保留独立冻结上下文）；API 总数由 56（V3.0）→ 59（Batch 1）→ **66**（Batch 2）；
   - **合规边界说明**：所有新增预设与提示词均为 100% 原创健康向仙侠 RPG 叙事/记忆工程实现，未植入任何破限/越狱、NSFW、噪声锚点或伪装工具调用规避机制；
   - **全 21 角色提示词升级**：集中至 `apps/server/src/context/profiles/{front,memory,world}-prompts.ts`（`ROLE_PROMPTS` 汇总），零破折号、去 AI 味、严格保留 V3.0 口径与保密/JSON 契约；
   - **后台五锚点小记与五段式日录**：`extractor` 兼容扩展结构化 `sceneBeat`（含长输入 >120 码点 `userActionDigest`）；`daily.ts` 与 `memory_compactor` 升级为五段式模板（`compact` 约 400 字 / `detailed` 约 1,000 字），联动服务端可核验分支与送达时间的玉简传讯，场外动态强制标注 `【场外，主角尚不知情】`；支持保留与回退最近 3 版日录历史（带 `expectedRevision` 乐观锁）；
   - **前端新页面**：侧栏新增 **「行文预设」9 组导航页**（`apps/web/src/presets/`）；正文操作栏增加「重建重 roll」与截断续写提示，人物详情页接入校准条编辑；`Almanac.tsx` 非危机态升级为 **「日录与记忆」4 页中心**（日录总结 + 最近 3 版历史、记忆工坊调度、人物与关系 `CastMemory.tsx` 含轻量 SVG 星图、后台任务 `TaskQueue.tsx` 监控与重试）。

### 2. V3.1 实测验证记录（2026-12-16）
| 验证项 | 实测结果 |
|---|---|
| `pnpm typecheck` | ✅ 退出码 0（8.76s，0 错误） |
| `pnpm lint:deps` | ✅ 退出码 0（**311 个模块、1,576 条依赖、0 违规**，含单写入口与密辛依赖守卫） |
| `pnpm test --maxWorkers=1` | ✅ 退出码 0（**89/89 文件、1,020/1,020 项通过**，348.49s；较 V3.0 新增 **117** 条回归测试：Batch 1 +54、Batch 2 +63） |
| `pnpm build:web`（隔离模式） | ✅ 退出码 0（`WUYU_ISOLATED_BUILD=1`，1,931 模块，4.35s） |
| `pnpm build:web`（正常完整模式） | ✅ 退出码 0（含全部实景画，4.73s；1 条 Vite 软提示：主 JS 包 `504.32 kB` / gzip `163.56 kB` 略超 500 kB 默认提示线） |
| `pnpm lore:index --check` | ✅ 退出码 0（21,514 条词条、24 批、262/262 槽位绑定） |
| 文风与边界核验 | ✅ 新增提示词/预设/前端文件 0 破折号；137 个范围内文件 UTF-8 无 BOM；`git diff --check` 退出码 0；0 新增 npm 依赖；`content/z1-core.md`、`save-v1..v8.sql`、`data/`、`assets/`、`素材/`、`世界观正典/` 均未越界改动 |
| 关键性能实测 | 百万字符主笔装配 P95 `12.494 ms`；3,000 回合记忆快照 P95 `3.938 ms`；多人物主笔上下文 `28,031 → 9,215` 字（省 `67.13%`）；21,262 词条混合召回 P95 `0.943 ms` |

### 3. V3.1 显式未验证边界与下一道门
- **尚未验证**：① 真实浏览器截图与 320–2560px 视觉/横向溢出/日夜主题/双标签并发点击检查（Codex 沙箱内本机 Chromium 图形进程反复退出与初始化超时，未降低沙箱或装依赖；离线检查脚本保留在已忽略的 `apps/web/out/v3-1/`）；② 真实付费大模型多轮叙事质量、21 角色口风、各供应商原生 `tools`/`schema` 兼容性与真实前缀缓存命中率/账单；③ 真实 `data/saves/` 历史旧档迁移（本轮仅在临时隔离库验证 V2–V8→V9）；④ 真实隔夜 `04:00` 切日与实体手机真机触控；⑤ 驾驶员最终亲测验收（`driver-accepted` 保持 `pending`）。
- **Git 状态**：V3.0 基线已推送至 `origin/main`（`b1dde6f`）。V3.1 全部改动（107 个已跟踪文件修改、+3,271 / -1,037 行，另含 Batch 1+2 新增源码/迁移/测试文件，以及本交接与日志更新）仅保留在本地工作区，**未执行 `git commit`、`git push` 或对外发布**（注意 `assets/`、`素材/`、`data/` 不应提交）；待驾驶员试玩确认并明确授权后再提交推送。

---

## V3.0 完工总览（2026-12-14 ～ 2026-12-15，已推送 `b1dde6f`）

### 1. 已交付成果
1. **十二册《世界观正典》重构 + 天碑卷首总铭（`世界观正典/`）**：
   - 驾驶员亲笔所题十行《昆仑问道原天碑铭文》（`天者，公正也……自此，人间自有公道。`）一字不改收录于卷一卷首总铭、卷七 `WY-V07-GEO-002`、`总设计案.md` 及 `content/z1-core.md`；
   - 重写 42 条正典核心词条（卷一、三、四、五、六、九、十、十二），确立中性「执念」与广义「人间之情」（正/中/负含变强、复仇、杀戮、极恶之欲）及真正冷酷掠夺的恶魔道反派生态；
   - `node 世界观正典/validate_canon.mjs --json`：`ok: true`、0 错误（1 条软警告：总实字 `158,050` 超推荐带 `158,000` 计 50 字，完全通过 `[133000, 160000]` 硬门禁）。
2. **方案 A1 全库清仓重写 + 反派/恶魔道扩容 + 72 条双轨危机池（`content/lore-packs/` + `content/crisis-pools/`）**：
   - 全量由 `Gemini 4 Hydrogen (XHigh)` 按小微批次精写并逐批机审：
     - **核心批量重写（Step 5A）**：`B03` S01–S03 通用执念（100 条）+ `B11` 全量 256 座魔道宗门 = **356 条**；
     - **方案 A1 全库清仓（235 微批）**：跨全部 24 批、402 分片清仓重写 **2,489 条**旧基调/洗白魔道词条（含 `B01/B02` 201 条、`B15` 515 条、`B16` 309 条、`B20` 180 条 [77 男魔头彻底反派化 + 72 女魔修去慈善立危险反差并保留开场兼容 + 31 非魔外调]、`B21` 626 条、`B22/B23` 139 条、其余 519 条），合计精确重写 **2,845 条**；
     - **V3.0 全新扩容（15 微批 / +112 条 / +4 分片）**：+24 条负面黑暗执念（`B03/S10`）、+24 座纯恶魔道势力（`B11/S29`）、+24 位纯血六组件旗舰大反派（`B20/S25`，13 女 / 11 男，每篇 5,000–6,800 字）、+40 位纯血五模块魔道常驻原型（`B21/S57`，22 女 / 18 男）；全库词条总规模达到 **21,514 条**（262 正典 + 21,252 词条包，**75,432** 条标准图谱边）；
     - **双轨危机池扩容至 72 条**：定期危机池 `content/crisis-pools/periodic.json` **36 条**（Codex 12 + 反派联动新增 24）、不定期随机危机库 `content/crisis-pools/irregular.json` **36 条**（Codex 12 + 反派联动新增 24），全量通过 `CrisisTemplateSchema`、0 跨条密档泄漏、0 AI 味八股，并同步通过 B23 隔离六道门投影测试。
3. **V3.0 后端架构重构（`codex-6.3-astra`, `max`）**：
   - 规格见 [后端架构V3.0_年流速每日总结双危机池与去防口胡重构_Codex63Astra.md](./规划提案/后端架构V3.0_年流速每日总结双危机池与去防口胡重构_Codex63Astra.md)；
   - 增量迁移 `save-v7.sql`（不动 `save-v1..v6.sql`）；彻底废除强制防口胡（删除 `edit-gate.ts`、移除 20% 改写锁与破境/时辰/冷却硬拦）；宏观时钟升级为 **现实 1 天 = 游戏 1 年**（保留 `04:00` 温和跨年锁）；新增 **每日总结与上下文管理**、**双轨危机抽签与四阶段演进** 及 **12+ 新 HTTP API**。
4. **V3.0 全新独立前端重构（`codex-6.3-astra`, `persistent`）**：
   - 预览与完整报告：[离线界面预览（28 张桌面/手机实测截图）](./apps/web/out/v3/preview.html) · [完整前端验证报告](./apps/web/out/v3/verification.md) · [原创画稿说明](./apps/web/ARTWORK.md)；
   - 全新卷首（原创昆仑山水 + 十行天碑铭文原文）、20 幅精选立绘与 300 人初见名册、入世帖支持正/中/负执念极性与道途/反派立场、日读宣纸/夜读玄墨/专注赏画/分支树与换稿恢复、独立「日录与上下文记忆工坊」、72 条双轨危机态势与图鉴及舆图联动、二十四节气岁序流转与沙盒拨时；首屏资源传输从 2.96 MB 降至 **0.89 MB**（-70%）。

### 2. 本轮实测验证记录（2026-12-15）
| 验证项 | 实测结果 |
|---|---|
| `node 世界观正典/validate_canon.mjs --json` | ✅ `ok: true`，0 错 / 1 软警（158,050 字，在硬门禁 [133000, 160000] 内） |
| `pnpm lore:index --check` | ✅ `ok: true`，21,514 条（262 正典 + 21,252 词条包），262/262 槽位绑定 |
| `pnpm lore:validate --all --milestone M4 --json`（G1–G6） | ✅ `ok: true`，G1–G6 全绿、0 错 0 警，`fts_p95_ms = 3.453 ms` |
| `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`（G7） | ✅ `ok: true`，0 错 0 警，21,252 条 / 75,432 条关系边 |
| `pnpm world:build` + `pnpm world:embed --dim 4096 --no-send-dim` | ✅ 21,514/21,514 全量 4,096 维 `Qwen/Qwen3-Embedding-8B`（`remainingPending: 0`），**36,269** 条跨品类向量桥 |
| `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --strict`（G8） | ✅ `ok: true`，G8.1/G8.2/G8.3 全部 0 错误（扫描 **13,917,203** 对 4,096 维余弦，0 撞车） |
| 6 组真库实测 `lore:probe` 探针 | ✅ 血煞断剑门/噬血千蛊教/寒血冰棺殿/夺脉噬灵魔盟等 V3 恶魔道精准命中，`secretLeak: false`（0 密档泄漏） |
| `pnpm typecheck` | ✅ 0 错误 |
| `pnpm lint:deps` | ✅ **286 个模块、1,429 条依赖，0 违规**（单写入口与密档导入守卫全通过） |
| `pnpm test --maxWorkers=1` | ✅ **76 个文件、903/903 项测试 100% 通过**（含 V3 年流速/日录/危机 14 项 + 前端 13 文件 95 项 + 21,252 合成基准 `fts_p95_ms = 2.078 ms`） |
| `pnpm build:web` | ✅ Vite 7.3.1 转换 2,257 模块，5.36 秒构建成功 |
| 本机 Chromium 159 实测（隔离后端+真世界库副本+离线模型替身） | ✅ 414 组响应式视口检查（320–2560px）0 越界、28 张截图、0 控制台错、0 站外请求 |

### 3. 显式未验证边界与下一道门
- **尚未验证**：① 接入真实付费大模型（主笔、记录官、天道裁判、模型精炼日录与跨年推演）后的多轮实玩手感与文风；② 默认服务长期在线后的真实隔夜 `04:00` 切日与后台主动传音投递；③ 实体手机真机触控体验；④ 驾驶员对全新 V3.0 前端视觉审美与完整玩法的亲测验收（`driver-accepted` 保持 `pending`）。
- **Git 状态**：所有 V3.0 改动仅保留在本地工作区，**未执行 `git commit`、`git push` 或对外发布**（注意 `assets/`、`素材/`、`data/` 不应提交）；待驾驶员试玩确认并明确授权后再提交推送至 `origin/main`（上一推送基线 `673d621`）。

---

## BP-03 前序状态（2026-12-12 基线，V3.0 升级前）

2026-12-12 驾驶员要求接手并启动前端。沿用已审定的独立应用设计，在本索引内执行 BP-03，不增设平行蓝图。输入为现有 42 条共享接口、开场选项、公开世界资料与本地画稿。只改 `apps/web`、前端依赖与工作区入口、前端验证和已有交接文档。保留后端、正典、用户存档和原图，不改全局环境，不提交、推送或发布。

### 当前可试玩范围

- 默认从初见名册进入。完整世界库返回 298 位女主、四域 16 个独行地点、五种来处与三条道途。20 位精选各有独立人物画，其他人物取地点或地域图。共索引 303 张已有 JPG 场景，原图保留。首屏实测只请求 6 幅人物画、印章和纸纹。默认本地开场，主笔即兴另选。
- 正文按当前分支显示，首屏最多 48 段，可分批向前查找。支持连续出字、断线续读、停笔、重试、换稿后选用、续写、编辑、隐藏与恢复、分支和书签。输入框里的草稿按当前浏览器标签页及存档暂存。失败的开场重试先核对已有正文。
- 道果心境读存档状态。舆图点选、放大、查公开资料；人物只显示初见公开资料。天机录按已载入的分支分季整理亲历，另列已知机缘。传音收件箱只记当前浏览器收到的实时消息。渡季先确认，再跟踪进度，最终按重新读取的存档时钟判定成功。沙盒可双向拨时。
- 可配置 OpenAI 兼容、Gemini、Anthropic 通道，默认模型、4 组和 21 角色，以及检索和运行参数。界面不回显服务端密钥。音频在浏览器内合成，需用户主动开启。美术判断和参考出处见 [总设计案](./总设计案.md)。

### 本轮验证记录

- 本轮交付时在本机回环地址启动页面 5173 和原服务 3721，未设开机自启。通过页面代理读取 `/api/health` 和 `/api/opening/options`，健康检查正常，298 人、20 精选、4 个开局地域。本机 Chromium 从该入口实际打开名册和北海舆图，只发 GET 请求，没有向外部服务发请求，也没有写正式档。首次加载截图见 [本机首页](./out/frontend-qa/live-front.jpg)。服务结束后在根目录重新运行 `pnpm dev`。
- **最终整仓回归**用 `pnpm test --maxWorkers=1`，69 个文件、846 项全过，耗时 242.29 秒，日志为 `out/frontend-qa/final-regression.log`。长记忆和混合检索的第 95 百分位分别为 5.163 与 4.487 毫秒。收尾重新运行前端 64 项、类型、依赖与构建，均通过。
- 补测隔离时钟。正式模式同一天第二次渡季在 03:59:55 被锁，到 04:00:01 能进入下一季，刷新后仍在新一季，见 `out/frontend-qa/day.log`。仅改变临时测试进程的时钟，未改操作系统时间。此项不能替代真实跨日游玩。
- [本机预览图](./out/前端预览/) 包含初见、名册、入世帖、桌面主舞台、舆图、北海独行和手机画面等。图中均为隔离环境的试玩档。画面、音乐、真机触控及真实模型文本质量仍由驾驶员验收。
- 项目根目录 `pnpm typecheck`、`pnpm lint:deps`（256 模块、1,312 条依赖，无违规）、`pnpm build:web`、`pnpm test apps/web --maxWorkers=1`（7 文件、64 项）通过。首轮整仓回归中，后端长记忆与混合检索的第 95 百分位分别为 8.333 和 5.829 毫秒，超过 8 和 5 毫秒门槛。原样单独复跑两文件 22 项通过，分别为 5.167 和 4.846 毫秒。未改测试或性能门槛。
- 本机 Chromium 对初见、名册、入世帖和正文各测 18 个窗口尺寸（320 至 2560 像素），北海长地名撑开小屏的问题修复后 72 组均未发现横向溢出。模型设置另测 72 组布局，并在隔离配置中逐项保存、复读 4 组与 21 个角色。实测全屏、乐音启停、音量、五域分区点击、白虹城资料、顾烟岚公开资料和夜读。
- 在项目内的世界库副本使用真实本机 HTTP 服务、SQLite 和流式传输。模型、提案和来信为离线测试替身，测试启动时另行注入在线状态。浏览器实测 12 轮对话，第二轮输出中刷新，12 次发言仅 12 次提交。另测拒绝直接筑基、换稿选用、续写、编辑分支、恢复隐藏、书签、主动停笔、春到夏后读取未读玉简、当日再渡季被锁、沙盒往返拨时。400 节点页面样本可追加历史且打字不改动旧段落。模拟开场已写入但返回丢失，重试没有重复提交。
- 本地证据在 `out/frontend-qa/`，包括 `layout.log`、`pictures.log`、`flow.log`、`exercise.log`、`conversation.log`、`recovery.log`、`long.log` 和对应截图。测试主动注入的 503 见 `recovery.log`。这些均为本机输出，不随源码发布。
- 开工检查使用本机权威插件目录，资料库快照 `2026-08-18`，路线 `orchestrate-project-blueprint`、`shadcn-tailwind-ui`、`rewrite-natural-prose`。已对照 ST-A0、ST-C3、ST-D7 和前端质量规范。无额外目录候选，未引入酒馆卡流程。

## 当前权威

- 编排清单：[project-orchestration.json](./.tavernweave/project-orchestration.json)
- 唯一总设计案：[总设计案.md](./总设计案.md)
- 分批次实施蓝图索引：[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)
- 项目常驻协作规则：[AGENTS.md](./AGENTS.md)
- 多技能融合内容写作规范（2026-11-29 教训定规，全批次必读）：[内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md)
- 世界观权威母库（已审定底座）：
  - 总创作计划书：[00_世界观文本总创作计划书.md](./世界观正典/00_世界观文本总创作计划书.md)
  - 十二册正典正文：[世界观正典/](./世界观正典/)（`01_`–`12_`，合计 156,813 字 / 262 词条 / 262 扩写槽位 / 1,804 跨卷引用）
  - 机器可读词条总索引：[canon_index.json](./世界观正典/canon_index.json)
  - 自动化一致性校验脚本：[validate_canon.mjs](./世界观正典/validate_canon.mjs)
- 需求访谈只读溯源：[需求访谈记录.md](./需求访谈记录.md)
- 融合项目计划书：[五域万世纪_完整项目计划书.md](./规划提案/五域万世纪_完整项目计划书.md)
- 第一阶段核心后端施工规格（Opus 5.5）：[后端架构规划_酒馆上下文机制改造_Opus5.5.md](./规划提案/后端架构规划_酒馆上下文机制改造_Opus5.5.md)
- 本轮后端施工权威（r3 底座 + V2 优化）：
  - [上下文管理与多路并发架构（r3）](./规划提案/施工规格_上下文管理与多路并发架构_Opus5.5.md)
  - [后端架构V2优化方案_并发上下文与长期记忆_CarbonHigh.md](./规划提案/后端架构V2优化方案_并发上下文与长期记忆_CarbonHigh.md)（`locked-for-codex`，2026-11-30 驾驶员拍板 `D1=2 / D2=默认 / D3=默认`）
- 本轮活世界星簇与混合图谱召回权威（2026-12-01 ～ 2026-12-02）：
  - [活世界逻辑链条内容框架_M1重构总纲_NeonXHigh.md](./规划提案/活世界逻辑链条内容框架_M1重构总纲_NeonXHigh.md)（叙事星簇 World Cluster + 22 谓词封闭关系表 + 非线性局势节点 + `1:1.25` 男频修仙生态 + 46 核心女主「为什么非她不可」特异性）
  - [后端架构V2.2_混合图谱与向量召回引擎_CarbonHigh.md](./规划提案/后端架构V2.2_混合图谱与向量召回引擎_CarbonHigh.md)（Vector-First 汇流 + CSR 2–3 跳带阻尼 PPR + 大枢纽泄压 + 防容器散射 + 近期曝光软冷却 + 数论互质传闻轮转 + `world:embed` 增量缓存）
  - [后端架构V2.3_千问满血4096向量与Reranker精排_CarbonHigh.md](./规划提案/后端架构V2.3_千问满血4096向量与Reranker精排_CarbonHigh.md)（原生 `4096` 维满血默认 + 千问官方英文 `Instruct + Query` 非对称查询包装 + `Qwen/Qwen3-Reranker-8B` `/v1/rerank` 四重保护精排层）
  - [后端架构V2.4_跨品类向量语义桥_CarbonHigh.md](./规划提案/后端架构V2.4_跨品类向量语义桥_CarbonHigh.md)（零外部依赖 Wasm SIMD `f32x4` 离线算桥 + `lore_vector_bridges` 派生表 + 跨品类/地域双门槛/Top-3/入度上限 12/仅 1 跳 `EDGE_VEC_BRIDGE` + 防自刷汇流作弊）
  - 图谱完整性第 7 关自动化门禁：[validate_m1_graph_g7.mjs](./scripts/validate_m1_graph_g7.mjs)（已支持 `--milestone M1|M2|M3|M4` 与 `--batches`）
  - 向量/精排/枢纽第 8 关自动化门禁：[validate_vector_rerank_g8.mjs](./scripts/validate_vector_rerank_g8.mjs)（`Gemini 4 Carbon High` 落地，覆盖 G8.1 420 字精排窗口 / G8.2 4096 维语义去重 / G8.3 CSR 枢纽泄压）
  - M2–M4 活世界星簇与满血向量化总计划 V2：[批量词条创作总计划V2_活世界星簇与满血向量化_M2至M4_NeonXHigh.md](./规划提案/批量词条创作总计划V2_活世界星簇与满血向量化_M2至M4_NeonXHigh.md)（+4,200 M2 / 21,262 终盘唯一内容规划权威）
  - 全库 21,402 条星簇纵切精修总计划（方案三）：[全库21402条星簇纵切精修总计划_CarbonHigh.md](./规划提案/全库21402条星簇纵切精修总计划_CarbonHigh.md)（795 纵切星簇 / 20,500 可编辑词条互文精修 / `B20` 物理冻结）
- 两万条级按品类词条批量生产总计划（Neon XHigh 定稿，暂仅备份待开工）：[批量词条生成总计划_按品类分批_NeonXHigh.md](./规划提案/批量词条生成总计划_按品类分批_NeonXHigh.md)（21,000 条 / 515 纯净子分片 / 24 纯单品类批次 / M1→M4 四阶里程碑）
- 批量词条包导入与六道门质检流水线施工规格（Opus 5.5，`locked-for-codex`）：[施工规格_批量词条包导入与六道门质检流水线_Opus5.5.md](./规划提案/施工规格_批量词条包导入与六道门质检流水线_Opus5.5.md)
- 手写思路与 5 个参考仓库评估（Opus 5.5）：[思路与参考项目评估报告_Opus5.5.md](./规划提案/思路与参考项目评估报告_Opus5.5.md)
- 历史参考规格（原 W1/W2 涂色工坊已于 2026-11-28 决定取消）：[施工规格_P补丁与W填色工坊_Opus5.5.md](./规划提案/施工规格_P补丁与W填色工坊_Opus5.5.md)
- GitHub 私有仓库：`https://github.com/nannnannan/wuyu-wanshiji`（主干 `main`）

---

## 已确认事实

1. **世界观 12 册母库底座已定稿并通过驾驶员审计（2026-11-28）**：
   - 经 24 轮零干涉共创与双轨物理隔离的纯净上下文 `teamwork` 完工；
   - 独立胜利审计（`VICTORY CONFIRMED`）+ 本地复跑 `node 世界观正典/validate_canon.mjs --json` 退出码 `0`（0 错 0 警）、188/188 黑盒 E2E 与 16/16 注错拦截全通过；
   - 驾驶员已亲审认可该母库作为《五域万世纪》长期扩写底座，两份旧版 V0 临时粗坯已清理。
2. **路线重大精简与聚焦（2026-11-28 驾驶员拍板）**：
   - **取消自研重型批量地图涂色工坊（原 W1/W2）**：后续批量扩写词条直接交由纯净上下文 `teamwork` 沿 `世界观正典/` 262 个预留槽位生成文字内容，经 `validate_canon.mjs` 校验后同步入库；
   - **当前最高优先级**：全面攻克后端的**上下文管理（Context Management）**与**并发架构（Concurrency / Multi-Agent 推演）**，并同步完成后端口径对齐（`packages/shared/src/realm.ts` 升级为凡人九境 + 仙界四境，及 `世界观正典/` 262 词条导入 SQLite）。
3. **第一阶段核心后端（S1–S6）+ P 小补丁（P1–P4）基线完好**：
   - pnpm 单仓、5 纲 24 品类契约、原生 `node:sqlite` 双库与 6 类触发器、万条级六路召回/七道闸门/四槽 15k 预算/五区 Prefix Cache 装配机、三通道原生 Model Router、三权分立 `ledger-writer.ts`、凌晨 `04:00` 双层时钟锁、10 项防刷场景、27 条 Hono REST/SSE API 与 `/debug` 验收调试页；
   - P1–P4：相对修仙时间派生、紧凑记忆索引行、季度推演同层受控并行、Inspector 12 类不确定项提示。
4. **已保留与新增的产品/架构口径（2026-11-27 ～ 2026-11-28）**：
   - **以多路并发换取单元窗口（2026-11-28）**：绝不把海量世界观资料硬塞进单个 AI 窗口干扰正文输出质量，而是用多路并发、各自持有极精简纯净窗口的专职 AI 分担认知与检索压力；
   - **表里双层防剧透折中方案（2026-11-28）**：前台叙事主笔仅见「表·公开传闻 + 已解锁里层 + 一句极短暗线氛围提示」，完整「里·真史密档」仅归天道裁判 AI、后台暗线检索与推演 AI；
   - **全角色可自由配置 API（2026-11-28，记入后续设置页需求）**：各并发 AI 角色默认共用同一模型、暂不强加严苛并发限制，但 API 配置页与后端路由 Schema 须允许玩家为每一个并发 AI 角色独立选配接口与模型；
   - 大世界信息差强度：**中等强度**（每跨一域延迟 1 季、最多 2 季；核心道侣通过传音玉简主动捎信；中天事件按境界解锁）；
   - 机缘弧线可见度：**默认盲盒**（命运簿仅显示已察觉的模糊线索，永不限时、忽略 3 次自动休眠；设置可切透明模式）。

---

## 最近证据

- **2026-12-13 · 二轮全库正交跨星簇大网精修（R2，全员 `Gemini 4 Hydrogen XHigh` / 585 正交超级簇 / 20,500 条可编辑词条全覆）完成封箱（严守前端 `apps/web/` 零触碰隔离，`B20_npc_core` 640 人 100% 物理冻结，未提交/推送）**：
  - **正交跨簇编排与精修规模**：`r2-architect` 构建 585 个正交超级簇（平均每簇横跨 29.85 个一轮星簇、把 44.63% 同域跨簇边与 49.96% 未兑现反向边直接拉进同簇、839/839 一轮孤岛 100% 覆盖），11 路 `Gemini 4 Hydrogen (XHigh)` 制片军团 + 4× 精简两读简报管线（`briefs/*.md` 均值 75.5 KB）跑通 **585 / 585** `strict_r2_polish` 哈希验真（20,448 条正文精修、21,670 条关系注记升级、`+5,640` 条新跨簇关系，`assignedWeaveTargetHitRate` 均值 **99.72%**）。
  - **三代连贯性遥测对比（初稿 → 一轮 R1 → 二轮 R2）**：
    - 可编辑词条零邻居正文孤岛：`1,981 (9.37%)` → `839 (3.97%)` → **`0 / 20,500 (0.00%)`**（全库 21,140 条仅余 5 条只读冻结 `B20`，降幅 99.4%）；全库 `>=2` 邻居正文提及率 **`98.91%`**、`>=3` 邻居提及率 **`82.58%`**；
    - 关系正向互提（`src→dst`）：`68.72%` → `77.36%` → **`88.88%`**（66,012 / 74,269）；
    - 关系反向互提（`dst→src`）：`2.55%` → `25.99%` → **`56.17%`**（41,718 / 74,269，较初稿 **22.0×**）；
    - 关系双向互提（`src↔dst`）：`1.19%` → `22.52%` → **`50.94%`**（37,830 / 74,269，较初稿 **42.8×**）；
    - 任意单向覆写（`eitherDir`）：**`94.01%`**（70,530 / 75,027）；同城跨品类互提 `19.89%` → `33.17%` → **`35.01%`**；
    - `B07→B20` 提及率 `16.74%` → `83.03%` → **`95.02%`**（420/442）、`B11→B20` `41.01%` → `89.04%` → **`98.31%`**（350/356）、`B21→B20` **`99.28%`**、`B22→B20` **`99.91%`**，丰富注记（`>=12` 字）**`98.74%`**。
  - **终版全门禁与真机向量验证**：对 6 对边缘 G8.2 撞线词条（`0.8810–0.8878`）做手术级差异化改写、并对 17 条第 5 节为 9–10 句的 `B21` 原型人物无损并句收口至 `<=8` 句后，终版全绿通过：`pnpm lore:index --check`（21,402 条 / 24 批 / 262 槽位）、`validate_canon.mjs`（0 错 0 警）、**G1–G6（0 报错，`fts_p95 = 5.12 ms`）**、**G7 `--strict`（0 违规，75,027 条关系，0 野生谓词，0 孤岛，平均度 `7.0623`）**、`pnpm world:build`（0 警告，`loreRevision = 30`）、`pnpm world:embed --dim 4096 --no-send-dim`（`21,402 / 21,402`，`remainingPending = 0`，V2.4 跨品类向量桥增至 **36,381** 条）、**G8（G8.1=0 / G8.2=0 扫遍 13,767,195 对 4,096 维且 `b20FemaleMaxCosine = 0.839` / G8.3=0）**、`vitest` 核心人设/向量混合检索（2 文件 26/26 全绿，`B20` 640/640 + `B21` 2,450/2,450 零回退、`activation_p95 = 2.905 ms`），实测 6 问零关键词真机 4,096 维召回 `0/964` 秘辛泄露。
- **2026-12-09 · 后端 V2.6.1 新手零门槛「选女主初见开场」与 `/debug` 三步卡片界面落地（`Gemini 4 Carbon High` 主责，62/62 文件 / 782/782 测试全绿，待本地提交）**：
  - **真库 298 位凡域女主直连与防剧透守卫**（[opening.ts](./packages/shared/src/opening.ts)、[domain/opening/index.ts](./apps/server/src/domain/opening/index.ts)）：`CharacterDraftSchema` 新增可选 `openingHeroineId`，`GET /api/opening/options` 动态返回全凡域 **298 位**初阶可遇女性 `npc_core`（东苍 78 / 西荒 78 / 南蛮 73 / 北海 69），置顶 **20 位**四域精选推荐；298/298 位均解析至真实 `location_city` 并通过 `PersonaSlicer` 第一阶段公开投影与 `replayLeakGuard`（**0 密档 / 0 二三阶段 / 0 早亲密 / 0 破折号 / 0 禁词 / 0 括号动作**）。
  - **女主初见场景联动与破冰回复**（[engine/index.ts](./apps/server/src/engine/index.ts)、[ledger-writer.ts](./apps/server/src/engine/ledger-writer.ts)）：选定女主建档后自动对齐她的城池并将其写入 `initial.scene.presentNpcIds`，生成四段式互动开场白（以她的地道第一句台词收尾，`curated` / `llm` 双模式）并返回 **3 条 `suggestedReplies`** 破冰快捷回复（保留「独自入世」兼容）。
  - **`/debug` 界面与全量验真**（[debug/index.ts](./apps/server/src/api/debug/index.ts)）：重构为「第一步选女主卡片（四域筛选/搜索/换一批/独自入世）→ 第二步 5 胶囊定位 + 天机一签 → 折叠进阶设定 → 破冰快捷回复气泡」；通过 `pnpm typecheck` 0 错、`pnpm lint:deps`（196 模块 / 1,145 依赖）0 违规、`pnpm test --maxWorkers=4` **62/62 文件 / 782/782 测试全绿**（含新增 [v26-opening-heroine.test.ts](./tests/v26-opening-heroine.test.ts)），并在本机浏览器打开 `http://127.0.0.1:3721/debug` 实看截图确认 0 报错加载。

- **2026-12-07 · 后端 V2.5（全角色独立 API 路由 + `dynamic_lore` 异步 4,096 维向量化）与 V2.6（开场「我」角色定位系统 + `/debug` 试玩面板）落地与 778/778 全绿验收（`Gemini 4 Carbon High` 主责，本地提交 `e6ad8e4`）**：
  - **V2.5-A · 全并发角色独立 API / 模型配置接口闭环**（[settings.ts](./apps/server/src/api/http/settings.ts)、[api.ts](./packages/shared/src/api.ts)）：新增 `GET / PATCH / PUT /api/settings/role-routing`、`PATCH /api/settings/role-routing/:target`、`POST /api/settings/role-routing/validate`、`POST /api/settings/role-routing/reset`，覆盖全部 21 个并发角色、4 个角色家族及 `embedding / reranker`（兼容友好别名），`GET` 严格脱敏不回传 `apiKey`，支持原子写回 `data/config.json` 与 `ModelRouter` 热重载。
  - **V2.5-B · `save-v6.sql` 与 `dynamic_lore` 非阻塞异步 4,096 维向量化**（[save-v6.sql](./apps/server/src/infra/db/migrations/save-v6.sql)、[ledger-writer.ts](./apps/server/src/engine/ledger-writer.ts)、[activate/index.ts](./apps/server/src/context/activate/index.ts)）：保留旧版 `save-v1..v5.sql` 零改动，新增 `dynamic_lore_vectors` 与 `dynamic_lore_vector_cache` 及更新失效触发器；玩家自建/演化动态词条通过公开白名单文本后台异步算 4,096 维向量（零密档泄漏、按 `text_hash` 去重、分支安全、离线优雅回退 `dynamic_lore_fts`），并与母库 `21,402` 条向量合并进同一路语义召回与精排。
  - **V2.6 · 开场「我」角色定位系统与 `/debug` 交互面板**（[opening.ts](./packages/shared/src/opening.ts)、[domain/opening/index.ts](./apps/server/src/domain/opening/index.ts)、[debug/index.ts](./apps/server/src/api/debug/index.ts)）：
    - 向后兼容扩展 `CharacterDraftSchema`（`rolePosition` 5 定位：`宗门初入弟子 / 坊市江湖散修 / 残脉守器传人 / 轮回转世客 / 自定义` + `customRoleLabel` + `pathTendency` 正/中立/魔 + `startingLocationId`）；
    - 新增 `GET /api/opening/options`（对接真库 `data/world_master.db` 精选四域 16 处暖场 `B07` 城池 + 「天机一签」随机库）与 `POST /api/saves/:id/opening`（支持 `curated` 60 组合零费用秒出与 `llm` 守卫增强双模式，0 破折号/0 AI 套词/0 密档泄露）；
    - 定位信息持久落盘并在第 1 回合自动送入 `narrator`、`tiandao_judge`、`steward.scene`、`npc_intent`；`/debug` 新增「入世定位开场」一键试玩面板。
  - **全量回归**：`pnpm typecheck` 0 错、`pnpm lint:deps`（196 模块 / 1,145 依赖 + 唯一写账与里层隔离巡检）0 违规、`pnpm test --maxWorkers=4` **61/61 文件 / 778/778 测试 100% 全绿**（新增 `v25-role-routing.test.ts`、`v25-dynamic-lore-vectors.test.ts`、`v26-opening-role-position.test.ts` 共 16 项专项测试）；`B20` `pack-meta.json` 经核查保持 `["M1","M2"]` 以保 G5 全绿、`content/lore-packs/` 零改动。

- **2026-12-07 · 方案三全库 795 星簇纵切互文精修全量落盘封箱（20,500 可编辑词条 / 496 分片 / `B20` 零改动，G1–G8 + 4,096 维重嵌 + 762 测试 + 6 路真库召回 100% 全绿）**：
  - **全量原子合入与零破损**：按 [全库21402条星簇纵切精修总计划_CarbonHigh.md](./规划提案/全库21402条星簇纵切精修总计划_CarbonHigh.md) 完成全部 **795 / 795** 纵切星簇（`20,472` 条正文精修、`8,836` 条关系注释补实、`+751` 条跨品类标准关系边、`496` 分片 / `23` 批次更新）；`B20_character_core`（640 条核心人物）SHA-256 校验 100% 零改动。
  - **精修前后全库互文连贯性同口径对比（`baseline_diagnosis.json` & `deep_weaving_stats.json`）**：
    - 包间正向互文 `src -> dst`：`46,645 / 67,878 (68.72%)` → **`53,093 / 68,629 (77.36%)`**（**`+8.64 pp`**）；
    - 包间反向互文 `dst -> src`：`1,730 / 67,878 (2.55%)` → **`17,836 / 68,629 (25.99%)`**（**`+23.44 pp`，`10.2×`**）；
    - 双向互文 `src <-> dst`：`805 / 67,878 (1.19%)` → **`15,454 / 68,629 (22.52%)`**（**`+21.33 pp`，`18.9×`**）；
    - 无邻互文正文孤岛（`content_core`）：`1,981 (9.37%)` → **`839 (3.97%)`**（**`-57.6%`**；公开全字段 `1,748 -> 801`，`-54.2%`）；
    - `B01–B11` 上游底座节点反向落地（`content_core` 提及 `>= 2` 邻居）：**`3,991 / 5,380 (74.18%)`**（入边下游 `>= 2` 提及 **`2,730 / 5,380 (50.74%)`**）；
    - `B07` 城池正文提及相邻 `B20`：`74 / 442 (16.74%)` → **`367 / 442 (83.03%)`**（**`4.96×`**）；`B11` 宗门提及相邻 `B20`：`146 / 356 (41.01%)` → **`317 / 356 (89.04%)`**（**`2.17×`**）；
    - 同城跨品类兄弟词条互文：`11,801 / 59,336 (19.89%)` → **`19,683 / 59,336 (33.17%)`**（**`+13.28 pp`**）；关系富注释（`>= 12` 字）：`87.27%` → **`98.47%`**。
  - **全套门禁、4,096 维满血重嵌与真库 6 路实测（100% PASS）**：
    - `pnpm lore:index --check`：**PASS**（`21,402` 条 / `24` 批 / `262/262` 槽位）；
    - `pnpm lore:validate --all --milestone M4 --json`：**PASS**（G1–G6 全 `0` 错误，`fts_p95_ms = 4.444 ms`）；
    - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict --json`：**PASS**（G7.1–G7.6 全 `0` 违规，`69,387` 标准边 / `0` 野谓词 / `0` 孤岛 / 均度 `6.5287` / `B24 seedCoverage=0.9744` / `B22 branchCoverage=0.9566` / `B21 F/M=1.2518 [1,362F/1,088M]`）；
    - `pnpm world:build` + `pnpm world:embed --dim 4096 --no-send-dim`：**PASS**（`loreRevisionAfter: 28`，`0` 警告，`21,402/21,402` 原生 4,096 维入库，`remainingPending = 0`，自动重建 **`35,307` 条** V2.4 跨品类语义桥［较精修前 `+1,236` 条］）；
    - `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --json`：**PASS**（对首轮检出的 10 对临界撞车 M2–M4 词条完成两轮定向差异化改写并增量重嵌后，扫描 **`13,767,195` 对** 达成 **G8.1 / G8.2 / G8.3 全部 `0` 错误**，`B20` 女主最大余弦 `0.839 <= 0.86`）；
    - 工程与正典回归：`node 世界观正典/validate_canon.mjs --json`（12 卷 262 条 `0` 错 `0` 警）、`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,127 依赖）0 违规、`pnpm test --maxWorkers=4` **58/58 文件 / 762/762 测试 100% 全绿**（`v2-s2-persona-context` `cold n=640 p95=0.050ms`，`v22-hybrid-graph-vector` `activation_p95=2.997ms`）；
    - 6 路零专名真库实时召回 + 精排探针（`live_recall_21402.mjs`）：**`6/6` `vec=ok` + `rerank=ok`**（`1,063–2,491 ms`，Q1 东苍 `花惜朝`/Q2 西荒 `焦断香` 全簇/Q3 南蛮 `玄铜仁心医谷+廖惊杵` 全簇/Q4 北海 `慕容镇关+完颜雪霁+百里扶寰`/Q5 中天 `司命玄+荀裁琼+司命昭华+星瑶光`/Q6 外海 `海惊澜+沈星海+敖明珠`），**`0 / 964` 密档泄露**。

- **2026-12-06 · M4 终盘全量 24 批 GRAND FINALE 封箱（净增 `+7,354` 条 → 全库 `21,402` 条，独立验证官 G1–G8 + 4,096 维 + 工程回归 100% 全绿）**：
  - **全量扩产落盘（零改动任何冻结 M1/M2/M0/M3 分片，覆盖 `B01–B24` 全部 24 批满额封箱）**：
    - **阶段 4A（`B01–B10` 除已封箱 `B03`）**：`+1,500` 条；
    - **阶段 4B-W3（`B11–B14`）**：`+1,673` 条（`B11` 1,120 / `B12` 1,040 / `B13` 980 / `B14` 960）；
    - **阶段 4B-W4（`B15–B19`）**：`+2,193` 条（`B15` 1,680 / `B16` 1,260 / `B17` 1,020 / `B18` 840 / `B19` 1,000）；
    - **阶段 4C（`B21`，111 微批 → 21 新分片 `S36–S56`）**：`+980` 条 → `B21` 达 **2,450 条**（纯血 `npc.md` 五大模块 + 6 条纯对话）；
    - **阶段 4D（`B22→B23→B24` 严格串行，`+1,248` 条 / 115 微批）**：`B22` **1,890 条**（+574，46 片）、`B23` **400 条**（+150，11 片）、`B24` **1,600 条**（+524，38 片）；
  - **独立验证官全量门禁实测证据（100% PASS）**：
    - `pnpm lore:index --check`：**PASS**（`entries: 21,402`, `batches: 24`, `slots: 262`, `bound: 262`, `masked_directions: 10`）；
    - `pnpm lore:validate --all --milestone M4 --json`：**PASS**（`ok: true`，G1–G6 全 `0` 错误，`entries: 21,140`，`fts_p95_ms: 4.48 ms`）；
    - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict --json`：**PASS**（`ok: true`，G7.1–G7.6 全 `0` 违规，`21,140` 词条包 / **`68,636` 闭合边** / `0` 野谓词 / `0` 孤岛 / 均度 `6.4576` / `B24 seedCoverage=0.9744` / `B22 branchCoverage=0.9566` / `B21 F/M=1.2518 [1,362F/1,088M]`）；
    - `parsePersona('npc_archetype', content_core)`（`B21`，56 片）：**`2,450/2,450 (100%) archetype`**，`0` `fallbackWhole`；全量 M4 新分片文风扫雷 `0` 破折号 `——`、`0` 高频 AI 套词；
    - `pnpm world:build`：**PASS**（`entries: 262` 正典 + `pack_entries: 21,140` = **`21,402`**，`packs: 24`，`location_city_entries: 1,600`，`scopes: 41,152`，`loreRevisionAfter: 25`，`warnings: []`）；
    - `pnpm world:embed --dim 4096 --no-send-dim`：**PASS**（`Qwen/Qwen3-Embedding-8B`，`dim: 4096`，`totalCanonEntries: 21,402`，**`remainingPending: 0`**，自动重建 **`34,071` 条** V2.4 跨品类语义桥）；
    - `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --json`：**PASS**（对 135 条 G8.2 临界撞车 M4 词条完成彻底差异化改写并增量重嵌后，扫描 **`13,767,195` 对** 4,096 维余弦达成 **G8.1 / G8.2 / G8.3 全部 `0` 错 `0` 警**）；
    - 工程与正典回归：`node 世界观正典/validate_canon.mjs --json`（12/12 卷 262 条 `0` 错 `0` 警）、`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,127 依赖）0 违规、`pnpm test --maxWorkers=4` **58/58 文件 / 762/762 测试 100% 全绿**（`lp-compose.test.ts` 适配 21,402 规模超时后 6/6 PASS，`v22-hybrid-graph-vector.test.ts` 8/8 PASS，`activation_p95=3.679ms`）。

- **2026-12-06 · M3 里程碑全量 24 批封箱（阶段 3B→3C→3D 净增 `+4,631` 条 → 全库 `14,048` 条，独立验证官 G1–G8 + 4,096 维 + 工程回归 100% 全绿）**：
  - **全量扩产落盘（零改动任何冻结 M1/M2/M0/3A 分片）**：
    - **阶段 3B-W3（`B11–B14`，`+1,168` 条 / 79 微批）**：`B11` 768 条（+264）、`B12` 610 条（+310）、`B13` 575 条（+294）、`B14` 570 条（+300）；
    - **阶段 3B-W4（`B15–B19`，`+1,654` 条 / 111 微批）**：`B15` 1,008 条（+504）、`B16` 900 条（+283）、`B17` 612 条（+312）、`B18` 495 条（+255）、`B19` 592 条（+300）；
    - **阶段 3C（`B21`，`+735` 条 / 84 微批 → 16 新分片 `S20–S35`）**：`B21` 达 1,470 条，纯血 `npc.md` 五大模块 + 6 条纯对话语料；
    - **阶段 3D（`B22→B23→B24` 严格串行，`+1,074` 条 / 102 微批）**：`B22` 1,316 条（+537）、`B23` 250 条（+120）、`B24` 1,076 条（+417）；
  - **独立验证官全量门禁实测证据（100% PASS）**：
    - `pnpm lore:index --check`：**PASS**（`entries: 14,048`, `batches: 24`, `slots: 262`, `bound: 262`, `masked_directions: 10`）；
    - `pnpm lore:validate --all --milestone M3 --json`：**PASS**（`ok: true`，G1–G6 全 `0` 错误，`fts_p95_ms: 3.047 ms`）；
    - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict --json`：**PASS**（`ok: true`，G7.1–G7.6 全 `0` 违规，`13,786` 词条包 / `51,279` 闭合边 / `0` 野谓词 / `0` 孤岛 / 均度 `7.3843` / `B24 seedCoverage=0.9619` / `B22 branchCoverage=0.9377` / `B21 F/M=1.2511 [817F/653M]`）；
    - `parsePersona('npc_archetype', content_core)`（`B21`）：**`1,470/1,470 (100%) archetype`**，`0` `fallbackWhole`；全量 M3 新分片文风扫雷 `0` 破折号 `——`、`0` 高频 AI 套词；
    - `pnpm world:build`：**PASS**（`entries: 262` 正典 + `pack_entries: 13,786` = **`14,048`**，`packs: 24`，`loreRevisionAfter: 23`，`warnings: []`）；
    - `pnpm world:embed --dim 4096 --no-send-dim`：**PASS**（`Qwen/Qwen3-Embedding-8B`，`dim: 4096`，`totalCanonEntries: 14,048`，**`remainingPending: 0`**，自动重建 **`21,865` 条** V2.4 跨品类语义桥）；
    - `node scripts/validate_vector_rerank_g8.mjs --all --milestone M4 --json`：**PASS**（对 24 条 G8.2 临界撞车 M3 词条完成彻底差异化改写并增量重嵌后，**G8.1 / G8.2 / G8.3 全部 `0` 错 `0` 警**）；
    - 工程与正典回归：`node 世界观正典/validate_canon.mjs --json`（12/12 卷 262 条 `0` 错 `0` 警）、`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,127 依赖）0 违规、`pnpm test --maxWorkers=4` + 独立复跑 `tests/lp-compose.test.ts` **58/58 文件 / 762/762 测试 100% 全绿**。

- **2026-12-06 · M3 阶段 3A（`B01–B10`，`+1,062` 条 / `+25` 片 → `9,417` 条）全量封箱与 G1–G8 满血验真通过（本地提交 `1c8080e`）**：
  - **扩产落盘**：`3A-W1`（`B01 +40 / B02 +60 / B03 +1 / B04 +126 / B05 +50 / B06 +80`，共 `+357` 条）+ `3A-W2`（`B07 +385 / B08 +160 / B09 +80 / B10 +80`，共 `+705` 条）= 净增 **`+1,062` 条 / `+25` 分片**，全库跃升至 **`9,417` 条**（262 正典 + 9,155 词条包）。`B01–B10` 全部 `milestones_completed` 升级至 `M3`，其中 **`B03`（340/340，9 片）已实现 M1–M4 全里程碑封箱**！
  - **八道门全绿**：`pnpm lore:validate --all --milestone M3`（G1–G6 0 错，FTS5 p95 `6.391 ms`）；`validate_m1_graph_g7.mjs --all --milestone M4 --strict`（`9,155` 词条包 / `37,418` 边 / `0` 野谓词 / `0` 孤岛 / 平均度 `8.0915`）；`pnpm world:build` + `pnpm world:embed` 完成 **`9,417/9,417`** 原生 `4096` 维增量向量化；修正 4 处 M1/M2 高相似碰撞后复跑 `validate_vector_rerank_g8.mjs --all --milestone M4 --json` 达成 **`ok: true`（G8.1/G8.2/G8.3 全部 0 错）**。
  - **阶段 3B–3D 断点与续接素材**：所有脚本已落盘于 `C:\Users\huang\.gemini\antigravity\brain\5f6d343d-058d-4982-bd83-8cac76e81dba\scratch\`（含 `prep_m3_3b.mjs` / `merge_m3_3b.mjs` / `wf_m3_3b_w3.py` / `wf_m3_3b_w4.py` / `prep_m3_3c.mjs` / `merge_m3_3c.mjs` / `wf_m3_3c.py` / `prep_m3_3d.mjs` / `merge_m3_3d.mjs` / `wf_m3_3d.py` 及 `sample_B11..B24.json`）。阶段 3B-W3 全部 79 份规范已生成，且 `m3_3b_w3_batches/` 已落盘 `8/79` 批（`B11_02..04, B11_06..10`），断点脚本自动跳过已完成批次。
  - **已证实环境限制**：本机 16 GB 物理内存当时仅余约 0.98 GB 可用且旧会话累积 10,160+ 步导致后台服务反复重启；`git push origin main` 遇本机代理 `schannel: SEC_E_UNTRUSTED_ROOT (0x80090325)`，未擅自绕过 TLS，待补推。


- **2026-12-06 · M0 全量 239 位核心女主＋191 位平衡男修＋全套活世界微星簇收官（净增 `+1,793` 条 → 全库 `8,355` 条，已全数推送 `origin/main` `c2ddbed`）**：
  - **M4 平滑扩容（`Gemini 4 Carbon High`，合入 `b5e9451`）**：将 `packages/shared/src/lore-packs.ts` 中 `B20` M4 配额平滑扩容至 `640` 条 / `24` 片（`[290, 10]`，保留 M1/M2 冻结基线 `regionQuotaMilestones`）、`B03` M4 扩容至 `340` 条 / `9` 片（`[160, 4]`），`g5-registry.ts` 与 `lp-registry / lp-gate5 / lp-bench`（21,140 条压测）全绿无回归。
  - **7 波纯血小微批次精写（`gemini-4-neon-medium`）**：先遣 33 王牌（`9666b83`）→ W1 东苍 30（`b5e9451`）→ W2 东苍收官 12＋西荒 20（`8ce090b`）→ W3 西荒收官 23＋南蛮 10（`b0ff906`）→ W4 南蛮收官 30＋北海 3（`90564e4`）→ W5 北海 33（`45c5522`）→ W6 北海收官 4＋中天 30＋外海全域 11（`c2ddbed`），严守核心女主 ≤ 4 人/批、平衡男修 ≤ 8–9 人/批、奇遇 ≤ 8–10 条/批、百科 ≤ 15–17 条/批；**`B20` 达成 `640/640`（24/24 片，M3＋M4 满额封箱）**，六大地域精准收口（东苍 140 / 西荒 140 / 南蛮 132 / 北海 124 / 中天 71 / 全域 33）。
  - **全量 G1–G8 + `parsePersona` + 4,096 维满血实测 100% 全绿**：
    - `parsePersona`：全部 **640/640** 核心人物 100% 严格返回 `core`（冷解析 `p95 = 0.078 ms`，主笔窗口精切减幅 `65.01%`）；
    - G1–G6：涉改 7 批（`B03/B07/B11/B16/B20/B22/B24`）官方 `lore-packs.ts validate --milestone M4` 全部 0 错；
    - G7 严格门禁：`entries=8,093`，**`34,400` 条**标准 22 谓词边、`0` 野动词、`0` 孤岛、平均度 `8.4075`；`B20` 女 355 : 男 284 : 灵 1（**`F/M = 1.2500`**）、**`355/355` 核心女主 100% 绑定执念锚点**、`0` 重名标签、`b20MutualDegree = 4.2625`、`b22 boundShare = 6.03% <= 12%`、`b24 seedCoverage = 93.78%`；
    - 建库 + 4,096 维满血向量化 + G8：`pnpm world:build` + `pnpm world:embed` 完成 **8,355/8,355** 原生 4,096 维入库（`remainingPending = 0`）与 **`13,521` 条** V2.4 语义桥；G8 全 0 错，355 位核心女主最高两两余弦仅 **`0.839 <= 0.86`**；
    - 工程与真库召回：`validate_canon.mjs`（12 卷 262 槽位 0 错）、`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,127 依赖）0 违规、`pnpm test --maxWorkers=4` **58 文件 / 762 项测试 100% 全绿**；真库 6 地域零专名实时 SiliconFlow 语义召回 **6/6 精准命中**（`134–402 ms`）。
    - 纯英文可点阅览册已导出至对话产物目录 `m0_all_239_heroines/index.md` 及六大分卷。

- **2026-12-04 · M2 阶段 2D（`B22 +360 奇遇 + B23 +85 大势 + B24 +255 传闻 = +700 条 / +17 片`）完工 & M2 里程碑全量 6,562 条收官**：
  - **严格串行拓扑精写（64 个纯净上下文 `Gemini 4 Neon XHigh` 微批次）**：严格按 `B22 (36 微批 × 10条) → B23 (10 微批 × 8–9条) → B24 (18 微批 × 14–15条)` 串行合片推进；`B22` 360 条分散挂载于 331 处 M2 新街坊与安全节点（单地最多 4 条、100% 挂 `adv_slot:<loc>` 与 `timed_json`、新增 `bound` 仅 20 条）；`B23` 85 条覆盖四域季度灵脉商道变局（43 条）与三脉护器行走 100% 开放竞逐（42 条）；`B24` 255 条构建「85 条 `location_id: null` 域级通传池（四域各 18 条保底）+ 170 条本地街坊传闻」两层活水池。
  - **M2 全库 6,562 条终极八道门 + 4096 维 + 工程回归 100% 全绿**：
    - **G1–G6（全 24 批）**：`lore-packs.ts validate --all --milestone M2 --json` 与 `index --check` 退出码 `0`（6,300 词条包 + 262 正典 = **6,562 条**、178 分片、262/262 正典槽位全绑、`0` 错误 `0` 警告、`fts_p95_ms = 2.678ms`）；
    - **全 M2 107 分片（4,200 条）文风扫雷**：`0` 破折号、`0` AI 八股、`0` 万能外貌词；`世界观正典/`、`content/seeds/seed-entries.json`、71 个 M1 冻结分片零字节改动；
    - **G7（全 24 批）**：`validate_m1_graph_g7.mjs --all --milestone M2 --strict` **`ok=true`**（**28,813 条**标准 22 谓词边、`0` 野动词、`0` 孤岛、平均度 `9.03`；`B24→B22` `seeds_event` **90.24%**［379/420］、`B22` `branches_to` **93.70%**［506/540］、`B20` 内部互连均度 `3.76`、`B22 bound` 仅 **5.00%**［27/540 ≤ 12%］、`116/116` 女修专属 `obsession_anchor` 与 `0` 重名 `uniquenessTag`、`B20 F/M = 1.2473`、`B21 F/M = 1.2477`）；
    - **正式建库 + 4096 维全量向量化 + V2.4 语义桥**：`pnpm world:build`（6,562 条 / 17,255 作用域 / 0 告警）→ `pnpm world:embed --dim 4096 --no-send-dim` 增量补算 700 条（**6,562/6,562** 全量满血入库，`remainingPending = 0`），自动重建 **`9,607` 条** V2.4 跨品类 4096 维语义桥；
    - **G8（全 6,562 条 / 1,182,256 对扫描）**：`validate_vector_rerank_g8.mjs --all --milestone M2` **`ok=true`**（修复 1 对北海 `B24` 相似轶事后 **G8.1 / G8.2 / G8.3 全 0 错**；全库 116 位核心女主最大两两余弦仅 **`0.839 <= 0.86`**；全图最高节点度 `63 < 65`、最高容器度 `48 < 85`，M1 Top 10 枢纽容器度增幅全为 **`0`**）；
    - **后端测试前瞻适配与全量回归（`Gemini 4 Carbon High` 落地）**：更新 [tests/v2-s2-persona-context.test.ts](./tests/v2-s2-persona-context.test.ts) 按 `pack-meta.json` 已完成里程碑动态核算 `B20/B21` 期望条数并保留全部 210 核心 + 735 常驻卡 100% 逐条严检（`cold n=210 p95=0.063ms`）；`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,126 依赖）0 违规、`pnpm test --maxWorkers=4` **58 文件 / 757 项测试 100% 全绿**。

- **2026-12-04 · M2 阶段 2C（`B20 +126 核心人物 + B21 +490 常驻人物 = +616 人 / +17 片` → 全库累计 `5,862` 条）G1–G8 全绿收口**：
  - **四维正交总表与纯血小微批次精写（105 个纯净上下文 `Gemini 4 Neon XHigh` 微批次）**：先定稿 [M2_70位核心女主四维正交总表_与B20全126人名录.md](./规划提案/M2_70位核心女主四维正交总表_与B20全126人名录.md)，严格按 `B20` ≤ 4 人/批（33 微批，纯血 `tavern-cards` 六组件单人 4,600–7,300 字）与 `B21` ≤ 7 人/批（72 微批，纯血 `npc.md` 五大模块单人 800–950 字）产出并合入 17 个 M2 新分片（零改 M1 冻结分片）。
  - **全量八道门 + `parsePersona` + 4096 维撞脸专审全绿**：
    - G1–G6：`B20`（210 条 / 9 片）与 `B21`（735 条 / 19 片）官方 `lore-packs.ts validate --milestone M2` 全部 **`issues: []`**；
    - `parsePersona`：`B20` **`210/210 (100% core)`**、`B21` **`735/735 (100% archetype)`**，`0` `fallbackWhole`，初见零早亲密泄漏；
    - G7：`validate_m1_graph_g7.mjs --milestone M2 --batches B01-B21 --strict` **`ok=true`**（23,396 条闭合边 / 0 野动词 / 0 孤岛 / 均度 `9.04`；`B20` 内部互连均度 `3.76`、`116/116` 女修专属 `obsession_anchor` & `0` 重名 `uniquenessTag`；`B20 F/M = 1.2473`、`B21 F/M = 1.2477`，四大凡域女性占比 `55.68%–55.92%`）；
    - `world:build` + `world:embed`：`5,862/5,862` 原生 4096 维入库（仅增量新算 616 条），自动重建 **`8,645` 条** V2.4 跨品类语义桥；
    - G8：`validate_vector_rerank_g8.mjs --all --milestone M2` **`ok=true`**（扫描 **970,981 对**同品类 4096 维余弦，**全库 116 位核心女主最大两两余弦仅 `0.839 <= 0.86`（0 错 0 警）**；修复 1 对 `B21` 中天边缘相似条后 G8.1 / G8.2 / G8.3 全 0 错，M1 Top 10 枢纽容器度增量全为 `0`）。

- **2026-12-04 · M2 阶段 2B（`B11–B19` 净增 `+1,978` 条 / `+49` 片 → 全库累计 `5,246` 条）全绿完工与 4096 维全库向量/语义桥同步**：
  - **纯增量扩产（148 个独立纯净上下文 `Gemini 4 Neon XHigh` 微批次）**：零改动任何 M1 冻结分片，严格按 `W3-A (B11 +224 / B12 +210 / B13 +196) → W3-B (B14 +190) → W4 (B15 +336 / B16 +252 / B17 +205 / B18 +165 / B19 +200)` 拓扑顺序完工；严格一次通过 `B11`/`B15`/`B16` 的 G5 阵营 `4:1:2` 与地域桶整数配额、`B16` 零 `zhenjie` 红线、`B19` 四艺精确拉平至 `73:73:73:73` 及 `waihai` 作用域自动挂载。
  - **八道门 + 4096 维实测全绿**：
    - G1–G6：`B11–B19` 全部 9 批 `ok=true, errors=0`；
    - G7：`validate_m1_graph_g7.mjs --milestone M2 --batches B01-B19 --strict` `ok=true`（全图 **22,516 条**封闭 22 谓词边、`0` 野生动词、`0` 孤岛、平均度 `9.12`）；
    - `pnpm world:build` 零告警重建全库 `5,246` 条（262 正典 + 4,984 词条包），0 元恢复全部既有 4096 维缓存；
    - `pnpm world:embed --dim 4096 --no-send-dim` 增量补算 1,978 条新词条（`5,246/5,246` 全量入库，`remainingPending=0`），并自动 0 费用重建 **`7,425` 条** V2.4 跨品类 4096 维语义桥（耗时 `10.4s`）；
    - G8：`validate_vector_rerank_g8.mjs --all --milestone M2` `ok=true`（G8.2 扫描全库 **712,667 对**同品类 4096 维余弦，精准抓出并改写差异化了 2 对 `cos ≈ 0.885` 临界撞车条后，**G8.1 / G8.2 / G8.3 全部 0 错**，M1 Top 10 枢纽容器度增幅仍全为 **`0`**、最大容器度仅 `41` 远低于 `85` 警戒线）；
    - 工程基线：`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,126 依赖）0 违规、`pnpm test --maxWorkers=4` **58 文件 / 757 项测试 100% 全绿**。

- **2026-12-03 · 后端 V2.4「离线跨品类 4096 维向量语义桥」落地与 3,268 条真库 0 API 实测（`Gemini 4 Carbon High` 主责）**：
  - **设计与实现**：编制 [后端架构V2.4_跨品类向量语义桥_CarbonHigh.md](./规划提案/后端架构V2.4_跨品类向量语义桥_CarbonHigh.md)，新增 [vector-bridge.ts](./apps/server/src/domain/lore/read/vector-bridge.ts)（内联 Wasm SIMD `f32x4` 内积核 + JS 回退）、`lore_vector_bridges` 派生表（`world:embed` 与 `world:build` 缓存回填自动原子重建）、CSR 仅 1 跳 `EDGE_VEC_BRIDGE = 16`、`vec_bridge` 独立追踪通道与向量家族单槽位防作弊汇流。
  - **正式库实测（0 API 费用）**：3,006 条非正典词条全量 4096 维算桥耗时 `3.21s`，生成 **`4,983` 条**高质量有向跨品类语义桥（其中 **M1 ↔ M2 零手写边自动认亲桥 `964` 条**；`min=0.6400, avg=0.7022, max=0.9087`；`sameCat=0, canonLeak=0, explicitOverlap=0, maxOut=3, maxIn=12`）；SQLite 读取 `3.00ms`，单轮召回增量 `< 0.1ms`。
  - **全量验真**：`pnpm typecheck` 0 错、`pnpm lint:deps`（194 模块 / 1,126 依赖）0 违规、`pnpm test --maxWorkers=4` **58 文件 / 757 项测试 100% 全绿**（含新增 [tests/v24-vector-bridge.test.ts](./tests/v24-vector-bridge.test.ts) 6 项专项测试）。

- **2026-12-03 · M2 阶段 2A（`B01–B10` 净增 `+906` 条 / `+24` 片 → 累计 `3,268` 条）与 G8 门禁全绿收口**：
  - **后端门禁升级（`Gemini 4 Carbon High`）**：新增 [validate_vector_rerank_g8.mjs](./scripts/validate_vector_rerank_g8.mjs)（G8.1 420 字重排窗口 / G8.2 4096 维余弦语义去重 / G8.3 CSR 枢纽度泄压与 M1 Top 10 增量比对），并将 [validate_m1_graph_g7.mjs](./scripts/validate_m1_graph_g7.mjs) 升级支持 `--milestone M2` 与 `--batches`。
  - **纯增量内容扩产（71 个独立纯净上下文 `Gemini 4 Neon XHigh` 微批次）**：零改动任何 M1 冻结分片，按拓扑顺序完成 W1（`B01 +36`、`B02 +50`、`B03 +65`、`B04 +96`、`B05 +45`、`B06 +68` = +360）、W2-A（`B07 +320` 东苍/西荒/南蛮/北海四大域具体街坊与铺面）、W2-B（`B08 +106`、`B09 +60`、`B10 +60` = +226），合计净增 **+906 条 / +24 个 `S*_m2_*.bundle.json` 分片**。
  - **八道门全量验真（100% 全绿）**：
    - G1–G6：`B01`–`B10` 全部 10 批 `ok=true, errors=0`；
    - G7：`validate_m1_graph_g7.mjs --milestone M2 --batches B01-B10 --strict` `ok=true`（`12,422` 条封闭 22 谓词边、`0` 野生动词、`0` 孤岛、平均度 `8.86`）；
    - `pnpm world:build` 零告警完成全库重建（`3,268` 条 = 262 正典 + 3,006 词条包），`data/cache/embeddings.sqlite` 自动 0 元恢复全部 `2,362` 条既有 4096 维向量；
    - `pnpm world:embed --dim 4096 --no-send-dim` 仅增量补算 906 条新词条（耗时 `43.5s`，`3,268/3,268` 满血入库，`remainingPending=0`）；
    - G8：`validate_vector_rerank_g8.mjs --all --milestone M2` `ok=true`（G8.1 420 字精排窗口 M2 新条 `0` 错 `0` 警；G8.2 跨全库 272,137 对 4096 维余弦扫描 M2 新条 `0` 错 `0` 警；G8.3 M1 Top 10 枢纽容器度增幅全为 **`0`**、总度增幅均 **`≤ +3`**，全图最大度仅 `40` 远低于 `85` 警戒线）；
    - 工程基线：`pnpm typecheck` 0 错、`pnpm lint:deps`（193 模块 / 1,121 依赖）0 违规、`pnpm test --maxWorkers=4` **57 文件 / 751 项测试 100% 全绿**。

- **2026-12-02 · 后端 V2.3「千问满血三件套」落地、全库 2,362 条原生 `4096` 维向量化与真库精排实测**：
  - **设计与施工**：`Gemini 4 Carbon (High)` 编制 [后端架构V2.3_千问满血4096向量与Reranker精排_CarbonHigh.md](./规划提案/后端架构V2.3_千问满血4096向量与Reranker精排_CarbonHigh.md)，本机 `codex`（`gpt-6.2-sol` / `max`）完整落地，随后根据真库零关键词实测补入 2 处精排调优（保障直击 `vector` 命中优先进入精排池不被 `T2` 邻居挤出，精排默认候选 `topK=16`、单卡上限 `420` 字压缩云端时延）。
  - **离线全量验真**：`pnpm typecheck` 0 错、`pnpm lint:deps` 0 违规、`pnpm test --maxWorkers=4` **57 文件 / 751 项测试 100% 全绿**（新增 [tests/v23-qwen3-reranker.test.ts](./tests/v23-qwen3-reranker.test.ts) 7 大用例全绿，既有 744 项零回归）。
  - **原生 `4096` 维全库实时向量化**：本地忽略文件 `data/config.json` 配置 `Qwen/Qwen3-Embedding-8B`（原生 `4096` 维，不传降维参数）+ `Qwen/Qwen3-Reranker-8B`；`pnpm world:embed --dim 4096 --no-send-dim` 耗时 `126.2s` 完成全部 **2,362 / 2,362** 条公开文本入库与缓存（`content_secret` 零字节入模）。
  - **真库零关键词大白话端到端实测（3/3 `vector=ok` + `rerank=ok`）**：
    - 南蛮采药姑娘查询 → `#1 沈百草 (0.5806)`、`#2 何翠微 (0.5700)`、`#3 温长青 (0.5477)`、`#4 白芷仙 (0.5179)` 全员冲上 `T1`；
    - 北海风雪烤火守夜查询（`1,364ms`）→ `#1 太微玄冰宫守窟轮值与暖亭雪茶录 (0.6743)`、`#2 照心冰窟窟外暖亭与冰廊静室`、`#3 孤星崖壁暖火避风客栈`、`#4 照心冰窟外不熄暖亭`、`#5 顾寒衣`、`#6 冰灯守夜庵`、`#7 苍雪守祠与火塘结社`，前 8 条零噪声；
    - 东苍夜半补鞘靠谱师姐查询（`1,177.9ms`）→ **`#1 [T1] 沈青竹 (0.5366)`** 精准空降第一，同时 2 跳 `ppr_h2` 牵出 `顾烟岚` 与 `青霄剑宗外山护坊`。

- **2026-12-02 · 后端 V2.2 混合图谱 + 向量语义召回全线落地与正式库 2,362 条实时向量化实测通过**：
  - **设计与施工**：由 `Gemini 4 Carbon (High)` 编制规格 [后端架构V2.2_混合图谱与向量召回引擎_CarbonHigh.md](./规划提案/后端架构V2.2_混合图谱与向量召回引擎_CarbonHigh.md)，已恢复可用的本机 `codex`（`gpt-6.2-sol` / `max`）按 5 步落地全部 21 处改动与新增 8 大离线验收用例（[tests/v22-hybrid-graph-vector.test.ts](./tests/v22-hybrid-graph-vector.test.ts)）。
  - **离线全量验真**：`pnpm typecheck` 0 错、`pnpm lint:deps`（192 模块 / 1,114 依赖）0 违规、`pnpm test --maxWorkers=4` **56 文件 / 744 项测试 100% 通过**（原有 736 项零回归 + 新增 8 项全绿）；21,262 词条 + 84,000 边 + 1,024 维混合激活 100 轮压测 **`p95 = 3.770ms`**，CSR 多跳图谱扩散 **`p95 = 0.075ms`**。
  - **全库 2,362 条公开词条实时向量化**：本地忽略文件 `data/config.json` 已接入 SiliconFlow `Qwen/Qwen3-Embedding-8B`（`dimensions: 1024`）；`pnpm world:embed --channel siliconflow-embed --model Qwen/Qwen3-Embedding-8B --dim 1024` 一次性完成全部 **2,362 / 2,362** 条公开文本向量化（耗时 `121.1s`，同步落盘 `data/world_master.db` 与 `data/cache/embeddings.sqlite`，`content_secret` 零字节入模，后续 `pnpm world:build` 自动 0 元秒级恢复）。
  - **真库零关键词大白话端到端实测（3 组均 `status = ok`）**：
    - 南蛮 `"我想找个懂草药、脾气直爽、能陪我进深山采药的姑娘"`（`337.8ms`）→ 向量直接命中 `白芷仙 (0.552)`、`沈百草 (0.545)`，图谱自动牵出师徒/结义网 `温长青 / 蓝山月 / 凰九歌`；
    - 北海 `"这地方太冷了，风雪刮得脸疼，有没有能烤火喝热汤的守夜歇脚处"`（`1276.3ms`）→ 向量命中 `驯鹿驿道圆顶冰屋避雪夜 (0.579)`、`冬至不夜城替寡换灯芯 (0.551)`、`照心冰窟外不熄暖亭 (0.536)`，1 跳牵出 `林照雪`、2 跳 `ppr_h2` 自动跨跳牵出 `叶雪吟`；
    - 东苍 `"夜里睡不着，想找个能修补剑鞘、性子稳重靠谱的师姐聊两句"`（`101.2ms`）→ 向量第一精准锁定 `沈青竹 (0.587)`，图谱自动牵出师父 `谢清辞`、师弟 `林霁川` 与 `青霄剑宗三十六剑峰`。
  - **安全与未验证边界**：M1 V2 重构两笔提交（`788b440`、`9d25190`）已推送 `origin/main`；V2.2 代码改动与规划尚在本地工作区未提交/未推送；API Key 仅存于被 `data/.gitignore` 忽略的 `data/config.json`，未写入任何跟踪文件；尚未在浏览器 `/debug` 接完整主笔模型多轮实玩（`driver-accepted` 待驾驶员亲测）。

- **2026-12-02 · 无人值守通宵执勤：后端 V2.1 升级 + M1 全量 24 批（2,100 条）活世界星簇推翻重构落地与全绿验证**：
  - **1) 后端 V2.1 活世界逻辑链条增强与 G7 门禁（本地提交 `788b440`）**：
    - 落地 `STANDARD_RELATION_PREDICATES` 22 个封闭标准谓词契约、`body_json` 向后兼容扩展字段（`gender / tierRole / uniquenessTag / drift / portals`）、W6 无环依赖拓扑（`B23` 依赖 `B01..B22`，`B24` 依赖 `B01..B23`）、G4 `adv_slot:*` 白名单、`activate/index.ts` 22 谓词边权梯度与 `drawnRumors` 沿 `seeds_event`/`rumor_of` 一跳公开扩散（零剧透）、`persona-slicer.ts` 补齐 `心上人|倾心人` 防过早亲密拦截，以及独立图谱校验器 `scripts/validate_m1_graph_g7.mjs`（G7.1–G7.6）。
    - *透明说明（本机 `codex` 阻断）*：执行后端施工时本机 `codex` CLI 连续两次遭遇 OpenAI 上游 Cloudflare 403 拦截（HKG 节点 `18.167.96.243`）；按红线未做任何绕过，经 Swarm `claude-opus-5-5-high` 独立施工并通过全量自动化回归后本地提交。
  - **2) M1 全量 24 批（`B01`–`B24`，2,100 条）193 个小微批次全量推翻重构**：
    - 全程使用 `Gemini 4 Neon (XHigh)` 独立纯净上下文分 193 个小微批次（严守 `B20 <= 4`、`B21 <= 7`、`B22/B23 <= 10`、`B01–B19/B24 <= 15` 上限）从零重写，严守 `~/.gemini/config/plugins/` 双权威技能信源（`B20` 纯血 `tavern-cards` 六组件 4,669–7,019 字/人、`B21` 完整 `npc.md` 五大模块、`B01–B19/B22–B24` 活世界星簇与 22 谓词逻辑链条）。
    - **图谱与生态硬指标（`validate_m1_graph_g7.mjs --all --strict --json` 退出码 `0`）**：
      - `G7.1`：总计 **8,306** 条逻辑关系边，**0** 条野动词（22 谓词封口率 **100%**）；
      - `G7.2`：**0 孤岛（0.00%）**，平均度 **7.6343**，词条边均 **3.9552**；
      - `G7.3`：传闻播种奇遇（`B24 -> B22` `seeds_event`）**75.15%**（124/165），奇遇多路分叉（`branches_to`）**81.11%**（146/180），`B20` 核心人物内部互链 **143** 条（平均互链度 **3.4048**）；
      - `G7.4`：绑定型奇遇仅 **3.89%**（7/180 ≤ 12%），46 处拥挤地点 101 条奇遇 **100%** 配备 `adv_slot:<loc>` 互斥槽与节气窗口，全部 180 条奇遇均配 `drift` 与 `>= 2` 入口 `portals`；
      - `G7.5`：**46/46** 核心女主 100% 拥有全局唯一 `uniquenessTag` 与专属 `obsession_anchor` 执念锚点（0 重名）；
      - `G7.6`：`B20` 男女比 **37 : 46（+1 灵）= 1 : 1.2432**，`B21` 男女比 **109 : 136 = 1 : 1.2477**，凡尘四域（东苍/西荒/南蛮/北海）女性占比 **55.6%–58.8%**，中高层男修均衡分布且零违和恋爱段；凡尘域 `B20` 核心人物全面开放 `realm_visibility = 0` 支持初阶随时偶遇。
    - **全套门禁与工程验证**：
      - 六道门 `lore-packs.ts validate --all --milestone M1 --write-audit --json` 退出码 `0`（G1–G6 全部 `ok: true`，0 错误，`fts_p95_ms = 3.294ms`）；
      - 文风扫雷 `check_prose_quality.mjs --all` 退出码 `0`（2,100 条 `prose_issues = 0`）；
      - `lore-packs.ts index --check` 退出码 `0`（2,362 词条 / 262/262 正典槽位全绑）；
      - `pnpm world:build` 退出码 `0`（重建本地 `data/world_master.db`：2,362 词条、24 包、8,306 关系边、0 告警）；
      - `pnpm typecheck` 0 错、`pnpm lint:deps`（189 模块 / 1,085 依赖）0 违规、`pnpm test --maxWorkers=4` **55 个测试文件 / 736 项测试 100% 全部通过**（其中 `v2-s2-persona-context` 验证 84/84 + 245/245 人物 100% 无损解析 `p95 = 0.070ms`，主笔上下文从 `25,041` 压降至 `8,763` 字符 `-65.01%`）。
  - **受保护目录与未验证边界**：`世界观正典/`、`content/seeds/seed-entries.json`、`素材/`、`data/config.json` 零改动；未调用任何付费外部模型 API；未执行 `git push`；真实模型实玩手感与 `driver-accepted` 留待驾驶员亲检。

- **2026-11-30 · 后端架构 V2 五大垂直切片（`V2-S1`～`V2-S5`）全线落地与离线全绿验证**：
  - 按 Gemini 4 Carbon High 编制并经驾驶员拍板锁稿的 [后端架构V2优化方案_并发上下文与长期记忆_CarbonHigh.md](./规划提案/后端架构V2优化方案_并发上下文与长期记忆_CarbonHigh.md)（`D1=2` 刚性/场面组默认 `0` 不强杀高思考模型、仅百科宏桶开 `4.5s` 长尾放行；`D2=默认` 常态 `P2` 精切、1v1 高光升 `P3` 全文；`D3=默认` 完稿 `800ms` 异步抽取推 SSE），由本机 `codex`（`gpt-6.2-sol` / `max`）按五切片逐片实现并通过回归：
  - **`V2-S1`（弹性并发与真机鲁棒性）**：AIMD 动态并发窗 + 平滑 RPM 令牌桶 + 通道级 `429` 冷却闸门 + P0 子优先级；14 碎分片收敛为 1–3 宏桶浓缩探针卡 + 前缀缓存重排 + DeepSeek `prompt_cache_hit_tokens` 读取；`npc_intent` 别名容错 + `<think>` 剥离；正式档失败回合零 `DELETE` 三道防线 + `POST /api/turns/:id/retry`（50 文件 / 671 项全绿）。
  - **`V2-S2`（六组件精切与主笔瘦身）**：纯只读 `PersonaSlicer` 100% 无损解析全部 84 核心 + 245 常驻 M1 人物（冷解析 `p95 = 0.084ms`）；3 核心人物 + 15 词条 + 8 轮历史样本主笔窗口从 **`23,443` 字符直降至 `9,426` 字符（-59.79%）**，组装 `p95 = 0.958ms`，初识期物理屏蔽第三阶段亲密词句；补齐 `world_overlay` 现世变迁头注与 L1/L2/L3 词条分级封顶（51 文件 / 689 项全绿）。
  - **`V2-S3`（LLM 抽取器 V2 与双层场景流转）**：合法地点扩容至 `location_city / secret_realm / canon_geo / canon_rlm`；新增 `scene.shift` 区分同城驻留与当场在场 + 母库 NPC 懒加载 + 同伴随行；2,362 条词条 1,000 次实体预扫 `p95 = 0.074ms`，逐条防连坐验权，完稿 `800ms` 异步落账推 SSE `state_updated`（52 文件 / 700 项全绿）。
  - **`V2-S4`（长局“三账分流”与 `save-v5.sql`）**：落地 `save-v5` 迁移（v2–v4 封印存档平滑升级零违规）、承诺账本 `commitments`、伏笔表 `memory_hooks`、分支安全修正边 `memory_fact_retractions`、`memory_fts` + `dynamic_lore_fts` 双 FTS5 索引与换场/满 8 轮自动 L1 场幕压缩；**3,000 回合 / 60 季 / 4,000 情节 / 2,000 事实 / 150 动态词条**压测下快照加索引记忆召回 **`p95 = 3.337ms`**、`probe.memory` 最高 `5,035` tokens（53 文件 / 711 项全绿）。
  - **`V2-S5`（21,000 条四维主动世界书与空间衰减）**：空间圈层 + 节气民俗 + 确定性市井传闻抽签 + 活跃机缘/承诺/伏笔四路主动引线全部接入正式回合与 `steward.scene`；`scopeAffinity` 本地 `×1.35` / 同域异城 `×0.55`；高频泛词（`df > 1.5%`）平滑抑噪；**21,262 条满载压测下六路召回 `p95 = 1.393ms`、主笔组装 `p95 = 2.405ms`、白虹城前 20 条异城无关词条 `0/20`**。
  - **真机联调 4 处排雷补丁（Carbon High 源码诊断 → Codex 施工）**：① `npc_intent` 补齐命名空间前缀剥离与 `lore.keys` 别名归一（`archetype.*` 零误杀、严防串角与跨域）；② `queue.ts` `AsyncResource.bind` + `engine/index.ts` 身份守卫彻底修复并发 `AsyncLocalStorage` 串槽导致的 `llm_calls` 双重记账与跨档串写风险；③ `extractor` 单次去重 `scene.shift` + `appendDeltas` 幂等跳过 + `RawExtractionProposalSchema` 放宽多余解释字段 + `router.ts` 结构化校验失败先记 `error:parse`；④ `memory_compactor` 整场对齐合并晋升并自动把旧单轮 `sceneBeat` 标 `superseded_by`，`probe.memory` 跳过近六楼内摘要，保留完整主笔原文且不动 `ROLE_SPECS` 输出预算。
  - **总验证结果**：`pnpm typecheck` 0 错、`pnpm lint:deps` 0 违规、整仓 **54 个文件 / 729 项测试全部通过**（较 V1 基线净增 83 项）；受保护目录与只读 `data/world_master.db` 共 171 文件 SHA-256 纹丝不动；尚未执行 `git commit / push`，待驾驶员真机复玩验收。

- **2026-11-29 · 人物全员纯血「人设六组件」小微批次重构收官（B20 84人 + B21 245人）**：
  - 吸取二次复盘教训，在 [内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md) 与 [AGENTS.md](./AGENTS.md) 永久定规：① **人物创作唯一指定 `tavern-cards` 人设六组件技能**，彻底移除 `tavern-card-builder`「人设四块活态职责」；② 确立**全品类小微批次拆解铁律**（核心人物 ≤ 4 人/批、常驻原型 ≤ 7–9 人/批、奇遇事件 ≤ 8–10 条/批、一般百科 ≤ 10–15 条/批）。
  - **`B20_npc_core`（84 位核心人物）**拆为 **22 个小微批次（每批 3–4 人）**独立纯净上下文重构：正文总计 **48.0 万字**（单人平均 **5,720 字**，范围 `4,001–7,418 字`），全员完整落实基础信息、性格调色盘与三阶段演化、人物三面性（五部件 + 15–18 句纯对话 + 过渡 + 渗透）与 4–6 条二次解释；单批与跨批六道门 `6/6` 全绿（`issues: []`）。
  - **`B21_npc_archetype`（245 位常驻/原型人物）**拆为 **35 个小微批次（每批 7 人）**独立纯净上下文重构：正文总计 **32.4 万字**（单人平均 **1,322 字**，范围 `1,206–1,399 字`），全员完整落实 `npc.md` 五大模块与各 7 句纯对话语料；单批与跨批六道门 `6/6` 全绿（`issues: []`）。
  - **测试夹具修复与本地正式建库**：已由 `codex`（`gpt-6.2-sol`/`max`）最小修复 `tests/lp-compose.test.ts` 空包期旧断言（保留隔离空包 `no_location_city_entries` 覆盖，真实 CLI 用例按真实城池数校验，6/6 全过）；整仓 `pnpm verify` 类型检查 0 错、依赖巡检 188 模块 / 1,051 依赖 0 违规、`vitest` 645/646 通过（仅 `c4-front-pipeline` 百万字基准在 49 文件并发时抖动 57.16ms，独立复跑 22/22 全绿 `p95=15.624ms < 50ms`）。已执行 `pnpm world:build` 将全部 **2,362 条**（262 正典 + 2,100 M1，含 140 城池、84 核心人物、245 常驻人物）正式装入本地 `data/world_master.db`（`loreRevision 1 -> 2`，`warnings: []`）。受保护文件（`世界观正典/`、`content/seeds/seed-entries.json`、`素材/`）均未改动。
- **2026-11-29 · 批量词条六道门质检与入库流水线（P1–P3）离线独立复验通过**：
  - `pnpm verify` 退出码 `0`：**49 文件 / 646 项测试全过**，类型检查 0 错，依赖巡检（`depcruise` + `check-writer-exports.ts` + `check-secret-imports.ts`）188 模块 / 1,051 依赖 0 违规（`cli/lore-packs/**` 与 `domain/lore/packs/**` 严格隔离于 `read/secret.ts`）。
  - `pnpm lore:index --check` 退出码 `0`：已在空包目录下产出初始确定性索引 `content/lore-packs/_index/{upstream-ids,title-registry,slot-progress}.json`（262 正典条目、262 槽位 `bound: 0`、10 条含剧透词的方向自动遮蔽）。
  - `pnpm lore:validate --all --json` 退出码 `0`：完整 6 道关口均在正典基线上跑通；`world-v3` 新增 `lore_packs` / `lore_pack_entries` / `pack_scope_members` 三张来源账本表，正典与词条包单事务组装（`composeWorld`），`world:build` 默认不混入旧 37 条测试种子并保留 `--legacy-seeds` 过渡开关。
  - **21,000 条合成词条 + 262 条正典满载压测实测**（`tests/lp-bench.test.ts`）：B21 合并 75.1 ms、全量索引 1.24 s、第 1–5 关 2.14 s（峰值 359.9 MiB）、完整六关 5.65 s（FTS5 p95 2.21 ms）、全量 `world:build` 4.76 s、单分片冷跑六关 4.24 s。
  - 受保护文件（`世界观正典/`、`content/seeds/seed-entries.json`、`content/canon-mapping.json`、`content/scope-tree.json`、`素材/`）均未修改；默认 `data/world_master.db` 未改动；尚未生成正式词条、未提交/推送。
- **2026-11-28 · r3 C6 离线验证通过**：`pnpm verify` 退出码 `0`，从 35 文件 / 470 测试增至 **37 文件 / 489 测试**。类型、依赖巡检（163 模块 / 858 依赖）、唯一写账入口、里层能力巡检全部通过。P3 原 24 项回归全过，唯一变更是超出并发上限的测试输入 `9 → 1025`。
- **季度主链和续跑**：夹具全量生成 8 域 / 12 活跃地点 / 7 活跃势力 / 40 人的步骤图。人物只等自己的地点与势力，C 档默认用代码生成安稳过季记录。实测并发上限 64 与 3 均命中。临时点名激活与簇仲裁进度和步骤一并存盘，重新发起季度任务时读取原图、已完成步骤与已裁决簇。
- **分区合议及落账**：同域争法宝与跨域争地分别进入域内簇与世界簇，可确定的冲突不调模型，关系变化每季累计封顶 ±2。总合议只拿域摘要、跨域裁决和事实账本。夹具由 40 人扩到 200 人，总合议输入由 4,939 增至 5,173 字符（+4.74%）。560 条操作分块写入同一事务，第 525 条注错时整笔回滚，重跑不再调用模型。场景锁、按信息差投递的新闻、各作用域天机录与季末传音都经过离线验证。
- **实际正典的临时库冒烟**：以种子和正典另建 V2 临时世界库，识别出 8 个 L1、56 个 L2 节点。接离线模型替身真正走完一季，产出 10 卷天机录。工作区默认的 `data/world_master.db` 仍是 V1，未改动。未操作玩家存档，未修改 `素材/`、`世界观正典/`、`规划提案/`，未调用真实模型、提交或推送。TavernWeave 开工检查 `consult-tavernweave-library` / `ST-A0`（快照 `2026-08-18`），无新增设计候选。
- **2026-11-28 · r3 C5 离线验证通过**：`pnpm verify` 退出码 `0`，从 32 文件 / 433 测试增至 **35 文件 / 470 测试（新增 37 项）**。依赖巡检 152 模块 / 771 依赖，唯一写账入口与里层能力巡检均通过。
- **C5 合并与续跑**：后台只交提案，前台裁定仍同步。流式期间一次只落一条提案，越权或旧版本覆盖被拒，可重算的变化按现状复验，在场心境离场后落账。后台任务有 120 秒执行凭据、每 30 秒续期，重启会拾取过期任务，分支丢弃时不会落账。旧 V2–V4 存档兼容测试通过，V4 封印账原表原列未改。
- **C5 活人与玩法**：20 位人物各有独立窗口，测试峰值与配置一致，心跳超过 60 秒停跑。地点报告接入 C4 氛围窗口，传音在道侣/倾心才提前捎信，关系在等待间降级会在落账前复查。盲盒经 4,000 季快进不失败，累计忽略三次休眠，唤醒清零，HTTP 响应默认藏阶段。
- **C5 本机性能样本**：50 次流式期间单条合并，计入读取和 SQLite 写入。单独运行 p95 为 **1.423 ms**、最慢 **1.713 ms**。与全套测试同时运行时 p95 为 **3.362 ms**、最慢 **5.469 ms**。这是本机合成样本，不是大存档或真实模型时延承诺。
- **C5 旧断言最小适配**：`shared.test.ts` 的覆盖写入来源枚举从原有三项增加 `steward`。旧三项权限不变，新增来源另有本地点与 `content_note` 约束。未改 `素材/`、`世界观正典/`、`规划提案/`，未联网调用真实模型或提交、推送。TavernWeave 开工检查 `consult-tavernweave-library` / `ST-A0`（快照 `2026-08-18`），无新增设计候选。
- **2026-11-28 · r3 C4 离线验证通过**：`pnpm verify` 退出码 `0`，由 31 文件 / 411 测试增至 **32 文件 / 433 测试**。新增的 22 项覆盖 C4 验收表、满窗续写和旧冻结上下文的兼容读取。依赖巡检 144 模块 / 701 依赖，写账与里层能力边界 0 违规。
- **前台回放**：9 位在场人物同一拍各开一窗，词条按五纲与正典家族分片。默认等齐 300 / 900 / 2400 ms 的回包，35 秒慢路在 30 秒时降级，极速也等裁判。晚到的结果写 `agent_tasks`，不改 `turn_briefs`，同节点换稿和续写不重调分路。原路由的 8 秒首字计时不再提前截断 C4 结构化分路。
- **窗口和账本**：40 条高相关词条完整进入、低相关条目不补塞。3000 字次抛暗线只在冻结简报和该轮主笔窗口中使用。正文硬词命中保留流式输出，记录标记，抽取跳过该句。裁判解锁随分支回放，同场景三回合 Z1/Z2 稳定。
- **本机实测**：约百万汉字的合成单窗口，含稳定前缀生成与实际路由的 Token 估算，预热后 15 次组装，中位数 **15.832 ms**，p95 / 最慢 **18.950 ms**，低于 50 ms 门槛。只测组装，不含模型预填充、传输或真人体验。
- **C4 旧断言的最小适配**：`s5-acceptance` 从全局只有 4 次调用改为 4 次主笔、无多余裁定、换稿只调一次主笔。`s5-stream`、`s6-api` 和 `c3-config` 的回包区分结构化分路与主笔，原流序、断线回放、显式中止和窗口钳制断言保留。`c3-save-v4` 从无任务改为无非前台任务，仍验证 V4 和原主笔调用收据。`context-assembly` 的配置数 7 → 12，`p4-uncertainty` 的报表代码数 13 → 17，旧配置和旧代码仍可读。C4 有缺少 `turn_briefs` 的旧形状回放用例。
- **施工边界**：按已定稿 r3 在本会话完成，未另起需要联网模型的 CLI。未改 `素材/`、`世界观正典/`、`规划提案/`，未提交或推送。TavernWeave 开工检查 `consult-tavernweave-library` / `ST-A0`（快照 `2026-08-18`），未引入设计候选。
- **2026-11-28 · r3 C3 离线验证通过**：`pnpm verify` 退出码 `0`，从 C2 的 28 文件 / 392 测试增至 **31 文件 / 411 测试**。21 个角色、6 条设置 API、V1 配置升级、分通道峰值 2 / 50 / 32 及热更新、模型小窗口钳制、裁判失败保守接续、V4 封印数据逐字节不变及失败回滚均有测试。原 `s6-settings.test.ts` 未改。
- C3 旧断言适配：上下文的固定字数 → 角色聚焦预算加固定区占用（显式传旧字数的测试保留，黄金快照只改预算数值）；默认 4 路的抢占场景 → 测试显式设 4 路（新默认 32 单测）；旧 32,000 字上界 → 4,000,000；设置接口清单增加 6 项；Inspector 不确定项清单增加模型钳制；现行存档版本 3 → 4（继续用 V2、V3 结构夹具断言可重开，旧楼层时间不回填）。路由与故事夹具中的调用字段从旧 `profile` 接到新 `role`，旧标签和 API 仍有兼容覆盖。
- **2026-11-28 · 世界观母库全量本地独立复跑（退出码 `0`）**：
  - `node 世界观正典/validate_canon.mjs --json`：`ok: true`，12/12 卷齐备，`156,813` 字、`262` 词条、`262` 留白槽位、`1,804` 跨卷引用、《附册甲》`44` 条、`0` 错误、`0` 警告；
  - 独立胜利审计确认黑盒 E2E `188/188`、故障注错 `16/16` 全通过，代码/文字物理隔离 0 重合。
- **2026-11-27 · 核心后端历史基线 `pnpm verify` 通过（退出码 `0`）**：
  - `tsc -p tsconfig.json`：0 错误；`depcruise` + `check-writer-exports`：116 模块 / 495 依赖 0 违规；`vitest run`：**26 文件 / 360 测试全过**；1 万条 SQLite 无向量召回 `p95=5.318ms < 20ms`。

---

## BP-03 前端对接清单

> 后端已完成所有核心接口冻结，前端独立工程 `apps/web` 可直接依赖 `@wuyu/shared` 的 `API_CONTRACTS` 与 Zod Schema（见 [packages/shared/src/api.ts](./packages/shared/src/api.ts)），对接本地服务默认地址 `http://127.0.0.1:3721`（`pnpm dev:server`）。

| 前端模块 | 已就绪后端契约（共 42 条 REST / SSE） | 说明与参考实现 |
|---|---|---|
| **1. 入世开场与选女主** | `GET /api/opening/options`、`POST /api/saves`、`POST /api/saves/:id/opening` | 返回 298 位凡域女主（20 精选）、5 定位、4 域 16 城、3 心性与「天机一签」；建档返回开场白 + 3 条 `suggestedReplies`（交互范本见 [debug/index.ts](./apps/server/src/api/debug/index.ts)） |
| **2. 存档与状态读取** | `GET /api/health`、`GET /api/saves`、`GET /api/saves/:id`、`GET /api/saves/:id/state`、`GET /api/saves/:id/tree` | 完整返回双层时钟、玩家境界/定位/心境、当前城池与在场 NPC、关系阶段、盲盒机缘弧与对话分支树 |
| **3. 叙事主舞台与分支操作** | `POST /api/saves/:id/turns`、`GET /api/turns/:turnId/stream`（SSE，支持 `Last-Event-ID` 断线续传）、`POST /api/turns/:turnId/abort`、`POST /api/turns/:id/retry`、`POST /api/nodes/:nodeId/{swipe,select,continue,edit,hide}`、`POST /api/saves/:id/branches/switch`、`POST /api/saves/:id/checkpoints` | 完整支持流式出字、中止、失败重试、换稿、续写、编辑、隐藏、分支切换与存档节点书签 |
| **4. 传音玉简与全局实时流** | `GET /api/events`（SSE：`jade` 传音玉简、`job_progress` 后台/季度进度、`lore_revision` 世界库修订、`state_updated` 异步落账通知） | 驱动后台核心 NPC 主动发来传音玉简、场景/状态实时刷新与季度推演进度条 |
| **5. 渡过本季与沙盒调试** | `POST /api/saves/:id/season/advance`、`POST /api/saves/:id/sandbox/dial` | 正式档硬锁每日 1 季（凌晨 04:00 刷新）；沙盒档可自由拨动季节检验长局推演 |
| **6. 词条库、舆图与 Inspector** | `POST /api/lore/search`、`GET /api/lore/:id`、`GET /api/inspector/:turnId` | 支撑五域舆图点选城池、词条百科检索（自动隐藏里层密档）与单回合召回/预算透视 |
| **7. 多通道与 21 角色独立设置** | `GET/PUT /api/settings/channels`、`POST /api/channels/:id/probe`、`GET/PATCH/PUT /api/settings/role-routing`、`PATCH /api/settings/role-routing/:target`、`POST /api/settings/role-routing/{validate,reset}`、`GET /api/settings/roles`、`PUT /api/settings/{defaults,context,concurrency}`、`PUT /api/settings/families/:family`、`PUT /api/settings/roles/:role`、`GET/PUT /api/profiles/:id/binding` | 支持 OpenAI 兼容 / Anthropic / Gemini 原生多通道、探活与 21 角色/4 家族/`embedding`/`reranker` 独立选配，所有 `GET` 严格脱敏不回传 `apiKey` |

- 前端技术栈为 React + TypeScript + Vite + Tailwind CSS。开发端口 5173，构建预览端口 4173，两者都仅代理本机 `/api`。没有把静态托管加进后端。
- 原有 V2.6.1 代码、测试、未跟踪素材和此前文档改动保留在本地。接手时 `main` 领先远端 5 笔，本次未作 Git 提交或推送。

---

## 开放风险与待攻克项

1. **后端公开接口尚缺**。没有分档历史玉简、在线心跳、已读回执、专用回信、完整史官卷宗及书签列表的网页入口。实时传音不带存档号。前端不读取私库，不把本地副本写成引擎历史。现有角色草稿不含单独授予初始法宝的字段。后端如需调整由项目指定的 Carbon High 负责。
2. **真实主笔大模型多轮实玩手感尚未签字（`driver-accepted` 待签）**：待接入真实模型在正式前端或 `/debug` 跑通 10–30 回合连续对话、天道裁判拦截、传音玉简与季度推演闭环并由驾驶员亲口确认。
3. **Git 远端推送受本机代理根证书阻塞**：本地 `main` 领先 `origin/main` 的封箱提交待代理证书恢复或直连后补推 GitHub 私有库。
4. **可选远期增强项**：① ~40 个跨域大簇（`B23` 大势 + 域级 `B24` + 跨城商道枢纽）的宏观串联精修；② `B20` `pack-meta.json` 里程碑标记口径核准。

---

## 下一道门

保留 BP-03 为当前阶段。下一步在本地页面试玩初见与独行、核对真实模型通道下的 10 至 30 回合体验。正式在线机制与史官卷宗交由后端接续。仍需驾驶员亲自确认画面、音乐与手感，未授权发布。

---

## 一句续接

> 从 BP-03 试玩版继续，运行 `pnpm dev` 打开独立前端，复核真实模型多轮体验和正式服务在线投信，按试玩意见调整。不要覆盖本地存档，不代签验收。
