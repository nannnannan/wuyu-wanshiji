import { existsSync, readdirSync, statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { portrait } from './index.ts';

it('pairs local portrait thumbnails with the same twenty originals, without changing the focus',()=>{
  const dir=new URL('../../public/art/',import.meta.url);
  const thumbs=new URL('mini/',dir);
  const names=readdirSync(thumbs).filter(f=>f.endsWith('.webp'));
  expect(names).toHaveLength(20);
  for(const name of names){
    const original=new URL(name,dir),small=new URL(name,thumbs);
    expect(existsSync(original)).toBe(true);
    expect(statSync(small).size).toBeLessThan(statSync(original).size);
  }
  const lead=portrait('npc.dongcang.gu_yanran');
  if(!lead?.custom)expect(lead).toMatchObject({src:'/art/gu_yanran.webp',small:'/art/mini/gu_yanran.webp',x:68,y:31});
  expect(portrait('unknown')).toBeNull();
});
