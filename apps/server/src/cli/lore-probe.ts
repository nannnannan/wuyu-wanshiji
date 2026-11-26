import { activate } from '../context/activate/index.ts';
import { Timings } from '../context/inspector/index.ts';
import { describeDemoError, withDemo } from './demo/index.ts';
import { print, runCommand, UsageError } from './index.ts';

runCommand(async (args) => {
  if (args.length !== 1 || !args[0]?.trim()) throw new UsageError('Usage: pnpm lore:probe "<input>"');
  await withDemo('narrator', args[0], undefined, async (req, snap, deps) => {
    const timings = new Timings(deps.measure);
    const result = await activate(req, snap, deps.lore, { timings });
    const show = (row: typeof result.ranked[number]) => ({
      id: row.id, title: row.entry.title, source: row.source, tier: row.tier, score: row.score,
      maxGranularity: row.maxGranularity, hits: row.hits, gates: row.gates, ...(row.reason ? { reason: row.reason } : {}),
    });
    print({ matches: result.ranked.map(show), rejected: result.candidates.filter((row) => !row.allowed).map(show),
      groups: result.groups, vector: result.vector, timingsMs: timings.values });
  });
}, describeDemoError);
