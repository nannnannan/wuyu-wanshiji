# 《五域万世纪》当前续接清单（NEXT）

> 最后更新：2026-11-27  
> 当前状态：`automated-evidence`（S1–S6 核心后端 + P 小补丁 P1–P4 全部落地并通过 360 项自动化测试；Opus 5.5 已完成《思路与参考项目评估报告》与《P 补丁与 W 填色工坊施工规格》，待启动 W1 填色工坊后端与 W2 前端/24 品类脚手架）

---

## 当前权威

- 编排清单：[project-orchestration.json](./.tavernweave/project-orchestration.json)
- 唯一总设计案：[总设计案.md](./总设计案.md)
- 分批次实施蓝图索引：[BLUEPRINT_INDEX.md](./蓝图集/BLUEPRINT_INDEX.md)
- 项目常驻协作规则：[AGENTS.md](./AGENTS.md)
- 需求访谈只读溯源：[需求访谈记录.md](./需求访谈记录.md)
- 融合项目计划书：[五域万世纪_完整项目计划书.md](./规划提案/五域万世纪_完整项目计划书.md)
- 第一阶段核心后端施工规格（Opus 5.5）：[后端架构规划_酒馆上下文机制改造_Opus5.5.md](./规划提案/后端架构规划_酒馆上下文机制改造_Opus5.5.md)
- 手写思路与 5 个参考仓库评估（Opus 5.5）：[思路与参考项目评估报告_Opus5.5.md](./规划提案/思路与参考项目评估报告_Opus5.5.md)
- P 补丁与 W 填色工坊施工规格（Opus 5.5）：[施工规格_P补丁与W填色工坊_Opus5.5.md](./规划提案/施工规格_P补丁与W填色工坊_Opus5.5.md)
- GitHub 私有仓库：`https://github.com/nannnannan/wuyu-wanshiji`（主干 `main`）

---

## 已确认事实

1. **已锁定的新增世界观与产品拍板（2026-11-27）**：
   - 五域舆图与填色工坊骨架：**完全 AI 生成**（代码生成 5 域 + 确定性松弛/MST/连通/云梯/路程天数/4:1:2 配额，前端 Voronoi 呈现填色进度，零手工画图门槛）；
   - 大世界信息差强度：**中等强度**（每跨一域延迟 1 季、最多 2 季；核心道侣通过传音玉简主动捎信；中天事件按境界解锁）；
   - 机缘弧线可见度：**默认盲盒**（命运簿仅显示已察觉的模糊线索，永不限时、忽略 3 次自动休眠；设置可切透明模式）。
2. **第一阶段核心后端（S1–S6）+ P 小补丁（P1–P4）已全部落地并验证**：
   - **S1–S6**（`533e08d` → `3c22cf3`）：pnpm 单仓、5 纲 24 品类契约、原生 `node:sqlite` 双库与 6 类触发器、万条级六路召回/七道闸门/四槽 15k 预算/五区 Prefix Cache 装配机、三通道原生 Model Router、三权分立 `ledger-writer.ts`、凌晨 `04:00` 双层时钟锁、10 项防刷场景、27 条 Hono REST/SSE API 与 `/debug` 验收调试页；
   - **P 小补丁（P1–P4）**：
     - **P1**：`save-v3` 增量迁移（`nodes` 新增 `day_in_season`/`shichen`、`SAVE_SCHEMA_VERSION=3`）+ `domain/clock/time-label.ts` 确定性相对修仙时间派生（Z2 羁绊按季标注不碎 BP2、原话不标不碎 BP3）；
     - **P2**：`context/layout/memory.ts` 紧凑记忆索引行（最多 12 条、独聊 6 条、优先于完整摘要、不破坏黄金快照）；
     - **P3**：`engine/season/` 升级支持 `layer`/`dependsOn`/`retries`/`maxConcurrency` 同层受控并行、失败中止保留断点与声明顺序确定性提交（100% 兼容旧插件）；
     - **P4**：`InspectorSnapshot` 新增 12 类 `uncertainties` 不确定项推导与 Diff 对比。

---

## 最近证据

- **2026-11-27 · P 小补丁全量 `pnpm verify` 独立复核通过（退出码 `0`）**：
  - `tsc -p tsconfig.json`：0 错误；
  - `depcruise` + `scripts/check-writer-exports.ts`：**116 个模块、495 条依赖 0 违规**；
  - `vitest run`：**26 个测试文件、360 / 360 项测试全部通过**（原有 245 项零回归，新增 115 项 P1–P4 专项测试全过；含 1 万条 SQLite 词条无向量召回 `p95 < 20ms` 基准）。
- **2026-11-27 · GitHub 远端同步**：评估报告（`634eeef`）、P+W 施工规格（`9b3b7b6`）及 P 小补丁代码均推送至 `origin/main`（工作区 `素材/` 目录未动、未混入代码提交）。

---

## 开放风险

1. **未验真机真实付费 LLM 通道**：自动化测试均使用离线录放夹具与 Mock；需在 `/debug` 或后续前端填入真实 Key 实测三家通道缓存命中与文风表现。
2. **下一阶段待落地核心模块**：
   - **W1（Codex 后端）**：`world-v2` 迁移（`world_eras`/`era_events`/`map_nodes`/`map_edges`/`fill_quotas` + 7 张 `ws_*` 表）、`engine/workshop` 五步向导与质检流水线、确定性 Voronoi 拓扑后处理、15 条工坊 API；
   - **W2（主代理前端与内容，可与 W1 并行）**：`content/scaffolds/` 全部 24 品类 Markdown+JSON 事实源脚手架（含金标样本与反复读细则）+ 高定新中式 `/workshop` 填色舆图前端；
   - **BP-02.5（分级大世界）**：LOD 活跃度推演、惰性补算、`rumors`/`knowledge` 与第 8 道认知闸、机缘弧线与季内黄历。

---

## 下一道门

- **待驾驶员确认下一步开工指令**（二选一或并行）：
  1. **直接双线启动 W 填色地图工坊（推荐）**：由 Codex CLI 按 [施工规格_P补丁与W填色工坊_Opus5.5.md](./规划提案/施工规格_P补丁与W填色工坊_Opus5.5.md) 下篇执行 **W1（工坊后端引擎与 `world-v2`）**，同时由我（主代理）并行打造 **W2（24 品类脚手架 + 新中式 `/workshop` 填色舆图前端）**；
  2. **先亲测或处理 `素材/`**：先在 `http://127.0.0.1:3721/debug` 试聊体验，或告诉我 `素材/` 目录里的文件用途（是否纳入词条/美术参考）。

---

## 一句续接

> 「按施工规格启动 W 填色地图工坊：Codex 做 W1 后端，你同步做 W2 24 品类脚手架和 `/workshop` 填色舆图前端。」
