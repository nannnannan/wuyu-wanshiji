# 《五域万世纪》当前续接清单（NEXT）

> 2027-01-02　**V4.0 阴阳平衡重建 · `151` 条 `B21`/`B20`/`B11` 溯源跨阵营残痕母词条精修 ＋ 古典烟火温情遥测升级与 `27` 条「免费」古雅化（Milestone 20 · PR #36：`feat/v4-balanced-b21-parent-prose-sync`）**：① 全量精修 PR #35 溯源沉淀的 **`151` 条跨阵营残痕母词条**（`137` 条 `B21` ＋ `10` 位 `B20` ＋ `4` 条 `B11`；切分 `29` 票 `s11b21_*` ＋ 补强 `5` 票 `27` 条 `s11mf_B21_01..05`），经 **20 并发 `< 200k` 一单即焚 `gemini-4-hydrogen-xhigh` ＋ `57` 份归档 SHA-256 绑定独立盲审（`52` 份 `s11` [`29` PASS / `23` REJECT] ＋ `5` 份 `s11mf` [`5/5` 首过]）** 精准清除公域秘密剧透、现代商务/网语（「闺蜜」「产业链上下游」「避坑」「套路」「拼箱」「免费」滥用）、错别字与跨阵营旧迹，由官方 `v4_pipeline.mjs apply-lore` 两笔原子事务落盘 `38` 份分片（`tx_1798909663053_0d44fbb8` `151` 条 ＋ `tx_1798910342059_a0e5fc49` `27` 条）；② **温情与古典用语实测**：`121` 条非魔道母词条温情信号由 `338` **升至 `819`（`+481`，`+142%`）**，`30` 条魔道由 `65` 降至 `54`（`-11`，零洗白），生硬现代词「免费」由 `62` **锐降至 `12`（`-50`，`-80.6%`，零新增）**，`content_core` 均长 `1,456 → 1,571` 字（`+115`）；③ 永久升级 `scripts/check_v4_balanced.mjs` `WARMTH_SIGNALS_RE` 收录古典市井待客语汇（`分文不取`/`不收半文`/`白添`/`热汤`/`姜汤`/`暖炕`/`借宿`/`厚道`/`帮衬`/`笑眯眯` 等）并在 `tests/v4-faction-alignment.test.ts` 新增回归单测（`7/7` 通过），彻底消除写作端为迎合遥测被迫凑「免费」的根因；④ 全库 `Q1–Q7` `0/0`、`3,154` 位 B20/B21 `parsePersona` **`0` 回退**（`664` `core` ＋ `2,490` `archetype`）、`validate_story_spines`、`lore:index --check`、`G1–G6`（`p95 = 8.165 ms`）、`G7` 严格模式（`75,432` 标准边 / `0` 孤岛）、`world:build` ＋ 4,096 维增量 `world:embed`（精确新嵌 **`151`** 条、`21,514/21,514`、`0` pending、`32,763` 语义桥）、**连续第十四次 G8.1/G8.2/G8.3 三连全绿**、`typecheck`/`lint:deps`/`build:web` 及 **`338/338` 自动化单测**全部全绿。累计完成 V4.0 正典十三卷 ＋ **`2,543`** 条核心词条精修 ＋ `30` 条四幕故事线骨架 ＋ **`129`** 条 `canon_facts` ＋ **`1,140`** 条 `lore_relations` ＋ **`1,303`** 份独立短命盲审。PR #36 合入后立即自主推进 **PR #37（全 24 批沉浸度与禁词/公制单位/现代出戏词全域清扫 ＋ 永久门禁升级）**；真实付费 LLM 对局、真机交互与最终人工验收仍保留待驾驶员亲口确认（`driver-accepted: pending`）。

## V4.0 阴阳平衡重建 · `151` 条 `B21`/`B20`/`B11` 溯源母词条精修与古典温情遥测升级（Milestone 20 · PR #36）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **`151` 条跨阵营残痕母词条与 `27` 条「免费」古雅化精修（`34` 票 · `57` 份归档 SHA-256 绑定独立盲审）**：
  - **主波 `s11b21`（`29` 票 `151` 条：`4` 条 `B11` ＋ `10` 位 `B20` ＋ `137` 位 `B21` · 事务 `tx_1798909663053_0d44fbb8`）**：每票挂载 PR #35 溯源清单与已重定图谱边导引（`/tmp/pr36/guides/`），经 `52` 份 SHA-256 独立盲审（`29` PASS / `23` REJECT，覆盖 R1–R3 外科返工）精准拦截公域秘密剧透（`芮青晴`/`储青舟`/`汲青歌`/`富青绫`/`靳承通`/`黄青歌`/`姚青米`/`齐映画`/`余康昌`/`皮康辰`/`伍青秀`）、现代商务/网语（「闺蜜」「产业链上下游」「前后供销脉络」「避坑」「套路」「拼箱」）、错别字（「风汛」「伪盘」「浮燥」「鱼户」「吹透台风」）与生活逻辑瑕疵，全部经全新一次性专修与独立盲审补正后原子落盘 `38` 份分片；
  - **古典温情补强波 `s11mf`（`5` 票 `27` 位 `B21` · 事务 `tx_1798910342059_a0e5fc49`）**：自检发现主波 R1 过审的 `27` 位 `B21` 为避免温情掉档而滋生出戏现代词「免费」，随即先修复 `WARMTH_SIGNALS_RE` 根因，再由 5 名全新手写代理逐条改写为地道古典烟火市井表达（`0` 错、`0` 警、`0` 复审告警），经 `5/5` 独立 SHA-256 盲审首轮全过并原子落盘 `8` 份 `B21` 分片；
  - **温情与古典用语实测（对比基线 `a393392`）**：`121` 条非魔道母词条温情信号 **`338 → 819`（`+481`，`+142%`）**，`30` 条魔道 **`65 → 54`（`-11`，零洗白）**，现代出戏词「免费」**`62 → 12`（`-50`，`-80.6%`，零新增）**，`content_core` 均长 **`1,456 → 1,571` 字（`+115`）**。
- **古典温情遥测永久升级与回归单测**：
  - `scripts/check_v4_balanced.mjs`：扩展 `WARMTH_SIGNALS_RE` 收录古典待客与人间善意语汇（`热汤|姜汤|热粥|暖炉|暖炕|炭火|添炭|厚道|实诚|古道热肠|济急|施药|施茶|借宿|留宿|分文不取|不收半文|不取分文|不收铜板|白添|白送|白尝|白喝|相赠|赠与|饶送|帮衬|顺手替|笑眯眯|眉眼含笑|和气|热络`），彻底消除写手凑「免费」的结构诱因；
  - `tests/v4-faction-alignment.test.ts`：新增古典市井温情计数回归单测，确保无需出现「免费」即可准确识别古典温情表达（`7/7` 通过）。
- **全套门禁、4,096 维增量重嵌与 `338/338` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102857`, **`Q1–Q7` 全 `0/0`**）；
  - 全库 `3,154` 名 B20/B21 `parsePersona` 实机扫描：**`0` 回退**（`664` `core` ＋ `2,490` `archetype`）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 8.165 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `151` 条、沿用 `21,363` 条、`0` pending、`32,763` 条语义桥、`bridgeElapsedMs = 145.4s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第十四次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`7.10s`）、15 套后端/契约单测 **198/198 通过**（`v22 activation_p95 = 2.377 ms`、`v24 deltaPerTurnMs = 0.0287 ms`、`v3-year-summary-crisis 14/14`、`v3-1-presets-and-prompts 29/29`、`v33-persona 10/10`、`c1-realm 16/16`、`v23 8/8`、`v26 10/10`、`shared 36/36`、`v4-pipeline 8/8`、`v4-story-spines 5/5`、`lp-registry 8/8`、`lp-gate5 29/29`、`v4-faction-alignment 7/7`）及全部 21 套前端单测 **140/140 通过**（总计 **`338/338` 全绿**）。

## V4.0 阴阳平衡重建 · `B21` `212` 条跨阵营 `mo <-> non-mo` 亲密边核清与全 24 批 `Q7` 门禁升级（Milestone 19 · PR #35）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **`B21` 全量 `212` 条跨阵营亲密边证据型重构（`p35b21_01..18` · `24` 份 SHA-256 独立盲审）**：
  - 全量覆盖全库剩余的 `212` 条 `mo <-> non-mo` 跨阵营 `sworn`（`210` 条）与 `disciple_of`（`2` 条）边，按 `< 24k` 字打包起止双端 V4.0 正文与既有同端谓词，逐条对照正文手写重定谓词与古典注释；
  - 经 `18` 份 R1 独立盲审精准驳回 `6` 包（含 `p35b21_05/06/07/13/14/16` 中的公开边注暗桩/劫杀/掺劣剧透、漏标母词条错别字等）→ `6` 名全新 R2 专修与 `6` 名全新 R2 独立盲审 **6/6 全过**；
  - 原子落盘 `30` 份 `B21` 分片：**`132` 条改定为 `rival`、`57` 条改定为 `ripples_to`、`15` 条改定为 `rumor_of`、`8` 条改定为 `veils_canon`**；全库 `75,432` 边零删边、零重边，全合 22 项 G7 标准谓词；并完整收集 **`151` 条溯源待修母词条**（`137` `B21` ＋ `10` `B20` ＋ `4` `B11`）转入 PR #36 精修。
- **全 24 批永久门禁与回归测试升级**：
  - `scripts/check_v4_balanced.mjs`：移除 `checkCrossAlignmentBond` 的 `B11/B20` 批次限定，将 **`Q7.cross_alignment_bond_contradiction`** 永久扩域至 **全部 `24` 批（`B01–B24`，`75,432` 条图谱边）**；
  - `tests/v4-faction-alignment.test.ts`：同步将 live 生产包跨阵营亲密边全扫测试由 `B11/B20` 扩展至全 `24` 批生产包（`6/6` 通过）。
- **全套门禁、4,096 维图谱重整与 `337/337` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102857`, **`Q1–Q7` 全 `0/0`**）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 8.043 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量同步（沿用 `21,514` 条、`0` pending、`32,744` 条语义桥、`bridgeElapsedMs = 146.4s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第十三次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`7.18s`）、15 套后端/契约单测 **197/197 通过**（`v22 activation_p95 = 2.410 ms`、`v24 deltaPerTurnMs = 0.0000 ms`、`v3-year-summary-crisis 14/14`、`v3-1-presets-and-prompts 29/29`、`v33-persona 10/10`、`c1-realm 16/16`、`v23 8/8`、`v26 10/10`、`shared 36/36`、`v4-pipeline 8/8`、`v4-story-spines 5/5`、`lp-registry 8/8`、`lp-gate5 29/29`、`v4-faction-alignment 6/6`）及全部 21 套前端单测 **140/140 通过**（总计 **`337/337` 全绿**）。

