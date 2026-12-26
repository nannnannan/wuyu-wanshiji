# 更新日志（CHANGELOG）

本项目版本号遵循语义化版本规范（SemVer）。

---

## [0.5.7] - 2026-12-26（V5.7 遗毒清零、`1,094` 条精修、`84,825` 边七大 100% 闭环、六面板直跳收官与 `vector-bridge` 4.68× Wasm SIMD 加速 · PR #16）

### Wave-16/17 `1,094` 条清扫与 `84,825` 边七大 100% 语义闭环
- 合入 Wave-16（`513` 条）与 Wave-17（`581` 条）共 `1,094` 条词条（清零全库 `微服/体恤/暖心/摇篮/贴心/照心镜` 及 `B01–B06/B08–B10/B20/B22–B24` 福利式 `免费`，并精确修复 `event.xihuang.m2_adv_154` 与 `rumor.xihuang.m4_b24_15_11`）及 `REL-NEXUS-25..30`（`2,505` 条非容器边，总关系达 **`84,825`** 条）。
- 新增达成七大 100% 语义闭环：`B11→B22`、`B24→NPC`、`B24→Place`、`B18→Place`、`B17→Raw`、`B15→SectOrNpc`、`B19→Holder` 全部 **`0` 缺口**；全套八大门禁（含 `13,917,203` 对 4,096 维 `G8.2`）连续八连冠字面 **`0 Error / 0 Warning`**。

### `PromptLens` 六面板双向直跳收官与 `vector-bridge.ts` `4.68×` Wasm SIMD 提速
- `apps/web/src/lens/{PromptLens.tsx,lens.css,lens.test.tsx}` 与 `stage/Stage.tsx` 为 `StoryTracePanel` 新增「前往图鉴主线」直跳按钮，完成全六大 UI 面板向图鉴因果主线的 100% 跳转覆盖；`scripts/world_health_check.mjs` 与 `scripts/export_v5_chronicle.mjs` 纳入七大闭环实时指标（`529 KB`）。
- `apps/server/src/domain/lore/read/vector-bridge.ts` 实现类别连续排布 ＋ `576 KiB` L2 面板 ＋ **`3x3` 零溢出内联 Wasm SIMD `f32x4` 微内核**（`tests/v24-vector-bridge.test.ts` 新增 `Case 7` 逐位等价验证），全库 `21,514 × 4,096` `buildVectorBridges` 耗时自 `~485s` 降至 **`103.6s`（`4.68×` 实测提速）**，`pnpm world:build` 同步提速至 **`3m 44.8s`**；前后端编译与全套测试全绿。

---

## [0.5.6] - 2026-12-26（V5.6 全库 `>= 300` 字底线、`1,600/1,600` 城坊驻活人、`540/540` 秘境系活人与主舞台因果引信 · PR #15）

### Wave-15 全库 `>= 300` 字底线（`353` 条）与 `82,320` 边全城坊/全秘境驻活人
- 合入 Wave-15 `353` 条精写词条（跨 19 批扩实全库最后 `351` 条 `<300` 字短条 ＋ 清零 `2` 条严格软化残留）并清理 `arcs.json` 与 `crisis-pools/{periodic,irregular}.json` 6 处 V4 残留；合入 `REL-NEXUS-23/24`（`974` 条非容器边，总关系达 **`82,320`** 条）。
- 达成全库 **`shortUnder300Count = 0`**、**`1,600/1,600` `B07` 城坊 100% 驻活人（`b07NoNpcCount = 0`）**、**`540/540` `B08` 秘境 100% 系活人（`b08NoNpcCount = 0`）**；增量 4,096 维嵌入（`embeddedViaApi=353`，`21,514/21,514`，`31,537` 条星簇桥梁）与八大门禁（含 `13,917,203` 对 `G8.2`）连续七连冠字面 **`0 Error / 0 Warning`**。

### 主舞台 `StageArcTrigger` 活档主线引信与 `lore:health` / 编年史三 KPI 升级
- `apps/web/src/stage/{Stage.tsx,stage.css,v3-1-stage.test.tsx}` 新增侧栏活档「因果主线」态势引信并直跳图鉴；`scripts/world_health_check.mjs` 与 `scripts/export_v5_chronicle.mjs` 新增 `shortUnder300Count`、`b07NoNpcCount`、`b08NoNpcCount` 三项实时指标（`528 KB`）；全套前后端编译与测试全绿（`@wuyu/web` `150/150`）。

---

## [0.5.5] - 2026-12-26（V5.5 活人角色大清洗、`1,600/1,600` 城坊接奇遇、`1,144/1,144` 宗门驻活人与舆图/天机录主线联动 · PR #14）

### Wave-14 `262` 名活态角色重铸与 `81,346` 边双 100% 闭环
- 合入 `262` 名 `B20/B21` 人物精修（`119` 名 `B20` 六组件核心人物 ＋ `143` 名 `B21` 五模块原型人物），冷解析全绿（`cold n=664 p95=0.120ms < 0.200ms`）；合入 `REL-NEXUS-21/22`（`423` 条 G2 边，总关系达 **`81,346`** 条），达成 **`1,600/1,600` `B07` 城坊 100% 接奇遇（`b07NoB22Count=0`）** 与 **`1,144/1,144` `B11` 宗门 100% 驻活人（`b11NoNpcCount=0`）**。
- 增量 4,096 维嵌入（`embeddedViaApi=262`，`21,514/21,514`，`31,541` 条星簇桥梁）与八大门禁（含 `13,917,203` 对 `G8.2`）连续六连冠字面 **`0 Error / 0 Warning`**。

### 舆图地标反查主线、主舞台天机录「因果主线」分栏与双 KPI 升级
- `apps/web/src/atlas/{catalog.ts,Atlas.tsx,atlas.css}` 新增 `entryStoryArcs` 与地标/人物详情「关联因果主线」区块直跳图鉴；`apps/web/src/stage/{Scrolls.tsx,Stage.tsx,scrolls.css}` 与 `almanac/gateway.ts` 为「天机录」新增「因果主线」第三分页；`scripts/world_health_check.mjs` 与 `scripts/export_v5_chronicle.mjs` 新增 `b07NoB22Count` 与 `b11NoNpcCount` 双 KPI 追踪（`528 KB`）；全套前后端编译与测试全绿（`@wuyu/web` `149/149`）。

---

## [0.5.4] - 2026-12-26（V5.4 史诗级全库 `24/24` 批次 100% `deg >= 3`、`80,923` 边、`580/580` 去甜腻与全生命周期活世界闭环 · PR #13）

