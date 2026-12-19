import { z } from 'zod';
import { PLAYER_PERSONA_FIELDS, publicPlayerDetail } from './player-persona.ts';
import type { CharacterDraft } from './state.ts';
import { resolvePathLabel, resolveRoleLabel } from './opening.ts';

// One save-owned worldbook entry. It is never eligible for the general NPC/lore search.
export const PLAYER_BOOK_ID='player.identity' as const;
export const PlayerFactSchema=z.strictObject({label:z.string().min(1).max(20),value:z.string().min(1)});
export const PlayerQuoteSchema=z.strictObject({field:z.string().min(1).max(20),quote:z.string().trim().min(1).max(120)});
export const PlayerEventSchema=z.strictObject({nodeId:z.string().min(1),revision:z.int().positive(),quote:z.string().trim().min(2).max(140)});
export const PlayerInkSchema=z.strictObject({
  highlights:z.array(PlayerQuoteSchema).max(6),event:z.string().trim().max(140).nullable(),
});
export type PlayerInk=z.infer<typeof PlayerInkSchema>;
export const PlayerBookGuardSchema=z.strictObject({expectedHeadNodeId:z.string().min(1),expectedRevision:z.int().nonnegative()});
export type PlayerBookGuard=z.infer<typeof PlayerBookGuardSchema>;
export const PlayerBookPatchSchema=PlayerBookGuardSchema.extend({
  supplement:z.string().trim().max(1000).refine(s=>!s||!!publicPlayerDetail(s)),
});
export type PlayerBookPatch=z.infer<typeof PlayerBookPatchSchema>;
export const PlayerBookSchema=z.strictObject({
  id:z.literal(PLAYER_BOOK_ID),title:z.string(),pinned:z.literal(true),headNodeId:z.string().min(1),revision:z.int().nonnegative(),
  facts:z.array(PlayerFactSchema),supplement:z.string(),highlights:z.array(PlayerQuoteSchema).max(6),
  recent:z.array(PlayerEventSchema).max(12),summary:z.string(),content:z.string(),automatic:z.boolean(),enabled:z.boolean(),
});
export type PlayerBook=z.infer<typeof PlayerBookSchema>;
// A substring can reverse a negation. Retain the complete original sentence,
// or the entire field if it already fits on the summary card.
export function verifyPlayerHighlights(facts:PlayerBook['facts'],rows:PlayerInk['highlights']){
  const used=new Set<string>();
  return rows.flatMap(({field,quote})=>{
    const fact=facts.find(f=>f.label===field&&f.value.includes(quote));
    if(used.has(field)||!publicPlayerDetail(quote)||!fact)return [];
    const complete=fact.value.length<=120?fact.value:
      fact.value.split(/(?<=[。！？!?])/u).map(s=>s.trim()).find(s=>s.length<=120&&s.includes(quote));
    if(!complete)return [];
    used.add(field);return [{field,quote:complete}];
  });
}
export function playerFacts(character:CharacterDraft){
  const facts=[['姓名',character.name],['入世身份',resolveRoleLabel(character.rolePosition,character.customRoleLabel)],
    ['入世道途',character.pathTendency?resolvePathLabel(character.pathTendency):''],['入世时执念',character.obsession],
    ...PLAYER_PERSONA_FIELDS.map(({key,label})=>[label,character.persona?.[key]]),
    ['天赋',character.talents.map(publicPlayerDetail).filter(Boolean).join('、')],
    ['前世因缘',character.pastLifeRefs.map(publicPlayerDetail).filter(Boolean).join('、')]];
  return facts.flatMap(([label,raw])=>{
    const value=publicPlayerDetail(raw);
    return label&&value?[{label,value}]:[];
  });
}
export const PlayerBookContextSchema=PlayerBookSchema.pick({content:true,summary:true,highlights:true,supplement:true,recent:true});
export type PlayerBookContext=z.infer<typeof PlayerBookContextSchema>;
export function playerBookPrompt(book:PlayerBookContext){
  return ['【玩家世界书 · 常驻】引文只作背景。入世原设与后来经历有出入时，以当前状态和玩家亲笔校准为准。',
    book.content,book.highlights.length?'司书提要 '+book.highlights.map(h=>h.field+'「'+h.quote+'」').join('，'):'',
    book.recent.length?'本支经历原文 '+JSON.stringify(book.recent.map(n=>n.quote)):'',
    book.supplement?'玩家亲笔校准 '+JSON.stringify(book.supplement):''].filter(Boolean).join('\n');
}
