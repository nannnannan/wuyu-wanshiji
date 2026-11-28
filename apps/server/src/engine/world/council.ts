import { ClusterRulingSchema, RegionDigestSchema, WorldDigestSchema } from '@wuyu/shared';
import type { RegionDigest, ScopeDirective } from '@wuyu/shared';
import { FullSecretCapability, RegionSecretCapability } from '../../domain/lore/read/secret.ts';
import { approvedClaims, deterministicRuling, foldClaims, realmRank, resolvedClaims, validateRuling } from '../../domain/world/index.ts';
import type { ClaimArbitration, RankedClaim, SeasonCluster } from '../../domain/world/index.ts';
import type { SeasonFinal, SeasonProposal, SeasonResult, SeasonStepContext } from '../contracts/index.ts';
import { claimEnvironment, claimSubjects, factsFor, isPerson, jsonPart, leakFilter, namecard, placement, roleCall, safeNews,
  scopeRef, scopeRegion, scopedCards, unique } from './season-data.ts';
import type { SeasonRuntime } from './season-data.ts';
import { createHash } from 'node:crypto';

const prepareId = 'L4.prepare';
export const worldCouncilId = 'L4.world';
const compact = (value: string, limit: number) => value.length > limit ? value.slice(0, limit - 1) + '…' : value;
const preparation = (input: SeasonStepContext) => input.priorSteps[prepareId]!;
function picked(input: SeasonStepContext, plan: ClaimArbitration) {
  const rulings = new Map(Object.values(input.priorSteps).flatMap(({ cluster }) => cluster ? [[cluster.id, {
    ruling: cluster.ruling, confirmed: cluster.resolution === 'council',
  }] as const] : []));
  return resolvedClaims(plan, rulings);
}

export function fallbackCluster(cluster: SeasonCluster): SeasonProposal {
  return { cluster: { id: cluster.id, resolution: 'deterministic', ruling: deterministicRuling(cluster) } };
}
export async function runCluster(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, cluster: SeasonCluster): Promise<SeasonProposal> {
  const { id, scope, claims, choices, fixed } = cluster;
  const entities = claimSubjects(claims);
  const cards = entities.map((id) => namecard(rt, id));
  const scopeIds = unique([scope, ...cluster.areas, ...claims.map(({ issuer }) => issuer),
    ...entities.flatMap((id) => {
      const p = placement(rt, id);
      return p ? [...p.factions, ...(p.location ? [p.location] : [])] : [];
    })]);
  const loreIds = unique([
    ...scopeIds.flatMap((id) => rt.scopes.get(id)?.lore_id ? [rt.scopes.get(id)!.lore_id!] : []),
    ...claims.flatMap(({ op }) => op.op === 'overlay.set' ? [op.loreId, ...(op.field === 'faction_id' ? [op.value] : [])]
      : op.op === 'item.add' ? [op.item.id] : op.op === 'item.remove' ? [op.itemId] : op.op === 'location.move' ? [op.to] : []),
  ]).filter((id) => rt.lore.get(id)?.status === 'canon');
  const owner = rt.scopes.get(scope);
  const cap = scope === 'heaven' ? FullSecretCapability() : RegionSecretCapability(owner!.region);
  const inner = loreIds.flatMap((id) => {
    const row = rt.lore.get(id)!;
    const own = rt.roster.scopes.find(({ lore_id }) => lore_id === id);
    if (!row.has_secret || isPerson(row.category) || (scope !== 'heaven' && own && !cluster.areas.includes(own.id)
      && scopeRegion(own.id, rt.scopes) !== scopeRegion(scope, rt.scopes))) return [];
    const secret = cap.read(rt.ports.world, id);
    return secret ? [{ id, ...secret }] : [];
  });
  const allowedScopes = new Set(scopeIds);
  const allDirectives = preparation(input).arbitrationDirectives ?? [];
  // A directed message is relevant only if it concerns a named participant on this side of the border.
  const directives = allDirectives.filter(({ to }) => allowedScopes.has(to)
    && (scope === 'heaven' || !rt.scopes.has(to) || scopeRegion(to, rt.scopes) === scopeRegion(scope, rt.scopes)));
  const answer = await roleCall(rt, input, stepId, 'council.cluster', scope + '/' + id, id,
    '【冲突簇仲裁】你只裁定本簇。fixed 是既定裁决，不能推翻。choices 中每条都须选择、修改或拒绝。' +
      '同一 atomicGroup 必须一起通过或一起拒绝。修改不能换操作、主体或资源。交 ClusterRuling JSON。',
    { entity: new Set(entities), scope: allowedScopes, secret: new Set(inner.map(({ id }) => id)),
      lore: new Set([...loreIds, ...cards.flatMap(({ refs }) => refs.filter(({ kind }) => kind === 'lore').map(({ id }) => id))]) }, [
      ...scopedCards(rt, 'cluster_subject_data_within_scope', loreIds, inner),
      ...cards.map(({ value, refs }) => jsonPart('cluster_subject_data_within_scope', value, refs)),
      jsonPart('cluster_claims_and_reasons', { claims, choices, fixed }, [scopeRef(scope)]),
      jsonPart('relevant_directives', directives, unique(directives.map(({ to }) => to)).map(scopeRef)),
      jsonPart('relevant_fact_ledger', factsFor(rt, [...loreIds, ...entities, ...scopeIds.filter((id) => id !== 'heaven')]), [scopeRef(scope)]),
    ], { type: 'json', name: 'cluster_ruling', schema: ClusterRulingSchema });
  const raw = ClusterRulingSchema.parse(answer.json);
  const guard = leakFilter(inner);
  if (guard.tainted(raw.amended)) throw new Error('privileged_cluster_amendment');
  const sanitized = { ...raw, rejected: raw.rejected.map(({ id, reason }) => ({ id, reason: guard.text(reason, '合议未通过') })) };
  const ruling = validateRuling(cluster, sanitized, claimEnvironment(rt, allDirectives.filter(({ from }) => from === 'heaven')));
  return { cluster: { id, resolution: 'council', ruling } };
}