### Wave-12/13 全库去甜腻（`580` 条）与 `24/24` 批次 `100% deg >= 3`（`80,923` 边）
- 合入 `580` 条去甜腻/去免费/去安全公园重铸词条（`385` 核心批 ＋ `195` 扩展批 ＋ `24` 组改名 `130` 处横扫 ＋ `B18` `0.8802` 碰撞解耦）与 `REL-NEXUS-17..20`（`1,275` 条 G2 边，总关系达 **`80,923`** 条）。
- 达成全库 **`24/24` 批次 `21,252/21,252` 词条 100% `deg >= 3`（`degLe2TotalCount = 0`，`averageDegree = 7.5727`，`maxNodeDegree = 77`）**；增量 4,096 维嵌入（`21,514/21,514`，`31,557` 条星簇桥梁）与八大门禁（含 `13,917,203` 对 `G8.2`）连续五连冠字面 **`0 Error / 0 Warning`**。

### 年鉴危机↔主线直跳、全满贯年鉴导出与 `v5-living-world-e2e`
- `apps/web/src/almanac/{Crisis.tsx,crisis.ts,workbench.css}` 与 `stage/Almanac.tsx` 打通 72 场危机归属主干弧印章与直跳图鉴；`scripts/export_v5_chronicle.mjs` 新增 `24/24 deg>=3` 与 `>=260` 底线计分卡；新增生产实库四阶段闭环 E2E `tests/v5-living-world-e2e.test.ts`；全套前后端编译与测试全绿（`@wuyu/web` `148/148`）。

---

## [0.5.3] - 2026-12-25（V5.3 全库 `>= 260` 字底线、`79,648` 边与 `19/24` 批 `deg >= 3`、开局首幕暗流铺垫与典籍双向跳链 · PR #12）

### Wave-11 全库 `>= 260` 字底线、软化清零与 `79,648` 边厚图谱
- 合入 Wave-11 `171` 条词条（扩写全库最后 `70` 条 `<260` 字短条、清零 `101/101` 常规批次软化表达与 `8` 项 `keys`）及 `REL-NEXUS-15/16`（`495` 条 G2 边，总关系达 **`79,648`** 条）。
- 达成全库 **`shortUnder260Count = 0`**（`minCoreAliveChars = 261`）与 **`19/24` 批次 100% `deg >= 3`**；增量 4,096 维嵌入（`embeddedViaApi=171`，`21,514/21,514`，`31,745` 条星簇桥梁）与八大门禁（含 `13,917,203` 对 `G8.2`）连续四连冠保持字面 **`0 Error / 0 Warning`**。

### 开局首幕本域暗流铺垫、典籍词条↔主线双向跳链与 `lore:health` 全厚化追踪
- `apps/server/src/domain/opening/index.ts` 与 `engine/index.ts` 新增 `buildOpeningStoryArcPromptSlice`，为第 0 回合开局注入出身地域第 1 幕纯公开引子/风闻（零后幕剧透、零密层、零 `——`）并新增 `tests/v5-opening-story-arc.test.ts`；`apps/web/src/codex/{story-arcs.ts,Codex.tsx,codex.css}` 新增词条详情「关联因果主线」直跳印章；`scripts/world_health_check.mjs` 补齐 `shortUnder260Count` 与 `degLe2TotalCount` 追踪；全套前后端编译与测试全绿。

---

## [0.5.2] - 2026-12-25（V5.2 全库零短条、零微服保姆、`400/400` 劫潮锚定核心人物、七大基础批 `deg >= 3` 与图鉴/年鉴交互升级 · PR #11）

### 全库零短条、零微服保姆旧称与 `79,153` 边厚图谱
- 合入 Wave-10 `170` 条词条（扩写全库最后 `96` 条 `<230` 字短条、清扫全部残留巡天微服使/照心镜共情/地府慈悲法度，并完成 `18` 组改名 `93` 处横扫）与 `REL-NEXUS-13/14`（`374` 条 G2 边，总关系达 **`79,153`** 条）。
- 达成全库 **`shortUnder230Count = 0`**（`minCoreAliveChars = 231`）、**`b08NoB22Count = 0`（`540/540`）**、**`b23NoB20Count = 0`（`400/400`）**、**`lowDegCoreCount = 0`**；增量 4,096 维嵌入（`embeddedViaApi=203`，`21,514/21,514`，`31,805` 条星簇桥梁）与全部八大门禁（含 `13,917,203` 对 `G8.2`）连续保持字面 **`0 Error / 0 Warning`**。

### 图鉴进度总览与人物/宗门反查、交互式年鉴导出与 `lore:health` 全指标
- `apps/web/src/codex/{story-arcs.ts,StoryArcs.tsx,StoryArcPanorama.tsx,codex.css}` 新增「全档因果进度总览条」、一键「聚焦最热」与按关联核心人物/宗门/秘境/危机名反查主干弧；`scripts/export_v5_chronicle.mjs` 新增零依赖实时搜索框、七域/危机筛选栏与健康计分卡（`527 KB`）；`scripts/world_health_check.mjs` 补齐 `b23NoB20Count` 与 `lowDegCoreCount` 指标；全套前后端编译与测试全绿。

---

## [0.5.1] - 2026-12-25（V5.1 活世界深度升级：跨年推演贯通 30 线、入世帖与年鉴联动、`pnpm lore:health` 总检 CLI、`B09/B10` 全量脱柔、`540/540` 秘境 100% 挂钩奇遇 · PR #10）

### 活世界引擎、玩家端因果联动、总检 CLI 与冷解析提速
- 跨年后台推演（`apps/server/src/engine/world/{season-data,season-plan,tiandao,region,faction,chronicle}.ts`、`engine/index.ts`、`world-prompts.ts`）接入只读 `storyArcs` 端口，使年度天道、域内/宗门推演、核心人物热表与史官编年卷宗沿 30 条公开主干弧连续演进（零密层、零 `——`、零迁移、82 键 `API_CONTRACTS` 不变），新增实库回归 `tests/v5-annual-story-arcs.test.ts`。
- 入世帖（`apps/web/src/opening/{choices,Creation}.*`）新增「选域因果风向」预览卡，年鉴日录（`apps/web/src/almanac/{gateway,Journal}.*`、`stage/{Almanac,Stage}.tsx`）新增「活档因果主线进程」与直跳星图详情。
- 新增统一八大门禁总检 CLI `scripts/world_health_check.mjs`（`pnpm lore:health [--quick|--full] [--json]`）与 `tests/v5-world-health.test.ts`；优化 `apps/server/src/domain/lore/read/persona-slicer.ts` 冷解析热路径，`[V2-S2 parser] cold n=664` 压降至 **`p95=0.120ms < 0.200ms`**。

### Wave-9 `B09/B10` 全量冷峻重铸、`540/540` 秘境满贯与八大门禁持续 `0/0`
- 合入 `278` 条 Wave-9 精修词条（`B09`×120、`B10`×152、`B03/B20`×6 重合摘要清洗 ＋ 10 组改名 `34` 处横扫）与 `REL-NEXUS-11/12`（`285` 条 G2 边，总关系达 **`78,779`** 条），实现 **`540/540` `B08` 秘境 100% 挂钩可游玩 `B22` 奇遇（`b08NoB22: 83 → 0`）**。
- 增量 4,096 维嵌入（`embeddedViaApi=277`、`21,514/21,514`、`31,875` 条星簇桥梁）与八大门禁全测再度保持字面 **`0 Error / 0 Warning`**（含 `13,917,203` 对 4,096 维 `G8.2` `0/0`）；`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web`（`7.28s`）/ `chronicle:export`（`475 KB`）/ `@wuyu/web` `21/21`（`147/147` 用例）/ 服务端核心套件全绿。

