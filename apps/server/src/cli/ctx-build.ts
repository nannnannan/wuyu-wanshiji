import { writeFileSync } from 'node:fs';
import { ProfileIdSchema } from '@wuyu/shared';
import { assembleContext } from '../context/index.ts';
import { gzipInspector } from '../context/inspector/index.ts';
import { describeDemoError, withDemo } from './demo/index.ts';
import { print, runCommand, UsageError } from './index.ts';

const usage = 'Usage: pnpm ctx:build --profile <profile> --input "<input>" [--sub-profile <name>] [--snapshot <file.json|file.gz>]';
runCommand(async (args) => {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (!key || !['--profile', '--input', '--sub-profile', '--snapshot'].includes(key) || options.has(key) || !value) throw new UsageError(usage);
    options.set(key, value);
  }
  const profile = ProfileIdSchema.safeParse(options.get('--profile'));
  const input = options.get('--input');
  if (!profile.success || !input?.trim()) throw new UsageError(usage);
  const result = await withDemo(profile.data, input, options.get('--sub-profile'), assembleContext);
  const snapshot = options.get('--snapshot');
  if (snapshot) writeFileSync(snapshot, /\.gz$/iu.test(snapshot) ? gzipInspector(result.inspector) : JSON.stringify(result.inspector, null, 2));
  const { inspector } = result;
  print({
    contextHash: result.contextHash, messages: result.messages, inspectorSummary: {
      budget: inspector.budget, candidates: inspector.candidates.length, placed: inspector.candidates.filter((row) => row.placed).length,
      history: inspector.history, cache: inspector.cache, vector: inspector.vector, input: inspector.input,
    }, inspector,
  });
}, describeDemoError);
