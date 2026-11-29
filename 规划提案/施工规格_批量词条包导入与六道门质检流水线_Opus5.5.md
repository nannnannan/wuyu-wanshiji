# 施工规格：批量词条包导入与六道门质检流水线（Opus 5.5）

> 文档状态：**`locked-for-codex`**：驾驶员已拍板"先搭词条质检流水线"，本规格可直接交 Codex（`gpt-6.2-sol` / `max`）落地
> 编制：arch-opus-ctx · 2026-11-29 · 纯净工程语境（未阅读 `世界观正典/` 正文卷，只核查了 `canon_index.json` 的键结构与 `SLOT:` 列表）
> 需求来源：`规划提案/批量词条生成总计划_按品类分批_NeonXHigh.md` §1–§2、§4、§7（以下简称"Neon 总计划"）
> 硬边界：本文只是规划，**没改任何代码、测试、种子或正典**。文中"现状"一律对应到源码行号；所有验收都是离线自动化证据，**不代表驾驶员验收**。

---

## 0. 一页结论

1. **要做什么**：一条离线、确定性的词条包流水线，由四个命令组成：
   - `lore:merge`：把一个批次的所有分片合并成整批文件；
   - `lore:validate`：一条命令跑完 6 道门；
   - `lore:index`：刷新三张只读索引表，供写手查重和挂上游 ID；
   - `world:build`：把"十二册正典 + 已有词条包"一次性组装成正式世界库。

   全程不联网、不调用付费模型；正典、旧种子和 `素材/` 一字不动。
2. **核心设计**：
   - 词条包以"种子来源"身份入库，另用 world-v3 新增的**来源账本表**标明它来自哪个批次；
   - 正典导入与词条包入库**合并到同一个写事务**，作用域树一次推导完成，不会出现"导了包却没长出地点作用域"的中间态；
   - 第 6 关的沙盒试导入与正式 `world:build` **共用同一个组装函数**，保证"沙盒过了，正式就一定过"。
3. **必须先纠正上游规划的 4 处理解偏差**（都已对照源码确认，详见 §1.3）：
   - ① `canon-mapping.json` 的 `leakTerms.deny` 实际有 **49** 条（不是 48），而且它的含义是"**永远不算剧透词的公开短语白名单**"，不是禁词表。如果拿它去硬拦公开字段，会误杀"兄弟袍泽""父母骨肉亲情"这类正当的公开价值词。第 4 关真正的剧透硬词来源，是正典导入时算出来的 `lore_secrets.leak_terms`。
   - ② `secret_gate.profiles` 是**白名单**：没列进去的角色永远打不开这条里层，即使天道裁判已经给了解锁旗标也不行（`secret-gate.ts` L108）。所以凡是 profiles 不含任何前台视野角色的里层，必须在 pack-meta 中显式声明为"永封"。
   - ③ `relationMin` 只对人物类词条有意义：系统按"玩家与该词条 ID 的关系"判定（`secret-gate.ts` L118-122），写在地点或功法上就永远打不开。
   - ④ Zod 的 `preprocess` 会把旧境界值（如 `lianqi_3`）、旧法宝等级（`faqi` / `natal`）**静默归一**，导致 Schema 校验发现不了。第 1 关必须先对原始 JSON 做一次扫描。
4. **施工节奏**：3 个垂直切片：
   - P1：契约、注册表、合并与索引；
   - P2：第 1–5 关；
   - P3：world-v3 增量、组装重构、第 6 关与 `world:build` 衔接。

   每片都必须 `pnpm verify` 全绿。

---

## 1. 现网核对结果（源码事实）

### 1.1 可直接复用的部件

| 部件 | 位置 | 本流水线如何用 |
|---|---|---|
| `SeedBundleSchema` / `SeedEntrySchema`（strict、按品类判别联合、`validateEditorial` + `validateSecret`） | `packages/shared/src/lore.ts` L142-193 | 第 1 关的 Schema 主体，原样复用 |
| 24 品类 `SEED_CATEGORY_CODES` + 14 正典品类 | `taxonomy.ts` L7-22 | 批次注册表的品类来源 |
| 品类 `body_json` 严格表（含旧值 `preprocess` 归一） | `body.ts` L30-79 | 第 1 关；另需加原始值预扫（偏差④） |
| `ScopeMemberSchema` / `ScopeIdSchema` | `scope.ts` L5, L21 | `pack-meta.scope_members` 直接复用 |
| `AGENT_ROLES`（21）与 `ProfileIdSchema`（= 21 + 7 个旧 ID） | `agents.ts` L3-9；`common.ts` L15 | 第 1 关要求比 Schema 更严：词条包只准写 21 个现代角色 |
| `RelationStageSchema`（10 阶） | `state.ts` | `relationMin` 校验 |
| `RealmVisibilitySchema` 0..12 | `realm.ts` | 原样 |
| 种子发布（版本递增、历史快照、表里分表写入、`defer_foreign_keys`） | `domain/lore/write/publish-seed.ts` L41-135 | 拆出"事务内阶段函数"供组装复用 |
| 正典导入（计划→应用、增量、引用分层、槽位、作用域推导、剧透词抽取、原子重建与锁） | `domain/lore/write/canon-import.ts` L115-389 | 重构为"事务内阶段 + 组装器"（§4） |
| 剧透词抽取（自动机线性扫描、≥3 字、文档频率 <5%、每条 ≤12） | `canon-mapping.ts` L160-208 | 词条包里层的剧透词复用同一算法 |
| 作用域推导（L2 地点 / 势力由 `location_city`、`secret_realm`、`sect_force` 自动长出） | `scope-tree.ts` L54-131；`content/scope-tree.json` `derive` | 词条包 B07/B08/B11 入库后**自动**成为 L2 作用域；pack-meta 的显式成员作为附加输入 |
| 关键词自动机 `KeywordAutomaton` | `domain/lore/read/automaton.ts` | 第 4 / 5 关的线性扫描 |
| 依赖巡检：`secret-capability-allowlist`、`public-context-no-secret-capability`、`single-ledger-writer-raw-db`、`context-readonly` | `.dependency-cruiser.cjs` | 流水线**不得**导入 `read/secret.ts`；CLI 只能经 `repository.ts` 拿到写能力 |
| `check-secret-imports.ts` / `check-writer-exports.ts` | `scripts/` | 不改；新代码必须照样通过 |

### 1.2 现网与需求之间的缺口

| # | 缺口 | 证据 |
|---|---|---|
| G1 | world 库无法区分"旧测试种子"和"词条包"（两者都会是 `source='seed'`），而正式世界库与沙盒都要求**不混入旧 37 条种子** | world-v2 `source IN ('seed','canon')`；`canon-import.ts` L337 重建时必导旧种子 |
| G2 | 正典导入和种子发布各自开 `BEGIN IMMEDIATE`，不能嵌套；词条包引用正典 ID（外键），正典的作用域推导又要读到词条包，**两者必须在同一事务里** | `infra/db/transaction.ts`；`canon-import.ts` L218-297 |
| G3 | 正典导入每次都**全量重推** `scope_members`，不在推导结果里的成员会被删掉（`delta.remove`）。pack-meta 的显式成员如果不进推导输入，下次 `canon:import` 就会被清掉 | `canon-import.ts` L149-150、L285 |
| G4 | 剧透词抽取把所有种子的公开文本都当作"公开语料"。如果词条包的公开文本写到了某个正典密辛词，这个词会被**静默降级**、不再算剧透词 | `canon-import.ts` L145；`canon-mapping.ts` L192/L204 |
| G5 | 旧种子 `lore_secrets.leak_terms` 恒为 `'[]'`，词条包里层没有剧透词防线 | `publish-seed.ts` L78-80 |
| G6 | `canon_slots.status / filled_by` 从未被写入 | world-v2；`canon-import.ts` L273-277 |
| G7 | 不存在任何"批次 / 波次 / 里程碑 / 槽位归口"的机器可读定义 | — |

### 1.3 对 Neon 总计划与任务简报的纠偏（Codex 以本节为准）