---

## [0.5.0-m5] - 2026-12-25（V5.0 Milestone 5：全库八大门禁含 1,391.7 万对 `G8.2` 达成字面 `0/0` 绝对大满贯、V5 因果年鉴导出器与摘录复制 · PR #9）

### 全库八大门禁绝对零错零警大满贯
- 彻底解耦全库最后 `42` 对 `B24` 同域 `G8.2` 高余弦传闻（`40` 条 Wave-8 重铸 ＋ `3` 组近重名标题更名与全库横扫）。
- 全量 4,096 维嵌入（`21,514/21,514`，`31,888` 条星簇桥梁）与八大门禁实测：**`validate_canon` / `G1–G6` / `G7`（`78,494` 关系、`0` 孤岛、`0` `deg<=1`、`seedCoverage=1`、`branchCoverage=1`）/ `G8.1` / `G8.2`（`13,917,203` 对 4,096 维余弦对比 `0` err / `0` warn！）/ `G8.3` / `C1–C6` / `check_v4_quality --all --strict --fail-on-warn` 全部达成字面 `0` error / `0` warning**。

### V5.0 因果年鉴静态 HTML 导出器与图鉴快筛/摘录复制
- 新增零依赖 `scripts/export_v5_chronicle.mjs`（`pnpm chronicle:export`）与 `tests/v5-chronicle-export.test.ts`，导出全公开层自包含《五域万世纪》V5.0 因果年鉴 HTML（含 30 线六域星图、72 场危机与 12 卷正典概览，零密层、零 `——`）。
- 为 `apps/web/src/codex/StoryArcs.tsx` 新增「全部 / 当前入局 / 含定期危机 / 含不定期危机」快捷态势胶囊与「复制因果摘录（Markdown）」按钮（`formatStoryArcChronicleMarkdown`）；`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web`（`7.32s`）/ `@wuyu/web` `21/21`（`145/145` 用例）/ 后端核心回归（`v5-chronicle-export`、`v5-story-arc-e2e` 7/7、`c4` `p95=22.169ms`、`v2-s4` `p95=6.868ms`、`v2-s2` `cold p95=0.168ms`）全绿。

---

## [0.5.0-m4] - 2026-12-25（V5.0 Milestone 4：`G8.2` 遗留高余弦清零与告警腰斩、30 线全局星图 `StoryArcPanorama` 与全六域四幕矩阵 · PR #8）

### Wave-7 语义近邻解耦与现代热词清零（`180` 条词条）
- 深度重构 `G8.2` 全库 `50` 对高余弦近邻（`B15`×2、`B22`×5、`B07`×8、`B24`×35）并清除最后 `131` 条现代/元叙事出戏词（`人设/圣母/加班/吐槽/真香/离谱/绷不住/安利/海王`）。
- 4,096 维增量嵌入（`21,514/21,514`，`31,894` 星簇桥梁）与完整 `G8`（`13,917,203` 对）实测：**`m1LegacyDowngraded: 7 → 0`**、**`globalMaxCosine: 0.8996 → 0.8800`**、**`b22SameSlotMaxCosine: 0.8519 → 0.8049`**、`G8.2` 总告警自 `87` 锐减至 **`42`**（`0` err）；`validate_canon` / `G1–G6` / `G7` / `G8.1` / `G8.3` / `C1–C6` / `check_v4_quality` 全部维持字面 **`0` err / `0` warn**。

### 五域 30 线全局因果星图与全六域实库四幕矩阵
- 新增 `apps/web/src/codex/StoryArcPanorama.tsx` 并接入 `StoryArcs.tsx`（「清单详情」↔「五域星图总览」），以零依赖内联 SVG 呈现六域 30 条主干弧、全部跨线贝塞尔连线与活档脉冲幕次徽章，点击星点直达主线详情与局部星图。
- 扩展 `tests/v5-story-arc-e2e.test.ts` 至全六域 `7/7` 生产语料四幕推进与并发双线无串味回归矩阵；`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web`（`8.20s`）/ `@wuyu/web` `21/21`（`145/145` 用例）全绿；`[V2-S4]` `p95=5.005ms`、`[C4 window]` `p95=27.368ms`、`[V2-S2]` `cold p95=0.178ms`。

---

## [0.5.0-m3] - 2026-12-25（V5.0 Milestone 3：`G8.1` 字面 0/0、`G7.3` 双 100%、实库四幕 E2E 与防假跃迁修复、山河舆图↔因果主线联动 · PR #7）

### 全库共情/劝善/热词终极清扫、`G8.1` 零警与 `G7.3` 双满贯
- 合入 Wave-6 `286` 条词条（重铸 `B10` 照心镜共情度化/劝善、`B09` 天庭微服劝善、`B20` 崔忘川及全库二次元/安全公园残留，精炼全库 `31` 条 `G8.1 feature_over_400` 核心人物特征文本至 `<= 397` 字）及 `REL-NEXUS-10.json`（`85` 条 G2 合规因果边，总关系达 **`78,494`** 条）。
- 全门禁实测：`validate_canon` / `G1–G6` / **`G8.1`** / **`G8.3`** / **`C1–C6`** / **`check_v4_quality --all --strict --fail-on-warn`** 全部达成字面 **`0` error / `0` warning**；**`G7.3` `seedCoverage=1.0000`（`1,600/1,600`）与 `branchCoverage=1.0000`（`1,890/1,890`）双满贯**；增量 4,096 维嵌入 `21,514/21,514`（`31,919` 条星簇桥梁）与完整 `G8.2`（`13,917,203` 对）`0` err `PASS`。

### 实库四幕 E2E 闭环、防假跃迁加固、舆图联动与 `C4` 23.8ms 提速
- 新增 `tests/v5-story-arc-e2e.test.ts` 验证真实 `arcs.json` 与生产词条四幕单调推进、分支回退与零密层泄漏；发现并修复 `active_arc` 伏笔词条经 `turn_activations` 回流引发下一轮假跃迁的问题（`actSignalIds` 分支隔离 + `preview` `realm_visibility` 门限过滤）。
- 打通 `Atlas.tsx` → `Stage.tsx` → `Codex.tsx` → `StoryArcs.tsx` 地域因果主线卡片与直跳 SVG 因果星图联动（`@wuyu/web` `21/21` 文件 / `145/145` 用例全绿）。
- 1M 字符窗口总装新增大串引用缓存与 `256KB` 流式规范哈希：`[C4 window]` 压降至 **`p50=22.384ms / p95=23.801ms < 50ms`**，`[V2-S4 indexed snapshot]` **`p50=4.239ms / p95=6.450ms < 8ms`**，`[V2-S2 parser]` **`cold p95=0.192ms`**；`typecheck` / `@wuyu/web typecheck` / `lint:deps` / `build:web` 全通。