## V4.0 阴阳平衡重建 · `79` 条跨阵营残痕母词条精修与管线 120 字硬校验升级（Milestone 18 · PR #34）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **`79` 条跨阵营残痕母词条与北海跨批联动手写精修（`43` 票 · `58` 份归档 SHA-256 绑定独立盲审）**：
  - **`s10sw`（`37` 票 `74` 条：`3` 条 `B11` ＋ `71` 位 `B20`）**：逐条消除 PR #33 核清跨阵营亲密边后仍留在母词条正文中的 V1 结义/师徒/正魔融洽残痕，并统一落地四大双端总控裁定：① `姜无声`/`姜玄寂` 确认为非师徒冷峙（独臂老剑客养大姜无声，姜玄寂乃据守后崖溶洞之极夜叛魔，彻底祛除义父洗白）；② `齐寒魄`/`齐琥珀` 确认为零洗白亲兄妹分途（齐寒魄杀叔夺矿、借慢时妹妹外库牟利，送冰梅糖乃冷血笼络，太微外馆仅为外契伪装；齐琥珀护持玩家并死守内九层金库）；③ `镜沧浪`/`镜流霜` 与 `海破涛`/`海惊澜` 四端彻底消除跨端事实打架；④ `钟离炽峰`/`钟离赤烬` 确认为非师徒对立（钟离赤烬十三岁自筑冷石小院，钟离炽峰系五里外窥伺业火的叛门魔老，彻底剔除养师换碗洗白）；
  - **`s10ex`（`4` 票 `5` 条北海联动残痕）**：同步校准 `loc.beihai.m3v_jiang_wusheng_site`（寒鸦坡枯梅茶棚）、`loc.beihai.m4_b07_22_10`（霜华鲸脂官油添灯长巷）、`sect.beihai.m3v_jiang_wusheng_sect`（寒崖无声剑脉）、`npc.beihai.m0_p4_16`（薛照雪剥离罗重霜老友旧迹并完整保住温情）与 `event.beihai.m4_b22_36_01`（霜华添灯巷折松罢战去姜玄寂斟酒洗白与「公证院」，还原老油铺掌柜与干承成温海米酒压惊之凡间暖意）；
  - **`s10len`（`2` 票 `2` 条摘要边界精修）**：将 `npc.dongcang.xun_zhuohua`（`128 -> 115` 字）与 `npc.global.m0w6_hai_potao`（`121 -> 114` 字）`summary_compact` 严格压进 `LoreEntrySchema` 120 码点硬上限，其余字段字节级零改动，经独立盲审 `rev_s10len` PASS 后原子合片；
  - **独立盲审闭环与防矫枉过正温情实测**：全波 `58` 份 SHA-256 绑定盲审（`42` PASS / `16` REJECT）精准拦截 `夫君`/`郎君`/`小爷`/`喉结`/`胡茬` 等玩家性别锁死、`圣母`/`精神分裂`/`相手`/`取引`/`违约金`/`水泥`/`公海` 等现代/日式出戏词、缺省三面闭环与错字，全部经全新 R2/R3 专修与独立盲审补正后由官方 `v4_pipeline.mjs apply-lore` 原子写入 `25` 份分片（`tx_1798902622036_b20deebf` ＋ `tx_1798903176461_38cbe035`）；**温情遥测**：`48` 条非魔道词条温情信号由 `279` **升至 `397`（`+118`，均值 `5.81 -> 8.27`，`0` 条下降）**，`31` 条魔道词条 `76 -> 73` 且零洗白。
- **管线永久升级与测试契约修复**：
  - `scripts/v4_pipeline.mjs`：`validate-output` 将 `summary_compact` 检查由仅限 B20 的宽松 `> 385` 收紧为全批次 **`10..120` Unicode 码点且禁止 `\0`**，与 `packages/shared/src/lore.ts` Zod 契约彻底一致，永绝下游 `lore:merge` 爆 `merge.schema`；
  - `tests/v4-pipeline.test.ts`：新增 `M4` 回归单测覆盖 `121` 拦截、`9` 拦截与 `120` 边界放行（`8/8` 通过）；
  - `tests/v3-1-presets-and-prompts.test.ts` & `tests/v33-persona.test.ts`：顺手补齐 Stage 6 故事线接口落库后的 `API_CONTRACTS` 路由数（`82 -> 85`）与 `v33-persona` 合成 `fs` 桩对 `/content/story-arcs/v4-story-spines.json` 的空表返回（`29/29` ＋ `10/10` 全绿）。
- **全套门禁、4,096 维增量重嵌与 `337/337` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102857`, **`Q1–Q7` 全 `0/0`**）；
  - 全库 `3,154` 名 B20/B21 `parsePersona` 实机扫描：**`0` 回退**；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 8.021 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `79` 条、沿用 `21,435` 条、`0` pending、`32,744` 条语义桥）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第十二次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`7.80s`）、15 套后端/契约单测 **197/197 通过**（`v22 activation_p95 = 2.603 ms`、`v24 deltaPerTurnMs = 0.0974 ms`、`v3-year-summary-crisis 14/14`、`v3-1-presets-and-prompts 29/29`、`v33-persona 10/10`、`c1-realm 16/16`、`v23 8/8`、`v26 10/10`、`shared 36/36`、`v4-pipeline 8/8`、`v4-story-spines 5/5`、`lp-registry 8/8`、`lp-gate5 29/29`、`v4-faction-alignment 6/6`）及全部 21 套前端单测 **140/140 通过**（总计 **`337/337` 全绿**）。

## V4.0 阴阳平衡重建 · `B11`/`B20` `247` 条跨阵营 `mo <-> non-mo` 亲密边核清与 `Q7` 永久门禁升级（Milestone 17 · PR #33）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **`B11`/`B20` 全量 `247` 条跨阵营亲密边证据型重构（`p33sw_01..20` · `27` 份 SHA-256 独立盲审）**：
  - 全库实勘检出 `B11` `3` 条与 `B20` `244` 条 `mo <-> non-mo` `sworn`/`master_of`/`disciple_of` 图谱边（零 `daolv` 冲突），按 `<= 24k` 字打包起止双端 V4.0 正文与同端既有谓词（严防重复三元组），逐条对照双端正文手写重定谓词与注释；
  - 经 `20` 份 R1 独立盲审精准驳回 `7` 包（拦截 `p33sw_19` 海破涛「暗藏异心」剧透泄漏、`p33sw_20`「饥肉强食」与 `p33sw_03`「爆破瓷货」错字、`p33sw_10` 现代词「专辑」、`p33sw_05` `#57/#58/#59` 无据旧评及 `01/03/05/10/13` 漏标母词条正文残痕）→ `7` 名全新 R2 专修代理与 `7` 名全新 R2 独立盲审 **7/7 全过**；
  - 原子落盘 `25` 份分片（`B11` `3` 份 ＋ `B20` `22` 份）：**`208` 条转为 `rival`、`38` 条转为 `ripples_to` / `rumor_of` / `veils_canon`、仅保留 `1` 条双端正文确证之戏剧张力特例**（`npc.xihuang.m0w3_duan_lieyang->npc.xihuang.m0_p2_31:sworn`，沙坑损目救出旧义与日后砸猛药催其闯阵燃命之锋利对照），并完整收集 **`74` 条带 V1 跨阵营残句的母词条清单** 移交 PR #34 专修；全库 `75,432` 边零删边、零重边。
- **`m0_p5_20..25` 阵营核定确认**：
  - 实机逐条核验 `m0_p5_20..25` 正文：`m0_p5_20/22/23/24/25` 五人均在正文明载地府/幽冥/阴司履历与公职，与 `difu` 阵营 `100%` 吻合；`m0_p5_21`（独孤沧岚）无冲突且 `faction_id: null` 合规，零误改。
- **永久门禁与回归测试升级**：
  - `scripts/check_v4_balanced.mjs`：新增 `CROSS_ALIGNMENT_BOND_PREDS`（`sworn`/`daolv`/`master_of`/`disciple_of`）、`CROSS_ALIGNMENT_BOND_ALLOWLIST` 与 `checkCrossAlignmentBond`，并在 CLI 全域审计接入 `B11`/`B20` `lore_relations`（Gate `Q7` `cross_alignment_bond_contradiction`）；
  - `tests/v4-faction-alignment.test.ts`：新增跨阵营亲密边单测与 live `B11`/`B20` 生产包全扫测试（由 `4/4` 扩充至 **`6/6` 通过**）。
- **全套门禁、4,096 维图谱重整与 `297/297` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102857`, **`Q1–Q7` 全 `0/0`**）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 10.279 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量同步（正文零变动故沿用 `21,514` 条、`0` pending、`32,722` 条语义桥、`bridgeElapsedMs = 147.1s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第十一次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`11.25s`）、13 套后端/契约单测 **157/157 通过**（`v22 activation_p95 = 2.596 ms`、`v24 deltaPerTurnMs = 0.0000 ms`、`v3 14/14`、`c1-realm 16/16`、`v23 8/8`、`v26 10/10`、`shared 36/36`、`v4-pipeline 7/7`、`v4-story-spines 5/5`、`lp-registry 8/8`、`lp-gate5 29/29`、`v4-faction-alignment 6/6`）及全部 21 套前端单测 **140/140 通过**（总计 **`297/297` 全绿**）。

## V4.0 阴阳平衡重建 · `B20`/`B11` 全库阵营归属证据型对账 ＋ 跨词条正文同步与 `Q7` 永久门禁（Milestone 16 · PR #32）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **全库 `B20` 阵营错位与 `member_of` 图谱证据型核清（`p32fac_01..12` · `14` 份 SHA-256 独立盲审）**：
  - 全量覆盖 `47` 名 `zheng <-> mo` 对立、`7` 名 `non-mo -> mo` 与 `41` 名 `tianting/difu` 非空 `faction_id`（去重 **`94` 名 `B20`**）：逐条比对 B20 与 B11 正文后落地 `84` 置 `null`、`3` 改挂 `wy-v09-fac-012`（赤霄魔殿）、`3` 处 `B11` 魔道宗门（`sect.dongcang.m3v_ji_suozhou_sect`、`sect.xihuang.m0_p2_07_sect`、`sect.xihuang.m0_p2_09_sect`）`zheng → mo`、`1` 名 `B20`（`npc.dongcang.lu_cangqiong`）`zheng → mo` 及 `2` 处有正文支撑保留对齐（`百里镇北 → 北海玄冥天阙` 经双端正文印证为有意构筑之剧情张力，`商衡古 → 东苍听潮剑阁` 为天庭对正道合宪挂靠）；
  - 同步重写 **`56` 条 `member_of` 图谱边**（全部落于 22 项 G7 标准谓词、零删边、零重边，彻底清除魔枭与正道宗门之 V1 融洽旧注），同步清零全库最后 `2` 条残存「正魔共守」尾项（`B14` `drift_ice_frost_terrapin` 关系 ＋ `B15` `wenxin_mirror_soul_guard` 事实，独立盲审 PASS）；
  - 同步对齐 **`15` 条跨批伴生词条**：`8` 件 `B16` 伴生法宝（`m0_p3_12/13/14`、`m0_p4_36/38/39`、`m0_p5_36/37`）随主人归 `null`，`3` 件 `B16` 伴生法宝（`m3v_ji_suozhou_item`、`m0_p2_09_item` `zheng→mo`；`m0_p2_07_item` `zheng→none` 对齐姒赤尘）、`2` 条 `B22` 奇遇（`m0_p4_19_adv`、`m3v_ji_suozhou_adv` `zheng→mo`）、`1` 条 `B19` 工艺（`desert_beacon_sand_hound` `mo→zheng`）及 `1` 条 `B24` 传闻（`icewall_redlotus_wine_lore` `mo→none`）全部对齐无冲突。
