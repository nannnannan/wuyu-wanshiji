import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inscription } from './inscription.ts';

it('keeps all ten lines and punctuation of the approved inscription',()=>{
  const design=readFileSync(new URL('../../../../总设计案.md',import.meta.url),'utf8');
  const lines=design.split('卷首总铭 · 昆仑问道原天碑铭文')[1]?.split(/\r?\n/u)
    .filter(line=>line.startsWith('> ')).slice(0,10).map(line=>line.slice(2).trimEnd());
  expect(inscription).toHaveLength(10);
  expect(inscription).toEqual(lines);
});