---

## [0.5.0-m2] - 2026-12-25（V5.0 Milestone 2：全门禁字面零错零警、全库 `deg >= 2` 因果图谱、H1–H6 减负、PromptLens `storyTrace` 与因果星图 · PR #6）

### 全库深扫重铸与全门禁字面 0 Error / 0 Warning
- 累计合入 `2,133` 条精修词条（Wave-2/3 `1,046` 条、Wave-4 `CANONFIX/GEOV/CRAFTV` `922` 条、Wave-4.9 零警收官 `165` 条）、`1,419` 项关系补丁（`357` 条注记修复 ＋ `1,046` 条 G2 合规因果枢纽边）、`122` 条 `canon_facts` 补丁及 `26` 组改名全库横扫；同步修订 `世界观正典/01_`、`03_` 并重建 `canon_index.json`，对齐 `content/crisis-pools/` 三处 P1 设定。
- 全库 `24` 批 `21,252` 条词条达成字面 **`0` 孤岛且 `0` 个 `deg <= 1` 单叶节点**（总关系 `78,409` 条）；彻底废除残余 `收孤寮`/`孤星避风客栈`/`大雪融路义举`/`正魔合演`/`正魔并炉`/`B08` 秘境温泉安全公园与出戏热词。
- 全门禁实测：`validate_canon.mjs` **`0` err / `0` warn**；`G1–G6` **`0` err / `0` warn**；`G7` **`PASS`**；`C1–C6`（`check_story_continuity.mjs --strict`）**`ok: true`（`0` err / `0` warn）**；`check_v4_quality.mjs --all --strict --fail-on-warn` **`scanned=21338, 0 err / 0 warn -> PASS`**；增量 `4,096` 维 `Qwen/Qwen3-Embedding-8B` 完成 **`21,514/21,514`（`remainingPending: 0`，`31,925` 条星簇向量桥梁）**；完整 `G8`（`13,917,203` 对 4,096 维余弦对比）**`0` err `PASS`**。

### 引擎性能跃迁、PromptLens `storyTrace` 与 `StoryArcGraph`
- 落地 H1–H6 上下文与记忆热路径减负（未改测试阈值、维持 V9 零迁移与 82 键 `API_CONTRACTS`）：3,000 回合记忆快照压降至 **`p50=4.547ms / p95=6.812ms < 8ms`**（单跑 `p95=4.925ms`），1M 字符总装单跑 **`p50=26.974ms / p95=43.140ms < 50ms`**。
- 新增 PromptLens `storyTrace`（`packages/shared/src/prompt-lens.ts`、`apps/server/src/engine/prompt-lens.ts`、`apps/web/src/lens/PromptLens.tsx`），覆及 `recorded`/`frozen`/`preview` 三态并严格守恒遮蔽边界；新增零依赖内联 SVG 区域因果星图 `apps/web/src/codex/StoryArcGraph.tsx`。
- 构建与单测：`typecheck` / `@wuyu/web typecheck` / `lint:deps`（`351` 模块 / `1,755` 依赖 / `0` 违规） / `build:web`（`1,959` 模块）全通；`@wuyu/web` `21/21` 文件（`144/144` 用例）全绿；root `tests/*.test.ts` 全部 `81` 套件单工覆盖通过（Wave 1 `c4-front-pipeline:621` 因 GC 抖动 `50.032ms`，紧接单工复测 `43.140ms` 全绿）。

---

## [0.5.0-m1] - 2026-12-25（V5.0 故事连贯性、30 条四幕故事主干弧与因果引擎重构 · PR #5）

### 故事主干弧体系与运行期因果引擎
- 新建 [content/story-arcs/arcs.json](./content/story-arcs/arcs.json)：编纂 **30 条四幕区域/跨疆故事主干弧**（六域各 5 条 + 五域跨疆 5 条），100% 绑定全部 `72/72` 定期与不定期危机池，并补织 `369` 条主干弧相邻幕次 CSR 脊梁边（`30/30` 弧全贯通）。
- 新增共享契约 `packages/shared/src/story-arcs.ts` 与运行期主线解析引擎 `apps/server/src/domain/story-arcs/index.ts`；在 `front.ts` 将活跃危机反派/势力及命中主干弧的当前/下幕锚点汇入 `activate(..., { activeArcSourceRefs })`，并在 Z4 导演简报注入纯公开层 `【当前因果主线与势局脉络】`（含密层剥离与紧窗退让，维持 V9 零迁移与 82 键 `API_CONTRACTS` 不变）。
- 新增只读 `GET /api/story-arcs`（支持 `?region=&scope=&saveId=` 返回活档当前入局主线态），并在前端「五域图鉴」（`apps/web/src/codex/StoryArcs.tsx`）新增新中式「因果主线」标签页与「当前入局 · 第X幕」置顶高亮。
- 修复 `apps/server/src/domain/opening/index.ts` 中 `npc.nanman.yan_honglian` 与 `npc.nanman.bai_zhixian` 两处地点 ID 错配并补强高危魔修过滤；新增 `tests/v5-story-continuity.test.ts` 与 `apps/web/src/codex/story-arcs.test.tsx`。

### 全库连贯性门禁（C1–C6）与 21,514 词条 / 77,363 关系闭环
- 新增永久质检脚本 [scripts/check_story_continuity.mjs](./scripts/check_story_continuity.mjs)（`pnpm lore:continuity`），全面合入 `594` 条连续性精修词条、`2,653` 项关系操作（清空 `C2` 全部 `1,162` 处非法正魔温情动词/冲突边/空注记/空壳模板，新增 `1,578` 条六域 `B24→B22→B22→B23` 因果链 + `369` 条主干弧边 + `15` 条战力穿帮边）、`27` 条 `canon_facts` 补丁及 `33` 条 V1 教条旧标题全库引用清扫；同步记录 `B11`/`B16` 阵营勘误精确配额（`packages/shared/src/lore-packs.ts` 与 `g5-registry.ts`）。
- 全门禁与 4,096 维增量嵌入实测：`C1–C6` 由 `1,442` 错误清零至 **`0 error（ok=true）`**（`B22` 铺垫率与后续链双达 `100.0%`，`B22→B23` 升级链增至 `265`）；`G1–G6` `ok: true`；`G7`（`77,363` 关系）`PASS`；`check_v4_quality` `0` err；`world:embed` 增量完成 `21,514/21,514`（`32,044` 条星簇桥梁）且完整 `G8`（`13,917,203` 对 4,096 维余弦对比）`0` err `PASS`；`typecheck` / `lint:deps` / `build:web` / `@wuyu/web` 单测全通；root Vitest `81/83` 套件通过（2 项云端 4-vCPU 并发负载下微基准留待 PR #6 专项减负优化，未放宽阈值）。

