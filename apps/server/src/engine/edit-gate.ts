import { localIntent } from './intent-rules/index.ts';

const chineseState = /突破|破境|筑基|築基|(?:晋|晉)升|修为|修為|(?:升|飞|飛)仙|得宝|得寶|已得|到手|收获|收穫|获得|獲得|法宝|法寶|鼎炉|鼎爐|拾得|捡到|撿到|付了|服下|用掉|喝下.{0,5}丹|吞下.{0,5}丹|死去|身亡|[杀殺]了|寿元|壽元|[过過]去.{0,6}(?:天|日|月|季|年|时辰|時辰)|第.{0,5}[日季年]|道心.{0,10}(?:[乱亂]|[变變]|[转轉])|心魔|情意相通|好感|[关關][系係]|到了.{0,8}(?:城|村|山|谷|堂|殿)|抵[达達]|迁居|遷居|不再.{0,6}活着|获得道具|(?:[零〇一二两兩三四五六七八九十\d]+|半)(?:[个個])?[时時]辰/u;
const englishState = /\b(?:gained|cultivation|breakthroughs?|realm|years?|seasons?|artifacts?|inventory|shichen|moved to|arrived at|consumed)\b/iu;

function stateClauses(value: string): string[] {
  const parts = value.normalize('NFKC').replace(/\p{Cf}/gu, '').split(/([。?!;,\n]+|\.(?=\s|$))/u);
  return parts.flatMap((text, index) => {
    const clause = text.trim();
    if (index % 2 || !clause) return [];
    const compact = clause.replace(/[\p{P}\p{S}\p{Zs}\t]+/gu, '');
    const sensitive = chineseState.test(compact) || englishState.test(clause) || localIntent(clause).intent !== 'daily'
      || (/\p{Script=Han}/u.test(clause) && localIntent(compact).intent !== 'daily');
    // Preserve a state question as a question even if its enclosing sentence is edited.
    return sensitive ? [clause + (parts[index + 1]?.includes('?') ? '?' : '')] : [];
  });
}

// Banded edit distance, measured cumulatively against the unedited answer.
function withinEditLimit(original: string, updated: string): boolean {
  let a = [...original];
  let b = [...updated];
  const limit = Math.floor(a.length / 5);
  if (Math.abs(b.length - a.length) > limit) return false;
  let prefix = 0;
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++;
  a = a.slice(prefix);
  b = b.slice(prefix);
  while (a.length && b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
  if (!a.length || !b.length) return Math.max(a.length, b.length) <= limit;
  const large = limit + 1;
  let prev = new Int32Array(b.length + 1).fill(large);
  let next = new Int32Array(b.length + 1).fill(large);
  for (let j = 0; j <= Math.min(limit, b.length); j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const lo = Math.max(1, i - limit);
    const hi = Math.min(b.length, i + limit);
    next[lo - 1] = lo === 1 ? Math.min(i, large) : large;
    if (hi < b.length) next[hi + 1] = large;
    let best = large;
    for (let j = lo; j <= hi; j++) {
      const d = Math.min(prev[j]! + 1, next[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      next[j] = d;
      best = Math.min(best, d);
    }
    if (best > limit) return false;
    [prev, next] = [next, prev];
  }
  return prev[b.length]! <= limit;
}

export function editReason(original: string, updated: string): 'state_claim' | 'edit_limit' | undefined {
  if (JSON.stringify(stateClauses(original)) !== JSON.stringify(stateClauses(updated))) return 'state_claim';
  if (!withinEditLimit(original, updated)) return 'edit_limit';
  return undefined;
}