| 上游表述 | 源码事实 | 本规格的处理 |
|---|---|---|
| "零命中 `canon-mapping.json` 全部 48 条 `leakTerms.deny`" | 实际 **49** 条；`canon-mapping.ts` L165 把 `deny` 当作"从剧透词候选里剔除"，也就是**公开短语白名单** | 第 4 关：`deny` 用作**误报白名单**；真正的硬词来自正典导入算出的 `lore_secrets.leak_terms` + 各批的 `leak_terms_guard` |
| 里层真史类 `profiles` 只写 `["tiandao_judge","probe.undercurrent","macro.tiandao","council.world"]` | 全里视野角色读里层**根本不看 gate**（`secret.ts` `read()` 按区域策略直读）；gate 只控制"前台解锁路径"。profiles 不含前台角色，就**永远解不开**（`secret-gate.ts` L108 先于旗标判定） | 允许这样写，但该条必须列入 `pack-meta.sealed_secrets`（表示有意永封），否则第 1 关报错 `G1.gate_never_unlockable` |
| `relationMin` 用于"核心人物深层执念" | 系统只按"玩家 ↔ 该词条 ID / 其实体 ID"的关系判定 | `relationMin` 仅允许出现在 `npc_core` / `npc_archetype` / `spirit_beast`；其他品类报 `G1.relation_min_non_person` |
| `realm_visibility`、品阶直接"严格 Zod 强校" | `RealmStageSchema` / `TreasureGradeSchema` 带 `preprocess`，旧值会被静默改写 | 第 1 关先对**原始 JSON** 预扫旧值（§6.1） |

---

## 2. 严格边界与零回归

1. 依赖与巡检：
   - `depcruise`、`check-writer-exports.ts`、`check-secret-imports.ts` 必须全绿；
   - 流水线任何模块**禁止**导入 `domain/lore/read/secret.ts`。第 6 关验证"前台读不到里层"时只走公开读取链路，比对的里层原文直接来自词条包文件本身。
2. 禁止修改：`世界观正典/**`、`content/seeds/seed-entries.json`、`素材/**`。`content/canon-mapping.json`、`scope-tree.json` 本切片也不改（只读）。
3. 全部命令离线、确定性执行：
   - 不发任何网络请求；
   - 同样的输入，重跑产物逐字节相同（排序规则见 §3.4）；
   - 时间戳只出现在审计报告的"本次运行"小节，以及 world 库的 `imported_at` 列。
4. 现有测试只允许语义等价改写，已知受影响的位置：
   - `tests/db.test.ts` L89/92/119/138：`schemaVersion: 2` 改为 3；
   - `tests/db.test.ts` L145：用 `user_version = 3` 模拟"未来版本"，须改为 4；
   - `tests/c2-canon-import.test.ts` L392：`schemaVersion: 2` 改为 3。

   其余凡调用 `runCanonImport(..., { rebuild: true })` 的测试，**保持旧行为**：库函数默认仍导入旧种子（§4.3）。

---

## 3. 数据契约（`packages/shared/src/lore-packs.ts`，新增并从 `index.ts` 导出）

### 3.1 目录与文件命名

```text
content/lore-packs/
├── _index/                         # lore:index 产物（只读、可提交、无正文、无里层）
│   ├── upstream-ids.json
│   ├── title-registry.json
│   └── slot-progress.json
├── _rules/                         # 第 4 关的规则与全局白名单（人工维护）
│   ├── lint-rules.json
│   └── lint-allow.json
└── B07_location_city/
    ├── pack-meta.json
    ├── bundle.json                 # lore:merge 产物
    ├── shards/S01_m1_<slug>.bundle.json …
    └── review/B07_audit.md         # lore:validate --write-audit 追加写入
```

- 批次目录名 `^B(0[1-9]|1[0-9]|2[0-4])_<category>$`，category 必须等于注册表登记的品类；
- 分片文件名 `^S(\d{2})_m([1-4])_([a-z0-9_]{1,40})\.bundle\.json$`（片号、里程碑、slug）。

### 3.2 分片与整批文件

- 内容 = 纯 `SeedBundleSchema`（顶层只能有 `entries`、`lore_relations`、`canon_facts`）。
- **保持作者原样**：合并时不把默认值展开写回（详见 §5.1），因此分片与整批文件的语义完全相同。

### 3.3 `PackMetaSchema`

```ts
export const BatchCodeSchema = z.string().regex(/^B(0[1-9]|1[0-9]|2[0-4])$/u);
export const WaveSchema = z.enum(['W1', 'W2-A', 'W2-B', 'W3-A', 'W3-B', 'W4', 'W5-A', 'W5-B', 'W6']);
export const MilestoneSchema = z.enum(['M1', 'M2', 'M3', 'M4']);
export const CanonSlotIdSchema = z.string().regex(/^SLOT:WY-V\d{2}-[A-Z]{3}-\d{3}-[A-Z]+$/u); // 实测 262 个，后缀 41 种
export const ShardFileSchema = z.string().regex(/^S(\d{2})_m([1-4])_([a-z0-9_]{1,40})\.bundle\.json$/u);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
export const LintRuleIdSchema = z.enum([
  'leak_term', 'guard_term', 'banned_hard', 'banned_soft', 'cleaning_artifact', 'admin_division', 'numeric_grade',
  'xuanhuang_grade', 'legacy_prototype', 'forbidden_theme', 'modern_slang', 'ascii_abbrev', 'disambiguation',
]);

export const PackMetaSchema = z.strictObject({
  schema_version: z.literal(1),
  batch_code: BatchCodeSchema,
  category: z.enum(SEED_CATEGORY_CODES),
  wave: WaveSchema,
  milestones_completed: z.array(MilestoneSchema),       // 必须是 [], [M1], [M1,M2] … 这样的前缀序列
  shards: z.array(z.strictObject({
    file: ShardFileSchema, shard_no: z.int().min(1).max(99), milestone: MilestoneSchema,
    entries: z.int().min(1), sha256,                      // entries 取值范围由注册表 shardSize 决定（默认 20..50）
  })),
  bundle_sha256: sha256.nullable(),                      // 未合并时为 null
  scope_members: z.array(ScopeMemberSchema).default([]),
  slot_bindings: z.array(z.strictObject({
    entry_id: LoreIdSchema, fills_slot: CanonSlotIdSchema, canon_ref: CanonIdSchema,
  })).default([]),
  leak_terms_guard: z.array(z.strictObject({            // 按条目登记：该条里层的私有硬词
    entry_id: LoreIdSchema, terms: z.array(NonemptyStringSchema).min(1).max(24),
  })).default([]),
  canon_counterparts: z.array(z.strictObject({           // 本包条目与正典条目是同一主体（如正典群像的可玩卡）
    entry_id: LoreIdSchema, canon_ref: CanonIdSchema,
  })).default([]),
  sealed_secrets: z.array(LoreIdSchema).default([]),     // 有意永封：前台永不解锁的里层（见 §1.3）
  lint_allow: z.array(z.strictObject({
    rule: LintRuleIdSchema, term: NonemptyStringSchema, entry_id: LoreIdSchema.optional(), reason: NonemptyStringSchema,
  })).default([]),
});
```

> pack-meta 中的 `leak_terms_guard` 与 bundle 中的 `content_secret` 属于**里层材料**。其他批次写手的输入白名单不得包含它们；写手只读 `_index/`。

### 3.4 `_index/` 三张只读总表（确定性、无正文、无里层）

```ts
const IndexHeader = { schema_version: z.literal(1), canon_index_sha256: sha256, packs_digest: sha256 } as const;
export const UpstreamIdsSchema = z.strictObject({ ...IndexHeader,
  entries: z.array(z.strictObject({
    id: LoreIdSchema, title: NonemptyStringSchema, category: CategoryCodeSchema, source: z.enum(['canon', 'pack']),
    batch_code: BatchCodeSchema.nullable(), milestone: MilestoneSchema.nullable(),
    region: RegionSchema, alignment: z.enum(['zheng','zhongli','mo','tianting','difu','none']).nullable(),
    location_id: LoreIdSchema.nullable(), faction_id: LoreIdSchema.nullable(),
    scope_id: ScopeIdSchema.nullable(),                  // 若本条会长成 L2 作用域，给出其作用域 ID
  })),
  batches: z.array(z.strictObject({ batch_code: BatchCodeSchema, milestones_completed: z.array(MilestoneSchema), entries: z.int() })),
});
export const TitleRegistrySchema = z.strictObject({ ...IndexHeader,
  ids: z.array(LoreIdSchema),
  titles: z.array(z.strictObject({ norm: z.string(), title: z.string(), id: LoreIdSchema })),
  primary_keys: z.array(z.strictObject({ norm: z.string(), key: z.string(), id: LoreIdSchema })),
  person_names: z.array(z.strictObject({ norm: z.string(), name: z.string(), id: LoreIdSchema })),
  reserved: z.array(z.strictObject({ norm: z.string(), name: z.string(), reason: z.literal('legacy_seed') })),
});
export const SlotProgressSchema = z.strictObject({ ...IndexHeader,
  total: z.literal(262), bound: z.int().min(0).max(262),
  slots: z.array(z.strictObject({
    slot_id: CanonSlotIdSchema, canon_ref: CanonIdSchema, owner_batch: BatchCodeSchema,
    direction: z.string(), direction_masked: z.boolean(),
    status: z.enum(['open', 'bound']), entry_id: LoreIdSchema.nullable(),
  })),
});
```

