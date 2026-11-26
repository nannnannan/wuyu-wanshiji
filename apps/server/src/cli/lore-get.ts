import { getPublicLore, searchPublicLore } from '../domain/lore/read/index.ts';
import { openWorldMasterReadonly } from '../infra/db/read/index.ts';
import { worldMasterPath } from '../infra/paths/index.ts';
import { print, runCommand, UsageError } from './index.ts';

runCommand((args) => {
  const search = args[0] === '--query';
  const value = args[search ? 1 : 0];
  if (args.length !== (search ? 2 : 1) || !value?.trim() || value.startsWith('--')) {
    throw new UsageError('Usage: pnpm lore:get <id> or pnpm lore:get --query <phrase>');
  }
  const db = openWorldMasterReadonly(worldMasterPath());
  try {
    if (search) {
      print(searchPublicLore(db, value));
    } else {
      const entry = getPublicLore(db, value);
      if (!entry) throw new UsageError('Public lore entry not found');
      print(entry);
    }
  } finally {
    db.close();
  }
});
