import { AGENT_ROLES, isCrisisTag, LoreIdSchema, MilestoneSchema, REALM_MAJORS, SHARD_FILE_PATTERN } from '@wuyu/shared';
import type { BatchSpec } from '@wuyu/shared';
import { issue, place, quotaBucket } from '../validation-types.ts';
import type { GateContext, Issue, IssuePlace } from '../validation-types.ts';

const modernRoles = new Set<string>(AGENT_ROLES);
const frontRoles = new Set<string>([
  'narrator', 'steward.scene', 'probe.lore', 'npc_companion', 'npc_intent', 'npc_life', 'actor.npc', 'chronicle.historian',
]);
const realmMajors = new Set<string>(REALM_MAJORS);
const legacyGrades = new Set(['faqi', 'natal']);
const qualifiedId = /^([a-z0-9_]+)\.(global|dongcang|xihuang|nanman|beihai|zhongtian|waihai)\.[a-z0-9_]{2,60}$/u;

export const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const safeShardName = (name: string): string | null => SHARD_FILE_PATTERN.test(name) ? name : null;
export const isPerson = (category: unknown): boolean =>
  category === 'npc_core' || category === 'npc_archetype' || category === 'spirit_beast';

export function rawBundleIssues(raw: unknown, batch: BatchSpec, shard: string | null, rawMeta: unknown): Issue[] {
  const result: Issue[] = [];
  const sealed = new Set(rows(object(rawMeta).sealed_secrets));
  for (const [i, input] of rows(object(raw).entries).entries()) {
    const entry = object(input);
    const id = LoreIdSchema.safeParse(entry.id);
    const p = { batch: batch.code, shard, entry_id: id.success ? id.data : undefined };
    const add = (code: string, key: string, message: string) => {
      result.push(issue(1, 'G1.' + code, message, { ...p, field: 'entries.' + i + '.' + key }));
    };
    const body = object(entry.body_json);
    if (entry.category === 'event_tianmo') {
      const tags = new Set([entry.group_key, ...rows(object(entry.bind_json).events)].filter(isCrisisTag));
      if (tags.size > 1) add('crisis_pool', 'bind_json', '同一危机只能属于一个池');
      if (tags.size && (!rows(body.omens).length || rows(body.phases).length < 2 || !rows(body.response).length)) {
        add('crisis_stages', 'body_json', '入池事件须有预兆、爆发、演化和解决方向');
      }
    }
    for (const key of ['stage', 'entryRealm'] as const) {
      if (typeof body[key] === 'string' && !realmMajors.has(body[key])) {
        add('legacy_value', 'body_json.' + key, '使用十三阶正式境界值，不能写旧境界或未知境界');
      }
    }
    if (typeof body.grade === 'string' && legacyGrades.has(body.grade)) {
      add('legacy_value', 'body_json.grade', '使用正式法宝品阶。本命属性另写 natal');
    }
    if (entry.category !== undefined && entry.category !== batch.category) add('category', 'category', '品类与批次登记不符');
    if (entry.batch_id !== batch.code + '_' + batch.category) add('batch_id', 'batch_id', '应填写本批完整的批次标识');
    if (entry.status !== undefined && entry.status !== 'canon') add('status', 'status', '新包条目必须是 canon');

    const gate = object(entry.secret_gate);
    const gateProfiles = rows(gate.profiles);
    const oldProfile = (role: unknown) => typeof role === 'string' && !modernRoles.has(role);
    if (typeof entry.profiles === 'string' && entry.profiles !== '*' && entry.profiles.split(',').some(oldProfile)) {
      add('profiles_legacy', 'profiles', '只允许现代角色 ID 或全角色标记');
    }
    if (gateProfiles.some(oldProfile)) add('profiles_legacy', 'secret_gate.profiles', '只允许现代角色 ID');
    if (gateProfiles.length && !gateProfiles.some((role) => typeof role === 'string' && frontRoles.has(role))
      && !sealed.has(entry.id)) {
      add('gate_never_unlockable', 'secret_gate.profiles', '前台没有可解锁的角色。若有意永封，请在 sealed_secrets 中声明');
    }
    if (gate.relationMin !== undefined && !isPerson(entry.category)) {
      add('relation_min_non_person', 'secret_gate.relationMin', '关系门槛只适用于人物和灵兽');
    }
    if (!batch.flavorProb && entry.flavor_prob != null) add('flavor_prob', 'flavor_prob', '本批不允许设置传闻触发概率');
    if (batch.fixed?.region !== undefined && entry.region !== batch.fixed.region) add('fixed_field', 'region', '不符合本批固定地域');
    if (batch.fixed?.alignment !== undefined && (entry.alignment ?? 'none') !== batch.fixed.alignment) {
      add('fixed_field', 'alignment', '不符合本批固定阵营');
    }
    if (typeof body.grade === 'string' && batch.forbidTreasureGrades?.some((value) => value === body.grade)) {
      add('forbidden_grade', 'body_json.grade', '本批不得新增封顶品阶的器物本体');
    }
    if (typeof entry.id === 'string') {
      const match = qualifiedId.exec(entry.id);
      const bucket = match?.[2];
      if (match?.[1] !== batch.idPrefix || (batch.idRegionSegment === 'zhongtian_only' && bucket !== 'zhongtian')
        || (bucket === 'waihai' ? entry.region !== 'global' : bucket !== entry.region)) {
        add('id_prefix', 'id', 'ID 前缀、地域段或尾段不符合本批规则');
      }
    }
  }
  for (const [i, input] of rows(object(raw).lore_relations).entries()) {
    const { src, dst } = object(input);
    if (typeof src === 'string' && src === dst) result.push(issue(1, 'G1.self_relation', '关系不能指向自身',
      { batch: batch.code, shard, field: 'lore_relations.' + i + '.dst' }));
  }
  return result;
}

