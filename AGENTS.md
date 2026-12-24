# 《五域万世纪》项目标准协作工作流（项目级常驻规则）

> 本文件由驾驶员于 2026-11-26 确立（2026-12-14 升级 V3.0 年流速/双危机池/去防口胡与模型分工；2026-12-24 升级 V4.0 世界观真相契约：彻底根治执念正向化、反派苦衷/护猎场洗白、正魔一体化去魔化与冲突代价贬值四大缺陷，接入 `scripts/check_v4_quality.mjs` 永久门禁），作为本项目唯一常驻协作规约（严守 A0 精简检查单原则）。

## 〇、项目主干声明（A2 独立应用版 · 防双账本与父目录 `.cardrc.json` 隔离）

- **主干归属**：**A2 独立应用主干**（`orchestrate-project-blueprint` 总设计案/蓝图/`NEXT.md` ＋ `copilot-standard-workflow` 四层副驾驶工程交付 ＋ 独立本地 Node.js/TS/SQLite/React 应用）。
- **唯一事实来源**：[总设计案.md](./总设计案.md)、[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)、[NEXT.md](./NEXT.md)、[.tavernweave/project-orchestration.json](./.tavernweave/project-orchestration.json)。
- **显式禁区**：尽管上一级目录存在 `南南南制卡\.cardrc.json`，本项目内**严禁执行 `tavern-cards-forge.mjs`、`tavern-design`、`tavern-ui` 或创建 `design-spec.md` / `创作规划.yaml` / `tavern-cards-state.json`**，也不使用 SillyTavern 专属卡打包管线；同时严禁混入 `tavern-card-builder` 人物写法。
- **跨套合法只读借鉴清单**：① 人物唯一只读遵循 `~/.gemini/config/plugins/tavern-stages-skills/skills/tavern-cards/references/contents-creation/character/`（纯血六组件 + `npc.md`）；② 非人物世界书走 `worldbook-design-and-writing` ＋ `tavern-cards` 世界观三篇（若当前环境未挂载 `tavernweave-agent-skills`，以 [内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md) 及 `tavern-cards` 的 `rules.md` / `rules-check.md` 为准）；③ 去 AI 味走 `rewrite-natural-prose` ＋ `rules-check.md`，长篇外部资料建库走 `build-work-library`；④ 只读审计按需调用 `code-quality-workflow` 与 `check-agent`。读取技能参考一律以 `~/.gemini/config/plugins/` 为唯一权威路径（不误读 `~/.agents/skills/` 重复副本）。

## 一、角色与四层分工（严禁越权或双账本）

1. **需求理解、意图判断与总控调度（副驾驶 / 主代理）**
   - 负责与驾驶员沟通、厘清需求、统筹调度所有代理与本机 CLI，按需自主判断是否启用 Swarm 或并行协作。
   - 负责跨阶段核验、运行自动化检查与整合交付，严禁代签最终人工验收（`driver-accepted` 永远由驾驶员亲口确认）。
2. **后端架构规划与代码实现（`codex-6.3-astra` 全权主责，`Gemini 4 Carbon High` 备援）**
   - 2026-12-14 驾驶员定规：后端架构规划、数据库迁移、接口契约、脚本工具与后端代码实现，优先通过本机 `codex` CLI（模型 `gpt-6.3-astra`，推理强度 `max`）充分放权负责设计、施工与完整测试验证（含 `typecheck`、`vitest`、`depcruise` 与前端共享契约兼容）；必要时可辅以 `gemini-4-carbon-high`。
   - 仅限本项目目录内施工，禁止越界修改全局系统配置或未经授权擅自执行 `git commit` / `git push` / 对外发布。
3. **文字/内容工程、批量重写与星簇扩产（`Gemini 4 Hydrogen XHigh` 10 并发主责）**
   - 世界观正典全量重构、词条批量重写与新增词条包（含反派核心/原型、恶魔道势力、定期与不定期双危机池）统一按独立纯净上下文小微批次精写（并发上限 ≤ 10），再经确定性脚本合并并跑完 G1–G8 与 `scripts/check_v4_quality.mjs` 全套门禁。
4. **前端工程与跨阶段质检（主代理统筹）**
   - 高定新中式前端界面、动效视听交互与跨阶段 G1–G8 验收，由主代理统筹实现与把关。

## 二、唯一事实来源与红线