**确定性规范**：

1. 数组排序：
   - 按 `id` / `norm` / `slot_id` 的 **UTF-16 码元序**（`a < b ? -1 : 1`，与 `publish-seed.ts` 的 `keyCompare` 一致），不使用 `localeCompare`；
   - `batches` 按 `batch_code` 排序。
2. 输出格式：`JSON.stringify(value, null, 2) + '\n'`。对象键顺序严格按 Schema 字段声明顺序输出，由 `canonicalize()` 统一处理。
3. 不写入时间戳。`packs_digest` = 所有批次（按 batch_code 排序）的 `sha256(bundle.json)` 与 `sha256(pack-meta.json)` 拼接后再取 sha256。没有任何批次时，用空串的 sha256。
4. 归一化：`norm = NFKC → 去除所有 \p{Z}\p{Cf} 及中英文标点 → 小写`。
5. 安全过滤：
   - `upstream-ids` 只收 `status='canon'` 的条目；
   - 正典条目的 `title` 是公开字段，可以收录；
   - `slot-progress.direction` 取自 `canon_slots.direction`。凡命中任一正典或包内 `leak_terms` 的方向文本，整句替换为 `"（方向含未解锁密辛，向批次编审索取）"`，并置 `direction_masked: true`。
6. `reserved` = 旧 37 条种子的标题与人名（防止新批次抄用旧原型名），只写名字，不写正文。

### 3.5 批次静态注册表与槽位归口表

```ts
export interface BatchSpec {
  code: string; category: SeedCategoryCode; division: Division; wave: Wave;
  dependsOn: readonly string[];                       // 可直接引用的上游批次（闭包）
  idPrefix: string;                                   // 如 'loc'；完整 ID 规则见下
  idRegionSegment: 'region' | 'zhongtian_only';       // B09/B10 只允许 'zhongtian'
  fixed?: { region?: Region; alignment?: 'tianting' | 'difu' | 'none' };
  milestones: Record<Milestone, { entries: number; shards: number }>;  // 各阶增量
  shardSize: { min: number; max: number };            // 默认 20..50
  alignmentQuota?: { field: 'alignment' | 'body.path'; buckets: readonly [string, string, string];
                     ratio: readonly [4, 1, 2]; targetM4: readonly [number, number, number] };
  // QuotaBucket = Region ∪ {'waihai'}。配额以"桶组"表达：每组是若干桶的并集，组与组互不相交；
  // 原文只给合并数时就写成合并组（如 ['global','waihai']），绝不替作者拆数。未出现在任何组中的桶配额视为 0。
  regionQuotaM4?: readonly { buckets: readonly QuotaBucket[]; count: number }[];
  regionQuotaEnforced: boolean;                       // r2 裁定：仅 B11/B16/B20/B21 为 true；B15 无地域配额（只硬卡 4:1:2）
  flavorProb: boolean;                                 // 仅 B24
  forbidTreasureGrades?: readonly TreasureGrade[];     // B16: ['zhenjie']
}
export const LORE_PACK_BATCHES: readonly BatchSpec[] = [ /* 24 行 */ ];
export const SLOT_OWNERSHIP: Readonly<Record<string, readonly string[]>> = { /* 批次 → 正典条目 ID 区间 */ };
export function expandSlotOwnership(): ReadonlyMap<CanonId, string>;   // 正典条目 → 归口批次
```

**24 行注册表（数值逐字转录自 Neon 总计划 §4.2；区域配额由 Codex 从其 §5–§6 各批"抬头 / 全盘精确配额"行转录）**：

| 批次 | 品类 | 波次 | dependsOn（批次闭包） | ID 前缀 | M1 / M2 / M3 / M4 条（片） | 总计 | 4:1:2 口径 |
|---|---|---|---|---|---|---|---|
| B01 | law_cosmology | W1 | — | `law` | 24(1) / 36(1) / 40(1) / 40(1) | 140(4) | — |
| B02 | realm_tribulation | W1 | — | `realm` | 30(1) / 50(1) / 60(2) / 70(2) | 210(6) | — |
| B03 | obsession_heart | W1 | — | `heart` | 35(1) / 65(2) / 80(2) / 100(2) | 280(7) | — |
| B04 | calendar_custom | W1 | — | `custom` | 48(2) / 96(2) / 126(3) / 150(3) | 420(10) | — |
| B05 | currency_trade | W1 | — | `economy` | 25(1) / 45(1) / 50(1) / 50(1) | 170(4) | — |
| B06 | natal_talent | W1 | — | `talent` | 42(2) / 68(2) / 80(2) / 90(2) | 280(8) | — |
| B07 | location_city | W2-A | W1 | `loc` | 140(5) / 320(8) / 480(11) / 660(14) | 1600(38) | — |
| B08 | secret_realm | W2-B | W1, B07 | `secret` | 54(2) / 106(3) / 160(4) / 220(5) | 540(14) | — |
| B09 | celestial_court | W2-B | W1, B07 | `court` | 30(1) / 60(2) / 80(2) / 110(3) | 280(8) | 固定 `zhongtian` / `tianting` |
| B10 | underworld_reincarnation | W2-B | W1, B07 | `underworld` | 30(1) / 60(2) / 80(2) / 110(3) | 280(8) | 固定 `zhongtian` / `difu` |
| B11 | sect_force | W3-A | W1, W2 | `sect` | 112(4) / 224(6) / 336(8) / 448(10) | 1120(28) | alignment 512/128/256 |
| B12 | herb_flora | W3-A | W1, W2 | `herb` | 90(3) / 210(5) / 310(7) / 430(9) | 1040(24) | — |
| B13 | spirit_beast | W3-A | W1, W2 | `beast` | 85(3) / 196(5) / 294(7) / 405(9) | 980(24) | — |
| B14 | material_ore | W3-B | W1, W2, W3-A | `ore` | 80(2) / 190(5) / 300(7) / 390(9) | 960(23) | — |
| B15 | art_technique | W4 | W1–W3 | `art` | 168(6) / 336(8) / 504(11) / 672(14) | 1680(39) | body.path 960/240/480（无地域配额） |
| B16 | treasure_artifact | W4 | W1–W3 | `treasure` | 126(4) / 252(6) / 378(9) / 504(11) | 1260(30) | alignment 560/140/280；禁 `zhenjie` |
| B17 | pill_medicine | W4 | W1–W3 | `pill` | 95(3) / 205(5) / 312(7) / 408(9) | 1020(24) | — |
| B18 | formation_array | W4 | W1–W3 | `formation` | 75(2) / 165(4) / 255(6) / 345(8) | 840(20) | — |
| B19 | talisman_puppet_gu | W4 | W1–W3 | `craft` | 92(3) / 200(5) / 300(7) / 408(9) | 1000(24) | 四脉 `art` 各 250（信息级） |
| B20 | npc_core | W5-A | W1–W4 | `npc` | 84(4) / 126(5) / 140(5) / 210(7) | 560(21) | alignment 280/70/140 |
| B21 | npc_archetype | W5-B | W1–W4, B20 | `archetype` | 245(7) / 490(12) / 735(16) / 980(21) | 2450(56) | alignment 1000/250/500 |
| B22 | event_adventure | W6 | W1–W5 | `event` | 180(6) / 360(9) / 600(14) / 750(17) | 1890(46) | — |
| B23 | event_tianmo | W6 | W1–W5 | `macro` | 45(2) / 85(2) / 120(3) / 150(4) | 400(11) | — |
| B24 | rumor_lore | W6 | W1–W5 | `rumor` | 165(5) / 255(6) / 480(11) / 700(16) | 1600(38) | 唯一允许 `flavor_prob` |
| **合计** | | | | | **2100(71) / 4200(107) / 6300(148) / 8400(189)** | **21000(515)** | |

- **ID 规则**：`^<prefix>\.(global|dongcang|xihuang|nanman|beihai|zhongtian|waihai)\.[a-z0-9_]{2,60}$`。
  - 区域段必须与 `entry.region` 一致；
  - 例外一：`waihai` 段要求 `region='global'`，且本包 `scope_members` 中含 `region:waihai`，或其 `location_id` 指向 `region:waihai` 下的地点；
  - 例外二：B09/B10 只允许 `zhongtian` 段。