- **`53` 条跨词条矛盾母词条手写精修（`s9fac_B11_01..B20_15` · `15` 票 · `16` 份 SHA-256 独立盲审 · 事务 `tx_1798886708098_cd14b864`）**：
  - **`27` 条 `B11` 宗门势力**：逐条剥离将已改写 V4.0 魔枭写成暖心师兄/老搭档/忘年交/护法/副手及正魔合制之旧段（含 `m0_p4_22/25/27/28/31/32/43/44_sect`、`taiwei_plumsmoke_archive_hall`、`taiwei_zhaoxin_hearth_court`、`m0w1_ji_huaisu_sect`、`m3v_ji_suozhou_sect`、`m0_p5_38/39/40/41/48_sect`、`m0_p3_30_sect`、`jiuge_echo_pulse_clinic`、`m0_p2_07/09/12/13/30/31_sect` 及 `baiyi_notary_wanderers_guild`/`cloud_post_escrow_bureau` 摘要正文去「公证」；其中 R1 盲审拦截 `m0_p4_27` 漏修魔修莫寒酥及 `m0_p4_22/28` 与魔帮合制膏丸，经 R2 精准专修后通过）；
  - **`1` 条 `B19` 工艺**：`craft.xihuang.desert_beacon_sand_hound` 彻底清除「魔道机关手合制」「魔门掠阵队伍」旧迹，归位正道「孤烟驼铃义门」护商机巧；
  - **`25` 位 `B20` 核心人物**：重构 `陆苍穹` 为叛出正道后冷眼守阶、唯对剑魔爱徒陆悬冰留无言深情的东苍太微剑墟独臂宿老，同步校准 `罗风来`/`欧天工`/`玄苍狼`/`星随风`/`赵无忧` 与魔巢/妖庭之 V4.0 定调温差、撇清 `m0_p3_12/13/14`/`于风月` 与正道诊馆干系、清净 `m0_p5_19..23`/`丁墨雪`/`殷清风`/`令狐月`/`司命宣`/`云渡魂` 中的「公证」「众生」、现代网语、机械替换病句（「乌发几分不苟」「不留几分破绽」）与旧版照心共情/保姆试炼补丁；
  - **防矫枉过正温情遥测**：`36` 条非魔道母词条烟火温情信号由 `66` **升至 `109`（`+43`，`+65.2%`，`1.652×`）**，`17` 条魔道零洗白。
- **永久门禁、配额契约与回归测试升级**：
  - `scripts/check_v4_balanced.mjs`：新增 **Gate `Q7`（`faction_alignment_consistency`）** 永久守护全 24 批 `zheng <-> mo` 与 `tianting/difu -> mo` 零错位（仅显式白名单 `npc.beihai.baili_zhenbei->sect.beihai.m3v_baili_fuhuan_sect`），并在 `q4ZhengMoUnity` 永久追封非否定态 `正魔共守`；
  - `packages/shared/src/lore-packs.ts` & `apps/server/src/domain/lore/packs/gates/g5-registry.ts`：新增零容忍 `alignmentQuota.milestones` 精确阶段锁，记录 `B11`（M3 `[337,85,173]` / M4 `[509,128,283]`）与 `B16`（M3 `[373,94,190]` / M4 `[557,140,282]`）真实 V4.0 归正配额（同步更新 `tests/lp-registry.test.ts`）；
  - 新增 `tests/v4-faction-alignment.test.ts`（`4/4` 通过），单元 + 全库实扫双锁 `Q7` 与 `正魔共守` 守卫。
