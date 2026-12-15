import {
  API_CONTRACTS, ContextManagementSchema, ContextPreferencePatchSchema, CrisisConfigPatchSchema, CrisisConfigSchema,
  CrisisDrawResultSchema, CrisisDrawSchema, CrisisPatchSchema, CrisisStateSchema, DailySummaryGenerateSchema,
  DailySummaryPatchSchema, DailySummarySchema, OkResponseSchema, SaveCrisisSchema, SaveDetailSchema, YearStatusSchema,
} from '@wuyu/shared';
import type { ContextPreferencePatch, CrisisConfigPatch, CrisisDraw, CrisisPatch, DailySummary, DailySummaryGenerate, DailySummaryPatch } from '@wuyu/shared';
import { request, type RequestOptions } from '../net/index.ts';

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
    async checkDay(day:DailySummary,signal:AbortSignal) {
      const query=new URLSearchParams({realDayKey:day.realDayKey,gameYear:String(day.gameYear)});
      const selected=await read(days+'?'+query,dayList,{signal});
      const current=selected.find(s=>s.id===day.id && s.saveId===saveId);
      if(current?.revision!==day.revision) throw new Error('这篇日录已在别处改过。请先复制手稿，再重新读取。');
    },
    async journal(signal:AbortSignal) {
      const [rows,management]=await Promise.all([read(days,dayList,{signal}),read(context,ContextManagementSchema,{signal})]);
      if(rows.some(s=>s.saveId!==saveId)) throw new Error('日录与当前存档不符，请重新读取。');
      return {rows,management};
    },
    generate:(body:DailySummaryGenerate,signal:AbortSignal)=>read(days+'/generate',DailySummarySchema,
      {method:'POST',body:validated(DailySummaryGenerateSchema,body),signal}),
    edit:(id:string,body:DailySummaryPatch,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id),DailySummarySchema,
      {method:'PATCH',body:validated(DailySummaryPatchSchema,body),signal}),
    remove:(id:string,signal:AbortSignal)=>read(days+'/'+encodeURIComponent(id),OkResponseSchema,{method:'DELETE',signal}),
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
