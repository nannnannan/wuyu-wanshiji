import {
  API_CONTRACTS, CastMemorySchema, DynamicLoreListSchema, DynamicLorePatchSchema, LoreScribeReceiptSchema, DailyRestoreSchema, MemoryQueueSchema, NpcPatchEditSchema, PresetPatchSchema, PresetViewSchema,
  ContextManagementSchema, ContextPreferencePatchSchema, CrisisConfigPatchSchema, CrisisConfigSchema,
  CrisisDrawResultSchema, CrisisDrawSchema, CrisisPatchSchema, CrisisStateSchema, DailySummaryGenerateSchema,
  DailyTargetSchema, RevisionGuardSchema, DailySummaryPatchSchema, DailySummarySchema, OkResponseSchema, SaveCrisisSchema, SaveDetailSchema, StoryArcCatalogSchema, YearStatusSchema,
} from '@wuyu/shared';
import type {
  DynamicLorePatch, DailyRestore, PresetPatch, ContextPreferencePatch, CrisisConfigPatch, CrisisDraw, CrisisPatch,
  DailySummaryGenerate, DailySummaryPatch, RevisionGuard, StoryArcCatalog, StoryArcPhase,
} from '@wuyu/shared';
import { request, type RequestOptions } from '../net/index.ts';
import { PlayerBookGuardSchema, PlayerBookPatchSchema, PlayerBookSchema, type PlayerBookGuard, type PlayerBookPatch } from '@wuyu/shared';

type Schema<T> = {safeParse:(value:unknown)=>{success:true;data:T}|{success:false}};
function parse<T>(schema:Schema<T>, value:unknown, message:string) {
  const result=schema.safeParse(value);
  if(!result.success) throw new Error(message);
  return result.data;
}
async function read<T>(path:string, schema: Schema<T>, options:RequestOptions) {
  const data=await request<unknown>(path,options);
  return parse(schema,data,'读到的资料与当前版本不符，请检查本地服务后重新读取。');
}
const validated = <T,>(schema:Schema<T>,body:T) => parse(schema,body,'填写的内容有误，请核对字数与取值范围。');

export const readCatalog = (signal:AbortSignal) =>
  read('/api/crises/catalog',API_CONTRACTS['GET /api/crises/catalog'].response,{signal});

const ALMANAC_PHASE_ZH: Record<StoryArcPhase, string> = {
  rumor: '风起初兆',
  escalation: '局势激化',
  climax: '劫难高潮',
  aftermath: '余波清算',
};
const SECRET_TAG_RE = /(?:content_secret|secretHint|secret_gate|affinity_hidden|已解锁里层[：:]?)/giu;

export function sanitizeAlmanacArcText(text: string): string {
  return text.replace(/\u2014+/gu, '，').replace(SECRET_TAG_RE, '').replace(/\s+/gu, ' ').trim();
}

export interface AlmanacStorySpineView {
  arcId: string;
  title: string;
  currentStage: number;
  totalActs: number;
  currentPhase: StoryArcPhase;
  phaseLabel: string;
  currentActTitle: string;
  currentActSummary: string;
  stakes: string;
  nextActTitle?: string;
  nextActHint?: string;
  matchedCount: number;
  matchedLabels: string[];
  crisisCount: number;
}

const MATCH_PREFIX_ZH: [string, string][] = [
  ['crisis:', '关联危机'],
  ['actor:', '在场人物'],
  ['fortune:', '机缘线索'],
  ['entry:', '卷宗触发'],
  ['region:', '地域风波'],
  ['cross_arc:', '跨线呼应'],
];

export function summarizeAlmanacStorySpines(catalog?: StoryArcCatalog): AlmanacStorySpineView[] {
  if (!catalog?.activeSpines?.length) return [];
  const byId = new Map(catalog.arcs.map((a) => [a.id, a]));
  return catalog.activeSpines.map((spine) => {
    const arc = byId.get(spine.arcId);
    const matchedLabels = [...new Set(spine.matchedBy.map((tag) => {
      const found = MATCH_PREFIX_ZH.find(([prefix]) => tag.startsWith(prefix));
      return found ? found[1] : '因果线索';
    }))];
    return {
      arcId: spine.arcId,
      title: sanitizeAlmanacArcText(spine.title),
      currentStage: spine.currentStage,
      totalActs: arc?.acts.length ?? 4,
      currentPhase: spine.currentPhase,
      phaseLabel: ALMANAC_PHASE_ZH[spine.currentPhase],
      currentActTitle: sanitizeAlmanacArcText(spine.currentActTitle),
      currentActSummary: sanitizeAlmanacArcText(spine.currentActSummary),
      stakes: sanitizeAlmanacArcText(spine.stakes),
      ...(spine.nextActTitle ? { nextActTitle: sanitizeAlmanacArcText(spine.nextActTitle) } : {}),
      ...(spine.nextActHint ? { nextActHint: sanitizeAlmanacArcText(spine.nextActHint) } : {}),
      matchedCount: spine.matchedBy.length,
      matchedLabels,
      crisisCount: arc?.relatedCrisisIds.length ?? 0,
    };
  });
}

export const readAlmanacStoryArcs = (saveId: string, signal: AbortSignal) =>
  read('/api/story-arcs?' + new URLSearchParams({ saveId }).toString(), StoryArcCatalogSchema, { signal });

