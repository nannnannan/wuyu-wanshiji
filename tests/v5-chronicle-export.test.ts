import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_ROOT } from '../apps/server/src/infra/paths/index.ts';
import { tempDirectory } from './helpers.ts';

describe('V5.0 · Chronicle Static HTML Exporter', () => {
  it('exports self-contained chronicle HTML to a temporary directory via CLI with all 30 arcs, 72 crises, and zero secret/em-dash leakage', () => {
    const tmp = tempDirectory();
    try {
      const outPath = join(tmp.path, 'chronicle.html');
      const stdout = execFileSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', join(WORKSPACE_ROOT, 'scripts', 'export_v5_chronicle.mjs'), '--out', outPath],
        { cwd: WORKSPACE_ROOT, encoding: 'utf8' },
      );
      const summary = JSON.parse(stdout.trim()) as {
        outPath: string;
        arcCount: number;
        crisisCount: number;
        canonEntries: number;
        lorePackEntries: number;
        bytes: number;
      };
      expect(summary.outPath).toBe(outPath);
      expect(summary.arcCount).toBe(30);
      expect(summary.crisisCount).toBe(72);
      expect(summary.canonEntries).toBeGreaterThanOrEqual(262);
      expect(summary.lorePackEntries).toBeGreaterThan(5000);
      expect(existsSync(outPath)).toBe(true);

      const html = readFileSync(outPath, 'utf8');
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html.endsWith('</html>\n')).toBe(true);
      expect(html).toContain('五域万世纪 · V5.0 因果年鉴');
      expect(html).toContain('viewBox="0 0 900 576"');
      expect(html).toContain('B08 秘境系活人');
      expect(html).toContain('接奇遇 540/540');
      expect(html).toContain('B23 劫潮锚定核心人物覆盖率');
      expect(html).toContain('总因果关系边');
      expect(html).toContain('全厚图谱覆盖');
      expect(html).toContain('100% deg &gt;= 3');
      expect(html).toContain('全库 &gt;=300 字底线');
      expect(html).toContain('1,600/1,600 城坊驻活人');
      expect(html).toContain('540/540 秘境系活人');
      expect(html).toContain('1,144/1,144 宗门接奇遇');
      expect(html).toContain('1,600/1,600 传闻系人景');
      expect(html).toContain('840/840 阵法落景');
      expect(html).toContain('1,680/1,680 功法有传承');
      expect(html).toContain('b11WithB22Count');
      expect(html).toContain('b15WithSectOrNpcCount');
      expect(html).toContain('b17WithRawCount');
      expect(html).toContain('b18WithPlaceCount');
      expect(html).toContain('b19WithHolderCount');
      expect(html).toContain('b24WithNpcCount');
      expect(html).toContain('b24WithPlaceCount');
      expect(html).toContain('shortUnder300Count');
      expect(html).toContain('b07WithNpcCount');
      expect(html).toContain('b08WithNpcCount');
      expect(html).toContain('b07WithB22Count');
      expect(html).toContain('b11WithNpcCount');
      expect(html).toContain('shortUnder260Count');
      expect(html).toContain('degLe2TotalCount');
      expect(html).toContain('data-region="waihai"');
      expect(html).toContain('data-pool="irregular"');
      expect(html).not.toMatch(/https?:\/\//i);
      expect(html).not.toContain('——');

      const arcs = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'story-arcs', 'arcs.json'), 'utf8')) as {
        arcs: { id: string; title: string }[];
      };
      for (const arc of arcs.arcs) {
        expect(html).toContain(arc.title);
      }

      const periodic = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'crisis-pools', 'periodic.json'), 'utf8')) as {
        title: string;
        secretHint?: string;
      }[];
      const irregular = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'content', 'crisis-pools', 'irregular.json'), 'utf8')) as {
        title: string;
        secretHint?: string;
      }[];
      const allCrises = [...periodic, ...irregular];
      expect(allCrises).toHaveLength(72);
      for (const crisis of allCrises) {
        expect(html).toContain(crisis.title);
        if (crisis.secretHint && crisis.secretHint.length > 10) {
          expect(html).not.toContain(crisis.secretHint.slice(0, 18));
        }
      }

      expect(html).not.toMatch(/secretHint|content_secret|affinity_hidden|secret_gate|已解锁里层/u);

      // Verify --out=<path> syntax produces deterministic byte-identical output
      const outPath2 = join(tmp.path, 'direct.html');
      const stdout2 = execFileSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', join(WORKSPACE_ROOT, 'scripts', 'export_v5_chronicle.mjs'), `--out=${outPath2}`],
        { cwd: WORKSPACE_ROOT, encoding: 'utf8' },
      );
      const summary2 = JSON.parse(stdout2.trim()) as { arcCount: number; crisisCount: number };
      expect(summary2.arcCount).toBe(30);
      expect(summary2.crisisCount).toBe(72);
      expect(readFileSync(outPath2, 'utf8')).toBe(html);
    } finally {
      tmp.cleanup();
    }
  }, 15_000);
});
