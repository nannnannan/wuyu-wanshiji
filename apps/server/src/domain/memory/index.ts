import { z } from 'zod';
import { ContextFactSchema, MemorySummarySchema, NonemptyStringSchema, RegionSchema, ScopeIdSchema } from '@wuyu/shared';
import type { PathNode, ReadSnapshot } from '@wuyu/shared';
import type { DbReader } from '../../infra/db/read/index.ts';
import type { StoryNode } from '../tree/index.ts';

const shortText = z.string().trim().min(1).max(4_000);
export const MemoryDraftSchema = z.strictObject({
  summaries: z.array(z.strictObject({ level: z.literal([1, 2, 3]), owner: NonemptyStringSchema.default('world'), text: shortText })).max(12).default([]),
  facts: z.array(z.strictObject({ subject: NonemptyStringSchema, predicate: NonemptyStringSchema, object: shortText,
    confidence: z.number().min(0).max(1).default(1) })).max(24).default([]),
  episodes: z.array(z.strictObject({ owner: NonemptyStringSchema, text: shortText, importance: z.int().min(1).max(10) })).max(24).default([]),
});
export type MemoryDraft = z.infer<typeof MemoryDraftSchema>;
export const JadeDraftSchema = z.strictObject({
  sender: NonemptyStringSchema, threadId: NonemptyStringSchema, content: shortText,
  kind: z.enum(['scheduled', 'reactive', 'player_reply', 'npc_reply']).default('scheduled'),
  deliverAfterOnlineMin: z.int().nonnegative().default(0),
});
export type JadeDraft = z.input<typeof JadeDraftSchema>;
export const ChronicleDraftSchema = z.strictObject({
  scope: z.union([RegionSchema, z.literal(['world', 'personal']),
    ScopeIdSchema.refine((id) => id.startsWith('region:') || id.startsWith('subregion:'))]).default('world'),
  title: NonemptyStringSchema, text: shortText,
});

export function readJade(db: DbReader, threadId?: string) {
  return db.all(`SELECT id, sender, thread_id AS threadId, season_index AS seasonIndex, kind, content,
    deliver_after_online_min AS deliverAfterOnlineMin, status, delivered_at AS deliveredAt, read_at AS readAt,
    created_at AS createdAt FROM jade_messages WHERE (? IS NULL OR thread_id = ?) ORDER BY created_at, rowid`,
  threadId ?? null, threadId ?? null).map((row) => z.strictObject({
    id: z.string(), sender: z.string(), threadId: z.string(), seasonIndex: z.int(), kind: JadeDraftSchema.shape.kind.unwrap(),
    content: z.string(), deliverAfterOnlineMin: z.int().nullable(), status: z.enum(['queued', 'delivered', 'read', 'expired']),
    deliveredAt: z.string().nullable(), readAt: z.string().nullable(), createdAt: z.string(),
  }).parse(row));
}
export type JadeMessage = ReturnType<typeof readJade>[number];

export function jadeThread(db: DbReader, threadId: string, npcId: string, seasonIndex: number): PathNode[] {
  const messages = readJade(db, threadId).filter((msg) => msg.seasonIndex <= seasonIndex
    && (msg.status === 'delivered' || msg.status === 'read') && (msg.sender === 'player' || msg.sender === npcId));
  return messages.slice(-10).map((msg) => ({
    id: msg.id, role: msg.sender === 'player' ? 'user' : 'narrator', speaker: msg.sender,
    contentCanon: msg.content, summary: null, seasonIndex: msg.seasonIndex,
  }));
}

export function readChronicle(db: DbReader, throughSeason?: number) {
  return db.all(`SELECT id, season_index AS seasonIndex, scope, title, text, job_id AS jobId, created_at AS createdAt
    FROM chronicle WHERE (? IS NULL OR season_index <= ?) ORDER BY season_index, id`, throughSeason ?? null, throughSeason ?? null)
    .map((row) => z.strictObject({ id: z.int(), seasonIndex: z.int(), scope: ChronicleDraftSchema.shape.scope.unwrap(),
      title: z.string(), text: z.string(), jobId: z.string().nullable(), createdAt: z.string() }).parse(row));
}

export function readMemory(db: DbReader, path: readonly StoryNode[], season: number): NonNullable<ReadSnapshot['memory']> {
  const members = new Set(path.map(({ id }) => id));
  const onPath = (node: unknown) => node === null || (typeof node === 'string' && members.has(node));
  const summaries = db.all(`SELECT id, level, owner, from_node AS fromNode, to_node AS toNode, season_index AS seasonIndex,
    text, superseded_by AS supersededBy FROM memory_summaries WHERE season_index <= ? ORDER BY id`, season)
    .filter(({ fromNode, toNode }) => onPath(fromNode) && onPath(toNode)).map((row) => MemorySummarySchema.parse(row));
  const facts = db.all(`SELECT subject, predicate, object, node_id AS nodeId FROM memory_facts
    WHERE retracted = 0 AND season_index <= ? ORDER BY id`, season)
    .filter(({ nodeId }) => onPath(nodeId)).map((row) => ContextFactSchema.parse(row));
  const episodes = db.all(`SELECT owner, text, node_id AS nodeId, season_index AS seasonIndex FROM memory_episodes
    WHERE season_index <= ? ORDER BY importance DESC, id DESC`, season)
    .filter(({ nodeId }) => onPath(nodeId))
    .map((row) => z.strictObject({ owner: z.string(), text: z.string(), nodeId: z.string().nullable(), seasonIndex: z.int().nonnegative() }).parse(row));
  const chronicle = readChronicle(db, season).flatMap(({ scope, seasonIndex, text }) => {
    const region = RegionSchema.safeParse(scope === 'world' ? 'global' : scope.replace(/^region:/u, ''));
    return region.success ? [{ region: region.data, seasonIndex, text }] : [];
  });
  return { summaries, facts, episodes, chronicle };
}
