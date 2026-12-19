import { PACKS, PRESET_CATALOG, PRESET_LABELS, type NarrativePresetConfig } from '@wuyu/shared';

const names:Record<string,string>={
  ...Object.fromEntries(PRESET_CATALOG.map(e=>[e.id,e.titleZh])),
  customStyle:'自定义文风',customTone:'自定义主调',granularity:'总结粒度',structuredSceneBeat:'后台小记',
  longInputDigest:'长输入摘要',includeConfirmedJade:'玉简联动',offstageSliceEnabled:'天机切片',
  preserveRecentFloors:'原文轮数',autoCompactInterval:'压缩间隔',memoryPerCharMin:'单人召回下限',memoryPerCharMax:'单人召回上限',
  entryCooldownRounds:'冷却轮数',swipeMode:'换稿方式',retryMaxAttempts:'自动重试',truncationHint:'截断提示',
  structuredModePreference:'结构化传输',
};
function fields({modules,summary,generation,pack:_,packShelf:__,...root}:NarrativePresetConfig) {
  return {...root,...modules,...summary,...generation};
}
function label(key:string,value:string|number|boolean) {
  if(typeof value==='boolean')return value?'开':'关';
  const options:Record<string,string>|undefined=PRESET_LABELS[key as keyof typeof PRESET_LABELS];
  return options?.[String(value)] ?? (value===''?'空':String(value));
}
export function presetDifferences(remote:NarrativePresetConfig,draft:NarrativePresetConfig) {
  const current=fields(remote), local=fields(draft);
  const differences=(Object.keys(current) as (keyof typeof current)[]).flatMap(key=>current[key]===local[key]?[]:
    [names[key]+' · 服务端「'+label(key,current[key])+'」 · 草稿「'+label(key,local[key])+'」']);
  if(JSON.stringify(remote.pack??null)!==JSON.stringify(draft.pack??null)||JSON.stringify(remote.packShelf??[])!==JSON.stringify(draft.packShelf??[])){
    const name=(c:NarrativePresetConfig)=>c.pack?PACKS[c.pack.id].title+' · '+c.pack.edits.length+' 处调整':'五域原生';
    differences.push('原件编排 · 服务端「'+name(remote)+'」 · 草稿「'+name(draft)+'」。继续将沿用草稿编排。');
  }
  return differences;
}