---

## [0.4.0-w4] - 2026-12-25（Wave-4 全库魔道清零、残余清理与 4,096 维向量 G8.2 闭环）

### 全库词条、关系图谱与档案事实 V4 终极对齐
- 完成全部 `B20`（`173/173`）与 `B21`（`540/540`）魔道核心/原型角色 V4 重写合入（本波累计合入 `617` 条改写词条与 `994` 条关系/档案事实/章节标题补丁），彻底清空全库残留的“嘴硬心软/刀子嘴豆腐心/护短/正魔互敬同席/反差侠气/日常热汤甜点”。
- 针对全库首次 4,096 维 G8.2 撞车扫描检出的唯一越界对（`rumor.beihai.m2_rum_182` 与 `m2_rum_206` 余弦 `0.8893`），重构 `rumor.beihai.m2_rum_206` 为熏书矿脂与封箱封缄盘剥传闻，彻底消除高余弦冲突（`rumorMaxCosine: 0.88`）。
- 全库质检：`scripts/check_v4_quality.mjs --all --strict`（`21,338` 条）实现 **`0` error、`0` `Q1–Q5` 警告**（仅 `121` 条 `B21` 非阻断 `long_core` 长度提示）。

### 4,096 维全库嵌入、星簇重筑与全门禁复验
- 通过 SiliconFlow `Qwen/Qwen3-Embedding-8B`（`4096` 维 `--no-send-dim`）完成全库 **`21,514 / 21,514`（`remainingPending: 0`）** 真实向量化，并重筑 **`32,135` 条**跨类星簇语义桥梁。
- 全门禁实测：`validate_canon.mjs` `ok: true`；`lore:merge --check` `24/24` PASS；`lore:index --check` `ok: true`（`21,514` 条 / `262` 槽位）；`lore:validate --all --milestone M4`（G1–G6）`ok: true`；`G7`（`75,432` 条关系）`0` 违规；**完整 `validate_vector_rerank_g8.mjs --all --milestone M4 --strict`** **`ok: true`（`13,917,203` 对 4,096 维余弦比对 `0` error，`b20FemaleMaxCosine=0.7834`）**；`typecheck` / `lint:deps` / `build:web` 全通；Vitest `99/100` 套件（`1,149` 通过、`9` 跳过，`tests/v2-s4-long-memory-v5.test.ts:629` 云端 4 vCPU `p95=9.319ms` 高于 `<8ms` 阈值）。

---

## [0.4.0-m1] - 2026-12-24（V4.0 世界观底层重构与核心引擎对齐 · Milestone 1）

### 核心世界观与创作规范重构（V4.0 契约）
- 重修 [总设计案.md](./总设计案.md)、[AGENTS.md](./AGENTS.md)、[内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md) 及全部 `13` 册正典（[世界观正典/00_](./世界观正典/00_世界观文本总创作计划书.md)–[12_](./世界观正典/12_附册_五域专有名词、纪元与战力一致性总典.md)，`148,826` 字 / `262` 条目）。
- 根治四大结构性缺陷：彻底剥离“人者情欲也（中性执念）”与“天道大衡（跨纪元因果平衡）”；废除反派“苦衷/嘴硬心软/保税源”式洗白；重建正/魔/中立三大阵营制度与功法对立；取消前六境温和缓退安全网、秘境安全公园与天庭地府保姆兜底。
- 新增 `scripts/check_v4_quality.mjs`（`pnpm run lore:quality`）自动化质检门禁，并修复 `scripts/validate_vector_rerank_g8.mjs` `G8.1` 校验路径。

### 引擎、提示词、开局与 UI 真实代价升级
- 关系阶梯引入 `nemesis` 死敌阶段，`relation.step` 支持 `rupture` 断交暴跌至仇敌；死斗/业果 `life.end` 与 `world_overlay('alive','false')` 双向同步并刷新在场成员。
- `judge` 败北判定允许记录 `betrayal` / `blood_feud` / `cost` 不可撤销印记，开局与预设新增魔道分叉、`realStakes` 档位与 `tests/v4-engine-stakes.test.ts` 回归验证。
- 重写 [z1-core.md](./content/z1-core.md) 与 [pace-table.json](./content/pace-table.json)，与 V4 无保姆天道、真实创伤与魔道规则对齐。

### 词条库 M1 合入与双危机池重构
- 合入 `1,763` 条改写词条（涵盖 `B01`–`B24` 共 `304` 分片）与 `72` 条定期/不定期双危机池（`content/crisis-pools/`），清理 `85` 处 Gate-4 泄漏词与 `1` 处 Gate-6 秘密词重叠，更新 `content/canon-mapping.json` 禁用词典。
- 验证基线：`validate_canon.mjs` PASS；`lore:merge --check` `24/24` PASS；`lore:index --check` PASS（`21,514` 条）；`lore:validate --all --milestone M4`（G1–G6）`ok: true`；`G7` `0` 违规；`G8 --skip-vectors` `ok: true`；`typecheck` / `lint:deps` / `build:web` PASS；`check_v4_quality` 在 `B01–B19`、`B21–B24`、`canon`、`crises`、`z1` 均已 `0` err（余 `B20` M3/M4 `173` err 于 Wave-4 PR #4 清零）；Vitest `99/100` 套件（`1,149` 用例）通过，`tests/v2-s4-long-memory-v5.test.ts:629` 云端 4-vCPU 实测 `p95=10.589ms`（阈值 `<8ms`，未篡改阈值）。

---

## [v0.2.3-dev] - 2026-12-19（V3.3 · 本地未发布）

- 新增「提示词透镜」，按模块展示主笔输入、实际通道用量、下回预览与分工底稿。分支、隐藏、改写和暗线有单独的显示边界。
- 引入四份本机预设的 572 个文字模块，支持逐档切换、改写、调整深度和排序。原件独立留存，酒馆脚本和任意正则不执行。
- 新增 OpenAI Responses 协议与本机脱敏报错日志。保留原三个协议，检索继续使用有相应能力的通道。
- 新增「五域图鉴」，默认看本局见闻，可以查当前境界的公开全书。
- 入世帖扩展 17 个选填人设字段，保留独行、初见和原有设定。人设模板支持导入导出。玩家世界书常驻本档，支持司书选摘、分支经历与玩家校准。
- 保持世界库 V3 与存档 V9。增加独立好友私服示例，未在公网或云端运行。测试结果和边界见 [NEXT](./NEXT.md)。

---

## [v0.2.2-dev] - 2026-12-16（未发布 · V3.2 百万上下文、无默认输出上限、独立司书并发池与执念动态流转）