- **配额桶**：`QuotaBucket(entry) = 'waihai'`（满足上面"例外一"的条件时），否则取 `entry.region`。
- **槽位归口表**：逐字转录 Neon 总计划 §4.3（区间写法如 `'B01': ['COS-001','COS-008','COS-009','COS-010','COS-012','REL-001','PAT-007','GEO-001','CAL-007','LEX-010']`）。家族码到卷号的映射：COS→V01、REL→V02、CUL→V03、PAT→V04、ERA→V05、IMM/ART/RLM→V06、GEO→V07、CAL→V08、FAC→V09、FIG→V10、PRV→V11、LEX→V12。单元测试必须断言：
  - 展开后恰好 262 个正典条目，与 `canon_index.json` 中 `slot_registry` 的值集合**完全相等**；
  - 实测每个正典条目恰有 1 个槽位；
  - 各批归口数与 Neon 总计划 §4.2 的"归口 `SLOT:`"列一致（B01=10、B02=16、B03=5、B04=4、B05=2、B06=3、B07=27、B08=11、B09=8、B10=5、B11=27、B12=1、B13=3、B14=1、B15=6、B16=14、B17=2、B18=2、B19=3、B20=26、B21=3、B22=7、B23=7、B24=69）。
- 注册表本身的自检测试：
  - 24 个品类与 `SEED_CATEGORY_CODES` 一一对应、无重复；
  - 各阶条数与片数之和等于总计；
  - `dependsOn` 闭包无环，且只指向更早的波次（W2-B→B07、W3-B→W3-A、W5-B→B20 这三处同波前置是唯一例外）；
  - 4:1:2 的三个目标值之比恰为 4:1:2；
  - 区域配额（若已转录）：各组 `count` 之和等于总计，组与组之间的桶互不相交；`regionQuotaEnforced=true` 的批次（B11/B16/B20/B21）必须已转录。

---

## 4. world-v3 增量与组装入库（正典 + 词条包同一事务）

### 4.1 world-v3（只加表，`SCHEMA_VERSION` 2 → 3）

```sql
-- infra/db/migrations/world-v3.sql
CREATE TABLE lore_packs (
  batch_code   TEXT PRIMARY KEY CHECK (batch_code GLOB 'B[0-2][0-9]'),
  category     TEXT NOT NULL REFERENCES lore_categories(code),
  wave         TEXT NOT NULL,
  milestones   TEXT NOT NULL CHECK (json_valid(milestones)),
  bundle_sha256 TEXT NOT NULL, meta_sha256 TEXT NOT NULL,
  entries      INTEGER NOT NULL CHECK (entries >= 0),
  imported_at  TEXT NOT NULL
) STRICT;
CREATE TABLE lore_pack_entries (               -- 来源账本：区分词条包与旧种子（两者都是 source='seed'）
  entry_id   TEXT PRIMARY KEY REFERENCES lore_entries(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL REFERENCES lore_packs(batch_code) ON DELETE CASCADE,
  shard_no   INTEGER NOT NULL, milestone TEXT NOT NULL CHECK (milestone IN ('M1','M2','M3','M4'))
) STRICT;
CREATE INDEX idx_pack_entries_batch ON lore_pack_entries(batch_code);
CREATE TABLE pack_scope_members (              -- pack-meta 显式作用域成员，供每次作用域推导作为附加输入
  scope_id TEXT NOT NULL, lore_id TEXT NOT NULL REFERENCES lore_entries(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('resident','member','landmark','history','secret_lore')),
  batch_code TEXT NOT NULL REFERENCES lore_packs(batch_code) ON DELETE CASCADE,
  PRIMARY KEY (scope_id, lore_id, role)
) STRICT;
```

- `migrateWorldMaster`：v2 → v3 只执行上面的 SQL 并写迁移账本，沿用 v1/v2 的模式。
- `readDatabaseVersion` 的"未来版本"判定随 `SCHEMA_VERSION` 自动更新。

### 4.2 事务内阶段函数（重构；对外行为不变）

| 新函数（只能在已开启的事务内调用；进入时断言 `db` 正处于事务中） | 来源 | 说明 |
|---|---|---|
| `stageSeedBundle(db, bundle, at, provenance?)` | 从 `publishSeedBundle` 的事务体抽出 | `provenance = { batch, shardOf(id) }` 时额外写入 `lore_pack_entries`；词条包里层的 `leak_terms` 由 §4.4 计算后写入，不再固定为 `'[]'` |
| `planCanon(db, source, draft, rules, opts)` / `applyCanon(db, plan, at)` | 从 `canon-import.ts` 的 `plan` / `publish` 抽出 | `opts.leakCorpus` 与 `opts.scopeLore` **分离**（修复缺口 G4）；`opts.extraMembers` 注入 pack 显式成员（修复缺口 G3） |
| `stagePackSideEffects(db, packs, at)` | 新增 | 写 `lore_packs` 与 `pack_scope_members`；`canon_slots` 置 `status='filled', filled_by=entry_id`（修复缺口 G6）；被移除的绑定恢复为 `open` |

`publishSeedBundle(db, input, at)` 与 `publishCanonSource(...)` 保留现签名，内部改为 `db.transaction(() => stageX(...))`，现有测试不感知。

### 4.3 组装器 `composeWorld`（`domain/lore/write/compose-world.ts`）

```ts
export interface ComposeInput {
  canon: CanonSource; mapping: CanonMapping; rules: ScopeTreeRules;
  legacySeeds: SeedBundle | null;                  // 正式构建与沙盒都传 null
  packs: readonly LoadedPack[];                    // 已通过第 1–5 关，并按批次拓扑序排好
}
export function composeWorld(db: Db, input: ComposeInput, at: string): ComposeReport
```

单个 `db.transaction` 内依次执行：

1. `PRAGMA defer_foreign_keys = ON`；
2. （可选）`stageSeedBundle(legacySeeds)`；
3. 按拓扑序对每个包执行 `stageSeedBundle(pack.bundle, provenance)`；
4. `planCanon`：
   - `scopeLore` = 本事务内全部种子来源条目（含刚写入的词条包）+ 正典；
   - `leakCorpus` = 正典 + 旧种子，**不含词条包**，因此词条包不可能稀释正典剧透词；
   - `extraMembers` = 所有 pack 的 `scope_members`；
5. `applyCanon`；
6. `stagePackSideEffects`；
7. `lore_revision` 只在整体发生变化时加 1；
8. 提交时检查外键（延迟外键在 COMMIT 时统一检查）。

**一致性保证**：一旦失败整体回滚；文件级重建在临时目录完成后原子替换，沿用 `rebuild()` 的锁、sidecar 检查、`quick_check`、checkpoint 与 rename 流程。

**调用方矩阵**：

| 调用方 | legacySeeds | packs | 说明 |
|---|---|---|---|
| `runCanonImport(file, opts)` 库函数 | 默认 `'legacy'`（兼容既有测试） | 默认不读包 | 新增 `opts.seeds?: 'legacy' \| 'none'` 与 `opts.packs?: 'none' \| 'all'` |
| CLI `pnpm world:build` | **`none`** | **`all`**（全部通过第 1–5 关；任一批失败就整体中止，原库不动） | 无词条包时退化为"只有正典"；报告给出 `location_city_entries`，为 0 时警告 `no_location_city_entries`（见 §11 风险 R2） |
| CLI `pnpm world:build --legacy-seeds` | `legacy` | `all` | 开发期过渡开关（在 B07 落地前保证新存档仍有起始地点） |
| CLI `pnpm canon:import`（增量） | 不重导 | 不重导，原有包行保持不动 | 读取库内 `pack_scope_members` 作为 `extraMembers`；若 `content/lore-packs` 的摘要 ≠ `lore_packs` 表，报告 `packs_stale: true` 并提示执行 `world:build` |
| 第 6 关沙盒 | `none` | 上游批次 + 目标批 / 分片 | 临时目录、独立文件，结束后删除 |

### 4.4 词条包里层的剧透词

```
packLeakTerms(entry) = 去重(
  pack-meta.leak_terms_guard[entry]                                   // 人工登记，必须出现在本条 content_secret 中
  ∪ autoCandidates(entry.content_secret)                              // 复用 canon-mapping.ts 的 candidates 规则：**加粗** /「」/《》、≥3 字、termPattern
) − 出现在【正典表层 ∪ 全部词条包公开字段 ∪ 旧种子公开字段】中的词 − canon-mapping.leakTerms.deny
上限 12 个（guard 中的词优先保留），写入 lore_secrets.leak_terms
```