- **全套门禁、4,096 维增量重嵌与 `295/295` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102853`, **`Q1–Q7` 全 `0/0`**）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - 全库 `3,154` 名 B20/B21 `parsePersona` 实机扫描：**`0` 回退**；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 9.648 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `53` 条、沿用 `21,461` 条、`0` pending、`32,722` 条语义桥）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第十次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`8.13s`）、13 套后端/契约单测 **155/155 通过**（`v22 activation_p95 = 2.657 ms`、`v24 deltaPerTurnMs = 0.0000 ms`、`v3 14/14`、`c1-realm 16/16`、`v23 8/8`、`v26 10/10`、`shared 36/36`、`v4-pipeline 7/7`、`v4-story-spines 5/5`、`lp-registry 8/8`、`lp-gate5 29/29`、`v4-faction-alignment 4/4`）及全部 21 套前端单测 **140/140 通过**（总计 **`295/295` 全绿**）。

## V4.0 阴阳平衡重建 · 跨界正魔圆融/魔道慈善/天庭微服/全库网语清零与永久守卫升级（Milestone 15 · PR #31）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **四大类跨界残痕与全库网语彻底清零（`s8harm_B02_01..B24_32` `32` 票 `104` 条母词条 ＋ `105` 条 `lore_relations.note` ＋ `14` 条 `canon_facts`）**：
  - **跨地域魔道慈善洗白清零**：剔除「孤星融路/孤星避风崖廊客栈护民」「赤霄分水巡沙救孤」「烈红缨/袁赤岩/红莲护民」等洗白残痕，还原魔道凶戾与真实代价，同时明晰保护中立散修「红缨雪驿」与正道/民间救孤热茶烟火；
  - **当代正魔圆融同席清零**：清除照心暖亭正魔共饮、顾寒衣×萧独明隔炉饮酒、薛书珍×萧孤星、程婉萱×陆星沉/唐墨山、慕清戈/白水澜、玄清河正魔寒门同席及青霄云街/迎新茶街/千镜水国/大墟茶议/融雪开炉潮/秋分双虹/重阳押镖/驯鹿驿道等正魔同席共饮换盏定盟表述，还正魔以清晰分界与边防戒备；
  - **天庭「微服」残痕清零与星瑶光休沐温情守护**：将天庭「微服」巡游残迹清零，玄润脉/玄清河统一归位昆仑「青霄润脉司」公差定例（零「公证」误用），星瑶光 100% 完整保留下山买热栗子糕与桂花星露的灵动温情（规范为「休沐换素衣下山寻食」）；
  - **全库现代网语与 B20 精修扫清**：全库正文/关系/事实清零「直球」「光速」「打卡」「心巴」「令人动容」「破功」「反差萌」「病娇」「傲娇」「内卷」「摆拍」「社死」「躺平」，并在 4 轮独立盲审中顺手修复 `夏知南` 公开区密辛泄漏、`蓝织情` 三面编号错位、`裴清恪/海惊澜/程婉萱/拓跋烈音` 玩家性别锁死及多处公制身高/句式杂糅/量词错误。
- **77 份归档 SHA-256 绑定独立盲审与温情遥测**：
  - `32` 票母词条经 `70` 份独立盲审（`33` PASS / `37` REJECT，覆盖 R1–R4 外科精修）、`105` 条关系注释经 `5` 包终审 PASS、`14` 条 `canon_facts` 经 R1 拦截病句 → R2 `14/14` PASS，全部经官方 `v4_pipeline.mjs apply-lore`（`tx_1798881529580_dc72c843`）与原子校验写盘；
  - **防矫枉过正温情遥测**：`101` 条非魔道母词条烟火温情信号由 `972` **升至 `1,034`（`+62`，`+6.4%`，`1.064×`）**，魔道洗白伪善信号维持 **`0`**。
- **质量门禁与管线升级（`scripts/check_v4_balanced.mjs` & `scripts/v4_pipeline.mjs`）**：
  - `scripts/check_v4_balanced.mjs` 永久新增 `孤星融路|孤星魔宗融路`、`正魔和解宴|正魔海陆同席`、非否定态 `正魔同席|正魔共饮|正魔换盏` 以及正文/关系/事实作用域 `q1NonTitleNetSlang`（13 项现代网语与 `令人动容`，豁免不可变历史标题）；全库 `102,843` 项实测 **`Q1–Q6` 0 errors / 0 warnings -> PASS**；
  - `scripts/v4_pipeline.mjs` `verifyBlindReviewApproval` 兼容 `ticketDigests[ticketId].outputSha256` 与结构化 `summary.overview`（SHA-256 校验与摘要非空门禁强度不变，`tests/v4-pipeline.test.ts` 7/7 通过）。
- **全套门禁、4,096 维增量重嵌与 `250/250` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102843`, `Q1–Q6` 全 `0/0`）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - 全库 `3,154` 名 B20/B21 `parsePersona` 实机扫描：**`0` 回退**；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 9.879 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `103` 条、沿用 `21,411` 条、`0` pending、`32,721` 条语义桥）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第九次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7878`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`8.92s`）、9 套核心后端/契约单测 **110/110 通过**（`v22 activation_p95 = 2.712 ms`、`v24 deltaPerTurnMs = 0.0000 ms`、`shared 36/36`、`v4-pipeline 7/7`、`v4-story-spines 5/5`、`c1-realm 16/16`、`v23 8/8`、`v3 14/14`、`v26 6/6`）及全部 21 套前端单测 **140/140 通过**（总计 **`250/250` 全绿**）。

## V4.0 阴阳平衡重建 · 跨词条 V1 母词条残痕全域清扫与永久守卫升级（Milestone 14 · PR #30）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **五大类跨词条 V1 残痕全域清扫（`s7echo_B01_01..B24_34` `34` 票 `157` 条 ＋ `s7g4_B04_01..B23_05` `5` 票 `8` 条 ＝ `161` 条去重词条）**：
  - **赤霄火种堂育孤洗白清零**：将全库凡人/正道/中立词条（含 B20 `高驼翎`/`梁绝风`/`侯松仪`/`孙素帆`/`烈红缨`/`徐铁军` 及 B21/B22/B24 等）对赤霄外门血狼死窟「火种堂」的 V1 育孤善堂/公账/送冬粮表述，全部与赤霄魔殿彻底切割并自然归位「镇岳边关义塾 / 绿洲乡仓」恤孤防掠体系，完整守住烟火温情；
  - **镇岳×赤霄冬至换盏圆融清零**：清除全部「冬至赤原换盏夜两宗敬酒/百年岁末赠酒/双印合账」及「正魔战修卸甲同修/封徽同席喝羊汤」（`yaoguang_tianchi_cheng`、`m2_tide_052/055/058`）残痕，归正为换盏亭正魔隔界冷峙与冬至岁灯夜镇岳边卒关户围炉温酒暖身；
  - **南蛮五暗桩赞誉清零且严守公域零剧透**：移除正道宗门与坊市对南蛮已定性暗桩（`彭蝶契`/`左铁口`/`殷青简`/`焦红姜`/`陶阿蝉`）的 V1 正面赞誉，并经盲审严控公域零剧透（不暴露潜伏身份与败露细节），自然改以木印验签、药铺老执事与盟寨正印竹牌替换；
  - **巡天微服与断戟先贤堂残痕清零**：彻底清理正文及 `body_json` 中全部「微服玉杓」「青衫微服客」「正魔同祭」「正魔哨兵」「野行社从不以此牟利」「断戟先贤堂/赤霄先贤堂」（统一正名「赤霄魔殿断戟魔祖堂」），并统一校准昆仑玉京「青霄润脉司」量水常器归属（绝不误归阴司、零现代词「公证」）；同步清净 `4` 条 `G4.leak_term`（`赤沙护商武馆`、`断云义塾`）。
- **关联 `lore_relations.note`（`22` 条）与 `canon_facts`（`5` 条）零漏网同步**：
  - 随母词条一并清扫全库检出的最后 `22` 条残存 `微服玉杓`/`正魔哨兵`/`冬至赤原换盏夜`/`火种育孤` 的关系注释（拓扑零变动）与 `5` 条陈旧 `canon_facts`（`B05/B07/B15/B16/B18`）。
- **71 份独立 SHA-256 绑定盲审与温情遥测**：
  - 主波 `34` 票经 `62` 份盲审（`34` R1 + `25` R2 + `3` R3，`39` PASS / `23` REJECT，另加 `5` 票全库口径统一精修）、`s7g4` `5` 票经 `6` 份盲审（`5` PASS / `1` REJECT）、`22` 条关系注释经 `2` 份盲审（`1` R1 REJECT → `1` R2 PASS `22/22`）、`5` 条 `canon_facts` 经 `1` 份盲审（`5/5` PASS），总计 **`71` 份独立短命盲审**；
  - **防矫枉过正温情遥测**：主波 `139` 条非魔道词条温情信号由 `94` **升至 `131`（`+37`，`+39.4%`，`1.394×`）**，魔道洗白伪善信号维持 **`0`**。
- **质量门禁永久升级（`scripts/check_v4_balanced.mjs`）**：
  - 新增 `7` 项永久回归守卫：`q3MoSanitized` 追加 `断戟先贤堂|赤霄先贤堂|野行社从不以此牟利`、`q4ZhengMoUnity` 追加 `正魔同祭|正魔哨兵`、`q5ZeroStakesNanny` 追加 `青衫微服客`，并新增非标题作用域 `q5NonTitleNannyEcho`（`微服玉杓`）守护词条正文、`lore_relations.note`、`canon_facts`（`predicate/object`）与正典/危机池（不误伤不可变历史标题）。
- **全套门禁、4,096 维增量重嵌与 `250/250` 回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102843`, `Q1–Q6` 全 `0/0`）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - 全库 `3,154` 名 B20/B21 `persona-slicer` 实机扫描：**`0` 回退**；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 9.324 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `160` 条、沿用 `21,354` 条、`0` pending、`32,725` 条语义桥）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第八次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`globalMaxCosine = 0.8995`, `b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`7.66s`）、9 套核心后端/契约单测 **110/110 通过**（`v22 activation_p95 = 2.865 ms`、`v24 deltaPerTurnMs = 0.0000 ms`、`shared 36/36`、`v4-pipeline 7/7`、`v4-story-spines 5/5`、`c1-realm 16/16`、`v23 8/8`、`v3 14/14`、`v26 6/6`）及全部 21 套前端单测 **140/140 通过**（总计 **`250/250` 全绿**）。

## V4.0 阴阳平衡重建 · `T26-01` 归属核定 ＋ 图谱关系/`canon_facts` V4 同步与门禁升级（Milestone 13 · PR #29）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **质量门禁永久升级（`scripts/check_v4_balanced.mjs`）**：
  - 由原本仅扫 `entries[]` 扩展为两遍低内存全域审计，将全部 24 批 `bundle.lore_relations[].note`（含两端 `isMo` 阵营感知）与 `bundle.canon_facts[]` 永久纳入 `Q1–Q5` 门禁；升级后全库实测 **`scanned=102,843, errors=0, warns=0 -> PASS`**，彻底堵死 V1 旧设与魔道洗白藏身图谱/事实层的盲区。
- **`T26-01` 关闭与全库 `113` 名 `B21` NPC（`member_of -> sect_force` 且 `faction_id: null`）全量证据型核定（`fac_01..15` · 15 包）**：
  - **`T26-01` 7 名 NPC 精确落库**：`屈长青`（`impostor_or_expelled` 潜伏魔修，必保 `null`）、`戚老九`（`outer_affiliate` 挂名外围，保 `null`）、`柳锦秤`（回填 `sect.beihai.canglong_sled_relay_post`）、`陶知节`（回填 `sect.dongcang.qinglian_waterwheel_mill_guild`）、`荆长缨`（回填 `sect.xihuang.starfall_wild_spear_band`）、`严啸沙`（回填 `sect.xihuang.m3_b11_04_05` 并清洗旧「护货守规」洗白关系注释）、`薛苔英`（回填 `sect.beihai.m3_b11_14_07`）；
  - **全库 `113` 名 `B21` 完整分类**：`70` 名现役正式成员回填 `faction_id`（`formal_member`）、`43` 名合法留空（`18` 外围/挂名 `outer_affiliate` ＋ `14` 正魔穿帮调和 `reconciled_mismatch` ＋ `5` 卧底/叛逐 `impostor_or_expelled` ＋ `3` 退隐长老 `retired` ＋ `3` 不知情明面外事使 `unwitting_front`），同步更新 `47` 条 `member_of` 关系注释并执行 `14` 例最小化 B21 正文外科补丁（如 `沈书芸`、`苏簧音`、`贺清葵` 等），全库 `3,154` 名 B20/B21 实机 `parsePersona` **`0` 回退**。
- **全库 `canon_facts`（`cf_01..10`）与 `lore_relations.note`（`rel_01..26`）V4.0 深度同步**：
  - **`canon_facts`**：实勘全部 `6,300` 条并切分 `129` 条待核事实（含原藏于事实层的 `前六境温和缓退`、`巡天微服使兜底`、`照心镜共情赎罪`、`孤星大雪融路义举`、`收孤寮`、`赤霄火种堂育孤`、`魔道四擘护世血誓` 等 V1 铁律冲突），经逐条对照母词条 V4.0 正文手写重写 **`109` 条**、防矫枉过正保留 **`20` 条**；
  - **`lore_relations.note`**：实勘全部 `75,432` 条边并切分 `507` 条零重叠待核注释（另 `47` 条由 `fac` 轨同步），手写重写 **`450` 条**（清除全部旧改名标题如 `红缨雪驿护崽社`/`暖火避风客栈`/`赤霄火种堂`/`断戟先贤堂` 及魔道慈善洗白）、防矫枉过正保留 **`57` 条**凡人/正道/中立正常温情与防备魔道事实，关系拓扑 `(src, dst, rel, weight)` `100%` 零破坏。
- **61 份独立 SHA-256 绑定盲审与原子事务落盘**：
  - 全量 `51` 份微包经 `51` 份 R1 盲审（`41` 首过 ＋ `10` 真实驳回，共精准拦截 `14` 处细微穿帮/无据尾句/错别字/现代词/节令错位）→ `10` 名全新一次性外科专修代理（锁定已过项字节一致）→ `10/10` R2 盲审全过；两阶段预检/备份/原子写入共更新 `221` 份分片（横跨 `23` 批）并同步生成 `bundle.json` 与 `pack-meta.json` 哈希。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=102843`, `Q1–Q6` 全 `0/0`）；
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 10.072 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新算 `14` 条、沿用 `21,500` 条、`0` pending、`32,714` 条语义桥、`bridgeElapsedMs = 162.6s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第七次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`7.66s`）、8 套核心后端回归单测 **74/74 通过**（`v22 activation_p95 = 3.121 ms`）及全部 21 套前端单测 **140/140 通过**（共 **`214/214` 全绿**）。

## V4.0 阴阳平衡重建 · 阶段 6 多幕故事线骨架 ＋ `T24-01` 修复（Milestone 12 · PR #28）交付事实（2027-01-02 · 20 并发 `< 200k` 一单即焚）

- **独立工程修复：`T24-01`（G8.2 SIMD float32 边界精度与重入/短向量安全）**：
  - `apps/server/src/domain/lore/read/vector-bridge.ts`：新增 `simdInUse` 重入保护（`buildVectorBridges` / `scoreUpperTrianglePairs` 嵌套调用自动降级至独立 JS 缓冲，`try/finally` 异常安全释放）与 `copyVectorRow`（短向量显式补零、超长向量安全截断）；
  - `scripts/validate_vector_rerank_g8.mjs`：新增 `G82_EXACT_REFINE_FLOOR = 0.818`、`G82_MAX_REFINE_MARGIN = 1e-4` 与顺序 `float64` `dotExact(a, b)`，对接近阈值及极值候选对自动执行双精复算，兼顾全库 `13,917,203` 对 `~15s` 极速扫描与零边界漂移；
  - `tests/v24-vector-bridge.test.ts`：新增 Case 9（重入/短向量补零/异常恢复）与 Case 10（`0.82/0.84/0.86/0.88` 阈值双精不变性），**10/10 通过**；交接复核脚本 `g82_limits.mjs` 对照 PR #23 `55d0348` 实测 `affected: 0, statusFlips: 0, short: { afterZero: 0, afterOne: 0 }, nested: { pairs: 15, incorrect: 0 }, policiesMatch: true`。
- **阶段 6 核心内容：`content/story-arcs/v4-story-spines.json`（30 条四幕故事线 / 120 幕 / 46 份 SHA 绑定独立盲审）**：
  - 五域全域均衡布局：东苍 `5`、西荒 `5`、南蛮 `5`、北海 `5`、中天 `5`、全域跨界与外海 `5`（共 `30` 条 / `120` 幕），五域开局炼气均可即刻感知（Turn-0 覆域 `3 / 2 / 2 / 2 / 1`），实链 **`263` 个独立活体正典锚点**与 **`37` 条危机池事件**；
  - **四向分支与严格阴阳平衡**：每幕完整提供 `warmth / pragmatic / ruthless / drift` 四向路径与跨幕 100% 兼容收束，守住凡人烟火、师友护道与长情底色，同时赋予魔道真实凶戾与不可逆代价，彻底杜绝正魔圆融、苦衷洗白与保姆兜底；
  - **5 轮一单即焚盲审闭环**：全部 `15` 份微包经 **46 份 SHA-256 绑定独立短命盲审**（R1 `15` 驳回 → R2 `4` 过 `11` 驳回 → R3 `7` 过 `4` 驳回 → R4 `3` 过 `1` 驳回 → R5 `1` 过，累计 **31 次真实驳回外科重修**），精准修正了东苍候风标塔与谢断风地望职务、西荒星桥金丹准入与镇西沙坪方位、南蛮熊岳岚山隙/外林行踪、北海萧孤星叛宗自立密约分利关系、中天问道大典秋分节气/青莲台化神准入/玄黄叩鼎磬禁私敲礼制等数十处深层正典细节。
- **阶段 6 全栈工程实现（零数据库 V9 迁移 · 严格防剧透隔离）**：
  - **共享契约（L0）**：新增 `packages/shared/src/story-arcs.ts`（`StoryArcTemplateSchema`、`PublicStoryArcTemplateSchema`、`StoryArcSaveItemSchema` 等），在 `packages/shared/src/api.ts` 注册 `GET /api/story-arcs/catalog`、`GET /api/saves/:id/story-arcs`、`PATCH /api/saves/:id/story-arcs/:arcId`；
  - **纯读域与防剧透投影（L2）**：新增 `apps/server/src/domain/story-arcs/index.ts`——`loadStoryArcCatalog` 自动剥离 `secretUndercurrent`，公开目录仅显第 1 幕，存档投影按 `max(1, stage)` 严格锁幕且仅于 `resolved` 显露终幕余韵，Narrator 上下文仅于存在激活主线时追加无剧透当前幕提示（无痕兼容旧存档快照）；
  - **分支级状态账本（L4–L5）**：复用 `ledger-writer.ts` `deltaBatchFor` 写入分支隔离 `flag.set`（`story_arc.<arcId>.{status,stage,stance,note,pinned,year}`），天然支持分支切换回退与检查点恢复，并在 `engine/pipeline/front.ts` 将激活主线锚点并入 `activeArcSourceRefs`；
  - **新中式「山海脉络」前端面板**：新增 `apps/web/src/almanac/StoryArcs.tsx` 并接入 `Workbench.tsx` / `Almanac.tsx` / `useArchive.ts` / `gateway.ts`，支持按五域与状态筛选、第 1–4 幕渐进追踪、四向立意抉择、手记批注、置顶与完结收束；
  - **确定性门禁与全量测试**：新增 `scripts/validate_story_spines.mjs`（`ok: true`, `30` 条 / `120` 幕 / `0` 错）、`tests/v4-story-spines.test.ts`（**5/5 通过**）与 `apps/web/src/almanac/story-arcs.test.tsx`。
- **全套门禁与 `310/310` 自动化测试实测**：
  - `node scripts/validate_story_spines.mjs`：**`PASS`**（`30` spines / `120` acts / `263` anchors / `37` crises / `0` errors）；
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0/0`）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（公开全文检索 `p95 = 8.943 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`75,432` 标准边 / `0` 野谓词 / `0` 孤岛 / `averageDegree = 7.0559`）；
  - `node scripts/validate_vector_rerank_g8.mjs`（含 `T24-01` float64 边界复算）：**连续第六次三连全绿**（`G8.1 0/0`、`G8.2 13,917,203` 对余弦 `0` 错 [`b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`, `globalMaxCosine = 0.8976`]、`G8.3 0/0`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`349` 模块 / `1,748` 依赖 / `0` 违规）、`pnpm build:web`（`1,957` 模块、`8.11s`）、14 套后端/契约单测（`v4-pipeline` 7/7、`v24-vector-bridge` 10/10、`c1-realm` 16/16、`v22-hybrid-graph-vector` 8/8 [`activation_p95 = 4.763 ms`]、`v23-qwen3-reranker` 8/8、`v26-opening-role-position` 6/6、`v3-year-summary-crisis` 14/14、`v4-story-spines` 5/5、`s5` 23/23、`s6-api`、`context-assembly`、`batch1-front`、`dependencies` 6/6、`shared` 36/36，共 **170/170 通过**）及全部 21 套前端单测（**140/140 通过**）总计 **`310/310` 全绿**。
- **下一里程碑（PR #29：`feat/v4-balanced-t26-relations-alignment`）只读审计已就绪**：
  - 已完成 `T26-01` 与全库扫描：全库共有 `113` 名 `npc_core/npc_archetype` 带 `member_of -> sect_force` 边但 `faction_id IS NULL`（其中 `T26-01` 7 人精确归类为 `1` 伪装潜伏魔修必保 `null`、`1` 挂名外围、`5` 正式门徒），并检出部分魔道 NPC 的 `lore_relations.note` 残存前 V4 温和口径，将于 PR #29 系统分类核定与手写清洗。

## V4.0 阴阳平衡重建 · 阶段 5B 第三波 B ＋ 合片管线 M1–M4 加固（Milestone 11 · PR #27）交付事实（2027-01-01 · 20 并发 `< 200k` 一单即焚）

- **独立代码提交 `0c5635b`：`scripts/v4_pipeline.mjs` 三个高危合片 Bug（M1–M4）＋ 实机 `persona-slicer` 门禁修复**：
  - **M1 并发覆写/基线过期/写入锁**：新增跨工单重复 ID 冲突拒收、落盘基线 `sourceEntrySha256` 校验（过期工单自动拒绝）与带死 PID 回收的互斥文件锁（`LOCK_CONTENTION` 结构化退出）；
  - **M2 强制校验＋SHA 绑定盲审＋实时切片器门禁**：`apply-lore` / `apply-canon` 强制重跑完整 `validateTicket`（含实机调用 `apps/server/src/domain/lore/read/persona-slicer.ts` 校验 `B20/B21` 分段/过渡/渗透解析）并核验独立 `PASS` 裁决中 `reviewedOutputHashes[ticketId] === canonical outputSha256`，彻底堵死未经审稿、驳回稿或审后篡改稿落盘；
  - **M3 两阶段原子事务与崩溃恢复**：合片全批次预检、正典分段完整性与唯一性校验、临时暂存写盘、写盘失败自动全量回滚与 `SIGKILL` 异常中断恢复（`recover-tx`）；
  - **M4 完整 `body_json` 对照**：`build-review` 审稿包补齐 `bodyJsonBefore/After`、`changedFields` 与逐字段 `fieldDiffs`；
  - **隔离回归测试**：新增 `tests/v4-pipeline.test.ts` 完整复现并验证 M1–M4 与 `上官云岫/江沧冥/百里扶寰` 切片回归，**7/7 通过**。
- **`145` 位去重 `B20` 纯血六组件核心人物精修与全库 `0 / 0 / 0` 清零（`126` 主波 ＋ `24` 外科尾项，含 `5` 项重合；经升级版 `v4_pipeline.mjs` 两笔原子事务 `tx_1798733176129_d830ebc5` 与 `tx_1798850805814_2f5e0939` 落盘）**：
  - **主波（`126` 位 `B20`）**：覆盖原定 `124` 位剩余 `B20` 目标（`110` 条高频现代出戏词 ＋ `14` 条剩余元泄漏/套话）及 `2` 例交接审计回归项（`P23-01 上官云岫` `npc.zhongtian.m0_p5_17`、`P23-02 江沧冥` `npc.beihai.jiang_cangming`）；经 `126/126` 一单即焚独立 SHA 绑定盲审（累计 `300` 份主波裁决：`11` 份 `rev2` 首过 ＋ `101` 份 `rev3` 返修通过 ＋ `14` 份 `rev4` 终审通过，共计 `174` 次真实驳回专修）；
  - **全库实扫尾项外科清零（`24` 位 `B20`，切 `12` 份微包 `s5b3c_B20_01..12`）**：全库实扫同步捕获并彻底清零 `1` 处 `G4.leak_term`（`npc.xihuang.v3_di_tuling` 狄屠灵公开区「赤狼骑」→「赤霄精锐」）及全库 `B20` 最后 `23` 条漏网扩展元指令（`不要把/别把/切勿把/严禁把/绝不能把…写成/演成`）、网文标签（`病娇/反差萌`）与出戏词（`死磕/快艇`），经 `13` 份独立 SHA 绑定盲审（`11` 首过 ＋ `1` 驳回专修后 `rev2` 通过）全部过关；
  - **全库 `21,514` 条最终实测计数**：`meta_ext = 0`、`cliche_ext = 0`、`slang_tier1 = 0` 非锚点（全库仅余 `1` 处不可改专名锚点 `event.zhongtian.m0_p5_12_adv`「心火过载传灯化暖阳执念」）。
- **`persona-slicer` 全库与交接专项复验**：
  - 全库 `664 / 664` 位 `B20` 核心人物与 `2,490 / 2,490` 位 `B21` 常驻原型实机 `parsePersona` 扫描：**`0` fallback、`0` 零过渡、`0` 零渗透**；
  - 交接专项脚本 `section_check.mjs` ＋ `persona_context.mjs` 复验 `P23-01 上官云岫`（`core`, `static=1548`, `dynamic=776`, `transition=true`, `ordinary wrongLeak=false`）与 `P23-02 江沧冥`（`core`, `static=1425`, `dynamic=849`, `transition=true`, `ordinary wrongLeak=false`）全部恢复正常切片。
- **防矫枉过正温情实测遥测**：在 PR #27 全部 `145` 位去重改动 `B20` 核心人物中，非魔道（`85` 位凡人/正道/中立/天庭/地府）烟火温情信号由 `670` **升至 `1,040`（`+370`，`+55.2%`，`1.552×`）**，魔道（`60` 位）洗白伪善信号维持 **`0`**。
- **显式跟踪项（未盲改、留痕追踪）**：
  - **`T24-01`（G8.2 SIMD float32 边界精度复核）**：`scoreUpperTrianglePairs` 使用 `f32x4` SIMD 累加，拟于阶段 6 同步在 `scripts/validate_vector_rerank_g8.mjs` 中对接近 `0.82 / 0.88` 阈值（如 `[limit - 0.002, limit + 0.002]`）的候选对追加 `float64` 精确复算，确保零边界误判；
  - **`T26-01`（7 名带 `member_of` 边但 `faction_id: null` 的 NPC）**：保留原样不做盲目回填，待逐一核定「正式门徒 vs 客卿/外聘/散修挂名」后再分类落库。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 8.116 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `145` 条、沿用 `21,369` 条、`0` pending、`32,712` 条跨品类语义桥、`bridgeElapsedMs = 177.2s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第五次全项 `PASS`**：`G8.1` **`0` errors / `0` warnings**（`summarySqueezedOut=0`, `coreUnder80=0`, `minCoreAliveChars=88`）、`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`）、`G8.3` **`0` errors / `0` warnings**（`maxNodeDegree=77`, `maxContainerDegree=65`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`9.69s`）与 7 套回归测试（`v4-pipeline` 7/7、`v24-vector-bridge` 8/8、`c1-realm` 16/16、`v22-hybrid-graph-vector` 8/8 [`activation_p95 = 3.195 ms`]、`v23-qwen3-reranker` 8/8、`v26-opening-role-position` 6/6、`v3-year-summary-crisis` 14/14，共 **67/67 通过**）全绿。

