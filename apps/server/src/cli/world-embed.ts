import { isNativeFullDimensionModel } from '../domain/lore/read/index.ts';
import { DEFAULT_EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, readWorldEmbeddingMeta, runWorldEmbed, WorldEmbedError } from '../domain/lore/repository.ts';
import type { WorldEmbedBatchCall } from '../domain/lore/repository.ts';
import { readRouterSettings } from '../infra/config.ts';
import { createModelRouter, RouterError } from '../infra/router/index.ts';
import { print, runCommand, UsageError } from './index.ts';

const usage = 'Usage: pnpm world:embed [--dry-run] [--channel <id>] [--model <id>] [--dim <int>] [--no-send-dim]'
  + ' [--batch-size <int>] [--concurrency <int>] [--limit <int>] [--force]';
const switches = new Set(['--dry-run', '--no-send-dim', '--force']);
const values = new Set(['--channel', '--model', '--dim', '--batch-size', '--concurrency', '--limit']);

function flags(args: string[]) {
  const parsed = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (parsed.has(flag)) throw new UsageError(usage);
    if (switches.has(flag)) parsed.set(flag, '');
    else if (values.has(flag)) {
      const value = args[++i];
      if (!value?.trim() || value.startsWith('--')) throw new UsageError(usage);
      parsed.set(flag, value);
    } else throw new UsageError(usage);
  }
  return parsed;
}

function positiveInt(value: string | undefined, max = Number.MAX_SAFE_INTEGER): number | undefined {
  if (value === undefined) return;
  const n = Number(value);
  if (!/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(n) || n > max) throw new UsageError(usage);
  return n;
}

function batchCall(channel: string | undefined, model: string, dimensions: number | undefined): WorldEmbedBatchCall {
  const settings = readRouterSettings(undefined, { migrate: false });
  if (channel !== undefined && !settings.channels.some(({ id, kind }) => id === channel && kind === 'openai_compat')) {
    throw new WorldEmbedError('channel');
  }
  const router = createModelRouter(settings);
  const target = router.embeddingTarget(model, channel);
  if (!target) throw new WorldEmbedError('channel');
  return (texts, signal) => router.embedBatch(texts, target, { priority: 3, ...(signal ? { signal } : {}),
    ...(dimensions === undefined ? {} : { dimensions }) });
}

if (import.meta.main) runCommand(async (args) => {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(usage + '\n--dry-run 只统计，既不写库也不调用向量通道。\n');
    return;
  }
  const opts = flags(args[0] === '--' ? args.slice(1) : args);
  const requestedDim = positiveInt(opts.get('--dim'), 8_192);
  const batchSize = positiveInt(opts.get('--batch-size'), 128);
  const concurrency = positiveInt(opts.get('--concurrency'), 8);
  const limit = positiveInt(opts.get('--limit'));
  const dryRun = opts.has('--dry-run');
  const prior = readWorldEmbeddingMeta(undefined, dryRun);
  const model = opts.get('--model') ?? prior?.model ?? DEFAULT_EMBEDDING_MODEL;
  const dim = requestedDim ?? (prior?.model === model ? prior.dim : DEFAULT_EMBEDDING_DIM);
  const sendDimensions = !opts.has('--no-send-dim') && !isNativeFullDimensionModel(model, dim);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  let embed: WorldEmbedBatchCall | undefined;
  process.once('SIGINT', cancel);
  try {
    print(await runWorldEmbed({
      model, dim, sendDimensions, dryRun, force: opts.has('--force'), signal: abort.signal,
      ...(batchSize === undefined ? {} : { batchSize }), ...(concurrency === undefined ? {} : { concurrency }),
      ...(limit === undefined ? {} : { limit }),
      // No config read, credential resolution or provider setup for a dry run or an all-local plan.
      embedBatch: (texts, signal) => {
        try { embed ??= batchCall(opts.get('--channel'), model, sendDimensions ? dim : undefined); }
        catch (error) {
          if (error instanceof WorldEmbedError || error instanceof RouterError) throw error;
          throw new WorldEmbedError('channel');
        }
        return embed(texts, signal);
      },
      onProgress: ({ done, total, apiEmbedded, cacheRestored, unchanged }) => {
        process.stderr.write('向量化 ' + done + '/' + total + '，新算 ' + apiEmbedded + '，缓存恢复 ' + cacheRestored
          + '，沿用 ' + unchanged + '\n');
      },
    }));
  } finally { process.removeListener('SIGINT', cancel); }
}, (error) => {
  const safe = error instanceof WorldEmbedError ? error : new WorldEmbedError(error instanceof RouterError ? error.kind : 'database');
  return '[' + safe.kind + '] ' + safe.message;
});