export function rawMetaIssues(raw: unknown, batch: BatchSpec): Issue[] {
  const result: Issue[] = [];
  const meta = object(raw);
  const add = (code: string, field: string, message: string) =>
    result.push(issue(1, 'G1.' + code, message, { batch: batch.code, field: 'pack-meta.' + field }));
  if (meta.category !== undefined && meta.category !== batch.category) add('category', 'category', '侧车品类与注册表不符');
  if (meta.wave !== undefined && meta.wave !== batch.wave) add('category', 'wave', '侧车波次与注册表不符');
  if (meta.batch_code !== undefined && meta.batch_code !== batch.code) add('batch_id', 'batch_code', '侧车批次与目录不符');
  if (rows(meta.milestones_completed).some((m, i) => m !== MilestoneSchema.options[i])) {
    add('meta_shape', 'milestones_completed', '已完成里程碑必须从 M1 按顺序填写');
  }
  const used = new Set<number>();
  for (const [i, rawShard] of rows(meta.shards).entries()) {
    const { file, shard_no, milestone } = object(rawShard);
    const match = typeof file === 'string' ? SHARD_FILE_PATTERN.exec(file) : null;
    if (!match || shard_no !== Number(match[1]) || milestone !== 'M' + match[2]
      || typeof shard_no === 'number' && used.has(shard_no)) {
      add('meta_shape', 'shards.' + i, '分片名、片号、里程碑必须吻合，片号不能重复');
    }
    if (typeof shard_no === 'number') used.add(shard_no);
  }
  return result;
}

/** Structural errors name paths, never invalid values or Zod's interpolated messages. */
export function schemaIssues(paths: readonly (readonly PropertyKey[])[], at: IssuePlace, prefix?: string): Issue[] {
  const fields = new Set(paths.map((path) => [prefix, ...path.map(String)].filter(Boolean).join('.') || '(root)'));
  return [...fields].map((field) => issue(1, 'G1.schema', '输入不符合严格数据结构，检查所列字段', { ...at, field }));
}

export function gate1(ctx: GateContext): Issue[] {
  const result: Issue[] = [];
  for (const pack of ctx.packs) {
    result.push(...pack.shapeIssues);
    for (const row of pack.entries) {
      const { id, region } = row.entry;
      if (id.split('.')[1] === 'waihai' && region === 'global' && quotaBucket(ctx, row) !== 'waihai') {
        result.push(issue(1, 'G1.id_prefix', 'waihai 段需要外海作用域或挂在外海地点下', place(pack, row, 'id')));
      }
    }
    if (!pack.meta) continue;
    for (const [field, ids] of [
      ['sealed_secrets', pack.meta.sealed_secrets],
      ['leak_terms_guard', pack.meta.leak_terms_guard.map(({ entry_id }) => entry_id)],
    ] as const) {
      for (const [i, id] of ids.entries()) {
        const row = pack.members.get(id) ?? pack.unmerged.get(id);
        if (!row?.entry.content_secret) result.push(issue(1, 'G1.sealed_without_secret', '只有带里层正文的本批条目可以这样登记',
          { batch: pack.batch.code, shard: row?.origin?.file ?? null, entry_id: id, field: 'pack-meta.' + field + '.' + i }));
      }
    }
  }
  return result;
}
