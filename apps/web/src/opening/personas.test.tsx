import { describe as suite,expect,it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PLAYER_PERSONA_FIELDS, type OpeningHeroineOption } from '@wuyu/shared';
import { describe, type Draft } from './choices.ts';
import { applyTemplate, inputError, omitted, parseTemplate, sections, serializeTemplate, toggleWord } from './personas.ts';
import { PersonaFields, ReviewPersona } from './PersonaEditor.tsx';

const demo:Draft={name:'沈饮溪',role:'custom',custom:'摆渡人',path:'zhongli',region:'dongcang',location:'loc.harbor',
  gifts:'辨路、撑船',past:'曾在北海。',obsession:'寻舟',persona:{voice:'说话慢',habits:'折纸船'}};
suite('入世人设册',()=>{
  it('exposes each field exactly once, displays lengths and escapes hand-written markup',()=>{
    expect(sections.flatMap(s=>[...s.fields]).sort()).toEqual(PLAYER_PERSONA_FIELDS.map(f=>f.key).sort());
    const attack={...demo,persona:{appearance:'<script>test()</script>',habits:'明早登船'}};
    const html=renderToStaticMarkup(<PersonaFields draft={attack} update={()=>{}} fields={['appearance','habits']}/>);
    expect(html).toContain('不会带入主笔');
    expect(html).not.toContain('<script>');
    expect(omitted(attack)).toEqual(['外貌衣着']);
    const review=renderToStaticMarkup(<ReviewPersona draft={demo} place="东苍"/>);
    expect(review).toContain('摆渡人');
    expect(review).toContain('折纸船');
  });
  it('round trips handwritten background fields while keeping the new encounter and place',()=>{
    const t=parseTemplate(JSON.parse(JSON.stringify(serializeTemplate(demo,' 渡口 '))));
    expect(t.label).toBe('渡口');
    expect(t.character).not.toHaveProperty('startingLocationId');
    const now:Draft={...demo,region:'beihai',location:'loc.snow',persona:{values:'无'}};
    const next=applyTemplate(t,now,null);
    expect(next).toMatchObject({persona:demo.persona,location:now.location,region:now.region});
    expect(next.persona).not.toHaveProperty('values');
    const woman={id:'npc.woman',region:'xihuang',locationId:'loc.dune'} as OpeningHeroineOption;
    const body=describe(applyTemplate(t,now,woman),woman);
    expect(body).toMatchObject({originRegion:woman.region,openingHeroineId:woman.id,persona:demo.persona,talents:['辨路','撑船']});
    expect(body).not.toHaveProperty('startingLocationId');
  });
  it('rejects imported state, invalid identities, overlong fields, injected credentials and wrong versions',()=>{
    const t=serializeTemplate(demo,'灯');
    for(const patch of [{rolePosition:'nobody'},{name:''},{openingHeroineId:'npc.unknown'},
      {persona:{age:'x'.repeat(99)}},{apiKey:'PRIVATE'},{items:[]}])
      expect(()=>parseTemplate({...t,character:{...t.character,...patch}})).toThrow();
    expect(()=>parseTemplate({...t,version:3})).toThrow();
    expect(inputError({...demo,custom:'  '})).toMatchObject({page:'identity'});
    expect(inputError({...demo,persona:{background:'𠮷'.repeat(1001)}})).toMatchObject({page:'past'});
    expect(inputError({...demo,persona:{background:'𠮷'.repeat(1000)}})).toBeUndefined();
    expect(toggleWord(toggleWord('火灵根','木灵根'),'火灵根')).toBe('木灵根');
  });
});