## V4.0 阴阳平衡重建 · 阶段 5B 第三波 A（Milestone 10 · PR #26 `308ea5d`）交付事实（2026-12-30 · 20 并发 `< 200k` 一单即焚）

- **246 条零重叠非 B20 剩余高频现代出戏词手写精修（横跨 9 批 `B15–B19, B21–B24`、134 份分片，含 95 位 `B21` 纯血 `npc.md` 五模块原型，0 脚本批量换词）**：
  - 全量 `64/64` 份微任务包（单包硬上限 `<= 22.4 KB`）均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #18–PR #25 已合入词条、零改原 `title`、零断链，合片前通过全量不可变字段/`keys`/`body_json`/公密 0 重合深层审计（`issueCount = 0`），达成全库非 B20 词条扩展元指令泄漏、套话标签与高频现代出戏词 **`0 / 0 / 0` 三项清零**（仅余物理「锁死」原义与不可变专名锚点 `心火过载传灯化暖阳执念`）。
  - 合片前精准修正 `B24` `rumor.global.m4_b24_36_06` 误触 G4 遗留种子词题面（「留一盏灯火」→「点一盏暖灯」），保持 G4 零误触。
  - **64/64 独立短命盲审 ＋ 26 份真实打回专修闭环**：全部 `64` 份 1 对 1 审稿包（`rev_s5b3a_01..64`）经五维独立盲审核验（`38` 首轮直接通过 ＋ `26` 份真实驳回并由全新一次性 `fx3a-*` 代理精准专修），精准捕获并修正 `B15` 苦主首级主客写反与「迎面炸开/整条右掌/冷热相激脏腑」、`B18` 船客窥探主语缺失、`B21` 边捻麻线边掰指头双手打架、竹制寄具木牌材质冲突、免费兼记赊账木牌矛盾、手腕套玉扳指与「失窃脏铜件」错字、拔簪叩符与踏动水轮机械逻辑、`B22` 外院冰阶与后院顶层暖阁空间错位、夜明珠堆簇锦被高台与粥碗沿叩铁铃、`B23` 温着红薯姜茶、`B24` 左手剑势右手赤焰兼提燃穹盏三只手等深层逻辑穿帮。
