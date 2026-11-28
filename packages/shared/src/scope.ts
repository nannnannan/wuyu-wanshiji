import { z } from 'zod';
import { LoreIdSchema } from './lore.ts';
import { RegionSchema } from './taxonomy.ts';

export const ScopeIdSchema = z.string().regex(/^(?:heaven|(?:region|subregion|location|faction):[a-z0-9][a-z0-9_.-]*)$/u);
export type ScopeId = z.infer<typeof ScopeIdSchema>;
// Actors are per-save scopes. They do not become nodes of the static C2 master tree.
export const ActorScopeIdSchema = z.string().regex(/^actor:[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u);
export const SeasonScopeIdSchema = z.union([ScopeIdSchema, ActorScopeIdSchema]);
export const ScopeKindSchema = z.enum(['heaven', 'region', 'subregion', 'location', 'faction']);
export type ScopeKind = z.infer<typeof ScopeKindSchema>;
export const ScopeLevelSchema = z.literal([0, 1, 2]);
export type ScopeLevel = z.infer<typeof ScopeLevelSchema>;
export const ScopeMemberRoleSchema = z.enum(['self', 'resident', 'member', 'landmark', 'history', 'secret_lore']);
export type ScopeMemberRole = z.infer<typeof ScopeMemberRoleSchema>;
export const ScopeSchema = z.strictObject({
  id: ScopeIdSchema, level: ScopeLevelSchema, kind: ScopeKindSchema, parent: ScopeIdSchema.nullable(),
  lore_id: LoreIdSchema.nullable(), region: RegionSchema, cross_region: z.literal([0, 1]),
});
export type Scope = z.infer<typeof ScopeSchema>;
export const ScopeMemberSchema = z.strictObject({ scope_id: ScopeIdSchema, lore_id: LoreIdSchema, role: ScopeMemberRoleSchema });
export type ScopeMember = z.infer<typeof ScopeMemberSchema>;