- **唯一规划权威（A 主干单账本）**：[总设计案.md](./总设计案.md)、[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)、[NEXT.md](./NEXT.md)、[.tavernweave/project-orchestration.json](./.tavernweave/project-orchestration.json)。不并行维护 `tavern-cards-state.json` 或 `创作规划.yaml`。
- **沟通铁律**：面向驾驶员始终用大白话先说结果与影响，必要术语首次解释；保留失败与未验证边界，绝不把离线检查或测试通过冒充为真机验收或驾驶员验收。
- **创作铁律（V4.0 定规）**：
  1. **执念彻底中性无善恶**：保留十行《昆仑问道原天碑铭文》原文为太古誓辞，明确区分「人者，情欲也」（个体执念涵盖守护、痴艺、傲慢、贪婪、复仇、支配、嗜血与残忍，皆可驱动修仙，严禁把执念或万情改写成“浩瀚人间大爱”或“天地余温”）与「天道持衡/扬善抑恶」（跨纪元的冰冷因果大衡，绝非随叫随到的凡界保姆天警）。
  2. **绝不美化负面动机**：严禁给反派或魔修强行配“苦衷/不得已/本性不坏/内心深处仍藏温柔/嘴硬心软”，亦严禁沿用 V3.0 牵强的“护猎场/保税源”式洗白补丁；反派可出于纯粹野心、贪婪、残忍、傲慢、杀欲或冷酷算计行事。
  3. **彻底废除“正魔一体/正魔圆融”**：正魔在手段、宗门制度、功法代价与利益立场上尖锐对立，不再写“正魔同源互补/互为归途/百年把酒知音”；魔道回归真实凶戾、血试夺脉与掠夺威压，中立宗门（合欢宗/蛊宗）与正道大宗、世家亦各有交易筹码、毒术威慑、虚伪与内斗。
  4. **冲突与代价真实，温情才沉重珍贵**：废除“前六境温和缓退不损根基”、“九大秘境安全公园”、“天庭地府双使全自动兜底与照心镜共情度化”；修行、问心、探境与争锋皆伴随经脉创伤、道基残缺、背叛与不可逆伤亡，正因世道凶险，慢热日常、并肩护道与长情羁绊才真正珍贵。同时严禁降智路人、豪门打脸与本土出卖世界本源，并保持**废除强制防口胡与修炼限制**，尊重玩家游玩与叙事自由。
- **内容写作技能与小微批次硬门禁（永久生效）**：
  1. 任何词条、人物、剧情与文案开工前，必须先读取 [内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md)；严禁跳过技能裸写。
  2. **人物创作唯一指定 `tavern-cards` 人设六组件技能**（核心人物完整落实 `basic-info` / `personality-palette` / `multi-stage` / `tri-faceted` / `rephrase` / `character-catalog`；常驻原型人物落实 `npc.md` 五大模块），**严禁再混入 `tavern-card-builder` 的“人设四块活态职责”**，同时绝不混用 B 主干 `forge`/YAML 流程；非人物世界书沿用 `worldbook-design-and-writing` 与 `tavern-cards` 世界观三篇；全品类统一叠加 `rewrite-natural-prose` 与 `rules-check.md` 去 AI 味底线。
  3. **全品类小微批次拆解铁律（永久生效）**：写任何词条均须拆成小微批次、由独立纯净上下文代理分批精写，再用脚本合入正式分片：核心人物 **≤ 4 人/批**、常驻原型人物 **≤ 7–9 人/批**、事件奇遇与危机 **≤ 8–10 条/批**、一般百科与传闻 **≤ 10–15 条/批**；严禁单代理一口气赶写几十个人设或长词条导致缩水。
  4. 每批完稿须同时通过 G1–G8 机器校验与 `scripts/check_v4_quality.mjs` 扫雷（全文 0 破折号 `——`、0 高频 AI 八股、0 万能外貌词、0 台词括号动作混入、0 V1/V2 洗白与正向化回流、完整六组件与 `npc.md` 五模块）。
- **本机已验证基线环境**：Windows + `Node v24.15.0`（原生 `node:sqlite`）+ `pnpm 11.21.0` + `git 2.55.0` + `codex-cli 0.177.3`（模型 `gpt-6.3-astra`，推理强度 `max`，820k 上下文）；云端开发容器配置见 `.agents/environment.json`。