### Batch 3：百万上下文、输出上限清理与独立 `scribe` 并发池（零迁移，维持 V9）
- **百万 Token 窗口与隐性截断清理**：`ASSUMED_MODEL_WINDOW_TOKENS`、`DEFAULT_BUDGET_CHARS`、`narratorSoftExcerptTokens` 与全部 22 角色默认 `focusTokens` 统一放开至 `1,000,000`；移除人为 `.max(...)` 边界、旧配置 `budgetChars: 15000` 压窗，以及日录/危机/主笔历史 14 轮阶梯/传音 10 封/记忆探针/传闻/年度天道/向量精排/人物摘录等隐性截断（保留 `BP3` 四轮断点、相关性筛选与密辛权限）。
- **无默认输出上限与开场/日志/绑定修复**：全部 22 角色及开场/精炼/探活默认 `maxOutputTokens` 改为 `undefined`（OpenAI 兼容与 Gemini 省略该字段；Anthropic 因协议必填回退为 `64,000`）；修复开场误拒并补齐脱敏 `[opening]`、`[api]` 日志与 `fallbackReason`；设置页新增过期模型覆盖提醒与一键「清除覆盖，跟随默认」。
- **独立 `scribe` 并发池与第 22 角色 `lore_scribe`（司书·填词条）**：`extractor` 与 `lore_scribe` 共用跨存档独立并发池（默认 `maxParallel: 2`，不阻塞聊天与跨年，跨年单槽可让位）；新增 `lore.create` / `lore.delete`、4 条动态词条/司书接口及 `Almanac.tsx` 第 5 页 `DynamicLore.tsx`（API 总数 66 → 70）。

### 执念动态流转小修（零迁移）
- 为 `EntityStateSchema` 新增最多 10 条公开 `obsessionHistory`（不含后台 `op.why`），`DELTA_POLICY['obsession.shift']` 允许 `'system'` 写入；`front.ts` 在有极性或历史时注入玩家当下执念、极性与最近 3 条曾执，并在 `actorText` 为流转过的在场 NPC 补充 `现执念`。
- 更新 `narrator`、`npc_intent`、`tiandao_judge`、`extractor`、`lore_scribe`、`actor.npc` 6 处提示词以体现执念会随经历动态流转（0 破折号）。
- 新增第 71 条 API `PATCH /api/saves/:id/obsession`（走 `ledger-writer.ts` 单写入口），并在「道果心境」执念卡新增「改写执念」内联表单与折叠「流转轨迹」。
- 验证：Batch 3 全仓 `pnpm test --maxWorkers=1`（90 文件 / 1,058 项）与 `pnpm lore:index --check` 全绿；执念小修后 `pnpm typecheck`、`pnpm lint:deps`（313 模块 / 1,595 依赖 / 0 违规）、15 文件 216 项定向回归测试（含新增 `tests/v3-2-obsession-flow.test.ts` 5 项）与正常完整模式 `pnpm build:web`（2,268 模块，8.71s）全绿；其余 76 个测试文件小修后未重跑，真实浏览器、真实付费模型与驾驶员验收待完成。

---

## [v0.2.1-dev] - 2026-12-16（未发布 · V3.1 上下文/总结修复与预设导航、21 角色提示词、记忆中心）

### Batch 1：上下文管理与总结系统 43 项修复（`save-v8.sql`）
- 修复全部 2 项 P0、17 项 P1、18 项指定 P2、4 项指定 P3 与 2 项额外隔离问题：日录与偏好 `revision` 乐观锁（409 冲突保护与草稿对照）、原始 V4 缺列存档兼容与单档隔离、跨年末轮 800ms 提取收束、跨 `04:00` 逐日补卷、改标题后新增经历进待合并区不冻结、编辑/隐藏正文后派生记忆失效、场幕压缩失败退避重试与超窗拆半、停笔残稿隔离、离线总结分桶防时间流水顶掉对话、历史传闻分级限额移出固定前缀、实际主笔最近历史硬保底、设置页 `focusTokens` 与 `narratorExcerptTokens` 透明区分并拒绝零输入窗口、模型精炼结构化证据与事实校验/泄漏扫描、年度天机录绑定结算节点、年度推演本年摘要与远方 NPC 独立记忆、年度天道世界书预算、`frontScenePrefix()` 复用可见性检查、手改日录 XML 数据围栏、非核心前置角色显式默认超时与降级、精炼任务持久化到 `agent_tasks`、生产版脱敏公开回合回执、FTS 分支补查与双字人名、剥离公开关系 `notes` 与心境 `moodNote`、浏览器传音收件箱按 `saveId` 隔离等。

### Batch 2：模块化预设、21 角色提示词与记忆中心（`save-v9.sql`）
- 新增 `packages/shared/src/presets.ts` 与 `apps/server/src/context/presets/`：3 套内置方案、10 条独立叙事保真开关、共享只读提示词预览；默认第三人称、默认开启提前熔断（温和版，不复活防口胡）、默认压缩总结、默认关闭天机切片；`npc_patch` 与精确照面时间差注入 `Z4` 不击穿 `BP3`，`Z5` 替换为极短贴底动态锚点；补充 8K/16K/32K 小窗口保护。
- 路由器支持 `structuredModePreference`（`auto / tools / schema / prompt`）与 `retryMaxAttempts`；换稿接口支持可选 `rebuildContext: true`（重建重 roll）；API 总数扩至 66 条；`content/z1-core.md` 原文件未改动。
- 全面升级 21 个角色提示词（`apps/server/src/context/profiles/{front,memory,world}-prompts.ts`）；升级后台五锚点 `sceneBeat`、五段式日录模板（含服务端可核验玉简传讯与 `【场外，主角尚不知情】` 标注）及最近 3 版日录历史回退。
- 新增前端侧栏「行文预设」9 组导航页（`apps/web/src/presets/`）、正文「重建重 roll」与截断续写提示；将「日录与记忆」升级为 4 页中心（日录总结、记忆工坊、人物与关系含轻量 SVG 星图、后台任务队列与重试）。
- 全仓验证：`pnpm typecheck`、`pnpm lint:deps`（311 模块 / 1,576 依赖 / 0 违规）、`pnpm test --maxWorkers=1`（89 文件 / 1,020 项通过）、`pnpm build:web`（隔离与完整双通过）、`pnpm lore:index --check` 全部退出码 0。真实浏览器截图、真实旧档、真实付费模型与驾驶员验收待完成。

---

## [v0.2.0-dev] - 2026-12-14 ～ 2026-12-15（V3.0 六项世界观与引擎大重构 + A1 全库清仓 + 全新 V3.0 前端）