- **防矫枉过正温情实测遥测**：在阶段 5B 第三波 A 全部 `246` 条词条中，非魔道（`170` 条凡人/正道/中立/天庭/地府）烟火温情信号由 `218` **升至 `355`（`+62.8%`，`1.628×`）**，魔道（`76` 条）洗白伪善信号维持 **`0`**。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 7.923 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `246` 条、沿用 `21,268` 条、`0` pending、`32,708` 条跨品类语义桥、`bridgeElapsedMs = 139.9s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第四次全项 `PASS`**：`G8.1` **`0` errors / `0` warnings**（`summarySqueezedOut=0`, `coreUnder80=0`, `minCoreAliveChars=88`）、`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`）、`G8.3` **`0` errors / `0` warnings**（`maxNodeDegree=77`, `maxContainerDegree=65`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`7.44s`）与 6 套回归测试（`v24-vector-bridge` 8/8、`c1-realm` 16/16、`v22-hybrid-graph-vector` 8/8 [`activation_p95 = 2.630 ms`]、`v23-qwen3-reranker` 8/8、`v26-opening-role-position` 6/6、`v3-year-summary-crisis` 14/14，共 **60/60 通过**）全绿。

## V4.0 阴阳平衡重建 · 阶段 5B 第二波（Milestone 9 · PR #25 `532e281`）交付事实（2026-12-30 · 20 并发 `< 200k` 一单即焚）

- **185 条零重叠非 B20 现代出戏词与扩展元泄漏清零精修（横跨 13 批 `B03, B06–B17`、105 份分片，含全库非 B20 最后 5 条「切忌把」条目，0 脚本批量换词）**：
  - 全量 `29/29` 份微任务包（单包硬上限 `<= 21.8 KB`）均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #18–PR #24 已合入词条、零改原 `title`、零断链，达成全库非 B20 词条扩展元指令泄漏与套话标签 **`0 / 0` 清零**。
  - 手写过程同步挖出并清扫多处深埋 V1 结构残痕（`红莲无羁谷护礁观光` 魔道洗白、`正剑与魔焰双脉圆融`、`守诺魔修顺手帮脚夫扛箱`、`正魔两道立约休兵同炉烤茶`、`微服暗护队潜往托坝垫石` 天庭保姆兜底、`正魔之间全凭旧恩礼尚往来`、`镇岳与赤霄弟子同赴断戟峡拭碑洒酒` 等），并同步更新 `B11_sect_force/pack-meta.json` `leak_terms_guard[5]` 以精准对齐 `sect.global.four_seas_cloud_post_network` 去除保姆暗夜巡查者后的新版里层密辛（`铜铸警纹/三叩铜铃/血墨缉帖`）。
  - **29/29 独立短命盲审 ＋ 5 份真实打回专修闭环**：全部 `29` 份 1 对 1 盲审包（`rev_s5b2_01..29`）经五维独立盲审核验（`24` 首轮直接通过 ＋ `5` 份真实驳回并由全新一次性 `fix-5b2-*` 代理精准专修），精准捕获并修正 `饲育员杨康明 -> 饲兽伙计杨康明`（`B07`）、`瀚海赤狼王庭`「反戈死战」反义误用与 `青灯流萤夜采会` 小暑夜入谷次晨直入立夏集市时序冲突（`B11`）、`赤礁温姜红泥陶土` 水缸「透风换气」违背存水常识（`B14`）、`北冥听霞清识仙诀` 误拆单一 `X与Y` 专名锚点与同条病症三称不统一（`B15`）、`镜堤伏茶暗音迷踪术`「晃出对方视线死角」动作方向写反（`B15`）。
- **防矫枉过正温情实测遥测**：在阶段 5B 第二波全部 `185` 条词条中，非魔道（`130` 条凡人/正道/中立/天庭/地府）烟火温情信号由 `123` **升至 `150`（`+22.0%`，`1.220×`）**，魔道（`55` 条）洗白伪善信号维持 **`0`**。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 7.99 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `185` 条、沿用 `21,329` 条、`0` pending、`32,691` 条跨品类语义桥、`bridgeElapsedMs = 158.0s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第三次全项 `PASS`**：`G8.1` **`0` errors / `0` warnings**（`summarySqueezedOut=0`, `coreUnder80=0`, `minCoreAliveChars=88`）、`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`）、`G8.3` **`0` errors / `0` warnings**（`maxNodeDegree=77`, `maxContainerDegree=65`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`8.63s`）与 6 套回归测试（`v24-vector-bridge` 8/8、`c1-realm` 16/16、`v22-hybrid-graph-vector` 8/8 [`activation_p95 = 2.676 ms`]、`v23-qwen3-reranker` 8/8、`v26-opening-role-position` 6/6、`v3-year-summary-crisis` 14/14，共 **60/60 通过**）全绿。

## V4.0 阴阳平衡重建 · 阶段 5B 第一波 ＋ G8.2 SIMD 23.5× 加速（Milestone 8 · PR #24 `ad1f465`）交付事实（2026-12-30 · 20 并发 `< 200k` 一单即焚）

- **180 条零重叠扩展准标签/元泄漏/高频现代出戏词手写精修（横跨 13 批 `B02, B03, B07, B09, B11, B15, B16, B18, B20–B24`、68 份分片，含 103 位 `B20` 纯血六组件核心人物，0 脚本批量换词）**：
  - 全量 `123/123` 份微任务包（`20` 份非 B20 ＋ `103` 份单人 B20）均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #18–PR #23 已合入词条、零改原 `title`、零断链，且合片前完成全量不可变字段/`keys`/`body_json` 子键/公密 `>=6` 字重合深层审计（`issueCount = 0`，并同步校准 `戚墨霜` `body_json.voice` 保持 `min(3).max(5)` 精确 5 句 Schema 约束）。
  - **117/117 独立短命盲审 ＋ 80 份真实打回专修闭环**：全部 `14/14` 非 B20 包与 `103/103` 单人 B20 包经 `rev_s5b1_01..117` 五维独立盲审核验（`37` 首轮直接通过 ＋ `80` 份真实驳回并由全新一次性 `fix-5b1-*` 代理精准专修），外科级捕获并消除了三只手/独臂抓物/左手捻左腕/隔衣捻腕/坐姿靠肩高度/左右手面对面镜像等物理矛盾、`玄雪魄`「护猎场/保税源/老狐赔银重修」与 `巫蛮江`「长线税羊」等隐蔽魔道洗白残痕、`严清账`/`葛煮雪` 背景剧透与里层动机泄密、`任衔玉` 27 岁/15 年纪年算术与护体剑意十丈/三尺矛盾、`桑醉胭` 公密 6 字重合与高立领露锁骨冲突、`宁拂衣` 申酉戌时辰错位、`冷千刃` 补全第三组过渡渗透、`赵无忧` 密档玄铁古幡与黑铜阵旗材质冲突及大量隐性现代词/佛源词/AI 瞬切套词。
