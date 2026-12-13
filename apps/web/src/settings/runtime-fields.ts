import { ConcurrencySettingsRequestSchema, ContextSettingsRequestSchema } from '@wuyu/shared';

export type Section = 'context' | 'concurrency';

type Rule = [key: string, title: string, min: number, max: number, step?: 'any'] |
  [key: string, title: string, choices: Record<string, string>];
type Group = { id: string; title: string; fields: Rule[] };
const toggle = { true: '开启', false: '关闭' };
const tiers = { S: 'S', A: 'A', B: 'B', C: 'C' };

export const fields: Record<Section, Group[]> = {
  context: [
    { id: 'context', title: '输入与检索', fields: [
      ['defaultModelWindowTokens', '默认模型窗口（Token）', 32000, 2000000],
      ['lorePool', '候选词条数', 20, 20000],
      ['minRelevance', '最低相关度', 0, 1, 'any'],
      ['graphMaxHops', '图谱查找层数', 1, 3],
      ['vectorSeedMinCosine', '向量相似度下限', 0.35, 1, 'any'],
      ['exposureHalfLifeTurns', '重复出现的影响减半（回合）', 0.5, 20, 'any'],
    ] },
    { id: 'frontPipeline', title: '对话等待时间', fields: [
      ['mode', '等待方式', { adaptive: '自动调整', wait_all: '等齐结果', soft_deadline: '按时限等候' }],
      ['softDeadlineMs', '等候时限（毫秒）', 0, 30000],
      ['loreMinFloorMs', '最短等候（毫秒）', 1000, 60000],
      ['loreStragglerGraceMs', '慢请求宽限（毫秒）', 500, 30000],
    ] },
  ],
  concurrency: [
    { id: 'concurrency', title: '同时请求上限', fields: [
      ['perChannelDefault', '每个通道', 1, 1024], ['seasonMaxParallel', '季度推演', 1, 1024],
      ['backgroundMaxParallel', '后台任务', 1, 1024],
    ] },
    { id: 'npcLife', title: '人物在线日常', fields: [
      ['enabled', '自主活动', toggle], ['perActorIntervalMin', '单人间隔（分钟）', 1, 1440],
      ['globalPerHour', '每小时总量（0 表示不限）', 0, 100000], ['actorTierFloor', '最低人物层级', tiers],
    ] },
    { id: 'ambient', title: '地点氛围', fields: [
      ['enabled', '更新氛围', toggle], ['locationIntervalMin', '各地点间隔（分钟）', 1, 1440],
      ['scope', '更新范围', { current_region: '当前域', all_active: '全部活跃地点' }],
    ] },
    { id: 'world', title: '季度推演', fields: [['actorTierFloor', '最低人物层级', tiers]] },
  ],
};

export function runtimePatch(section: Section, values: FormData) {
  const output: Record<string, Record<string, unknown>> = {};
  for (const group of fields[section]) {
    for (const [field, , rule] of group.fields) {
      const raw = values.get(group.id + '.' + field);
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const value = typeof rule === 'number' ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw;
      const sectionValues = output[group.id] ??= {};
      sectionValues[field] = field === 'globalPerHour' && value === 0 ? null : value;
    }
  }
  if (!Object.keys(output).length) throw new Error('请先填写想要更改的参数。');
  const schema = section === 'context' ? ContextSettingsRequestSchema : ConcurrencySettingsRequestSchema;
  const parsed = schema.safeParse(output);
  if (!parsed.success) throw new Error('请检查参数范围与输入格式。');
  return parsed.data;
}