### 世界观正典与 21,514 条全库清仓/扩容
- **卷首天碑总铭与正典核心重写**：将驾驶员亲笔十行《昆仑问道原天碑铭文》一字不改录入卷一卷首、卷七 `WY-V07-GEO-002`、`总设计案.md` 及 `content/z1-core.md`；重写 42 条核心正典，确立中性「执念」与广义「人间之情」及真正冷酷掠夺的恶魔道生态。
- **方案 A1 全库清仓（2,845 条重写）**：由 `Gemini 4 Hydrogen (XHigh)` 逐微批完成 `B03` 通用执念（100 条）+ `B11` 全量 256 座魔道宗门重写，以及跨全 24 批、402 分片的 235 微批（2,489 条）旧基调/洗白魔道清仓重构。
- **V3.0 反派与双危机池扩容**：新增 24 条负面执念（`B03/S10`）、24 座纯恶魔道势力（`B11/S29`）、24 位纯血六组件旗舰反派（`B20/S25`，13 女/11 男）、40 位魔道常驻原型（`B21/S57`，22 女/18 男），总库升至 **21,514 条 / 75,432 条标准关系边**；双轨危机池扩至 **72 条**（定期 36 条 + 不定期随机 36 条）。
- **全八关与 4,096 维满血重嵌**：G1–G6 全绿（0 错 0 警）、G7 严格模式 0 错 0 警、`data/world_master.db` 重建 + 21,514/21,514 全量 4,096 维向量化（36,269 条跨品类语义桥）、G8 扫描 **13,917,203** 对余弦 0 撞车。

### V3.0 后端引擎（`codex-6.3-astra`, `max`）
- 新增增量存档迁移 `save-v7.sql`（不动 `save-v1..v6.sql`）；宏观时钟改为 **现实 1 天 = 游戏 1 年**（保留 `04:00` 温和跨年锁）；彻底废除强制防口胡、20% 改写锁与破境/时辰/冷却硬拦（删除 `edit-gate.ts`）。
- 新增 **每日总结与上下文管理**（离线整理 + 模型精炼 + 亲笔编辑/置顶/静音/归档/删除 + 实时预算预览）与 **定期/不定期双轨危机引擎**（四阶段生命周期、地域/境界/执念极性权重、冷却与独立随机抽签），落地 12+ 新 HTTP API。

### V3.0 全新独立前端（`codex-6.3-astra`, `persistent`）
- 全权重构 `apps/web/`：原创昆仑山水卷首与十行天碑铭文、20 幅精选立绘与 300 人初见名册、入世帖正/中/负执念极性与反派立场、宣纸日读/玄墨夜读/专注赏画/分支树恢复、独立「日录与上下文记忆工坊」、72 条双轨危机态势与图鉴及舆图联动、二十四节气跨年推演与沙盒拨时。
- 自动化与实测基线：`pnpm typecheck` 0 错、`pnpm lint:deps`（286 模块 / 1,429 依赖）0 违规、`pnpm test --maxWorkers=1` **76 文件 / 903 项测试 100% 通过**、`pnpm build:web` 成功，首屏资源传输量 `-70%`（2.96 MB → 0.89 MB），本机 Chromium 完成 414 组响应式视口检查与 28 张离线预览截图（`apps/web/out/v3/preview.html`）。真实大模型多轮试玩与驾驶员验收待确认。

---

## [未发布] 2026-12-12 · BP-03 本地游戏前端

