import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { REALM_MAJORS } from '@wuyu/shared';
import type { ReadSnapshot, SeedEntry } from '@wuyu/shared';
import { assembleContext } from '../../context/index.ts';
import { compileCleaning } from '../../context/render/index.ts';
import { LoreIndex, searchPublicLore } from '../../domain/lore/read/index.ts';
import { secretGateOpens } from '../../domain/lore/read/secret-gate.ts';
import { composeWorld } from '../../domain/lore/repository.ts';
import type { Issue, LoadedPack, PackValidationReady, ValidateFiles, ValidateReport } from '../../domain/lore/repository.ts';
import { openWorldMasterReadonly } from '../../infra/db/read/index.ts';
import { WORKSPACE_ROOT } from '../../infra/paths/index.ts';

const prefix = 'wuyu-lore-smoke-';
const fixtureTime = '2026-01-01T00:00:00.000Z';
const canonCount = 262;
const sample = <T>(rows: readonly T[], limit: number): readonly T[] => rows.length <= limit ? rows
  : Array.from({ length: limit }, (_, i) => rows[Math.floor(i * rows.length / limit)]!);

const issue = (code: string, message: string, pack?: LoadedPack, entryId?: string,
  severity: Issue['severity'] = 'error'): Issue => ({
  gate: 6, code: 'G6.' + code, severity, batch: pack?.batch.code ?? null,
  entry_id: entryId ?? null, shard: entryId ? pack?.entryOrigins.get(entryId)?.file ?? null : null, field: null, message,
});

interface SmokeResult { issues: Issue[]; fts_p95_ms?: number }

function snapshot(entry: SeedEntry, loreRevision: number): ReadSnapshot {
  const npc = entry.category === 'npc_core' || entry.category === 'npc_archetype' || entry.category === 'spirit_beast';
  const locationId = entry.category === 'location_city' || entry.category === 'secret_realm' ? entry.id : entry.location_id;
  return {
    headNodeId: 'lore-smoke', loreRevision, flags: {}, messages: [],
    state: {
      clock: { eraName: '试导入', year: 1, season: 0, seasonIndex: 0, dayInSeason: 1, shichen: 0, solarTerm: 0,
        updatedAt: fixtureTime, lastAdvanceLocalDay: null },
      player: { realm: REALM_MAJORS[entry.realm_visibility], realmPhase: 'peak', mood: '澄明', obsession: '核对线索',
        lifespanYears: 1, locationId, items: [] },
      scene: { locationId, npcIds: npc ? [entry.id] : [], region: entry.region }, relations: [],
    },
  };
}

// Any shared substring of at least eight Unicode characters contains a shared eight-character window.
function secretWindows(secret: string) {
  const size = 8;
  const windows = new Set<string>();
  const points = [...secret];
  for (let i = 0; i + size <= points.length; i++) windows.add(points.slice(i, i + size).join(''));
  return (text: string) => {
    if (!windows.size) return undefined;
    const chars = [...text];
    for (let i = 0; i + size <= chars.length; i++) {
      const part = chars.slice(i, i + size).join('');
      if (windows.has(part)) return part;
    }
    return undefined;
  };
}

