import type { PackId, StoryAppendix } from '@wuyu/shared';
import { safeMemoryLine } from '../../domain/memory/index.ts';

// The supplied extensions contain executable markup. Recognize their textual containers
// without evaluating source regexes, HTML, JavaScript, EJS, callbacks or remote imports.
const privateTags=new Set(['think','thinking','analysis','reasoning','draft','review','dice_calculation',
  'eclipse_audit','scene_card','wave_plan','wave_review','wave_mind','wave_physiology','user_record',
  'script','style','iframe','updatevariable','update_variable','variables','jsonpatch','statuscurrentvariables',
  'mc_thought','npc_thought','details','tool_call']);
const supplemental:Readonly<Record<string,'options'|'summary'|'time'>>={
  options:'options',wave_options:'options',action:'options',small:'options',summary:'summary',
  wave_summary:'summary',scene_time:'time',wave_weather:'time',turing_weather:'time',
};
const hidden=new Set(['ri_pi','yue_pi','ri_tucao','yue_tucao','slice_ri','slice_yue','tianji_title','wave_parallel','wave_comment']);
const allowed=(s:string)=>s.trim()&&safeMemoryLine(s)&&!/[<>\u0000]|\bsk-[\w-]{8,}|\{\{|\b(?:javascript|https?|data):|[\x60]{3}|^\s*\//iu.test(s);
function choices(text:string):string[]{
  const candidates=text.split(/[\r\n]+|(?=\s*[1-9A-H][.．、)）]\s+)/u)
    .map(s=>s.trim().replace(/^(?:(?:[-*•·]|[1-9A-H][.．、)）:：]|[（(【\[][1-9A-H][）)】\]])\s*)+/u,'').trim());
  return [...new Set(candidates.filter(s=>s.length<=400&&allowed(s)))].slice(0,8);
}

// Discard an unfinished private section even on abort. While streaming this also withholds
// an incomplete tag, so a split token cannot show a hidden draft before its closing tag.
export function readPackOutput(raw:string,id:PackId):{text:string;extras?:StoryAppendix}{
  const source=id==='wave'?raw.replace(/\\r?\\n|\\[nr]/gu,'\n'):raw;
  const parts:string[]=[];
  const stack:string[]=[];
  const extras:StoryAppendix={};
  let cursor=0,contents='';
  let capture:keyof StoryAppendix|undefined;
  function put(value:string){
    if(!value)return;
    if(!stack.length)parts.push(value);
    else if(capture&&stack.length===1&&contents.length<8000)contents+=value.slice(0,8000-contents.length);
  }
  function end(){
    if(capture){
      const clean=contents.trim();
      if(allowed(clean)){
        if(capture==='options'){
          const rows=choices(clean);
          if(rows.length)extras.options=rows;
        }else if(clean.length<=(capture==='time'?300:2400))extras[capture]=clean;
      }
    }
    contents='';capture=undefined;
  }
  for(const token of source.matchAll(/<!--[\s\S]*?(?:-->|$)|<(\/?)([\w-]+)\b[^<>]*(?:>|$)/gu)){
    put(source.slice(cursor,token.index));
    cursor=token.index+token[0].length;
    if(!token[2]||!token[0].endsWith('>'))continue;
    const tag=token[2].toLowerCase();
    const closing=!!token[1];
    const kind=Object.hasOwn(supplemental,tag)?supplemental[tag]:undefined;
    // Some clients open the story container instead of closing the plan.
    if(!closing&&tag==='content'&&stack.length===1&&stack[0]==='wave_plan')stack.pop();
    if(privateTags.has(tag)||hidden.has(tag)||kind){
      if(closing){
        if(stack.at(-1)===tag){
          stack.pop();
          if(!stack.length)end();
        }
      }else if(!token[0].endsWith('/>')){
        if(!stack.length&&kind)capture=kind;
        stack.push(tag);
      }
      continue;
    }
    if(tag==='br'||tag==='p'&&closing||tag==='li'&&closing||tag==='option'&&closing)put('\n');
    // content, now_plot and other layout tags are transparent to the native reader.
  }
  put(source.slice(cursor));
  const text=parts.join('').replace(/(?:^|\n)[ \t]*[\x60]{3}(?:html|xml|markdown|text)?[ \t]*(?=\n|$)/giu,'')
    .replace(/\n{3,}/gu,'\n\n').trim();
  return {text,...(Object.keys(extras).length?{extras}:{})};
}