- 从项目根目录运行 `pnpm dev`，在浏览器打开 [独立前端](http://127.0.0.1:5173/)。
- 加入初见名册、独行与入世帖、存档切换、破冰回复、流式对话、换稿续写、分支书签、明暗阅读和回合详情。
- 加入道果心境、可放大的五域舆图、浏览器传音收件箱、按季整理的亲历和机缘、渡季核对与沙盒拨时。模型设置支持通道、默认模型、四组与 21 个角色独立选配。
- 增加 20 张精选人物画、五域底图、本地立绘插槽、场景匹配和可选的乐音。保留服务器已有的接口及存档格式。
- 目前的浏览器联调用隔离存档和离线模型替身完成。实际模型、正式服务自主投信和驾驶员体验待验。

## [v0.1.3-dev] - 2026-12-09 ～ 2026-12-12（V2.6.1 新手女主初见开场系统与前端开工前文档归整）

### 新增 · V2.6.1 新手零门槛「选女主初见开场」
- 扩展 `CharacterDraftSchema`（`openingHeroineId`）与 `GET /api/opening/options`（`heroines`），从真库 `data/world_master.db` 动态输出全凡域 **298 位**初阶可遇核心女主（东苍 78 / 西荒 78 / 南蛮 73 / 北海 69），置顶 20 位四域精选推荐。
- 严格走 `PersonaSlicer` 第一阶段公开投影，298/298 位通过防泄密（0 密档 / 0 二三阶段 / 0 早亲密 / 0 破折号 / 0 禁词）与纯对话台词校验。
- 选定女主后自动对齐其常驻城池并将她请入第一幕 `scene.npcIds`，产出四段式互动开场白（支持 `curated` 零费用与 `llm` 润色双模式）及 **3 条「破冰快捷回复」**建议；`/debug` 页重做为三步极简卡片开场流并在本机浏览器核验加载通过。
- 验证基线：`pnpm typecheck` 0 错、`pnpm lint:deps`（196 模块 / 1,145 依赖）0 违规、`pnpm test` **62/62 文件 / 782/782 测试全绿**。

---

## [v0.1.2-dev] - 2026-12-07（后端 V2.5 + V2.6：角色独立 API 路由、`save-v6` 动态词条向量化与角色定位开场）

- **V2.5-A 全角色独立 API / 模型路由接口**：新增 `GET/PATCH/PUT /api/settings/role-routing`、`:target`、`/validate`、`/reset`，覆盖 21 角色 / 4 家族 / `embedding` & `reranker`，`GET` 严格脱敏，原子落盘 `data/config.json` 并热重载 `ModelRouter`。
- **V2.5-B `save-v6.sql` 与 `dynamic_lore` 异步 4,096 维向量化**：新增 `dynamic_lore_vectors` 与本地缓存表（不动封印 `save-v1..v5.sql`），玩家自建/演化词条后台非阻塞计算公开文本 4,096 维向量并与母库并轨召回（离线回退 `dynamic_lore_fts`）。
- **V2.6 开场「我」角色定位系统**：新增 5 大入世定位 × 4 凡域（16 处真库精选城池）× 3 正魔心性，提供 `GET /api/opening/options` 与 `POST /api/saves/:id/opening`，第 1 回合起自动注入主笔/裁判/管家/NPC 意图上下文（61/61 文件 / 778/778 测试全绿，提交 `e6ad8e4`）。

---

## [v0.1.0-dev] - 2026-12-07（方案三全库 795 星簇纵切互文大精修封箱）

- 按 `Gemini 4 Carbon High` 红队定稿方案，将除物理冻结的 `B20`（640 核心人物）外全部 **20,500 条**可编辑词条零重叠纵切为 **795 个活世界星簇**，完成全量互文精修与单写者原子回写（496 分片，提交 `54571ec`）。
- 实测连贯性跃升：双向互文率 `1.19% -> 22.52%`（**18.9×**）、反向互文 `2.55% -> 25.99%`（**10.2×**）、`B07 -> B20` 提及 `16.74% -> 83.03%`（**4.96×**）、无邻正文孤岛 `-57.6%`。
- 全库 `21,402/21,402` 原生 4,096 维重嵌与 **35,307 条** V2.4 语义桥重建，G1–G8（13,767,195 对 0 撞车）+ 58/58 文件 762/762 测试 + 6 域真库实测召回（0/964 密档泄密）100% 全绿。

---

## [v0.0.12-dev] - 2026-11-29 ～ 2026-12-06（后端 V2–V2.4 + 批量六道门/G7/G8 + M1–M4 & M0 全量 21,402 条封箱）

- **后端引擎 V2.0–V2.4**：落地 V2-S1~S5（AIMD 弹性并发、`PersonaSlicer` 六组件精切减幅 65%、双层场景流转、`save-v5` 三账分流与承诺/伏笔表、四维主动世界书与空间衰减）、V2.1（22 封闭标准谓词与 G7 门禁）、V2.2（Vector-First + CSR 2–3 跳 PPR + 枢纽泄压）、V2.3（原生 `4096` 维 `Qwen3-Embedding-8B` + `Qwen3-Reranker-8B` 精排）、V2.4（零依赖 Wasm SIMD `f32x4` 跨品类语义桥与 G8 门禁）。
- **内容工程全里程碑满额封箱**：落地 `world-v3` 批量导入与六道门流水线，依次完成 M1（2,100 条活世界星簇重构）→ M2（+4,200 条 → 6,562 条）→ M0（239 位核心女主 + `B20` 640/640 满额 → 8,355 条）→ M3（+5,693 条 → 14,048 条）→ M4（+7,354 条 → **21,402 条**全 24 批满额封箱，提交 `123ea4b`）。

---

## [v0.0.1] - 2026-11-28（`v0.01` 首个里程碑：世界观母库底座 + 多层并发后端引擎）

### 新增 · 十二册结构化世界观母库底座（`世界观正典/`，已获作者审定）
- 历经 24 轮深度共创并由代码/文字物理隔离的纯净上下文团队完稿，清理旧版 V0 临时粗坯：
  - 十卷鸿篇正典（`01_`–`10_`）+ 二册总索引宝典（`11_` 古谚残碑草蛇灰线手册 44 条、`12_` 专有名词与一致性总典）；
  - 总计 **156,813 实字**、**262 条模块化词条**、**262 个可扩写留白槽位（`SLOT:`）**、**1,804 条跨卷交叉引用（`[[ref:...]]`）**；
  - 全部词条严格分离 `【表·公开传闻】` 与 `【里·真史密档】`，拒绝松散故事集，直接服务于后续批量扩写词条。
- 配套交付机器可读词条总索引 `世界观正典/canon_index.json`（278 KB）与零依赖校验/建索引脚本 `世界观正典/validate_canon.mjs`（实跑退出码 `0`，0 错误 0 警告）。

### 新增 · 后端第一阶段底座与进阶补丁（S1–S6 + P1–P4）
- 建立 pnpm 单仓骨架、Node 24 原生 `node:sqlite` 双库（只读世界主库 + 玩家存档库）、5 纲 24 品类共享契约与 6 类触发器。
- 实现万条级本地无向量六路召回、七道过滤闸门、四槽预算分配、五区前缀缓存与透明 Inspector 透视镜。
- 实现三通道原生模型路由（OpenAI 兼容 / Anthropic / Gemini）、手写 SSE 解析、离线录放夹具。
- 实现三权分立唯一写账口（`ledger-writer.ts`）、消息树分支重放与封印触发器、凌晨 `04:00` 双层时间锁、10 项防刷场景、Hono REST/SSE 接口与内置 `/debug` 页。
- 完成 P1–P4 补丁：修仙相对时间标签、紧凑记忆索引行、季度推演同层受控并行与 Inspector 不确定项推导。

### 新增 · 下一代上下文管理 × 多层大规模并发架构（Opus 5.5 r3 · C1–C6）
- **C1 口径底座**：升级为凡人九境 + 仙界四境（13 大境 × 4 小期，真仙·超脱不分小期）、百艺/功法/法宝六阶、灵脉五等、妖灵八阶与 `pace-table.json` v2；对封印历史存档实现读时无损兼容。
- **C2 母库导入与防剧透**：升级 `world-v2` 物理拆出 `lore_secrets` 表、三档里层能力对象（全里 / 域里 / 自身里）与 AST 级导入守卫 `scripts/check-secret-imports.ts`；新增 `canon_refs` 分层引用表、154 项 `leak_terms` 精准抽取、L0–L2 作用域树（`1 L0 + 8 L1 + 56 L2`）及 `pnpm canon:import` / `pnpm world:build` CLI。
- **C3 21 角色与配置 v2 + `save-v4`**：建立 4 家族 21 并发角色注册表；默认按 **1,000,000 Token** 窗口建模并支持模型小窗口自动钳制；新增两层 API 设置接口（全局默认 → 4 组 → 高级展开 21 角色逐个选配，绝不泄露密钥）；逐通道并发上限可配（默认 32/64/16，最高 1024）；落地 `save-v4` 12 张新表与 5 列。
- **C4 前台多路纯净流水线**：单回合同一 tick 并行扇出知识分片探针 ∥ 全里暗线探针（次抛无字数上限）∥ 记忆伏笔探针 ∥ 地点氛围总管 ∥ 在场全员一人一窗意图（不限人数）∥ 天道裁判；默认等齐（30s 安全超时）冻结为 `NarratorBrief v3`；Z1/Z2 稳定块防碎缓存；落地 `assertPurity` 纯净度守卫与克制精准剧透守卫。
- **C5 在线后台并发与信息差盲盒**：落地 `SaveMerger` 单写者合并队列、`SCOPE_POLICY` 作用域写权限、场景锁与离场延迟效果、乐观版本自动变基；租约续跑持久任务调度器；仅在线运行的一人一窗活人 `npc_life`（全档默认不封顶）与地点常态总管；中等强度信息差（道侣/倾心传音破延迟）与永不限时、忽略 3 次休眠的默认盲盒机缘弧。
- **C6 季度全层级并发与分区合议**：动态步骤图（`plan_json` 断点续跑）实现 L0 天道 → L1 八域 → L2 地点/势力 → L3 一人一窗依赖就绪即跑；纯代码资源键 + 并查集冲突簇 + 确定性优先级裁决 → `council.cluster` → `council.region` → `council.world`（只读摘要，人口 ×5 时输入仅增 4.74%）→ 作用域天机录与季末传音 + 分块单事务原子落账。

### 验证基线与已知未验证项
- **已验证（离线自动化）**：`pnpm verify` 退出码 `0`（`tsc` 0 错、`163` 模块 / `858` 依赖 0 违规、`37` 测试文件 / `489` 测试全通过）；`validate_canon.mjs` 0 错 0 警；项目权威清单校验通过。
- **未验证（如实保留）**：尚未连接真实付费大模型 API 实测百万窗口预填充耗时、真实 429 限流、前缀缓存命中率与实聊文风；工作区默认 `data/world_master.db`（若有）保持原状未自动替换；正式前端 `apps/web` 尚未开工；整机产品人工验收（`driver-accepted`）待后续真机体验后由作者确认。
