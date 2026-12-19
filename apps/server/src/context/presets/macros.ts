// A text-only interpreter. Tokens come exclusively from the selected source, never from
// a player's name, history, an expanded variable, a script or a model response.
export interface MacroEnvironment {
  user:string; char:string; last:string; input:string; generation:string; seed:number;
  bindings?:ReadonlyMap<string,string>;
}

export function macroSession(env:MacroEnvironment){
  const vars = new Map<string,string>();
  const unresolved = new Set<string>();
  let state=env.seed>>>0;
  const pick=(n:number)=>{
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return Math.floor(state/4294967296*n);
  };
  const warn=(key:string)=>{if(unresolved.size<50)unresolved.add(key.slice(0,100)||'未知宏');};
  let allowance=4_000_000;
  let invocations=0;
  function expand(args:string[]):string {
    const name=args[0]!.trim().toLowerCase();
    const key=args[1]?.trim()??'';
    if(name.startsWith('//'))return '';
    switch(name) {
      case 'user':return env.user;
      case 'char':return env.char;
      case 'lastmessage':return env.last;
      case 'lastusermessage':return env.input;
      case 'lastgenerationtype':return env.generation;
      case 'setvar':{
        if(!key||key.length>128||vars.size>1024){warn('setvar');return '';}
        vars.set(key,args.slice(2).join('::'));
        return '';
      }
      case 'getvar':return vars.get(key)??'';
      case 'xbgetvar':{
        const value=env.bindings?.get(key);
        if(value===undefined)warn('xbgetvar · '+key);
        return value??'';
      }
      case 'random':return args.length<2?'':args[1+pick(args.length-1)]!.trim();
      // The lore marker is resolved by the same public slot that inserts active lore.
      case '词条分流':return '';
    }
    const die=/^roll(?:\s+|$)(\d{0,2})d(\d{1,6})([+-]\d{1,6})?$/u.exec(name==='roll'?'roll '+key:name);
    if(die&&Number(die[2])>0){
      let sum=Number(die[3]||'0');
      for(let i=0;i<Number(die[1]||1);i++)sum+=pick(Number(die[2]))+1;
      return String(sum);
    }
    warn(name);
    return '';
  }
  function render(source:string):string {
    if(!source.includes('{{')&&!source.includes('<%'))return source;
    if(source.includes('<%')){warn('EJS 模板');return '';}
    // Tokenize separators before substitution. In particular, a nested value cannot
    // produce a second assignment by expanding into braces or a separator.
    const frames:string[][]=[['']];
    const append=(s:string)=>{
      allowance-=s.length;
      if(allowance<0)throw new RangeError('预设展开过长');
      const args=frames[frames.length-1]!;
      args[args.length-1]+=s;
    };
    let start=0;
    for(const match of source.matchAll(/\{\{|\}\}|::/gu)){
      const token=match[0];
      if((token==='::'||token==='}}')&&frames.length===1)continue;
      append(source.slice(start,match.index));
      start=match.index+2;
      if(token==='{{'){
        if(frames.length>24||++invocations>12000)throw new RangeError('预设嵌套过多');
        frames.push(['']);
      } else if(token==='::'){
        frames[frames.length-1]!.push('');
      } else append(expand(frames.pop()!));
    }
    if(frames.length!==1){warn('未闭合的宏');return '';}
    append(source.slice(start));
    return frames[0]![0]!;
  }
  return {render,unresolved,vars};
}