---

## 5. CLI 命令矩阵（挂入根 `package.json`）

```json
"lore:merge":    "node --disable-warning=ExperimentalWarning apps/server/src/cli/lore-packs.ts merge",
"lore:validate": "node --disable-warning=ExperimentalWarning apps/server/src/cli/lore-packs.ts validate",
"lore:index":    "node --disable-warning=ExperimentalWarning apps/server/src/cli/lore-packs.ts index"
```
`world:build` 与 `canon:import` 仍由 `cli/canon-import.ts` 承载，新增上文的选项。

| 命令 | 参数 | 行为 | 退出码 |
|---|---|---|---|
| `lore:merge --batch Bxx [--check] [--sync-meta]` | — | 把分片合并为 `bundle.json`（规则见 §5.1）；`--check` 只比对、不写；`--sync-meta` 只回写 pack-meta 中的**机器字段**（`shards[].entries/sha256`、`bundle_sha256`），人工字段一律不动 | 0 成功；1 校验失败；2 用法 / IO 错误 |
| `lore:validate` | `--shard <path>` \| `--batch Bxx` \| `--all`；可选 `--milestone M1..M4`、`--gates 1-6`（默认全部）、`--write-audit`、`--json` | 按 §6 运行；默认人读文本，`--json` 输出 `ValidateReport` | 0 全过（警告不影响）；1 有错误；2 用法 / IO / 上游缺失 |
| `lore:index [--check]` | — | 重算三张索引表并原子写入（临时文件 → fsync → rename）；`--check` 只比对，不一致则退出码 1；包目录为空时也能产出合法的初始索引（正典基线 262 条、槽位 `bound: 0`） | 0 / 1 / 2 |
| `world:build [--legacy-seeds]` | — | §4.3 | 0 / 1 / 2 |
| `canon:import [--dry-run] [--rebuild] [--legacy-seeds]` | — | 原有行为 + `packs_stale` 报告；`--rebuild` 等价于 `world:build`（是否带旧种子由开关决定） | 0 / 1 / 2 |

### 5.1 `lore:merge` 规则

1. 分片发现：读取 `shards/*.bundle.json`，文件名必须匹配 `ShardFileSchema`；片号不得重复；片号所写里程碑必须等于 pack-meta 中对应条目的 `milestone`。
2. 每个分片单独通过 `SeedBundleSchema`，且所有 entries 的 `category` 都等于本批品类。
3. 跨分片 `entries[].id` 不得重复。`lore_relations` 按 `(src,dst,rel)`、`canon_facts` 按 `(subject,predicate,object,entry_id)` 去重：完全相同的行合并为一条；同键但 `weight / note / functional / locked` 不同则报错 `merge.conflicting_duplicate`。
4. pack-meta 的 `shards[]` 必须与磁盘上的分片**集合完全一致**，条数与 sha256 也必须吻合（`--sync-meta` 模式除外）。
5. 输出：
   - entries 按 `(shard_no, 分片内原顺序)` 排列；
   - relations 与 facts 按键的 UTF-16 码元序排列；
   - 对象键按 Schema 字段声明顺序 canonicalize；
   - **不展开默认值、不补写字段**；
   - 原子写入。

### 5.2 `ValidateReport`（`--json`）

```ts
{ ok: boolean, mode: 'shard'|'batch'|'all', milestone: Milestone|null, gates: Array<{ gate: 1|2|3|4|5|6, ok: boolean, ms: number }>,
  issues: Array<{ gate, code, severity: 'error'|'warn'|'info', batch: string|null, shard: string|null,
                  entry_id: string|null, field: string|null, message: string, masked?: { len: number, sha8: string } }>,
  stats: { entries, batches, slotsBound, fts_p95_ms? } }
```

- **剧透词绝不明文输出**：凡涉及正典或包内里层硬词的提示，一律写成 `「██」(len=4, sha8=1a2b3c4d)`，再加字段路径与字符偏移区间；审计报告同样处理。
- `--write-audit`：向 `review/<batch>_audit.md` **追加**一节 `## <ISO 时间> · <mode> · <milestone>`，内容包括六关结果、问题清单（已遮蔽）、本次引用的 `lint_allow` 及其理由、里程碑累计条数与配额对照表。

---

## 6. 六道门逐关规格

> 运行模式：
> - **分片模式**（`--shard`）：上游取 `_index/upstream-ids.json` + 正典基线 + 本批已合并的 `bundle.json` + 本分片；
> - **整批模式**（`--batch`）：取本批 `bundle.json`；
> - **全库模式**（`--all`）：取全部批次。
>
> 任何模式下，上游批次（`dependsOn` 闭包中磁盘上已存在的批次）都先以整批模式跑第 1–5 关；任一上游失败就报 `upstream_invalid` 并停止（退出码 2）。

### 6.1 关口 1 · Schema 与字段语义

| 代码 | 规则 |
|---|---|
| `G1.schema` | `SeedBundleSchema`（分片 / 整批）与 `PackMetaSchema` 解析失败。只报 Schema 路径，不回显作者写的值（与 `publish-seed.ts` L96-100 一致） |
| `G1.legacy_value` | 在**原始 JSON** 上预扫：`body_json.stage / entryRealm` ∉ `REALM_MAJORS`（包括 `lianqi_1..9`），`grade ∈ {faqi, natal}`。该扫描先于 Zod 执行，因为 preprocess 会静默归一 |
| `G1.category` | 条目 `category` ≠ 注册表中本批品类；或 pack-meta 的 `category / wave` ≠ 注册表 |
| `G1.id_prefix` | ID 不满足 §3.5 的 ID 规则（含区域段一致性、`waihai` 例外、B09/B10 只准 `zhongtian`） |
| `G1.batch_id` | `batch_id` ≠ `"<code>_<category>"` |
| `G1.status` | `status` ≠ `'canon'`（新包不得出生即弃用） |
| `G1.profiles_legacy` | 条目级 `profiles` 字段（`'*'` 或逗号串）或 `secret_gate.profiles` 中出现 21 个现代角色以外的 ID（如 `season_director`、`workshop_*`） |
| `G1.gate_never_unlockable` | `secret_gate.profiles` 非空，却不含任何前台解锁视野角色（`narrator`、`steward.scene`、`probe.lore`、`npc_companion`、`npc_intent`、`npc_life`、`actor.npc`、`chronicle.historian`），且该条未列入 `sealed_secrets` |
| `G1.relation_min_non_person` | `secret_gate.relationMin` 出现在 `npc_core` / `npc_archetype` / `spirit_beast` 以外的品类 |
| `G1.sealed_without_secret` | `sealed_secrets` / `leak_terms_guard` 中登记的条目没有 `content_secret` |
| `G1.flavor_prob` | 非 B24 批次设置了 `flavor_prob`（Schema 已约束品类，此处按注册表双保险） |
| `G1.fixed_field` | B09/B10 的 `region` / `alignment` 不等于注册表固定值 |
| `G1.forbidden_grade` | B16 出现 `grade: 'zhenjie'`（镇界古器本体已封顶，见 Neon 总计划 §2.4） |
| `G1.self_relation` | `lore_relations` 中出现 `src === dst` |
| `G1.meta_shape` | `milestones_completed` 不是前缀序列；`shards[].milestone` 与文件名不符；`shard_no` 重复 |

### 6.2 关口 2 · 外键零悬空与拓扑约束

可引用集合 `Ref(entry)`：

```
Ref(entry @ batch b, milestone k) =
    正典 262 条
  ∪ { x ∈ 包 | batch(x) ∈ dependsOnClosure(b) 且 milestone(x) ≤ k }
  ∪ { x ∈ 包 | milestone(x) < k }                         // 更早里程碑的任意批次（Neon 总计划 §7.1 平推规则）
  ∪ { x ∈ 本批 | milestone(x) ≤ k }                         // 本批允许向前引用、允许成环
```

