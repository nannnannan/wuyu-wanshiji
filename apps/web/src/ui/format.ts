import type { WorldClock, OpeningOptionsResponse, SceneState } from '@wuyu/shared';

const regions: Record<string, string> = {
  dongcang: '东苍', xihuang: '西荒', nanman: '南蛮', beihai: '北海', zhongtian: '中天', waihai: '外海', global: '五域',
};

export const regionName = (region: string) => regions[region] ?? '五域';
export const seasonNames = ['春', '夏', '秋', '冬'] as const;
export const terms = '立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至 小寒 大寒'.split(' ');
export const hours = '子丑寅卯辰巳午未申酉戌亥';
export const dateName = (clock: WorldClock) => clock.eraName + (clock.year === 1 ? '元' : clock.year) + '年 · ' + seasonNames[clock.season];
export const timeName = (clock: WorldClock) => terms[clock.solarTerm] + ' · ' + hours[clock.shichen] + '时';
export const seasonName = (index: number) => '第' + (Math.floor(index / 4) + 1) + '年' + seasonNames[index % 4];
export const localTime = (value: string) => new Date(value).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function placeName(options: OpeningOptionsResponse, scene: SceneState): string {
  return scene.subLocation ||
    options.regions.find(r => r.id === scene.region)?.locations.find(p => p.id === scene.locationId)?.title ||
    options.heroines.find(h => h.locationId === scene.locationId)?.locationTitle ||
    regionName(scene.region);
}

export function recall<T>(key: string, fallback: T, validate: (v: unknown) => v is T): T {
  try {
    const raw = localStorage.getItem('wuyu.' + key);
    if (raw !== null) {
      const data: unknown = JSON.parse(raw);
      if (validate(data)) return data;
    }
  } catch { /* Private windows may disable storage. */ }
  return fallback;
}

export function remember(key: string, data: unknown): boolean {
  try {
    localStorage.setItem('wuyu.' + key, JSON.stringify(data));
    return true;
  } catch { return false; }
}

export function failureText(error: unknown) {
  return error instanceof Error ? error.message : '未能完成，请重试。';
}
