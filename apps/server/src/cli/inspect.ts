import { readFileSync } from 'node:fs';
import { diffInspector, readInspector } from '../context/inspector/index.ts';
import { print, runCommand, UsageError } from './index.ts';

runCommand((args) => {
  const [current, flag, previous] = args;
  if (!current || current.startsWith('--') || !(args.length === 1 || args.length === 3 && flag === '--diff' && previous)) {
    throw new UsageError('Usage: pnpm inspect <snapshot.json|snapshot.gz> [--diff <previous>]');
  }
  const snapshot = readInspector(readFileSync(current));
  print(previous ? diffInspector(snapshot, readInspector(readFileSync(previous))) : snapshot);
}, () => 'Could not read Inspector snapshot. Use a valid Inspector JSON or gzip file.');