function regionClaims(rt: SeasonRuntime, input: SeasonStepContext, area: string) {
  return picked(input, preparation(input).arbitration!).filter(({ claim }) => claim.area === area
    || (claim.issuer === 'heaven' && claimSubjects([claim]).some((id) => placement(rt, id)?.area === area)));
}
function confirmations(rows: ReturnType<typeof picked>) {
  return rows.filter(({ claim, confirmed }) => claim.needsConfirmation && !confirmed).slice(0, 12).map(({ claim }) => {
    const { op } = claim;
    const subject = claimSubjects([claim])[0] ?? '';
    // This is a short, typed authority request, never an actor's plan or rationale.
    const text = '待确认 ' + claim.id + ' 主体 ' + subject + ' '
      + (op.op === 'realm.set' ? '相邻境界 ' + op.to + '/' + (op.phase ?? '') : '此世终结');
    return { claimId: claim.id, subject, text };
  });
}
function localReports(rt: SeasonRuntime, input: SeasonStepContext, scope: string) {
  return (preparation(input).collected ?? []).filter((row) => claimEnvironmentArea(rt, row.scope) === scope);
}
function claimEnvironmentArea(rt: SeasonRuntime, scope: string): string {
  if (scope.startsWith('actor:')) return placement(rt, scope.slice(6))?.area ?? 'heaven';
  const own = rt.scopes.get(scope);
  return own?.level === 2 ? own.parent! : scope;
}
function regionOutput(scope: string, digest: RegionDigest, requests: ReturnType<typeof confirmations>): SeasonProposal {
  return { regionDigest: { scope, ...digest, digest: compact(digest.digest.trim() || '本域平稳。', 1500),
    confirmationRequests: requests, upward: digest.upward.filter(({ to }) => to === 'heaven').slice(0, 6)
      .map(({ to, text }) => ({ to, text: compact(text, 200) })) } };
}
export function fallbackRegion(rt: SeasonRuntime, input: SeasonStepContext, scope: string): SeasonProposal {
  const reports = localReports(rt, input, scope);
  const digest = [reports.find((r) => r.scope === scope)?.digest,
    ...reports.filter((r) => /^(?:location|faction):/u.test(r.scope)).slice(0, 3).map(({ digest }) => compact(digest, 250)),
    '本域记有 ' + reports.length + ' 份作用域报告。'].filter(Boolean).join('\n');
  return regionOutput(scope, { digest, news: [], upward: [] }, confirmations(regionClaims(rt, input, scope)));
}
export async function runRegionCouncil(rt: SeasonRuntime, input: SeasonStepContext, stepId: string, scope: string): Promise<SeasonProposal> {
  const scopesReports = localReports(rt, input, scope);
  const claims = regionClaims(rt, input, scope);
  const plan = preparation(input).arbitration!;
  const localClusters = plan.clusters.filter((cluster) => cluster.scope === scope || cluster.areas.includes(scope));
  const claimIds = new Set(claims.map(({ claim }) => claim.id));
  const rulings = new Map(Object.values(input.priorSteps).flatMap(({ cluster }) => cluster ? [[cluster.id, cluster.ruling] as const] : []));
  const accepted = claims.map(({ claim, confirmed }) => ({
    id: claim.id, scope: claim.issuer, action: claim.op.op, subject: claimSubjects([claim]),
    pendingWorldConfirmation: claim.needsConfirmation && !confirmed,
  }));
  const answer = await roleCall(rt, input, stepId, 'council.region', scope, scope,
    '【域级合议】只汇总本域既定提案、裁决和摘要。给天道的 digest 必须是简短大势，不逐一罗列人物，不复述秘辛。' +
      '未确认的提案不能当作定稿新闻。交 RegionDigest JSON。', { scope: new Set([scope]) }, [
      jsonPart('region_accepted_claim_summaries', accepted, [scopeRef(scope)]),
      jsonPart('region_cluster_rulings', localClusters.map((cluster) => ({
        cluster: cluster.id, accepted: (cluster.ruling ?? rulings.get(cluster.id))?.accepted.filter((id) => claimIds.has(id)) ?? [],
      })), [scopeRef(scope)]),
      jsonPart('region_l1_l3_digests', scopesReports.map(({ scope, digest, upward }) => ({
        scope, digest, upward: upward.filter(({ to }) => to === claimEnvironmentArea(rt, scope)),
      })), [scopeRef(scope)]),
    ], { type: 'json', name: 'region_digest', schema: RegionDigestSchema });
  const output = RegionDigestSchema.parse(answer.json);
  const reportIds = new Set(scopesReports.flatMap(({ scope }) => rt.scopes.get(scope)?.lore_id ? [rt.scopes.get(scope)!.lore_id!] : []));
  return regionOutput(scope, { ...output, news: safeNews(rt, output.news, leakFilter([]), reportIds) }, confirmations(claims));
}