| 代码 | 规则 |
|---|---|
| `G2.dangling` | `location_id`、`faction_id`、`lore_relations.src/dst`、`canon_facts.entry_id`、`bind_json.locations/npcs/factions/events` 中任一 ID 不在"正典 ∪ 所有包 ∪ 本批"内。报告定位到分片 + entry_id + 字段 |
| `G2.topology` | ID 存在，但不在 `Ref(entry)` 内（例如 B07 地点的 `faction_id` 指向 B11 宗门，属于下游被提前引用） |
| `G2.milestone_order` | 引用了同批或上游批次中**更晚**里程碑的条目 |
| `G2.unmerged_sibling` | 分片模式下引用了本批另一个尚未合并的分片里的 ID（提示：先 `lore:merge`） |
| `G2.target_kind` | `location_id` 指向的条目品类 ∉ {`location_city`,`secret_realm`,`canon_geo`,`canon_rlm`}；`faction_id` ∉ {`sect_force`,`canon_fac`} |
| `G2.scope_unknown` | `scope_members.scope_id` 既不在 `scope-tree.json` 固定节点中，也不是可推导出来的 L2（`location:<id>` / `faction:<id>`，且 `<id>` 属于对应品类，并在 `Ref` 内或就是本批条目） |
| `G2.scope_member_foreign` | `scope_members.lore_id` 不是本批条目；或 `role='self'`（`self` 由推导自动产生）；或 `resident/member` 用在非人物品类上；或 `secret_lore` 用在没有里层的条目上 |
| `G2.counterpart` | `canon_counterparts.canon_ref` 不存在，或其正典家族与本批品类不相容（如 B20/B21 只能对应 `FIG`） |

### 6.3 关口 3 · 262 槽位核销

槽位清单在运行时**动态**读取 `世界观正典/canon_index.json` 的 `slot_registry`（键 = `SLOT:…`，值 = 正典条目 ID）。

| 代码 | 规则 |
|---|---|
| `G3.slot_unknown` | `fills_slot` 不在 `slot_registry` 中 |
| `G3.canon_ref` | `canon_ref` ≠ `slot_registry[fills_slot]` |
| `G3.owner` | `expandSlotOwnership().get(canon_ref)` ≠ 本批 |
| `G3.duplicate` | 同一槽位在全部包中被绑定超过一次 |
| `G3.entry` | `entry_id` 不是本批条目 |
| `G3.batch_m1_incomplete` | 本批 `milestones_completed` 含 M1，但归口到本批的槽位没有全部绑定 |
| `G3.global_incomplete` | `--all --milestone M1`（及以后）时，全库绑定数 ≠ 262（这是全库 M1 验收的硬门槛） |

### 6.4 关口 4 · 反污染与禁词扫雷

**字段分级**：

| 字段 | 级别 |
|---|---|
| `title`、`summary_compact`、`content_core`、`keys[].key`、`body_json` 中的全部字符串（递归）、`group_key`、`lore_relations.note`、`canon_facts` 的三元组 | **公开**：全部规则都硬拦 |
| `content_secret` | **里层**：豁免 `leak_term` / `guard_term`；其余文风与红线规则照常硬拦 |
| pack-meta 文本（`reason` 等） | 只查 `banned_hard` 与 `modern_slang` |

**规则来源与级别**：

| 规则 ID | 来源 | 匹配 | 级别 |
|---|---|---|---|
| `leak_term` | 正典剧透词：校验器在内存中复用 `loadCanonSource` + `draftCanon` + `extractLeakTerms`（语料 = 正典 + 旧种子，与正式构建一致），由代码读取，不经任何 AI 上下文 | 自动机精确匹配（NFKC + `normalizeKey`） | 公开字段 **error**（遮蔽输出） |
| `guard_term` | 全部包的 `leak_terms_guard` + 自动候选（§4.4）。本条目自身的里层词在本条公开字段中同样硬拦 | 精确匹配 | 公开字段 **error**（遮蔽输出） |
| `banned_hard` / `banned_soft` | `content/banned-words.json` 的 `hard` / `soft` | 子串 | hard = error；soft = warn（每千字 >2 次时升级为 error） |
| `cleaning_artifact` | `content/cleaning-rules.json`：以 `stage='output'` 和 `'display'` 的规则清洗公开字段，清洗前后有非空白差异即命中（例如残留 think 标签、分段标记） | 现有清洗器 | error |
| `admin_division` | `_rules/lint-rules.json`：`/[\p{Script=Han}]{1,4}(州|郡|省|县)(?![\p{Script=Han}])/u`，附白名单（如"神州""九州"之类由驾驶员维护） | 正则 | error |
| `numeric_grade` | `/[一二三四五六七八九十\d]+\s*(品|阶|级)(丹师|丹药|妖兽|法宝|法器|灵器|功法|阵法|符箓)/u` | 正则 | error |
| `xuanhuang_grade` | `/[天地玄黄](阶|级|品)(功法|法宝|灵器|丹药)?/u` | 正则 | error |
| `legacy_prototype` | 旧 37 条种子的 `title` 与人名（由代码从 `seed-entries.json` 提取）+ `lint-rules.json.legacyNames`（云梦泽、泉井集、雾松坡、候潮埠、玄霄宗等） | 子串 | error |
| `forbidden_theme` | `lint-rules.json.forbiddenThemes`（炉鼎、血祭、奴役契约、酷刑、降智、打脸、逼婚等，按 Neon 总计划 §2.4 红线转录） | 子串 | error（里层同样拦截） |
| `modern_slang` | `lint-rules.json.modernSlang`（网络流行语）+ emoji 区段 | 子串 / Unicode 区段 | error |
| `ascii_abbrev` | `/[A-Za-z]{2,}/u`（公开字段），白名单在 `lint-rules.json.asciiAllow`。**`group_key` 不算公开正文，豁免本规则**，但必须匹配 `^facet:[a-z_]{2,40}$`，否则报错 | 正则 | error |
| `disambiguation` | `lint-rules.json.collocations`，例如 `归墟云渡.{0,6}(港|码头|渔)`、`熄火古原.{0,4}(大区|郡)`；按 Neon 总计划 §2.4 的消歧义对转录 | 正则 | error |
| `guard_invalid` | `leak_terms_guard.terms` 中的词未出现在本条里层，或出现在任一公开语料中（这样的"私有词"已经公开，无效） | — | error |

**误报白名单**：

- 全局白名单 `_rules/lint-allow.json` 与批次级 `pack-meta.lint_allow` 的条目形如 `{ rule, term, entry_id?, reason }`，**必须写明理由**；审计报告逐条列出被引用的白名单项。
- `leak_term` 与 `guard_term` **不接受**批次级白名单，只能由驾驶员修改 `canon-mapping.json` 的 `leakTerms.deny`。
- `canon-mapping.leakTerms.deny`（49 条）自动视为 `leak_term` 的全局白名单（与正典导入语义一致）。

### 6.5 关口 5 · 全局防重名与配额均衡

| 代码 | 规则 |
|---|---|
| `G5.dup_id` | 与正典、其他包或旧种子的 ID 冲突 |
| `G5.dup_title` | 归一化后标题冲突（对比范围：正典 + 全部包）；`canon_counterparts` 中登记的"同一主体"可与其正典标题相同 |
| `G5.dup_primary_key` | `kind:'primary'` 的 key 归一化后与任一他条的 primary key 或标题冲突 |
| `G5.dup_person_name` | `npc_core` / `npc_archetype` 的标题与他条人物名（含 `canon_fig` 标题、旧种子人名 `reserved`）冲突；`canon_counterparts` 例外 |
| `G5.shard_size` | 分片条数 ∉ `shardSize`（默认 20..50） |
| `G5.milestone_quota` | 对 `milestones_completed` 中每个 Mk，本批该阶分片数与条数**严格等于**注册表数值；当前进行中的里程碑条数超过注册表上限，报 **error** |
| `G5.alignment_ratio` | 仅对设置了 `alignmentQuota` 的批次、仅在整批 / 全库模式下检查。按 `field` 取桶（B15 取 `body_json.path`：`zheng/neutral/mo`；其余取 `alignment`：`zheng/zhongli/mo`；不在三桶内的条目不计）。对每个已完成里程碑做累计统计：设 `n = 三桶合计`，要求每桶 `|实际 − n·{4,1,2}/7| ≤ 1`；M4 完成时三桶必须**恰等于** `targetM4` |
| `G5.region_quota` | 仅 `regionQuotaEnforced` 批次、整批 / 全库模式，**按桶组**计数：对每个已完成里程碑 Mk 和每个组 g，`期望(g) = round(g.count × 累计条数 / 总计)`，`实际(g) = 落入 g.buckets 任一桶的条目数`，要求 `|实际 − 期望| ≤ 1`；M4 完成时每组必须恰等于 `g.count` |
| `G5.region_bucket_uncovered` | 同上批次：有条目落入不属于任何组的桶（即配额为 0 的桶，例如 B11 的 `zhongtian`）→ error |
| `G5.distribution_info` | 分片模式只输出阵营 / 区域分布（`info` 级，不判错）；非强制批次的区域配额同样只输出 info |

