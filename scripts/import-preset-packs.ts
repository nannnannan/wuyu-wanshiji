import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PackIdSchema } from '../packages/shared/src/prompt-packs.ts';
import { decodePack, PACK_FILES, packPath } from '../apps/server/src/context/presets/library.ts';

if(!process.argv[2])throw new Error('请指定四份预设所在的目录。');
const root=resolve(process.argv[2]);
const checked=PackIdSchema.options.map(id=>{
  const bytes=readFileSync(join(root,PACK_FILES[id][0]));
  const pack=decodePack(id,bytes);
  const destination=packPath(id);
  if(existsSync(destination)&&!readFileSync(destination).equals(bytes))throw new Error('本机副本不同，已保留原样。');
  return {pack,bytes,destination};
});
for (const {pack,bytes,destination} of checked){
  mkdirSync(dirname(destination),{recursive:true});
  if(!existsSync(destination))writeFileSync(destination,bytes,{flag:'wx',mode:0o600});
  if(!readFileSync(destination).equals(bytes))throw new Error('本机副本与原件不一致。');
  console.log(pack.filename, pack.modules.length, pack.profiles.map(p=>[p.id,p.order.length,p.enabled.length]),pack.digest);
}
