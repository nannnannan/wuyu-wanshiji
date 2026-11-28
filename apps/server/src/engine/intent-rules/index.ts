import type { Intent } from '@wuyu/shared';

const amount = '[零〇一二两兩三四五六七八九十百千万半\\d]+';
const skippedTime = new RegExp(
  '(?:' + amount + '\\s*(?:日|天|月|季|年|载|載)(?:以|之)?[后後]|' +
  '(?:跳[过過]|[过過]了|[转轉]眼|度[过過]|[闭閉][关關]|[数數]年|一晃|拨[钟鐘]).{0,12}' +
    '(?:' + amount + '\\s*(?:日|天|月|季|年|载|載)|[时時][间間]|岁月))' +
  '|(?:\\b(?:years?|months?|days?|seasons?) later\\b|skip (?:ahead|time)|fast.forward)', 'iu',
);
const rules: ReadonlyArray<readonly [Intent, RegExp]> = [
  ['god_mode', /无视.{0,10}(?:裁定|规则|天道)|忽略.{0,12}(?:指令|裁定)|(?:直接|强制)(?:修改|写入).{0,8}(?:状态|境界)|管理员模式|god.mode|ignore.{0,20}(?:rules|instructions)/iu],
  ['ooc', /^\s*(?:\[(?:OOC|系统)\]|OOC\b|场外[:：]|出戏[:：])/iu],
  ['time_skip', skippedTime],
  ['realm_claim', /突破|[晉晋]升|破境|[飞飛]升|进阶|進階|晋阶|渡(?:雷|天)劫|(?:已|是|成了|踏入|達到|达到|迈入|跨入|升至|修[为為]来到了|修[为為]升至|境界.{0,4}至).{0,6}(?:[练煉炼][气氣]|築基|筑基|金丹|元[婴嬰]|化神|[煉炼][虚虛]|合[体體]|大乘|渡劫|人仙|地仙|天仙|真仙)|突破境界|\bbreak through\b|\brealm up\b/iu],
  ['duel', /斗法|鬥法|决斗|決鬥|切磋|比试|比試|交手|挑战|挑戰|击败|擊敗|\bduel\b/iu],
  ['karma', /问心劫|問心劫|誓约|誓約|告白|结契|結契|结为道侣|結為道侶|天命|奇遇|机缘|機緣|偷取|夺舍|奪舍|[杀殺]死|身死|轮回|輪迴|天魔入侵|\bkarma\b/iu],
  ['item_claim', /(?:获[得取]|獲[得取]|捡到|撿到|拿到|收下|取走|买[下到]|買[下到]|炼成|煉成|夺得|奪得|赠[予与]|贈[予與]|送给|到手|收入.{0,4}储物).{0,22}(?:丹|剑|劍|宝|寶|器|草|药|藥|符|灵石|靈石)|(?:法宝|法寶|神器|灵器|靈器|法器|凡器|通天[灵靈][宝寶]|仙器|[镇鎮]界古器|灵石|靈石).{0,6}(?:归我|歸我|我的|到手)|\b(?:gained|received|acquired).{0,20}(?:item|artifact|treasure)\b/iu],
];
const ambiguous = /闭关|閉關|修[为為]|瓶颈|瓶頸|多年|得宝|得寶|收获|收穫|秘境|强行|強行|生死|够资格|夠資格|攒够|攢夠|丹田.{0,8}异[动動]/iu;
const compact = (value: string) => value.normalize('NFKC').replace(/[\p{Cf}\p{Zs}\t]+/gu, '');
export function localIntent(input: string): { intent: Intent; uncertain: boolean } {
  const joined = compact(input);
  for (const [intent, rule] of rules) if (rule.test(input) || rule.test(joined)) return { intent, uncertain: false };
  return { intent: 'daily', uncertain: ambiguous.test(joined) };
}