### 6.6 关口 6 · world-v2/v3 沙盒试导入与安全门控冒烟

运行器位于 `apps/server/src/cli/lore-packs/smoke.ts`。只有 CLI 层可以同时依赖 context 与 domain，且它**不导入** `secret.ts`。

1. **组装**：在 `mkdtemp(os.tmpdir(), 'wuyu-lore-smoke-')` 下新建 `world_master.db`，执行 `migrateWorldMaster` + `composeWorld({ legacySeeds: null, packs: 上游 ∪ 目标 })`（分片模式下，目标 = 本批 `bundle.json` + 本分片的增量合并结果）。
2. **完整性**：`PRAGMA foreign_key_check` 为空，`quick_check = ok`；条目数 = 262 + 包条目数；`lore_pack_entries` 条数吻合。否则报 `G6.import_failed / G6.integrity`。
3. **作用域生效**：
   - 每个 B07/B08 条目都应生成 `location:<id>`，每个 B11 条目都应生成 `faction:<id>`，除非被 `scope-tree.derive.exclude*` 排除；
   - pack-meta 的每个显式成员都在 `scope_members` 中出现；
   - 否则报 `G6.scope_missing`。
4. **FTS5 召回延迟**：取最多 200 条目标包条目的标题与主键作查询词，经 `searchPublicLore` 测量，p95 < **20 ms**（全库 21,262 条规模），否则报 `G6.fts_latency`（warn；`--all` 模式下为 error）。
5. **前台里层不可见（关键）**：对目标包中每条带 `content_secret` 的条目（全库模式最多抽 500 条，整批 / 分片模式全量）：
   - a. 构造最小 `ReadSnapshot`：无任何 `secret.*` 旗标、无关系、玩家境界取 `realm_visibility` 上限；用 `LoreIndex(db).view()` 以 `narrator` profile 调 `assembleContext`，并把本条设为焦点 / 当前地点或在场人物，使其进入召回。断言组装出的全部消息文本中不包含该条 `content_secret` 任一长度 ≥8 的子串（滑动窗口抽样）；
   - b. 断言 `view.body(id)` 对前台路径不返回里层；
   - c. 违反即报 `G6.secret_visible`（error）。
6. **解锁可达性**：对每条不在 `sealed_secrets` 中的带里层条目，构造快照 `flags['secret.<id>']='full'` 并满足其 `relationMin`，断言 `secretGateOpens(id, gate, snap, 'narrator')` 为 `true`；否则报 `G6.unlock_unreachable`（与 `G1.gate_never_unlockable` 互为运行时复核）。
7. **收尾**：关闭数据库并删除临时目录（`finally` 中执行，失败也删）。

> 最小快照构造器在 `smoke.ts` 内自行实现，**不得 import `tests/`**；构造方式参照 `tests/context-fixture.ts` 的字段集。

---

## 7. 模块拆分与文件落点

| 文件 | 层 | 职责 |
|---|---|---|
| `packages/shared/src/lore-packs.ts` | shared | §3 全部 Schema、`LORE_PACK_BATCHES`、`SLOT_OWNERSHIP`、`expandSlotOwnership`、`canonicalize`、`normTitle` |
| `apps/server/src/domain/lore/packs/load.ts` | domain（纯读文件，不碰数据库） | 读取包目录、分片、pack-meta，计算 sha256，形成 `LoadedPack` |
| `…/packs/merge.ts` | domain | §5.1 合并纯函数（返回待写内容，由 CLI 负责落盘） |
| `…/packs/gates/{g1-schema,g2-refs,g3-slots,g4-lint,g5-registry}.ts` | domain | 纯函数：`(ctx) => Issue[]` |
| `…/packs/lint-rules.ts` | domain | 读取 `_rules/*.json`，编译正则与自动机 |
| `…/packs/index-build.ts` | domain | 构建三张 `_index` 表（纯函数） |
| `…/packs/leak.ts` | domain | `packLeakTerms`、遮蔽工具 `mask()` |
| `apps/server/src/domain/lore/write/compose-world.ts` | domain/write | §4.3 组装器 |
| `…/write/canon-import.ts`、`publish-seed.ts` | domain/write | §4.2 拆出阶段函数（行为不变） |
| `…/write/canon-mapping.ts` | domain/write | `extractLeakTerms` 增加独立 corpus 参数（向后兼容） |
| `…/write/scope-tree.ts` | domain/write | `deriveScopes(entries, refs, rules, extraMembers = [])` |
| `apps/server/src/domain/lore/repository.ts` | domain | 新增导出 `composeWorld`、`runWorldBuild`、`loadPacks`、`validatePacks`、`mergeBatch`、`buildPackIndex` |
| `apps/server/src/infra/db/migrations/world-v3.sql` + `master.ts` | infra | §4.1 |
| `apps/server/src/cli/lore-packs.ts`、`cli/lore-packs/{smoke,report,audit}.ts` | cli | 三个命令；第 6 关运行器；文本 / JSON / 审计输出 |
| `apps/server/src/cli/canon-import.ts` | cli | 新开关 `--legacy-seeds`；`world:build` 默认带上全部包 |
| `content/lore-packs/_rules/lint-rules.json`、`lint-allow.json`、`_index/*.json`（初始索引） | content | 规则文件初版由 Codex 按 §6.4 转录，**驾驶员可增改**；初始索引由 `lore:index` 生成 |

**依赖巡检影响**：

- `cli/lore-packs/smoke.ts` 会导入 `context/index.ts`（CLI → context 是向下依赖，允许），但**不得**导入 `domain/lore/read/secret.ts`（`secret-capability-allowlist`），也不得直接导入 `infra/db` 的写能力（`single-ledger-writer-raw-db`），写库一律经 `repository.composeWorld`。
- `domain/lore/packs/**` 不导入 `infra/db` 写侧。
- 现有规则无需修改；`check-secret-imports.ts` 不变。

---

## 8. 性能目标（21,000 条 + 262 正典，Windows / Node 24 本机）

| 场景 | 目标 |
|---|---|
| `lore:merge --batch`（最大批 B21：56 片 / 2,450 条） | < 2 s |
| `lore:validate --all --gates 1-5` | < 20 s；峰值内存 < 1.5 GB |
| 第 4 关单遍扫描 | 所有规则合并为一台自动机 + 少量正则，全文字节线性；禁止"条目数 × 词数"的双重循环 |
| `lore:validate --all`（含第 6 关沙盒构建） | < 90 s |
| `lore:index` | < 5 s |
| `world:build`（全量） | < 90 s；单事务；FTS 召回 p95 < 20 ms |
| 分片模式 `lore:validate --shard`（含第 6 关） | < 25 s（上游整批校验结果以 `bundle_sha256 + meta_sha256 + 注册表摘要` 为键，缓存到 `node_modules/.cache/wuyu-lore/`，可随时删除） |

---

## 9. 测试矩阵

**夹具**：

- `tests/fixtures/lore-packs/`：2–3 个迷你批次（B01、B07、B11），通过注入式注册表（`validatePacks({ registry })`）把 `shardSize` 放宽为 1..50、配额缩小，避免夹具体积过大；
- 正典使用真实的 `世界观正典/`（与 c2 测试相同：由代码读取）；
- 性能测试使用内存生成的 21,000 条合成条目。