- **防矫枉过正温情实测遥测**：在阶段 5B 第一波全部 `180` 条词条中，非魔道（`127` 条凡人/正道/中立/天庭/地府）烟火温情信号由 `884` **升至 `1,430`（`+61.8%`，`1.618×`）**，魔道条目洗白伪善信号维持 **`0`**。
- **G8.2 全库余弦查重 `3x3` Wasm SIMD 23.5× 工程提速**：
  - 在 `apps/server/src/domain/lore/read/vector-bridge.ts` 导出 `scoreUpperTrianglePairs(vectors, dim, onPair)`（经 `apps/server/src/domain/lore/read/index.ts` 重导出），复用 `3x3` Wasm SIMD 瓦片核严格按行优先 `(i < j)` 顺序计算上三角余弦；
  - 接入 `scripts/validate_vector_rerank_g8.mjs` 的 `evaluateG8_2`，将全库 `13,917,203` 对 4,096 维余弦查重总耗时由 **~340s 压降至 `~14.5s`（`23.5×` 提速，数值逐对等价）**；在 `tests/v24-vector-bridge.test.ts` 新增 Case 8 严格行优先与数值一致性校验（`8/8` 通过）。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 11.139 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `180` 条、沿用 `21,334` 条、`0` pending、`32,683` 条跨品类语义桥、`bridgeElapsedMs = 144.1s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**连续第二次全项 `PASS`**：`G8.1` **`0` errors / `0` warnings**（`summarySqueezedOut=0`, `coreUnder80=0`, `minCoreAliveChars=88`）、`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`, `b22SameSlotMaxCosine = 0.8519`）、`G8.3` **`0` errors / `0` warnings**（`maxNodeDegree=77`, `maxContainerDegree=65`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`7.47s`）与 6 套回归测试（`v24-vector-bridge` 8/8、`c1-realm` 16/16、`v22-hybrid-graph-vector` 8/8 [`activation_p95 = 2.654 ms`]、`v23-qwen3-reranker` 8/8、`v26-opening-role-position` 6/6、`v3-year-summary-crisis` 14/14，共 **60/60 通过**）全绿。

## V4.0 阴阳平衡重建 · 阶段 5A ＋ G8.1 三连全绿（Milestone 7 · PR #23 `55d0348`）交付事实（2026-12-29 · 20 并发 `< 200k` 一单即焚）

- **207 条零重叠准标签/元泄漏/魔道保姆手写精修（横跨 19 批 `B01–B04, B06–B08, B11, B14–B24`、132 份分片，含 78 位 `B20` 核心人物，0 脚本批量换词）**：
  - 全量 `115/115` 份微任务包均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #18–PR #22 已合入词条、零改原 `title`、零断链。
  - **111/111 独立短命盲审 ＋ 86 份真实打回专修闭环**：全部 `207` 条（含全部 `78/78` 位 `B20` 纯血六组件人物与全部 `B21` `npc.md` 五模块原型）经 `rev-s5a-01..111` 六维独立盲审核验，真实驳回并由全新一次性代理逐一精修 `86` 份工单（修除 `海破涛`/`千灯夜饮刀社`/`章映扇`/`雷硫泉` 跨词条隐形魔道洗白、`公孙绛霓` 虚构「中天守誓一脉」与 `B11`/`B16` 冲突、`望舒照夜` 里层隐疾泄密与星石护符时序倒置、`瑶枢辞` 表里毁匙冲突与 `溟轻烟` 锚点打架、`上官云岫`/`洛微澜`/`傅天枢`/`姬灭劫`/`柏松涛`/`顾星野`/`长孙明烛`/`司命昭华`/`令狐裁岳` 等深层物理/空间/表里隔离细节，以及恢复误改原 `keys`、`血煞暗桩`/`凌青米` 正典纠偏与 G4 误触微修）。
- **防矫枉过正温情实测遥测**：在阶段 5A 全部 `207` 条词条中，非魔道（凡人/正道/中立/天庭/地府）烟火温情信号由 `768` **升至 `1,174`（`+52.9%`）**，魔道条目洗白伪善信号维持 **`0`**。
- **G8.1 `0/0` 工程修复与开局/种子/危机池同步 V4.0 对齐**：
  - `apps/server/src/domain/lore/read/embedding-text.ts` ＋ `tests/v23-qwen3-reranker.test.ts`：重构有界窗压缩策略以优先保活 `summary_compact` 与 `content_core`（无限窗 `world:embed` 零哈希抖动），彻底清零基线 `f2e1968` 遗留的 G8.1 告警，首次达成 **G8.1 + G8.2 + G8.3 全库三连绿灯**；
  - 同步清扫 `packages/shared/src/opening.ts`、`apps/server/src/domain/opening/index.ts`、`content/seeds/seed-entries.json` 与 `content/crisis-pools/{irregular,periodic}.json` 中残余 V1 口径、准标签与现代出戏词，保留全部测试锚定 ID、名称与地点标题。
- **全套门禁、4,096 维增量重嵌与回归单测实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 7.617 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `207` 条、沿用 `21,307` 条、`0` pending、`32,678` 条跨品类语义桥、`bridgeElapsedMs = 147.8s`）**；
  - `node scripts/validate_vector_rerank_g8.mjs`：**首次全项 `PASS`**：`G8.1` **`0` errors / `0` warnings**（`summarySqueezedOut=0`, `coreUnder80=0`, `minCoreAliveChars=88`）、`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`）、`G8.3` **`0` errors / `0` warnings**（`maxNodeDegree=77`, `maxContainerDegree=65`）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`7.14s`）与 5 套回归测试（`c1-realm`、`v22-hybrid-graph-vector`、`v23-qwen3-reranker`、`v26-opening-role-position`、`v3-year-summary-crisis` 共 **52/52 通过**）全绿。

## V4.0 阴阳平衡重建 · 阶段 4E（Milestone 6 · PR #22 `64e7989`）交付事实（2026-12-29 · 20 并发 `< 200k` 一单即焚）

- **131 条零重叠全域精准扫尾手写精修（横跨 20 批 `B01–B03, B05–B12, B16–B24`、85 份分片，含 31 位 `B20` 核心人物，0 脚本批量换词）**：
  - 全量 `57/57` 份微任务包均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #18–PR #21 已合入词条、零改原 `title`、零断链。
  - **51/51 独立短命盲审 ＋ 37 份真实打回专修闭环**：全部 `131` 条经 `rev-s4e-01..51` 六维独立盲审核验，真实驳回并由全新一次性代理逐一精修 `37` 份工单（修除 `燕栖岚` 三手并用、`燃心红莲魔仙` 正典失配、`百草药王谷` 与 `丹穴药谷` 混称、`封雪照` 时间线倒置与女角喉结穿帮、`慕容惊鸿` 孤刀游侠与魔宗界线及三石绳结闭环、`玄润脉` 越界青霄辖域、盐水潮蟹桶误兑淡水、`B20` 缺失每色 ≥2 条行动衍生与作者元指令泄漏等深层细节）。
- **防矫枉过正温情实测遥测**：在阶段 4E 全部 `131` 条词条中，非魔道（`118` 条）烟火温情信号由 `315` **升至 `452`（`+43.5%`）**，魔道（`13` 条）零洗白、零苦衷。
- **全套门禁与 4,096 维增量重嵌实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 7.954 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `131` 条、沿用 `21,383` 条、`0` pending、`32,710` 条跨品类语义桥、`bridgeElapsedMs = 140.2s`）**；`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`）、`G8.3` **`0` errors / `0` warnings**；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）与 `pnpm build:web`（`1,955` 模块、`8.24s`）全绿。

## V4.0 阴阳平衡重建 · 阶段 4D（Milestone 5 · PR #21 `83541a2`）交付事实（2026-12-29 · 20 并发 `< 200k` 一单即焚）

- **100 条零重叠全域精准波手写精修（横跨 21 批 `B01–B08, B10–B12, B15–B24`、80 份分片，0 脚本批量换词）**：
  - 全量 `34/34` 份微任务包均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写精修，零重叠于 PR #19/PR #20 已合入词条、零改原 `title`、零断链。
  - **25/25 独立短命盲审 ＋ 19 份真实打回专修闭环**：全部 `100` 条经 `rev-s4d-01..25` 六维独立盲审核验，真实驳回并由全新一次性代理逐一精修 `19` 份工单（修除「持牌/领引/清白/守规散修」「中立商行/坊市」「正道商旅」「保姆/兜底/过载」等标签泄漏与现代出戏词、补全跨条专名锚点与空间/阵营一致性，校正 `合欢水韵听琴阁`、`铁寒枪`、`沙明昭`、`赤砂回炉魔锻堂`、`太微巡界缉律使` 跨界执法边界等深层逻辑）。
- **防矫枉过正温情实测遥测**：在阶段 4D 全部 `100` 条词条中，非魔道（`99` 条）烟火温情信号由 `279` **升至 `376`（`+34.8%`）**，魔道（`1` 条）零洗白、零苦衷。
- **全套门禁与 4,096 维增量重嵌实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 8.646 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛、`averageDegree = 7.0559`）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `100` 条、沿用 `21,414` 条、`0` pending、`32,721` 条跨品类语义桥、`bridgeElapsedMs = 146.3s`）**；`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`）、`G8.3` **`0` errors / `0` warnings**；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `0` 违规）与 `pnpm build:web`（`1,955` 模块、`8.28s`）全绿。

## V4.0 阴阳平衡重建 · 阶段 4C（Milestone 4 · PR #20 `7f195c2`）交付事实（2026-12-29 · 20 并发 `< 200k` 一单即焚）

- **99 条零重叠深层连贯性与跨批隐形 `mo` 穿帮手写精修（横跨 21 批 79 份分片，0 脚本批量换词）**：
  - 全量 `30/30` 份微任务包均由一单即焚 `gemini-4-hydrogen-xhigh`（严格 `< 200k` tokens）逐条手写重构，合片阶段实施硬隔离守卫（严格排除 PR #19 已合入的 268 条 ID，精确落盘 `99` 条全新 Stage 4C 词条、零误覆写、零改原 `title`）。
  - 彻底清理南蛮及全域 25+ 处隐形魔道/黑市暗桩穿帮（`银苔漂茧蛊寨`/`夏鸣蝉`/`巫绛藤`/`蓝阿铮`/`凌木匠`/`蒙长篙`/`巫蛮江`/`阮桑绳`/`蒙合香`/`莫夜萤`/`桐油守灯浪客剑`/`赤珊卷涛鞭诀`/`盐雾浪潮醉弦舫`/`蓝青酒`/`龙砚锤`/`红莲螺灯引潮舞社`/`莲台暗骰坊`/`姚花缎`/`龚青岩`/`苏织雾`/`陶蝶衣`/`连破夜`/`巫药姑`/`霍识药`/`颜红莲`/`封映铃` 等）与 `卸兵坪无差别接魔`/`界碑亭正魔校图`/`通天雄关正魔百艺互考`/`暗渠清账茶会魔桩入舱` 等深层和稀泥残痕。
  - **20/20 独立短命盲审 ＋ 14 轮真实打回专修闭环**：全部 `99` 条经 `rev-s4c-01..20` 六维独立盲审核验，真实驳回并由全新一次性代理逐一精修 `14` 份工单（修除 `太微玄冰宫` 山麓/山腰动线冲突、`通天雄关` 关内/瓮城边界打架、`界碑亭骨哨校图` 跨条锚点错名与道具跳接、`青竹寄剑阁` 定语错挂与香囊穿帮、`水坞木机巧修传` 霍识药防线漏洞、`彭茶青`/`严和娘`/`邵康斋`/`谈青竹` 标签直贴与锚点遗漏等）。
- **防矫枉过正温情实测遥测**：在阶段 4C 全部 `99` 条词条中，非魔道（凡人/正道/中立/天庭/地府 `92` 条）烟火温情信号由 `133` **升至 `214`（`+60.9%`）**，魔道（`7` 条）零洗白、零苦衷。
- **全套门禁与 4,096 维增量重嵌实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 9.05 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（精确增量新嵌 `99` 条、沿用 `21,415` 条、`0` pending、`32,715` 条跨品类语义桥、`bridgeElapsedMs = 150.7s`）**；`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`）、`G8.3` **`0` errors / `0` warnings**；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）与 `pnpm build:web`（`1,955` 模块、`7.66s`）全绿。

## V4.0 阴阳平衡重建 · 阶段 4A + 4B ＋ SIMD 加速（Milestone 3 · PR #19 `f31b2fa`）交付事实（2026-12-29 · 10→15→20 并发 `< 200k` 一单即焚）

- **全 24 批深层残痕与跨批隐形 `mo` 穿帮外科精修（268 条词条 ＋ 60 条图谱元信息，0 脚本批量换词）**：
  - **阶段 4A（147 条深层隐藏残痕）**：`37/37` 份微包全部由一单即焚 `gemini-4-hydrogen-xhigh` 手写精修，经 `34/34` 份独立短命盲审（`rev-s4a-01..34`）逐条核验，真实打回并由全新一次性代理精修 `5` 份工单（修除错别字、五行失配、`乔星澜`/`周瑾瑜`/`沈百草`/`秦挽光` 细节穿帮与选项剧透）。
  - **阶段 4B（121 条深层回声与跨批隐形 `mo` 穿帮）**：`36/36` 份微包覆盖 `同醉碑堤`/`陆星沉备姜枣`/`正魔百年旧盟`/`云渡同席`/`天河同舟` 等高引用回声及跨批隐形 `mo` 友邦穿帮（精准纠偏 `范兰芷`/`叶幽璃`/`陆星沉`/`苏辞月`/`晏灯舟`/`柳寒衣`/`寒烬霜`/`荆淬棠`/`东浪无拘堂`/`青灯断墨侠剑堂`/`余烬红笺情医馆`/`封映铃` 等并同步修补 `谢晚笛`），保留全部高引用原 `title` 零断链；经 `22/22` 份独立盲审（`rev-s4b-01..22`）逐条核验，真实打回并由全新一次性代理精修 `10` 份工单（含 `苏辞月` 去傲娇软化与白虹城切磋穿帮、`谢清辞` 铭文统一、`蒋青松` 纪年时间线纠偏、`同醉碑堤夜伴书车` 听钟茶寮跨地穿帮、`镜水茶焙坊` 摘清污名等）。
  - **全库 60 条残余 `canon_facts / lore_relations` 图谱元信息手写对齐**：由 3 名一单即焚代理手写重写跨 `B02–B24` 分片的 60 条旧版 V1 `正魔一体/正魔并炉/正魔同席/互赠烈酒/正魔百年旧盟` 图谱元信息，图谱节点 ID 与边连接关系 100% 原样保留。
- **防矫枉过正温情实测遥测**：在阶段 4A + 4B 全部 `268` 条（横跨全 24 批 `187` 份分片）词条中，非魔道（`247` 条）烟火温情信号由 `402` **升至 `617`（`+53.5%`）**，魔道（`21` 条）零洗白、零苦衷。
- **纯工程星簇向量桥加速（`3x3` Wasm SIMD 瓦片核 ＋ 精确同类前导跳步）**：
  - 在 `apps/server/src/domain/lore/read/vector-bridge.ts` 新增零依赖内联 `3x3` Wasm SIMD 瓦片点积核（9 个 `v128` 累加器零寄存器溢出）与 `firstDiffCat` 同类跳步表，在 `tests/v24-vector-bridge.test.ts` 新增 Case 7 奇偶尾部与交错品类精确一致性单测（**7/7 通过**）；
  - 独立基准（`N=2000, dim=4096`）实测 `919.3 ms`（约 `3.8×` 加速）；生产全库 `21,514 × 4,096` 节点（含 20 代理并行 CPU 负载下）`world:embed` 语义桥建图耗时由 `401s` 降至 **`150.3s`（端到端 `2.67×` 提速）**。
- **全套门禁与 4,096 维全量复验实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 8.985 ms`）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（新嵌 `268` 条、`0` pending、`32,691` 条跨品类语义桥）**；`G8.2` 全库 `13,917,203` 对余弦 **`0` errors**（`b20FemaleMaxCosine = 0.7992`）、`G8.3` **`0` errors / `0` warnings**；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）、`pnpm build:web`（`1,955` 模块、`8.36s`）与 `pnpm vitest run tests/v24-vector-bridge.test.ts`（`7/7`）全绿。

