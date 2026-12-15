import { SEASONS_PER_YEAR } from '@wuyu/shared';
import type { YearStatus, WorldClock, SaveMode } from '@wuyu/shared';

export function calendarStatus(mode:SaveMode, year:YearStatus|undefined) {
  if(mode==='sandbox')return {available:true,caption:'沙盒 · 可自由拨时',when:null};
  if(!year)return {available:undefined,caption:'按存档时间核对',when:null};
  const hour=String(year.dayBoundaryHour).padStart(2,'0')+':00';
  if(!year.locked)return {available:true,caption:'今日可跨一年 · '+hour+' 刷新',when:null};
  const when=year.nextUnlockAt ? new Intl.DateTimeFormat('zh-CN',{
    timeZone:year.tz,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).format(new Date(year.nextUnlockAt)) : null;
  return {available:false,when,caption:year.reason==='clock_rollback'?'本机时钟有变动':'今天已渡过一年'};
}

export function dialDistance(value:string, unit:'years'|'seasons', from:number) {
  if(!/^-?[1-9]\d*$/u.test(value))return null;
  const seasons=Number(value)*(unit==='years'?SEASONS_PER_YEAR:1);
  const target=from+seasons;
  return Number.isSafeInteger(seasons) && Number.isSafeInteger(target) && target>=0 ? {seasons,target} : null;
}

export const isDusk = (clock:WorldClock)=>clock.shichen>=10 || clock.shichen<3;
export function segmentOfYear(clock:WorldClock) {
  return (clock.season*90 + clock.dayInSeason-1 + clock.shichen/12)/360;
}

export const polarityTitle = {positive:'正向之执',neutral:'中性之执',negative:'负向之执'} as const;
export const stanceTitle = {latent:'潜伏',hostile:'敌对',withdrawn:'退隐'} as const;
