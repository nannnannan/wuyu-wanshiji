import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface AuditFinding {
  gate: string;
  rule: string;
  severity: string;
  match: string;
  excerpt: string;
}

interface CheckV4BalancedMod {
  CANON_FACTION_ALIGNMENTS: Readonly<Record<string, string>>;
  FACTION_ALIGNMENT_ALLOWLIST: ReadonlySet<string>;
  checkFactionAlignment: (
    entry: { id: string; title?: string; alignment?: string; faction_id?: string | null },
    factionAlignmentById: ReadonlyMap<string, string>,
  ) => AuditFinding[];
  auditTextBlock: (text: string, opts?: { isMo?: boolean }) => AuditFinding[];
}

const ROOT_DIR = resolve(import.meta.dirname, '..');
const CHECKER_URL = pathToFileURL(join(ROOT_DIR, 'scripts', 'check_v4_balanced.mjs')).href;

async function loadChecker(): Promise<CheckV4BalancedMod> {
  return (await import(CHECKER_URL)) as CheckV4BalancedMod;
}

describe('V4.0 Q7 faction_id vs alignment consistency & 正魔共守 guard', () => {
  it('rejects zheng<->mo and tianting/difu->mo faction_id contradictions', async () => {
    const { CANON_FACTION_ALIGNMENTS, checkFactionAlignment } = await loadChecker();
    const sampleMap = new Map<string, string>([
      ...Object.entries(CANON_FACTION_ALIGNMENTS),
      ['sect.test.orthodox_hall', 'zheng'],
      ['sect.test.demonic_abyss', 'mo'],
      ['sect.test.neutral_guild', 'zhongli'],
      ['sect.beihai.m3v_baili_fuhuan_sect', 'mo'],
    ]);

    expect(checkFactionAlignment({ id: 'npc.t1', title: '甲', alignment: 'zheng', faction_id: 'sect.test.demonic_abyss' }, sampleMap)).toHaveLength(1);
    expect(checkFactionAlignment({ id: 'npc.t2', title: '乙', alignment: 'mo', faction_id: 'sect.test.orthodox_hall' }, sampleMap)).toHaveLength(1);
    expect(checkFactionAlignment({ id: 'npc.t3', title: '丙', alignment: 'tianting', faction_id: 'wy-v09-fac-012' }, sampleMap)).toHaveLength(1);
    expect(checkFactionAlignment({ id: 'npc.t4', title: '丁', alignment: 'difu', faction_id: 'sect.test.demonic_abyss' }, sampleMap)).toHaveLength(1);
  });

  it('permits aligned, neutral, null, and documented canonical tension exceptions', async () => {
    const { CANON_FACTION_ALIGNMENTS, FACTION_ALIGNMENT_ALLOWLIST, checkFactionAlignment } = await loadChecker();
    const sampleMap = new Map<string, string>([
      ...Object.entries(CANON_FACTION_ALIGNMENTS),
      ['sect.test.orthodox_hall', 'zheng'],
      ['sect.test.demonic_abyss', 'mo'],
      ['sect.test.neutral_guild', 'zhongli'],
      ['sect.beihai.m3v_baili_fuhuan_sect', 'mo'],
    ]);

    expect(checkFactionAlignment({ id: 'npc.ok1', title: '正', alignment: 'zheng', faction_id: 'sect.test.orthodox_hall' }, sampleMap)).toHaveLength(0);
    expect(checkFactionAlignment({ id: 'npc.ok2', title: '魔', alignment: 'mo', faction_id: 'wy-v09-fac-012' }, sampleMap)).toHaveLength(0);
    expect(checkFactionAlignment({ id: 'npc.ok3', title: '散', alignment: 'mo', faction_id: null }, sampleMap)).toHaveLength(0);
    expect(checkFactionAlignment({ id: 'npc.ok4', title: '中', alignment: 'mo', faction_id: 'sect.test.neutral_guild' }, sampleMap)).toHaveLength(0);
    expect(FACTION_ALIGNMENT_ALLOWLIST.has('npc.beihai.baili_zhenbei->sect.beihai.m3v_baili_fuhuan_sect')).toBe(true);
    expect(
      checkFactionAlignment(
        { id: 'npc.beihai.baili_zhenbei', title: '百里镇北', alignment: 'zheng', faction_id: 'sect.beihai.m3v_baili_fuhuan_sect' },
        sampleMap,
      ),
    ).toHaveLength(0);
  });

  it('guards un-negated 正魔共守 while allowing explicitly negated rejections', async () => {
    const { auditTextBlock } = await loadChecker();
    const bad = auditTextBlock('此处规矩向来由五域正魔共守，互不侵扰。', { isMo: false });
    expect(bad.some((f) => f.gate === 'Q4' && f.rule === 'zhengmo_unity')).toBe(true);

    const negated = auditTextBlock('五域早绝无正魔共守之旧约，唯余界碑铁律。', { isMo: false });
    expect(negated.some((f) => f.gate === 'Q4' && f.rule === 'zhengmo_unity')).toBe(false);
  });

  it('enforces zero Q7 faction-alignment contradictions across all 24 production lore packs', async () => {
    const { CANON_FACTION_ALIGNMENTS, checkFactionAlignment } = await loadChecker();
    const packRoot = join(ROOT_DIR, 'content', 'lore-packs');
    const packDirs = readdirSync(packRoot).filter((d) => /^B\d+/u.test(d)).sort();
    const facAlign = new Map<string, string>(Object.entries(CANON_FACTION_ALIGNMENTS));

    const b11Path = join(packRoot, 'B11_sect_force', 'bundle.json');
    const b11 = JSON.parse(readFileSync(b11Path, 'utf8')) as { entries?: Array<{ id: string; alignment?: string }> };
    for (const entry of b11.entries ?? []) {
      if (typeof entry.alignment === 'string') facAlign.set(entry.id, entry.alignment);
    }

    const violations: string[] = [];
    for (const dir of packDirs) {
      const bp = join(packRoot, dir, 'bundle.json');
      if (!existsSync(bp)) continue;
      const bundle = JSON.parse(readFileSync(bp, 'utf8')) as {
        entries?: Array<{ id: string; title?: string; alignment?: string; faction_id?: string | null }>;
      };
      for (const entry of bundle.entries ?? []) {
        const res = checkFactionAlignment(entry, facAlign);
        for (const r of res) violations.push(`${dir.slice(0, 3)}:${r.excerpt}`);
      }
    }

    expect(violations).toEqual([]);
  });
});
