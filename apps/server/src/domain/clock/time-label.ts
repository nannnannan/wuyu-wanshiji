export interface WorldStamp {
  seasonIndex: number;
  sceneSeason?: number;
  season?: number;
  dayInSeason?: number;
  shichen?: number;
  lifeNo?: number;
}
export type TimeGranularity = 'day' | 'season';
export interface TimeLabel { absolute: string; relative: string; anomaly?: 'future' }

const digits = '零一二三四五六七八九';
const places = ['', '十', '百', '千'];
const seasonNames = ['春', '夏', '秋', '冬'] as const;
const yearOf = (seasonIndex: number) => Math.floor(seasonIndex / 4) + 1;
const quarter = (at: WorldStamp) => Math.floor(at.seasonIndex / 4) * 4 + (at.sceneSeason ?? at.season ?? at.seasonIndex % 4);
const seasonOf = (at: WorldStamp) => seasonNames[quarter(at) % 4]!;

export function chineseNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new RangeError('Chinese number must be an integer from 0 to 9999');
  if (n === 0) return '零';
  const decimal = String(n);
  let text = '';
  let zero = false;
  for (const [i, digit] of [...decimal].entries()) {
    const d = Number(digit);
    const place = decimal.length - i - 1;
    if (d === 0) { zero = true; continue; }
    if (zero) text += '零';
    if (!(i === 0 && place === 1 && d === 1)) text += digits[d]!;
    text += places[place]!;
    zero = false;
  }
  return text;
}

export function absoluteWorldTime(eraName: string, at: WorldStamp, g: TimeGranularity): string {
  const year = yearOf(at.seasonIndex);
  // The sandbox clock also accepts years beyond the Chinese numeral formatter's range.
  const yearText = year === 1 ? '元' : year <= 9999 ? chineseNumber(year) : String(year);
  const season = eraName + yearText + '年·' + seasonOf(at);
  return g === 'day' && at.dayInSeason !== undefined ? season + '·第' + chineseNumber(at.dayInSeason) + '日' : season;
}

export function relativeWorldTime(now: WorldStamp, then: WorldStamp, g: TimeGranularity): { text: string; anomaly?: 'future' } {
  const seasons = quarter(now) - quarter(then);
  const days = now.dayInSeason !== undefined && then.dayInSeason !== undefined ? now.dayInSeason - then.dayInSeason : undefined;
  const hours = now.shichen !== undefined && then.shichen !== undefined ? now.shichen - then.shichen : undefined;
  if (seasons < 0 || (seasons === 0 && ((days ?? 0) < 0 || (days === 0 && (hours ?? 0) < 0)))) {
    return { text: '时序待核', anomaly: 'future' };
  }
  if (seasons === 0) {
    if (g === 'season' || days === undefined) return { text: '本季' };
    if (days === 0) {
      if (hours !== undefined && hours <= 1) return { text: '方才' };
      const at = then.shichen;
      return { text: at === undefined ? '今日' : at <= 1 ? '今日凌晨' : at <= 4 ? '今晨'
        : at <= 7 ? '今午' : at <= 9 ? '今日傍晚' : '今夜' };
    }
    if (days <= 2) return { text: days === 1 ? '昨日' : '前日' };
    if (days <= 10) return { text: chineseNumber(days) + '日前' };
    return { text: days <= 20 ? '十余日前' : days <= 29 ? '二十余日前' : days <= 59 ? '月余前' : '两月余前' };
  }
  if (seasons === 1) return { text: '上季' };
  const years = yearOf(now.seasonIndex) - yearOf(then.seasonIndex);
  if (years <= 2) return { text: ['今岁', '去岁', '前岁'][years]! + seasonOf(then) };
  if (years <= 9) return { text: chineseNumber(years) + '年前' };
  if (years <= 99) return { text: chineseNumber(years) + '载前' };
  if (years <= 999) return { text: (years < 200 ? '' : chineseNumber(Math.floor(years / 100))) + '百余年前' };
  return { text: '千载之前' };
}

export function worldTimeLabel(eraName: string, now: WorldStamp, then: WorldStamp, g: TimeGranularity): TimeLabel {
  const { text, anomaly } = relativeWorldTime(now, then, g);
  return { absolute: absoluteWorldTime(eraName, then, g), relative: text, ...(anomaly ? { anomaly } : {}) };
}
