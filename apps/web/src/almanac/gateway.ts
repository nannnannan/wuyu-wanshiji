import {
  API_CONTRACTS, CastMemorySchema, DynamicLoreListSchema, DynamicLorePatchSchema, LoreScribeReceiptSchema, DailyRestoreSchema, MemoryQueueSchema, NpcPatchEditSchema, PresetPatchSchema, PresetViewSchema,
  ContextManagementSchema, ContextPreferencePatchSchema, CrisisConfigPatchSchema, CrisisConfigSchema,
  CrisisDrawResultSchema, CrisisDrawSchema, CrisisPatchSchema, CrisisStateSchema, DailySummaryGenerateSchema,
  DailyTargetSchema, RevisionGuardSchema, DailySummaryPatchSchema, DailySummarySchema, OkResponseSchema, SaveCrisisSchema, SaveDetailSchema,
  SaveStoryArcSchema, SaveStoryArcStateSchema, StoryArcPatchSchema, YearStatusSchema,
} from '@wuyu/shared';
import type { DynamicLorePatch, DailyRestore, PresetPatch, ContextPreferencePatch, CrisisConfigPatch, CrisisDraw, CrisisPatch, DailySummaryGenerate, DailySummaryPatch, RevisionGuard, StoryArcPatch } from '@wuyu/shared';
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

export function archiveApi(saveId:string) {
  const base='/api/saves/'+encodeURIComponent(saveId);
  const days=base+'/daily-summaries', crises=base+'/crises', context=base+'/context-management';
  const dayList=API_CONTRACTS['GET /api/saves/:id/daily-summaries'].response;
  return {
    detail:(signal:AbortSignal)=>read(base,SaveDetailSchema,{signal}),
    status:(signal:AbortSignal)=>read(base+'/year/status',YearStatusSchema,{signal}),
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
    storyArcs:(signal:AbortSignal)=>read(base+'/story-arcs',SaveStoryArcStateSchema,{signal}),
    patchStoryArc:(arcId:string,body:StoryArcPatch,signal:AbortSignal)=>read(base+'/story-arcs/'+encodeURIComponent(arcId),SaveStoryArcSchema,
      {method:'PATCH',body:validated(StoryArcPatchSchema,body),signal}),
  };
}
export type ArchiveApi = ReturnType<typeof archiveApi>;
export type JournalData = Awaited<ReturnType<ArchiveApi['journal']>>;