export function archiveApi(saveId:string) {
  const base='/api/saves/'+encodeURIComponent(saveId);
  const days=base+'/daily-summaries', crises=base+'/crises', context=base+'/context-management';
  const dayList=API_CONTRACTS['GET /api/saves/:id/daily-summaries'].response;
  return {
    detail:(signal:AbortSignal)=>read(base,SaveDetailSchema,{signal}),
    status:(signal:AbortSignal)=>read(base+'/year/status',YearStatusSchema,{signal}),
    storyArcs:(signal:AbortSignal)=>readAlmanacStoryArcs(saveId,signal),
    crises:(signal:AbortSignal)=>read(crises,CrisisStateSchema,{signal}),
    context:(signal:AbortSignal)=>read(context,ContextManagementSchema,{signal}),
    target:(realDayKey:string,signal:AbortSignal)=>read(base+'/daily-summary-target?'+new URLSearchParams({realDayKey}),DailyTargetSchema,{signal}),
    presets:(signal:AbortSignal)=>read(base+'/presets',PresetViewSchema,{signal}),
    savePresets:(body:PresetPatch,signal:AbortSignal)=>read(base+'/presets',PresetViewSchema,
      {method:'PATCH',body:validated(PresetPatchSchema,body),signal}),
    savePatch:(npcId:string,body:RevisionGuard & {note:string},signal:AbortSignal)=>read(base+'/npc-patches/'+encodeURIComponent(npcId),
      PresetViewSchema,{method:'PUT',body:validated(NpcPatchEditSchema,body),signal}),
    cast:(signal:AbortSignal)=>read(base+'/cast-memory',CastMemorySchema,{signal}),
    dynamicLore:(signal:AbortSignal)=>read(base+'/dynamic-lore',DynamicLoreListSchema,{signal}),
    playerBook:(body:PlayerBookPatch,signal:AbortSignal)=>read(base+'/player-lore',PlayerBookSchema,
      {method:'PATCH',body:validated(PlayerBookPatchSchema,body),signal}),
    compileBook:(body:PlayerBookGuard,signal:AbortSignal)=>read(base+'/player-lore/compile',PlayerBookSchema,
      {method:'POST',body:validated(PlayerBookGuardSchema,body),signal}),
    editLore:(id:string,patch:DynamicLorePatch,signal:AbortSignal)=>read(base+'/dynamic-lore/'+encodeURIComponent(id),OkResponseSchema,
      {method:'PATCH',body:validated(DynamicLorePatchSchema,patch),signal}),
    deleteLore:(id:string,signal:AbortSignal)=>read(base+'/dynamic-lore/'+encodeURIComponent(id),OkResponseSchema,{method:'DELETE',signal}),
    runScribe:(signal:AbortSignal,nodeId?:string)=>read(base+'/lore-scribe/run',LoreScribeReceiptSchema,{method:'POST',body:{nodeId},signal}),
    tasks:(signal:AbortSignal)=>read(base+'/memory-tasks',MemoryQueueSchema,{signal}),
    versions:(id:string,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id)+'/versions',
      API_CONTRACTS['GET /api/saves/:id/daily-summaries/:summaryId/versions'].response,{signal}),
    restore:(id:string,body:DailyRestore,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id)+'/restore',
      DailySummarySchema,{method:'POST',body:validated(DailyRestoreSchema,body),signal}),
    retryMemory:(id:string,signal:AbortSignal)=>read(base+'/memory-tasks/'+encodeURIComponent(id)+'/retry',OkResponseSchema,{method:'POST',signal}),
    async journal(signal:AbortSignal) {
      const [rows,management]=await Promise.all([read(days,dayList,{signal}),read(context,ContextManagementSchema,{signal})]);
      if(rows.some(s=>s.saveId!==saveId)) throw new Error('日录与当前存档不符，请重新读取。');
      return {rows,management};
    },
    generate:(body:DailySummaryGenerate & RevisionGuard,signal:AbortSignal)=>read(days+'/generate',DailySummarySchema,
      {method:'POST',body:validated(DailySummaryGenerateSchema.extend(RevisionGuardSchema.shape),body),signal}),
    edit:(id:string,body:DailySummaryPatch,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id),DailySummarySchema,
      {method:'PATCH',body:validated(DailySummaryPatchSchema,body),signal}),
    remove:(id:string,guard:RevisionGuard,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id),OkResponseSchema,{method:'DELETE',body:validated(RevisionGuardSchema,guard),signal}),
    preferences:(body:ContextPreferencePatch,signal:AbortSignal)=>read(context,ContextManagementSchema,
      {method:'PATCH',body:validated(ContextPreferencePatchSchema,body),signal}),
    draw:(body:CrisisDraw,signal:AbortSignal)=>read(crises+'/draw',CrisisDrawResultSchema,
      {method:'POST',body:validated(CrisisDrawSchema,body),signal}),
    configure:(body:CrisisConfigPatch,signal:AbortSignal)=>read(crises+'/config',CrisisConfigSchema,
      {method:'PATCH',body:validated(CrisisConfigPatchSchema,body),signal}),
    respond:(id:string,body:CrisisPatch,signal:AbortSignal)=>read(crises+'/'+encodeURIComponent(id),SaveCrisisSchema,
      {method:'PATCH',body:validated(CrisisPatchSchema,body),signal}),
  };
}
export type ArchiveApi = ReturnType<typeof archiveApi>;
export type JournalData = Awaited<ReturnType<ArchiveApi['journal']>>;