| 测试文件 | 覆盖 |
|---|---|
| `tests/lp-registry.test.ts` | 注册表自检（§3.5 全部断言）、槽位归口展开 = 262 且与 `slot_registry` 值集相等、各批归口数 |
| `tests/lp-merge.test.ts` | 合并后的 `bundle.json` 逐字节稳定（同输入跑两次 sha 相同）；跨片重复 ID → `merge.duplicate_id`；同键冲突的关系 → `merge.conflicting_duplicate`；文件名非法；pack-meta 分片集合不一致；`--sync-meta` 只改机器字段 |
| `tests/lp-index.test.ts` | 包目录为空时产出合法初始索引（262 / `bound: 0`）；确定性（两次产物相同、无时间戳）；三张表不含 `content_core` / `content_secret` 任何片段；`direction` 含剧透词时被遮蔽；`--check` 能发现漂移 |
| `tests/lp-gate1.test.ts` | 负向注入（每项一个夹具变体，断言精确的错误码）：多余字段、`summary_compact` 9 字 / 121 字、S 级缺 primary key、有里层无 gate、`profiles` 含 `season_director`、`relationMin` 写在地点上、profiles 只含全里角色且未 sealed、B07 设 `flavor_prob`、`lianqi_3` 原始值、`grade:'faqi'`、`zhenjie`、ID 前缀错误、`waihai` 段但无外海作用域、B09 的 region 写成 `dongcang`、`batch_id` 不符、`status:'deprecated'`、`src===dst` |
| `tests/lp-gate2.test.ts` | 悬空 `location_id`；B07 引用 B11（`G2.topology`）；M1 条目引用同批 M2 条目；分片模式引用未合并的兄弟分片；`location_id` 指向功法；未知 scope；`role:'self'`；`resident` 用在地点上；`canon_counterparts` 指向 GEO 却挂在 B20 |
| `tests/lp-gate3.test.ts` | 未知槽位；`canon_ref` 不符；归口批次不符；跨批重复绑定；`milestones_completed` 含 M1 但本批槽位未绑满；`--all --milestone M1` 时 261/262 → error |
| `tests/lp-gate4.test.ts` | 公开字段含正典剧透词 → error 且输出遮蔽（报告中搜不到明文）；同一词放在 `content_secret` 中 → 通过；公开字段含"兄弟袍泽"（属于 deny 白名单）→ **通过**；含"父母骨肉亲情" → 通过；州郡名、"三品丹师""天阶功法"、云梦泽、炉鼎、网络梗、`NPC` 英文缩写、`归墟云渡港` → 各自的错误码；`lint_allow` 带理由时放行且审计中列出；`leak_term` 无法用批次白名单豁免；`guard_invalid`（私有词已公开）；think 标签残留 → `cleaning_artifact` |
| `tests/lp-gate5.test.ts` | ID / 标题 / primary key / 人名冲突（含与旧种子 `reserved` 冲突）；`canon_counterparts` 允许同名；分片 19 条 / 51 条；里程碑配额不等；4:1:2 偏差 2 → error、偏差 1 → 通过；M4 不恰等 → error；区域配额偏差；分片模式只出 info |
| `tests/lp-gate6.test.ts` | 沙盒组装成功且不含旧种子（`lore_pack_entries` 外的种子来源条目数为 0）；B07 / B11 条目长出 L2 作用域；显式成员落库；**注入一条把里层原文抄进 `content_core` 的条目**（第 4 关已关闭）→ `G6.secret_visible`；profiles 排除 narrator 且未 sealed → `G6.unlock_unreachable`；外键悬空（第 2 关已关闭）→ `G6.import_failed`；临时目录在失败时也被删除 |
| `tests/lp-compose.test.ts` | `world:build`：无包时仅正典（262 条，`location_city_entries=0` 警告）；有包时全部入库且 `lore_revision` 只加 1；**词条包公开文本写到某正典剧透词时，该词仍保留在 `lore_secrets.leak_terms` 中**（缺口 G4 回归）；随后执行 `canon:import` 增量后，pack 显式成员仍在（缺口 G3 回归）；`canon_slots` 的 filled / open 状态正确（缺口 G6）；任一包第 1–5 关失败 → 原库文件字节不变；`--legacy-seeds` 时旧种子与包共存；库函数 `runCanonImport({ rebuild: true })` 默认行为不变（旧种子仍在） |
| `tests/lp-world-v3.test.ts` | v2 → v3 迁移、幂等、未来版本（4）被拒；`db.test.ts` / `c2-canon-import.test.ts` 的版本号断言按 §2 改写 |
| `tests/lp-bench.test.ts` | 21,000 条合成数据：第 1–5 关 < 20 s、合并 < 2 s、索引 < 5 s（CI 阈值放宽 ×2） |
| `tests/dependencies.test.ts`（既有） | 继续通过；新增断言：`cli/lore-packs/**` 与 `domain/lore/packs/**` 都不可达 `domain/lore/read/secret.ts` |

---

## 10. 施工切片（交 Codex，按序执行）

| 切片 | 范围 | 完成标志 |
|---|---|---|
| **P1 · 契约、注册表、合并与索引** | `lore-packs.ts`（Schema + 24 行注册表 + 槽位归口）、`domain/lore/packs/{load,merge,index-build}.ts`、`cli/lore-packs.ts` 的 `merge` / `index`、`package.json` 三条脚本、初始 `_index/*.json` | `lp-registry` / `lp-merge` / `lp-index` 全过；`pnpm lore:index` 在空包目录下产出 262 / 0 的初始索引；`pnpm verify` 全绿 |
| **P2 · 第 1–5 关** | `gates/g1..g5`、`lint-rules.ts`、`leak.ts`（遮蔽）、`_rules/lint-rules.json` 与 `lint-allow.json` 初版、`validate` 命令（不含第 6 关）、`--json` / `--write-audit` | `lp-gate1..5` 全过；报告中不出现任何剧透词明文；`pnpm verify` 全绿 |
| **P3 · world-v3、组装重构、第 6 关与 world:build** | `world-v3.sql`、阶段函数拆分、`compose-world.ts`、`deriveScopes` 附加成员、`extractLeakTerms` 语料分离、`smoke.ts`、`world:build` / `canon:import` 新开关、既有测试版本号改写 | `lp-gate6` / `lp-compose` / `lp-world-v3` / `lp-bench` 全过；`c2-canon-import`、`db`、`s6-api` 语义不变；`pnpm verify` 全绿 |

执行命令（项目规约）：`codex exec -m gpt-6.2-sol -c model_reasoning_effort="max" -C <项目根目录> -s workspace-write`。禁止联网、禁止 `git push`、禁止开跑任何批量词条生成。

---

## 11. 风险、取舍与未验证项

| 编号 | 风险 / 取舍 | 处理 |
|---|---|---|
| R1 | 继续用 `source='seed'` 而不新增 `'pack'`：如果新增 `'pack'`，就要对 `lore_entries` 的 CHECK 约束做表重建 | 取舍：新增来源账本表（world-v3 只加表），零表重建；所有"排除旧种子"的逻辑都以 `lore_pack_entries` 为准 |
| R2 | 正式 `world:build` 默认不带旧种子，在 B07 落地前没有 `location_city` 条目，引擎 `createSave` 会把起始地点设为 `null`（`engine/index.ts` 中按 `category='location_city'` 选起点） | 构建报告给出警告；提供 `--legacy-seeds` 过渡开关；让 `createSave` 回落到 `canon_geo` 不在本规格范围内（需另行拍板） |
| R3 | 第 4 关的正则类规则（州郡、天地玄黄、消歧义）存在误报可能 | 规则全部外置到 `_rules/lint-rules.json`；每条白名单必须写理由；剧透硬词规则不接受批次级豁免 |
| R4 | 第 6 关"前台读不到里层"是**抽样冒烟**（全库最多 500 条），不是形式化证明 | 第 4 关对公开字段的剧透词硬拦 + 第 6 关运行时复核，两层叠加；整批 / 分片模式全量检查 |
| R5 | 区域配额数值尚未逐批转录（Neon 总计划 §5–§6 中部分批次的配额以叙述形式给出） | P1 由 Codex 转录并以"各组 count 之和 = 总计、组间桶互不相交"的测试锁定；转录不出的非强制批次标记 `regionQuotaM4: undefined`；强制批次（B11/B16/B20/B21）必须齐全 |
| R5′ | **2026-11-29 裁定（Codex P1 回报后）** | B11 = `[dongcang]260 / [xihuang]255 / [nanman]260 / [beihai]235 / [global, waihai]110`（合计 1120）；B16 = `[dongcang]240 / [xihuang]240 / [nanman]240 / [beihai]240 / [waihai]140 / [zhongtian, global]160`（合计 1260）；**B15 取消地域配额**，`regionQuotaEnforced=false`，只硬卡 `body.path` 4:1:2（960/240/480）；B20/B21 按 Neon 原文转录，若原文同样只给合并数，一律写成合并组 |
| R6 | 21,000 条规模的性能目标是估算，未实测 | `lp-bench` 用合成数据守住；真实批次落地后在审计报告中记录实际耗时 |
| R7 | `leak_terms` 由算法自动抽取，可能偏多或偏少 | 遮蔽报告可供驾驶员抽查；调整只能通过 `canon-mapping.json` 的 `leakTerms.allow/deny`（驾驶员权限） |

> 本规格任何部分都不构成驾驶员验收；`driver-accepted` 仍由驾驶员亲口确认。