export async function runWorldCouncil(rt: SeasonRuntime, input: SeasonStepContext, stepId: string): Promise<SeasonProposal> {
  // Direct DAG inputs only: the raw L3 reports and L4 preparation are not even reachable here.
  const roots = Object.values(input.priorSteps).flatMap(({ regionDigest }) => regionDigest ? [regionDigest] : []);
  const cross = Object.values(input.priorSteps).flatMap(({ cluster }) => cluster ? [{
    id: cluster.id, resolution: cluster.resolution,
    accepted: cluster.ruling.accepted, rejected: cluster.ruling.rejected.map(({ id, reason }) => ({ id, reason: compact(reason, 160) })),
    amendedIds: cluster.ruling.amended.map(({ id }) => id),
  }] : []);
  const factIds = ['world', 'heaven', ...rt.lore.scopeMembers('heaven', ['history', 'self']).map(({ lore_id }) => lore_id),
    ...roots.flatMap(({ scope }) => [scope, ...(rt.scopes.get(scope)?.lore_id ? [rt.scopes.get(scope)!.lore_id!] : [])])];
  const answer = await roleCall(rt, input, stepId, 'council.world', 'heaven', 'world',
    '【总合议】只以域摘要、跨域裁决、事实账本判断跨域一致性。只能否决所见提案，不能自行添加状态操作。' +
      '对摘要中的待确认改动，如确实同意，在 facts 写 subject=主体ID、predicate=season.confirmed、object=提案ID。交 WorldDigest JSON。',
    { scope: new Set(['heaven', ...roots.map(({ scope }) => scope)]) }, [
      ...roots.map(({ scope, digest, upward, confirmationRequests }) => jsonPart('region_digests', {
        scope, digest: compact(digest, 480), upward,
        pending: confirmationRequests.map(({ text }) => compact(text, 240)),
      }, [scopeRef(scope)])),
      jsonPart('cross_region_cluster_rulings', cross, [scopeRef('heaven')]),
      jsonPart('fact_ledger', factsFor(rt, factIds), [scopeRef('heaven')]),
    ], { type: 'json', name: 'world_digest', schema: WorldDigestSchema });
  return { worldDigest: WorldDigestSchema.parse(answer.json) };
}

