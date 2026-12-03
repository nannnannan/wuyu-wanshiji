# 《五域万世纪》项目标准协作工作流（项目级常驻规则）

> 本文件由驾驶员于 2026-11-26 确立（2026-12-03 对齐双权威信源、活世界星簇/满血向量化总计划 V2 与 `Gemini 4 Carbon High` 后端代理分工），作为本项目唯一常驻协作规约（严守 A0 精简检查单原则）。

## 〇、项目主干声明（A2 独立应用版 · 防双账本与父目录 `.cardrc.json` 隔离）

- **主干归属**：**A2 独立应用主干**（`orchestrate-project-blueprint` 总设计案/蓝图/`NEXT.md` ＋ `copilot-standard-workflow` 四层副驾驶工程交付 ＋ 独立本地 Node.js/TS/SQLite/React 应用）。
- **唯一事实来源**：[总设计案.md](./总设计案.md)、[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)、[NEXT.md](./NEXT.md)、[.tavernweave/project-orchestration.json](./.tavernweave/project-orchestration.json)。
- **显式禁区**：尽管上一级目录存在 `南南南制卡\.cardrc.json`，本项目内**严禁执行 `tavern-cards-forge.mjs`、`tavern-design`、`tavern-ui` 或创建 `design-spec.md` / `创作规划.yaml` / `tavern-cards-state.json`**，也不使用 SillyTavern 专属卡打包管线；同时严禁混入 `tavern-card-builder` 人物写法。
- **跨套合法只读借鉴清单**：① 人物唯一只读遵循 `C:\Users\huang\.gemini\config\plugins\tavern-stages-skills\skills\tavern-cards\references\contents-creation\character\`（纯血六组件 + `npc.md`）；② 非人物世界书走 `worldbook-design-and-writing` ＋ `tavern-cards` 世界观三篇；③ 去 AI 味走 `rewrite-natural-prose`，长篇外部资料建库走 `build-work-library`；④ 只读审计按需调用 `code-quality-workflow` 与 `check-agent`。读取技能参考一律以 `~/.gemini/config/plugins/` 为唯一权威路径（不误读 `~/.agents/skills/` 重复副本）。

## 一、角色与四层分工（严禁越权或双账本）

1. **需求理解、意图判断与总控调度（副驾驶 / 主代理）**
   - 负责与驾驶员沟通、厘清需求、统筹调度所有代理与本机 CLI，按需自主判断是否启用 Swarm 或并行协作。
   - 负责跨阶段核验、运行自动化检查与整合交付，严禁代签最终人工验收（`driver-accepted` 永远由驾驶员亲口确认）。
2. **后端架构规划与代码实现（`Gemini 4 Carbon High` 代理主责）**
   - 2026-12-03 驾驶员定规：任何后端架构规划、接口契约、脚本工具与后端代码落地，统一由主代理调派 `gemini-4-carbon-high` 代理负责规划与实现（必要时可按驾驶员要求辅以本机 `codex` CLI），并附带完整自动化测试与 `depcruise` 合规验证。
   - 仅限本项目目录内施工，禁止越界修改全局系统配置或擅自对外发布/推送。
3. **文字/内容工程与星簇批量扩产（`Gemini 4 Neon XHigh` 代理主责）**
   - 5 纲 24 品类词条、叙事星簇、纯血六组件核心人物与 `npc.md` 常驻人物的小微批次创作，统一按 [批量词条创作总计划V2_活世界星簇与满血向量化_M2至M4_NeonXHigh.md](./规划提案/批量词条创作总计划V2_活世界星簇与满血向量化_M2至M4_NeonXHigh.md) 由独立纯净上下文 `gemini-4-neon-xhigh` 代理分批精写。
4. **前端工程与跨阶段质检（主代理统筹）**
   - 高定新中式前端界面、动效视听交互与跨阶段 G1–G8 验收，由主代理统筹实现与把关。

## 二、唯一事实来源与红线

- **唯一规划权威（A 主干单账本）**：[总设计案.md](./总设计案.md)、[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)、[NEXT.md](./NEXT.md)、[.tavernweave/project-orchestration.json](./.tavernweave/project-orchestration.json)。不并行维护 `tavern-cards-state.json` 或 `创作规划.yaml`。
- **沟通铁律**：面向驾驶员始终用大白话先说结果与影响，必要术语首次解释；保留失败与未验证边界，绝不把离线检查或测试通过冒充为真机验收或驾驶员验收。
- **创作铁律**：慢热温馨、自在逍遥、执念为源、正魔一体、带恋爱心动与长情告白感；严禁降智路人、豪门打脸、出卖世界本源与口胡速通。
- **内容写作技能与小微批次硬门禁（2026-11-29 二次复盘定规）**：
  1. 任何词条、人物、剧情与文案开工前，必须先读取 [内容创作与词条写作规范.md](./规划提案/内容创作与词条写作规范.md)；严禁跳过技能裸写。
  2. **人物创作唯一指定 `tavern-cards` 人设六组件技能**（核心人物完整落实 `basic-info` / `personality-palette` / `multi-stage` / `tri-faceted` / `rephrase` / `character-catalog`；常驻原型人物落实 `npc.md` 五大模块），**严禁再混入 `tavern-card-builder` 的“人设四块活态职责”**，同时绝不混用 B 主干 `forge`/YAML 流程；非人物世界书沿用 `worldbook-design-and-writing` 与 `tavern-cards` 世界观三篇；全品类统一叠加 `rewrite-natural-prose` 去 AI 味底线。
  3. **全品类小微批次拆解铁律（永久生效）**：写任何词条均须拆成小微批次、由独立纯净上下文代理分批精写，再用脚本合入正式分片——核心人物 **≤ 4 人/批**、常驻原型人物 **≤ 7–9 人/批**、事件奇遇 **≤ 8–10 条/批**、一般百科 **≤ 10–15 条/批**；严禁单代理一口气赶写几十个人设或长词条导致缩水。
  4. 每批完稿须同时通过六道门机器校验与文风/六组件完整度扫雷（全文 0 破折号 `——`、0 高频 AI 八股、0 万能外貌词、0 台词括号动作混入）。
- **本机已验证基线环境**：Windows + `Node v24.15.0`（原生 `node:sqlite`）+ `pnpm 11.21.0` + `git 2.55.0` + `codex-cli 0.172.0`（模型 `gpt-6.2-sol`，推理强度 `max`）。
