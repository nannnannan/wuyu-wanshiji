import { DeltaOpSchema, ScopeIdSchema } from '@wuyu/shared';
import type { ContextConfig, DeltaOp, SceneNews, Uncertainty } from '@wuyu/shared';
import { z } from 'zod';
import { backgroundPart as part, backgroundWindow, loreRef } from '../../context/layout/index.ts';
import { WORLD_PROMPTS } from '../../context/profiles/index.ts';
import type { Cleaner } from '../../context/render/index.ts';
import type { LoreView } from '../../domain/lore/read/index.ts';
import { RegionSecretCapability } from '../../domain/lore/read/secret.ts';
import type { ReadonlyDb } from '../../infra/db/read/index.ts';
import { EngineError } from '../contracts/index.ts';
import type { ModelClient } from '../contracts/index.ts';
import { createLeakGuard } from '../pipeline/index.ts';
import { callTask } from '../tasks/index.ts';
import type { Task, TaskProduct } from '../tasks/index.ts';
import { isPerson } from './season-data.ts';

export const AmbientReportSchema = z.strictObject({
  scope: z.string().optional(), digest: z.string(),
  news: z.array(z.strictObject({ text: z.string().trim().min(1), importance: z.enum(['S', 'A', 'B']).default('B') })).default([]),
  proposals: z.array(DeltaOpSchema).max(32).default([]),
});

export async function runAmbient(input: {
  world: ReadonlyDb; lore: LoreView; cleaner: Cleaner; location: string; context: ContextConfig; model: ModelClient; task: Task;
  evidence: { region: string; report: string | undefined; news: SceneNews[]; residents: { id: string; name: string; loreId: string | null }[] };
  signal: AbortSignal; onViolation(note: Uncertainty): void;
}): Promise<TaskProduct> {
  const { world, lore, cleaner, location, evidence, task, context, model, signal } = input;
  const card = lore.get(location);
  if (card?.category !== 'location_city' || card.status !== 'canon') throw new EngineError('location_not_found', '没有找到这个地点。', 404);
  const scope = 'location:' + location;
  const scopeId = ScopeIdSchema.safeParse(scope);
  const region = card.region;
  const cap = RegionSecretCapability(region);
  const localIds = new Set([location, ...(scopeId.success && lore.scope(scopeId.data)
    ? cap.secretScopeMembers(world, scopeId.data).map(({ lore_id }) => lore_id) : [])]);
  const secrets = [...localIds].flatMap((id) => {
    const entry = lore.get(id);
    // Authority must pass both gates: explicit membership in this place and a physical region match.
    if (!entry || entry.region !== region || !entry.has_secret || entry.source !== 'master' || isPerson(entry.category)
      || (id !== location && (entry.location_id !== location || !!entry.faction_id || scopeId.success
        && (lore.scope('location:' + id) || lore.scope('faction:' + id))))) return [];
    const inner = cap.read(world, id);
    return inner ? [{ id, ...inner }] : [];
  });
  const guard = createLeakGuard(secrets.flatMap(({ id, leakTerms }) => leakTerms.map((term) => ({ loreId: id, term }))));
  const names = new Map(evidence.residents.map((resident) => [resident.loreId ?? resident.id, resident.name]));
  if (scopeId.success) for (const { lore_id } of lore.scopeMembers(scopeId.data, ['resident'])) {
    const row = lore.get(lore_id);
    if (row?.status === 'canon' && row.region === region && (row.category === 'npc_core' || row.category === 'npc_archetype')) {
      names.set(lore_id, row.title);
    }
  }
  const neighbors = [...new Set(lore.relations(location, ['public']).flatMap(({ id }) => {
    const other = lore.get(id);
    return other?.status === 'canon' && other.category === 'location_city' && other.region === region ? [id] : [];
  }))];
  const local = { kind: 'scope', id: scope } as const;
  const messages = backgroundWindow('macro.location', location,
    WORLD_PROMPTS['macro.location'] +
      '\n【地点常态总管】只写当下，不推进年份。只交 JSON，含可公开的 digest、本地 news 和至多 32 项 proposals。' +
      'news 每条只写 text 与 importance（S、A、B），proposals 直接列本地操作。绝不把里层原样投成传闻。',
    { scope: new Set([scope]), lore: new Set([location, ...secrets.map(({ id }) => id), ...neighbors]),
      secret: new Set(secrets.map(({ id }) => id)), entity: new Set(names.keys()) }, [
      part('location_full_card', '【本地 ' + location + '】' + card.title + '\n' + (lore.publicBody(location) ?? ''), [loreRef(location)], true),
      ...secrets.map(({ id, body }) => part('location_full_card', '本地点里层：' + body, [loreRef(id, 'secret', location)], true)),
      ...neighbors.map((id) => part('neighbor_names', '邻地：' + lore.get(id)!.title, [loreRef(id)], true)),
      ...[...names].map(([id, name]) => part('resident_public_namecards', '本地驻留：' + name, [{ kind: 'entity', id }])),
      ...(evidence.report ? [part('last_location_report', '本地上次报告：' + evidence.report, [local])] : []),
      ...evidence.news.map(({ text }) => part('location_received_news', '本地已到达新闻：' + text, [local])),
    ], cleaner, input.onViolation);
  const result = await callTask(model, task, messages, { type: 'json', name: 'ambient_report', schema: AmbientReportSchema }, context, signal);
  const report = AmbientReportSchema.parse(result.json);
  if (report.scope !== undefined && report.scope !== scope) throw new EngineError('scope_forbidden', '地点报告不能写到别处。');
  const surface = (text: string) => {
    const clean = cleaner.output(guard.strip(text));
    return clean.blocked ? '' : clean.text;
  };
  const digest = surface(report.digest);
  const news = report.news.map((n) => ({ ...n, text: surface(n.text) })).filter(({ text }) => !!text);
  const ops = report.proposals.flatMap<DeltaOp>((op) => {
    if (op.op === 'overlay.set') {
      const value = surface(op.value);
      return op.value && !value ? [] : [{ ...op, value }];
    }
    if (op.op === 'flag.set' && typeof op.value === 'string') {
      const value = surface(op.value);
      return op.value && !value ? [] : [{ ...op, value }];
    }
    return [op];
  });
  return { output: { scope, digest, news }, ops, effects: { kind: 'ambient', region: evidence.region, digest, news } };
}