export async function smokePacks(input: PackValidationReady, mode: ValidateReport['mode'], files: ValidateFiles = {}): Promise<SmokeResult> {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, prefix));
  const file = join(dir, 'world_master.db');
  try {
    let packs: LoadedPack[];
    let revision: number;
    try {
      packs = input.packs();
      revision = composeWorld(file, { canon: input.canon, mapping: input.mapping, rules: input.rules,
        legacySeeds: null, packs }, fixtureTime).loreRevisionAfter;
    } catch {
      // SQLite and source errors may quote author-controlled fields. Never pass their text to the report.
      return { issues: [issue('import_failed', '沙盒组装失败，未写入正式世界库')] };
    }

    let db;
    try { db = openWorldMasterReadonly(file); }
    catch { return { issues: [issue('integrity', '无法打开已组装的沙盒世界库')] }; }
    const issues: Issue[] = [];
    let p95: number | undefined;
    const result = (): SmokeResult => ({ issues: issues.map(input.redactIssue), ...(p95 === undefined ? {} : { fts_p95_ms: p95 }) });
    try {
      const count = (sql: string) => db.get(sql)?.n;
      const packEntries = packs.reduce((sum, pack) => sum + pack.bundle.entries.length, 0);
      const quick = db.all('PRAGMA quick_check');
      if (db.all('PRAGMA foreign_key_check').length !== 0 || quick.length !== 1 || quick[0]?.quick_check !== 'ok'
        || count('SELECT count(*) AS n FROM lore_entries') !== canonCount + packEntries
        || count('SELECT count(*) AS n FROM lore_pack_entries') !== packEntries
        || count("SELECT count(*) AS n FROM lore_entries WHERE source = 'seed' AND id NOT IN (SELECT entry_id FROM lore_pack_entries)") !== 0
        || count('SELECT count(*) AS n FROM lore_packs') !== packs.length) {
        issues.push(issue('integrity', '沙盒的外键、快速完整性或词条来源计数不符'));
        return result();
      }

      const locate = db.prepare('SELECT level, lore_id FROM scopes WHERE id = ?');
      const membership = db.prepare('SELECT 1 AS present FROM scope_members WHERE scope_id = ? AND lore_id = ? AND role = ?');
      const noLocation = new Set(input.rules.derive.excludeLocations);
      const noFaction = new Set(input.rules.derive.excludeFactions);
      for (const pack of packs) {
        const kind = pack.batch.code === 'B07' || pack.batch.code === 'B08' ? 'location'
          : pack.batch.code === 'B11' ? 'faction' : null;
        if (kind) for (const { id } of pack.bundle.entries) {
          if ((kind === 'location' ? noLocation : noFaction).has(id)) continue;
          const scope = locate.get(kind + ':' + id);
          if (scope?.level !== 2 || scope.lore_id !== id) issues.push(issue('scope_missing', '条目没有生成应有的二级作用域', pack, id));
        }
        for (const { scope_id, lore_id, role } of pack.meta.scope_members) {
          if (!membership.get(scope_id, lore_id, role)) issues.push(issue('scope_missing', '侧车登记的作用域成员未生效', pack, lore_id));
        }
      }

      const target = packs.flatMap((pack) => {
        const sealed = new Set(pack.meta.sealed_secrets);
        return pack.bundle.entries.filter(({ id }) => input.targetIds.has(id)).map((entry) => ({ pack, entry, sealed: sealed.has(entry.id) }));
      });
      const queries = new Set(sample(target, 200).flatMap(({ entry }) => [entry.title,
        ...entry.keys.filter(({ kind }) => kind === 'primary').map(({ key }) => key)]));
      const times = [...queries].map((query) => {
        const started = performance.now();
        searchPublicLore(db, query);
        return performance.now() - started;
      }).sort((a, b) => a - b);
      const percentile = times[Math.ceil(times.length * 0.95) - 1];
      if (percentile !== undefined) {
        p95 = Number(percentile.toFixed(3));
        if (percentile >= 20) issues.push(issue('fts_latency', '公开全文检索 p95 未低于 20 ms', undefined, undefined,
          mode === 'all' ? 'error' : 'warn'));
      }

      const hidden = target.filter(({ entry }) => entry.content_secret !== null);
      if (!hidden.length) return result();
      const view = new LoreIndex(db).view();
      const text = (name: string) => readFileSync(join(WORKSPACE_ROOT, 'content', name), 'utf8');
      const data = (file: string | undefined, name: string) => JSON.parse((file ? readFileSync(file, 'utf8') : text(name)).replace(/^\uFEFF/u, ''));
      const cleaner = compileCleaning(data(files.cleaningRulesFile, 'cleaning-rules.json'), data(files.bannedWordsFile, 'banned-words.json'));
      const deps = { lore: view, cleaner, z1Core: text('z1-core.md') };
      for (const { pack, entry } of mode === 'all' ? sample(hidden, 500) : hidden) {
        const snap = snapshot(entry, revision);
        const context = await assembleContext({ saveId: 'lore-smoke', headNodeId: snap.headNodeId, seed: 0, profile: 'narrator',
          genType: 'normal', input: '查看眼前的线索。', focus: { entryIds: [entry.id] } }, snap, deps);
        const body = view.publicBody(entry.id);
        if (body === undefined || !context.inspector.candidates.some(({ id }) => id === entry.id)) {
          issues.push(issue('integrity', '沙盒无法召回该条目的前台路径', pack, entry.id));
          continue;
        }
        const find = secretWindows(entry.content_secret!);
        const leaked = find(body) ?? find(context.messages.map(({ text: message }) => message).join('\n'));
        if (leaked !== undefined || view.unlockedSecret(entry.id, snap, 'narrator') !== undefined) {
          const problem = issue('secret_visible', '未解锁的里层出现在前台上下文或公开读取路径', pack, entry.id);
          if (leaked !== undefined) problem.masked = { len: 8, sha8: createHash('sha256').update(leaked).digest('hex').slice(0, 8) };
          issues.push(problem);
        }
      }
      // Check reachability for every non-sealed target, even when the no-leak check sampled only 500.
      for (const { pack, entry, sealed } of hidden) {
        if (sealed) continue;
        const gate = entry.secret_gate;
        const snap = snapshot(entry, revision);
        const unlocked: ReadSnapshot = { ...snap, flags: { ['secret.' + entry.id]: 'full' },
          state: { ...snap.state, relations: gate?.relationMin ? [{ a: 'player', b: entry.id, stage: gate.relationMin }] : [] } };
        if (!gate || !secretGateOpens(entry.id, gate, unlocked, 'narrator') || view.unlockedSecret(entry.id, unlocked, 'narrator') === undefined) {
          issues.push(issue('unlock_unreachable', '已授予解锁旗标并满足关系要求，旁白仍无法解锁该里层', pack, entry.id));
        }
      }
      return result();
    } catch {
      issues.push(issue('integrity', '无法完成沙盒完整性、公开检索或前台上下文检查'));
      return result();
    } finally { db.close(); }
  } finally {
    if (dirname(resolve(dir)) !== root || !basename(dir).startsWith(prefix)) throw new Error('Unexpected lore sandbox path');
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
