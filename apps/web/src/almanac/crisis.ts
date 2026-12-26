import { CrisisConfigSchema, CrisisPatchSchema, realmRank } from '@wuyu/shared';
import type {
  ActiveStorySpine, CrisisCatalogQuery, CrisisConfig, CrisisDrawResult, CrisisPatch, CrisisPool, CrisisStage,
  PublicCrisisTemplate, Region, SaveCrisis, StoryArc, StoryArcCatalog,
} from '@wuyu/shared';

export const poolNames = {periodic:'定期',irregular:'突发'} as const;
export const stages = {latent:'初兆',erupted:'事发',escalating:'蔓延',resolved:'已解',subsided:'消退'} as const;
export const pools = Object.keys(poolNames) as CrisisPool[];
export const outcomes: Record<CrisisDrawResult['reason'],string> = {
  drawn:'新危机已记入天机录。', disabled:'此池已关闭，请先检查危机设置。',
  quiet:'这一签风平浪静。',at_capacity:'活跃危机已达本池上限。',no_candidate:'当前地域与境界下，暂无可抽取的危机。',
};
export const nextStages:Record<CrisisStage,readonly CrisisStage[]> = {
  latent:['erupted','resolved','subsided'], erupted:['escalating','resolved','subsided'],
  escalating:['resolved','subsided'], resolved:[], subsided:[],
};

export function crisisPatch(from:CrisisStage, stage:CrisisStage|'', input:string):CrisisPatch {
  if(!nextStages[from].length) throw new Error('这场风波已经结束。');
  if(stage && !nextStages[from].includes(stage)) throw new Error('请选择下一阶段或结案。');
  const response = input.trim();
  const patch = CrisisPatchSchema.safeParse({...(response?{response}:{}),...(stage?{stage}:{})});
  if(!patch.success) throw new Error('请写下应对，或选择新的阶段。应对最多 600 字。');
  return patch.data;
}

export function configFromForm(values:FormData): CrisisConfig {
  function number(name:string) {
    const raw=values.get(name);
    return typeof raw==='string' && raw.trim() ? Number(raw) : NaN;
  }
  const config=CrisisConfigSchema.safeParse({
    periodicEnabled:values.has('periodicEnabled'),irregularEnabled:values.has('irregularEnabled'),
    irregularProbability:number('probability')/100, maxActivePeriodic:number('maxActivePeriodic'),
    maxActiveIrregular:number('maxActiveIrregular'),
  });
  if(!config.success) throw new Error('请检查突发概率与同时活跃的数量上限。');
  return config.data;
}

export const affects = (item:{regions:Region[]},region:Region) =>
  item.regions.includes('global') || item.regions.includes(region);

export function filterCatalog(items:PublicCrisisTemplate[], query:CrisisCatalogQuery, search:string) {
  const q = search.normalize('NFKC').trim().toLowerCase();
  return items.filter(c=>(!query.poolType || c.poolType===query.poolType) && (!query.region || affects(c,query.region))
    && (!query.realm || (realmRank(c.minRealm)<=realmRank(query.realm) && realmRank(query.realm)<=realmRank(c.maxRealm)))
    && (!q || [c.title,c.category,c.omen].some(t=>t.normalize('NFKC').toLowerCase().includes(q))));
}

export function tension(active:SaveCrisis[], region:Region) {
  const local = active.filter(c=>affects(c,region));
  return local.some(c=>c.stage==='escalating') ? 'escalating'
    : local.some(c=>c.stage==='erupted') ? 'erupted' : local.length ? 'latent' : 'quiet';
}

export function poolState(config:CrisisConfig, active:SaveCrisis[], pool:CrisisPool) {
  const count = active.filter(c=>c.poolType===pool).length;
  const limit = pool==='periodic' ? config.maxActivePeriodic : config.maxActiveIrregular;
  const enabled = pool==='periodic' ? config.periodicEnabled : config.irregularEnabled;
  return {enabled,count,limit,available:enabled && count<limit};
}

// A response can repeat the same stage. Keep every reply and only print the scene when it changed.
export function timeline(c:SaveCrisis) {
  return c.events.map((event,i)=>({...event,
    showText:!event.response || c.events[i-1]?.stage!==event.stage || c.events[i-1]?.text!==event.text,
  }));
}

const CRISIS_ARC_SECRET_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?)/giu;

function cleanArcLabel(text: string): string {
  return text.replace(/\u2014+/gu, '，').replace(CRISIS_ARC_SECRET_RE, '').replace(/\s+/gu, ' ').trim();
}

export interface CrisisArcLink {
  arcId: string;
  title: string;
  totalActs: number;
  currentStage: number;
  isActive: boolean;
  arc: StoryArc;
  active?: ActiveStorySpine | undefined;
}

export function findArcsForCrisis(
  catalog: StoryArcCatalog | undefined,
  crisisTemplateId: string,
): CrisisArcLink[] {
  if (!catalog || !crisisTemplateId) return [];
  const activeById = new Map((catalog.activeSpines ?? []).map((s) => [s.arcId, s]));
  return catalog.arcs
    .filter((arc) => arc.relatedCrisisIds.includes(crisisTemplateId))
    .map((arc) => {
      const active = activeById.get(arc.id);
      return {
        arcId: arc.id,
        title: cleanArcLabel(arc.title),
        totalActs: arc.acts.length,
        currentStage: active?.currentStage ?? 1,
        isActive: !!active,
        arc,
        active,
      };
    });
}