## V4.0 阴阳平衡重建 · 阶段 2 + 3 + 3B（Milestone 2）交付事实（2026-12-29 · 10 并发 `< 200k` 一单即焚）

- **全量外科手写精修与独立盲审闭环（严禁脚本批量换词、严禁长命复用污染上下文）**：
  - **阶段 2（魔道宗门/反派/正魔圆融外科精修）**：`43/43` 份微包（`188` 条）全部由一单即焚 `gemini-4-hydrogen-xhigh`（10 并发、单包 `<= 28k` 字）手写完成，经 `25/25` 份独立短命盲审（`rev-s2-01..25`）逐条核验，真实驳回并由全新返修代理逐一精修 `18` 份工单（含纠正 6 名误伤凡人/正道 NPC、恢复 `殷极光` `body_json`、同步 `s2_B21_37` 地点绑定等）。
  - **阶段 3（破境代价/秘境险恶/天庭地府克制边界）**：`28/28` 份微包（`111` 条）手写完成，经 `10/10` 份独立短命盲审（`rev-s3-01..10`）核验并由全新返修代理精修 `5` 份驳回工单；废除前六境无伤缓退、九大秘境安全公园、天庭微服保姆兜底与地府照心镜一键共情度化，确立「幽冥照心镜湖外堤茶亭温情 / 黑柳桩外幽冥业镜刑壁四等实刑」阴阳分区。
  - **阶段 3B（42 项更名全库跨批同步与因果真修）**：手写精修全部 `31` 份跨批同步微包（`144` 条引用项，覆盖全部 42 项正名与 `照心暖亭太微沉铁试心阵` / `兵戈五支心火运转谱与边关冷约防式` 裁决更名），经 `20/20` 份独立盲审（`rev-s3b-01..20`）核验并由全新返修代理精修 `9` 份驳回工单（含平反误黑化的正道「北海玄铁狱旧脉」、修正鲲鹏渡老匠误修魔门毒诀、剔除平反殿托梦指点物证自相矛盾等）；最终覆盖 **441 条**不重复核心词条、横跨 **全 24 批（`B01–B24`）202 份分片**，全部 42 项旧名全库 `21,514` 条残留数 **`0`**。
  - **G4/G6/G8 实测修补与工具链加固**：加固 `scripts/v4_pipeline.mjs`（`validate-output` 硬校验原始顶层键与 `body_json` 全子键零缺失）；在 `content/canon-mapping.json` 登记 20 项 V4.0 正典公开世界观词条（严守 `渡魂铃印`/`长明分焰`/`玄冰与孤星双生宿缘`/`太古水府` 等真实密辛零放宽）；由 6 名短命代理手写修复 17 条 G4 表里隔离/禁词条目、1 条 G6 里层 8 字窗重合（`beast.zhongtian.yaochi_azure_messenger_bird`）与 1 条 G8.2 语义撞车（`underworld.zhongtian.m4_b10_07_05`，将同品类余弦自 `0.8806` 拉开至 `<= 0.8681`）。
- **防矫枉过正温情实测遥测**：在全部 441 条改动词条中，非魔道（凡人/正道/中立/天庭/地府 `345` 条）正文烟火温情信号由 `439` **升至 `638`（`+45.3%`）**；魔道（`97` 条）洗白伪善信号由 `109` 降至 `94`，真正做到「温情更厚重、魔道更凌厉」。
- **全套门禁与 4,096 维全量复验实测**：
  - `node scripts/check_v4_balanced.mjs --all --fail-on-warn`：**`PASS`**（`scanned=21338`, `Q1–Q6` 全 `0` errors / `0` warnings）；
  - `pnpm lore:index -- --check`：**`PASS`**（`21,514` 条、`24` 批、`262/262` 槽位）；
  - `pnpm lore:validate -- --all --milestone M4 --gates 1-6`：**`PASS`**（第 1–6 关全绿，公开全文检索 `p95 = 7.998 ms`；B10 二次精修后定向 `G1–G6` 复验亦全绿）；
  - `node scripts/validate_m1_graph_g7.mjs --all --milestone M4 --strict`：**`PASS`**（`G7.1–G7.6` 全绿，`75,432` 标准关系边、`0` 野谓词、`0` 孤岛）；
  - `pnpm world:build` ＋ `pnpm world:embed`（`Qwen/Qwen3-Embedding-8B`, `dim=4096`）：**`21,514 / 21,514` 全量完成（`0` pending，`32,686` 条跨品类语义桥）**；`G8.2` 全库 `13,917,203` 对余弦查重 **`0` errors**（B10 复验最高 `0.8681 < 0.88`）、`G8.3` **`0` errors / `0` warnings**（注：基线 `f2e1968` 既有的 `G8.1` `summary_squeezed_out` 将随阶段 4 统筹清理）；
  - `pnpm typecheck`、`pnpm lint:deps`（`345` 模块 / `1,721` 依赖 / `0` 违规）与 `pnpm build:web`（`1,955` 模块、`10.74s`）全绿。

## V4.0 阴阳平衡重建 · 阶段 0+1（Milestone 1 · PR #17 `4cc6f48`）交付事实（2026-12-28 · 基于 `f2e1968` 从零重建）

- **彻底回滚与防污染防矫枉过正体系落地（阶段 0）**：
  - 将本地与远端 `main` 彻底回滚至原始起点 `f2e1968`，全面清退旧长命代理与旧补丁；
  - 修订 [AGENTS.md](./AGENTS.md) 并落盘 [V4平衡重构与10并发短命代理工作流.md](./规划提案/V4平衡重构与10并发短命代理工作流.md)、[scripts/v4_pipeline.mjs](./scripts/v4_pipeline.mjs) 与 [scripts/check_v4_balanced.mjs](./scripts/check_v4_balanced.mjs)：确立 **「温情与令人向往的人性为核、恶执魔道与真实代价为锋」** 阴阳平衡契约（绝不误伤凡人/正道正常温情）、单代理硬控 **`< 200k` tokens 一单即焚**（`<= 24k–28k` 字自包含微包，禁止读整包、禁止写脚本批量换词）、**10 并发 `gemini-4-hydrogen-xhigh`** ＋ **独立短命盲审四维打分打回重做**机制。
- **全部十三卷《世界观正典/00–12》根基手写精修与双轮独立盲审 0/0（阶段 1）**：
  - 将 `世界观正典/00–12` 拆为 22 份 `<= 23.9k` 字微包，由 22 名一单即焚 `gemini-4-hydrogen-xhigh` 代理手写精修，并经 7 名一审盲审代理（检出并打回 9 处跨卷微差与槽位遗漏）＋ 9 名返修代理 ＋ 3 名二审终核盲审代理全员 `5/5/5/5 PASS` 后原子合盘；
  - **温情底色完整守护**：一字不改保留十行《昆仑问道原天碑铭文》，完整保留凡人烟火、四时节气、冬至岁灯夜、丹穴免诊碑免费煎药、渔翁赠茶、雪道暖亭热雪茶、忘川清尘茶涤痛留至情记忆与《三生轮回契》心甘情愿重许等全书核心温度；
  - **四类结构病灶彻底根治**：确立执念正/灰/负三色中性光谱；废除「正魔圆融/正魔一体/百年同醉/镇岳赤霄互赠烈酒/燃心红莲魔仙不伤无辜/孤星收孤寮与融路义举/护猎场/保税源」并统一全卷西荒古谣「宁碎赤戟焚傲骨，不向星外低头颅」、镜水断剑碑「自此剑分青与月，同门恩义付寒波」与燕狂澜兽潮夺丹强征口径；废除「前六境温和缓退绝不损根基」「九大秘境安全公园与照心冰窟寒不伤生」「巡天微服保姆兜底」「照心镜一键共情度化」，改立「太微巡界缉律使 / 幽冥司律使（云渡不惊仅裁四重跨界禁法）」与「幽冥业镜照罪行刑」；全十三卷 173 处破折号 `——` 清零；
  - **确定性门禁实测**：`node 世界观正典/validate_canon.mjs --build-index && node 世界观正典/validate_canon.mjs` **`PASS`（`12/12` 卷、`183,936` 实词、`262/262` 词条、`262/262` 槽位、`0` error / `0` warning）**；`node scripts/check_v4_balanced.mjs --canon --fail-on-warn` **`PASS`（`Q1–Q6` 全 `0` error / `0` warning）**；`pnpm lore:index --check`、`pnpm typecheck` 与 `pnpm lint:deps` 全绿。

---

## V3.3 当前接手点（上游基线 `f2e1968` 原文留存）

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