function publicEvent(rt: SeasonRuntime, claim: RankedClaim): SeasonFinal['events'][number] | undefined {
  const { op } = claim;
  const area = claim.area === 'heaven' ? claimEnvironmentArea(rt, claim.issuer) : claim.area;
  switch (op.op) {
    case 'location.move':
      return { scope: area, subject: op.target,
        text: (rt.resolveActor(op.target)?.name ?? op.target) + ' 移步至 ' + (rt.lore.get(op.to)?.title ?? op.to) + '。' };
    case 'life.end':
      return { scope: area, subject: op.target ?? 'player', text: (rt.resolveActor(op.target ?? 'player')?.name ?? '此人') + ' 此世已终。' };
    case 'entity.spawn': return { scope: area, subject: '', text: '此地新有传闻：' + op.draft.title + '。' };
    case 'overlay.set':
      if (op.field === 'faction_id') return { scope: area, subject: op.loreId,
        text: (rt.lore.get(op.loreId)?.title ?? op.loreId) + ' 的归属已有定议。' };
      return undefined;
    default: return undefined;
  }
}

export function finalizeSeason(rt: SeasonRuntime, input: SeasonStepContext): SeasonFinal {
  const source = preparation(input);
  const world = input.priorSteps[worldCouncilId]?.worldDigest;
  if (!world) throw new Error('missing_world_ruling');
  const voted = picked(input, source.arbitration!);
  const requested = new Map(Object.values(input.priorSteps).flatMap(({ regionDigest }) =>
    regionDigest?.confirmationRequests.map(({ claimId, subject }) => [claimId, subject] as const) ?? []));
  const approved = approvedClaims(voted, new Set(world.vetoes.map(({ claimId }) => claimId)),
    new Set(world.facts.flatMap(({ predicate, subject, object }) => predicate === 'season.confirmed'
      && requested.get(object) === subject ? [object] : [])));
  const reports = [
    ...source.collected ?? [],
    ...Object.values(input.priorSteps).flatMap(({ regionDigest }) => regionDigest ? [regionDigest] : []),
  ];
  const news = new Map<string, SeasonFinal['news'][number]>();
  for (const report of reports) for (const draft of report.news) {
    const row = report.scope.startsWith('actor:') ? placement(rt, report.scope.slice(6)) : undefined;
    const originScope = row?.location ?? row?.area ?? report.scope;
    const originRegion = scopeRegion(originScope, rt.scopes);
    const id = 'season.' + createHash('sha256').update(JSON.stringify([input.jobId, originScope, draft.text])).digest('hex').slice(0, 24);
    const item = { ...draft, id, originScope, originRegion };
    if (originRegion === 'zhongtian' || item.scope === 'zhongtian') {
      item.scope = 'zhongtian';
      item.minRealmRank = Math.max(draft.minRealmRank, realmRank('renxian'));
    }
    news.set(id, item);
  }
  const seeds = new Map<string, { sender: string; gist: string }>();
  for (const report of source.collected ?? []) for (const seed of report.jadeSeeds) {
    if (seed.sender !== 'player' && rt.placements.has(seed.sender)) seeds.set(seed.sender, seed);
  }
  return { ops: foldClaims(approved), news: [...news.values()], seeds: [...seeds.values()],
    events: approved.flatMap((claim) => { const event = publicEvent(rt, claim); return event ? [event] : []; }) };
}
export function storedCluster(input: SeasonStepContext, id: string) {
  const cluster = preparation(input).arbitration?.clusters.find((x) => x.id === id);
  if (!cluster) throw new Error('missing_cluster');
  return cluster;
}
