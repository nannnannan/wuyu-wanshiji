import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDiagnostic, DiagnosticEventSchema } from '@wuyu/shared';
import type { DiagnosticInput, DiagnosticEvent, DiagnosticLog } from '@wuyu/shared';

const capacity = 250;
const persisted = DiagnosticEventSchema.array().max(capacity);
export function createDiagnostics(dataDirectory:string, now:()=>number = Date.now) {
  const directory = join(dataDirectory, 'cache');
  const path = join(directory, 'diagnostics.json');
  let entries:DiagnosticEvent[] = [];
  let persistent = true;
  let pending:ReturnType<typeof setTimeout> | undefined;
  try {
    if (existsSync(path)) {
      if(statSync(path).size > 256*1024) throw new Error('log size');
      entries = persisted.parse(JSON.parse(readFileSync(path,'utf8')));
    }
  } catch { persistent = false; }
  const flush = () => {
    clearTimeout(pending);
    pending = undefined;
    try {
      mkdirSync(directory,{recursive:true});
      const next = path + '.' + process.pid + '.tmp';
      writeFileSync(next,JSON.stringify(entries),{encoding:'utf8',mode:0o600});
      renameSync(next,path);
      persistent = true;
    } catch { persistent = false; }
  };
  return {
    record(input:DiagnosticInput) {
      try {
        addDiagnostic(entries,input,now(),capacity);
        pending ??= setTimeout(flush,250);
        pending.unref();
      } catch { /* A log failure must never stop a story or a retry. */ }
    },
    read():DiagnosticLog {
      if(pending)flush();
      return {entries:entries.slice(),capacity,persistent};
    },
    clear() {
      entries = [];
      flush();
      return persistent;
    },
    close() { if(pending)flush(); },
  };
}
export type Diagnostics = ReturnType<typeof createDiagnostics>;
