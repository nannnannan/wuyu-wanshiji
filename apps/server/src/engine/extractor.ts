import type { Extractor } from './contracts/index.ts';

const chineseDuration = '([1-6一二两兩三四五六])[ \\t]*(?:[个個][ \\t]*)?[时時]辰';
const englishDuration = '([1-6]|one|two|three|four|five|six)[ \\t]+shichen';
const waiting = '(?:等(?:待|候)?|静候|静坐|打坐|休息)';
const playerWait = new RegExp('^(?:我)?(?:想|要|打算|决定)?(?:在这里|在此|原地)?(?:再)?' + waiting
  + '(?:了|上)?[ \\t]*' + chineseDuration + '[。.]?$', 'u');
const playerWaitEn = new RegExp('^i (?:will )?wait (?:for )?' + englishDuration + '\\.?$', 'iu');
const endOfClause = '(?=$|[。,]|\\.(?![.?!]))';
const elapsed = new RegExp('^(?:已经(?:过了|过去了)' + chineseDuration + '|你(?:已经)?' + waiting + '了' + chineseDuration
  + '|' + chineseDuration + '(?:已经)?(?:过去了|已过))' + endOfClause, 'u');
const elapsedEn = new RegExp('^(?:you (?:have )?waited (?:for )?' + englishDuration + '|'
  + englishDuration + ' (?:has |have )?passed)' + endOfClause, 'iu');
const numbers: Record<string, number> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const count = (word: string) => numbers[word.toLowerCase()] ?? Number(word);
const qualified = /^[。.,]\s*(?:[?!]|但|不过|其实|实际|然而|只是|并非|或许|也许|好像|仿佛|\b(?:but|however|actually|perhaps|maybe|only)\b)/iu;
const ambiguous = /[时時]辰|梦中|梦境|只是.{0,4}梦|幻觉|假设|想[象像]|设想|并没有|并未|其实没|\b(?:shichen|dream|imagined|hypothetical|did not)\b/iu;

// Only recognize an explicit wait and an agreeing, completed opening clause in the accepted prose.
// Ambiguous language, multiple durations and machine-shaped replies are not evidence.
export const defaultExtractor: Extractor = ({ input, answer, verdict }, signal) => {
  if (signal.aborted || verdict.intent !== 'daily' || verdict.ruling.verdict !== 'not_needed') return {};
  const request = input.normalize('NFKC').trim();
  const asked = (playerWait.exec(request) ?? playerWaitEn.exec(request))?.[1];
  if (!asked) return {};
  const prose = answer.normalize('NFKC').trim();
  if (/[{}\[\]`<>]/u.test(prose)) return {};
  const match = elapsed.exec(prose) ?? elapsedEn.exec(prose);
  const confirmed = match?.slice(1).find(Boolean);
  if (!match || !confirmed || count(asked) !== count(confirmed)) return {};
  const rest = prose.slice(match[0].length);
  if (qualified.test(rest) || ambiguous.test(rest)) return {};
  return { deltas: [{ op: 'time.advance', shichen: count(asked) }] };
};
