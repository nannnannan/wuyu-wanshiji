import { z } from 'zod';
import { CanonRefSectionSchema, LoreIdSchema, RegionSchema, ScopeMemberSchema } from '@wuyu/shared';
import type { CanonRefSection, Region, ScopeId, ScopeMember } from '@wuyu/shared';
import type { ReadonlyDb } from '../../../infra/db/read/index.ts';
import type { RelationEdge } from './lore-index.ts';

const brand = Symbol('SecretCapability');
type Policy = { kind: 'full' } | { kind: 'region'; region: Region } | { kind: 'self'; entityId: string };
type SecretBody = Readonly<{ body: string; leakTerms: readonly string[] }>;
export interface SecretCapability {
  readonly [brand]: true;
  read(db: ReadonlyDb, id: string): SecretBody | undefined;
  relations(db: ReadonlyDb, id: string, sections?: readonly CanonRefSection[]): RelationEdge[];
  secretScopeMembers(db: ReadonlyDb, id: ScopeId): ScopeMember[];
}
const leakTerms = z.array(z.string());
const refs = z.strictObject({
  src: LoreIdSchema, dst: LoreIdSchema, section: CanonRefSectionSchema, occurrences: z.int().positive(),
});
const permits = (policy: Policy, id: unknown, region: unknown): boolean => policy.kind === 'full'
  || (policy.kind === 'self' ? id === policy.entityId : region === 'global' || region === policy.region);

function capability(policy: Policy): SecretCapability {
  const canRead = (db: ReadonlyDb, id: string): boolean => {
    if (db.access !== 'read') throw new Error('Secret capability requires a read-only world connection');
    const row = db.get("SELECT region FROM lore_entries WHERE id = ? AND status = 'canon'", id);
    return !!row && permits(policy, id, row.region);
  };
  return Object.freeze<SecretCapability>({
    [brand]: true,
    read(db, id) {
      if (!canRead(db, id)) return undefined;
      // Recheck policy in the body query so a concurrent import cannot move an entry across a region gate.
      const region = policy.kind === 'region' ? policy.region : null;
      const row = db.get(`SELECT s.body, s.leak_terms FROM lore_secrets AS s JOIN lore_entries AS e ON e.id = s.entry_id
        WHERE e.id = ? AND e.status = 'canon' AND (? IS NULL OR e.region IN ('global', ?))`, id, region, region);
      if (!row) return undefined;
      return { body: z.string().parse(row.body), leakTerms: leakTerms.parse(JSON.parse(z.string().parse(row.leak_terms))) };
    },
    relations(db, id, sections = CanonRefSectionSchema.options) {
      if (!canRead(db, id)) return [];
      const wanted = new Set(sections);
      return db.all(`
        SELECT r.*, s.region AS src_region FROM canon_refs AS r
        JOIN lore_entries AS s ON s.id = r.src JOIN lore_entries AS d ON d.id = r.dst
        WHERE (r.src = ? OR r.dst = ?) AND s.status = 'canon' AND d.status = 'canon'
        ORDER BY r.src, r.dst, r.section
      `, id, id).flatMap(({ src_region, ...row }) => {
        const { src, dst, section, occurrences } = refs.parse(row);
        // An inbound private link belongs to its author, not the entry it points at.
        if (!wanted.has(section) || ((section === 'secret' || section === 'meta') && !permits(policy, src, src_region))) return [];
        return [{ id: src === id ? dst : src, rel: 'canon_ref', weight: 1, direction: src === id ? 'out' : 'in', section, occurrences }];
      });
    },
    secretScopeMembers(db, id) {
      if (db.access !== 'read') throw new Error('Secret capability requires a read-only world connection');
      return db.all(`SELECT m.*, e.region FROM scope_members AS m JOIN lore_entries AS e ON e.id = m.lore_id
        WHERE m.scope_id = ? AND m.role = 'secret_lore' AND e.status = 'canon' ORDER BY m.lore_id`, id)
        .flatMap(({ region, ...row }) => permits(policy, row.lore_id, region) ? [ScopeMemberSchema.parse(row)] : []);
    },
  });
}

export function FullSecretCapability(): SecretCapability {
  return capability({ kind: 'full' });
}
export function RegionSecretCapability(region: Region): SecretCapability {
  return capability({ kind: 'region', region: RegionSchema.parse(region) });
}
export function SelfSecretCapability(entityId: string): SecretCapability {
  return capability({ kind: 'self', entityId: LoreIdSchema.parse(entityId) });
}
