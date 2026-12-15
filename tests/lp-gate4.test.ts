import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runLorePacks } from '../apps/server/src/cli/lore-packs.ts';
import { formatValidationReport, validationExitCode } from '../apps/server/src/cli/lore-packs/report.ts';
import { canonLeakTerms, fingerprint, mask } from '../apps/server/src/domain/lore/packs/leak.ts';
import { readPackIndexInput } from '../apps/server/src/domain/lore/repository.ts';
import { draftCanon } from '../apps/server/src/domain/lore/write/canon-mapping.ts';
import type { ValidateReport } from '../apps/server/src/domain/lore/repository.ts';
import { bundle, codes, lab, makeEntry, privateFront, shard } from './fixtures/lore-packs/validation.ts';

describe('P2 gate 4: style, scoped allowances and spoiler masking', () => {
  let f: ReturnType<typeof lab>;
  beforeEach(() => { f = lab(); });
  afterEach(() => f.cleanup());
  it('recognizes only exact B23 pool markers, not dangling references or arbitrary group names', () => {
    const body_json = { omens: ['水涨'], phases: ['决堤', '断航'], response: ['合龙'], aftermath: '水退' };
    f.single('B23', makeEntry('B23', 1, { body_json, bind_json: { events: ['crisis:periodic'] } }));
    expect(f.check('B23', [1,2,4]).issues).toEqual([]);
    f.single('B23', makeEntry('B23', 1, { body_json, group_key: 'crisis:irregular' }));
    expect(f.check('B23', [1,2,4]).issues).toEqual([]);
    f.single('B23', makeEntry('B23', 1, { group_key: 'crisis:irregular', bind_json: { events: ['crisis:periodic', 'crisis:unknown'] } }));
    expect(codes(f.check('B23', [1,2]))).toEqual(expect.arrayContaining(['G1.crisis_pool', 'G1.crisis_stages', 'G2.dangling']));
    f.single('B07', makeEntry('B07', 1, { bind_json: { events: ['crisis:periodic'] } }));
    expect(codes(f.check('B07', [2]))).toContain('G2.dangling');
  });

  const realLeak = () => {
    const { source, mapping, legacySeeds } = readPackIndexInput(f.files);
    const term = [...canonLeakTerms(draftCanon(source, mapping).entries, legacySeeds).values()].flat()
      .find((term) => /^\p{Script=Han}{3,10}$/u.test(term));
    if (!term) throw new Error('No canon term available to exercise redaction');
    return term;
  };

  it('masks a real canon hit with fingerprint and raw UTF-16 offsets in JSON, prose, and audit', () => {
    const term = realLeak();
    const prefix = '这里「夹具」🙂：';
    const row = makeEntry('B07', 1, { content_core: prefix + term + '。' });
    const where = f.single('B07', row);
    const report = runLorePacks(['validate', '--batch', 'B07', '--gates', '4,6', '--json', '--write-audit'], f.files) as ValidateReport;
    const problem = report.issues.find(({ code }) => code === 'G4.leak_term');
    expect(problem).toMatchObject({ batch: 'B07', entry_id: row.id, field: 'content_core', masked: fingerprint(term) });
    expect(problem?.message).toContain(mask(term));
    expect(problem?.message).toContain('[' + prefix.length + ', ' + (prefix.length + term.length) + ')');
    for (const output of [JSON.stringify(report), formatValidationReport(report), readFileSync(where.auditPath, 'utf8')]) {
      expect(output.includes(term)).toBe(false);
      expect(output).toMatch(/「██」\(len=\d+, sha8=[0-9a-f]{8}\)/u);
    }
    expect(validationExitCode(report)).toBe(1);
  });

  it('allows an actual canon spoiler in private prose, but other private style rules still apply', () => {
    const term = realLeak();
    f.single('B07', makeEntry('B07', 1, { content_secret: '它的内部记号叫' + term + '。', secret_gate: privateFront }));
    expect(f.check('B07', [4]).ok).toBe(true);
    f.single('B07', makeEntry('B07', 1, { content_secret: term + '。触发测试：炉鼎。', secret_gate: privateFront }));
    expect(codes(f.check('B07', [4]))).toEqual(['G4.forbidden_theme']);
  });

  it.each(['兄弟袍泽', '父母骨肉亲情', '血祭与酷刑', '屠戮无辜', '愚民邪教', '役使黎民', '篡夺凡权', '竭泽而渔', '主仆奴役', '奴役契约', '口胡速通', '口胡升级'])('does not misclassify public canon deny phrase %s', (text) => {
    f.single('B07', makeEntry('B07', 1, { content_core: '本文讨论' + text + '。' }));
    expect(f.check('B07', [4])).toMatchObject({ ok: true, issues: [] });
  });

  it.each([
    ['admin_division', '清弦州。'], ['admin_division', '清弦郡。'], ['numeric_grade', '三品丹师。'],
    ['xuanhuang_grade', '天阶功法。'], ['legacy_prototype', '云梦泽。'], ['legacy_prototype', '候潮埠。'],
    ['forbidden_theme', '炉鼎。'], ['forbidden_theme', '强绑转世故人。'], ['forbidden_theme', '出卖五域本源。'],
    ['forbidden_theme', '第十件镇界古器。'], ['forbidden_theme', '第八位他山奇客。'],
    ['modern_slang', '绝绝子。'], ['modern_slang', '模型余稿🙂。'], ['ascii_abbrev', '原样保留ＮＰＣ。'],
    ['disambiguation', '归墟云渡港。'], ['disambiguation', '熄火古原大区。'], ['disambiguation', '熄火赤原秘境。'],
    ['disambiguation', '太虚学院。'], ['disambiguation', '昆仑半山问心阁。'], ['disambiguation', '镇岳关是四界雄关。'],
    ['cleaning_artifact', '<think>内部测试段落</think>转到正常记录。'],
    ['cleaning_artifact', '正常记录。\n[[segment-break]]\n下一条。'],
    ['banned_hard', '此处故意测试：你已有取死之道。'],
  ])('detects %s in public prose', (rule, text) => {
    f.single('B07', makeEntry('B07', 1, { content_core: text }));
    expect(f.check('B07', [4]).issues).toContainEqual(expect.objectContaining({
      code: 'G4.' + rule, field: 'content_core', severity: 'error',
    }));
  });

  it('does not mistake correct names, administrative-style poetic names, or machine tokens for violations', () => {
    const art = makeEntry('B15', 1, {
      content_core: '太虚书院与昆仑半山问心亭。熄火古原是秘境，熄火赤原是大区。归墟云渡是星桥，归墟南港是南蛮海港。镇岳关不是四界雄关。诗称神州、远望九州。',
      group_key: 'facet:life_rites',
    });
    const report = f.build('B15', [shard(1, 'M1', bundle([art], { canon_facts: [
      { entry_id: art.id, subject: art.id, predicate: '关联', object: 'wy-v07-geo-002' },
    ] }))]);
    expect(f.check('B15', [4]).issues).toEqual([]);
    expect(report.shardPaths).toHaveLength(1);
  });

  it('checks nested body strings, keywords, group keys, relation notes and each fact component', () => {
    const row = makeEntry('B07', 1, {
      keys: [{ key: '测试NPC', kind: 'alias' }], group_key: '错误NPC',
      body_json: { ...makeEntry('B07', 2).body_json, landmarks: ['天阶功法'] },
    });
    f.build('B07', [shard(1, 'M1', bundle([row], {
      lore_relations: [{ src: row.id, dst: 'wy-v07-geo-002', rel: '测试', note: '云梦泽' }],
      canon_facts: [{ entry_id: row.id, subject: '炉鼎', predicate: '归墟云渡港', object: '绝绝子' }],
    }))]);
    expect(f.check('B07', [4]).issues.map(({ field }) => field)).toEqual(expect.arrayContaining([
      'keys.0.key', 'group_key', 'body_json.landmarks.0', 'lore_relations.0.note',
      'canon_facts.0.subject', 'canon_facts.0.predicate', 'canon_facts.0.object',
    ]));
  });

  it('keeps low-density soft findings as warnings and escalates three hits within a thousand characters', () => {
    const soft = '恐怖如斯。';
    f.single('B07', makeEntry('B07', 1, { content_core: soft.repeat(2) }));
    const light = f.check('B07', [4]);
    expect(light.ok).toBe(true);
    expect(light.issues.map(({ severity }) => severity)).toEqual(['warn', 'warn']);
    expect(validationExitCode(light)).toBe(0);
    f.single('B07', makeEntry('B07', 1, { content_core: soft.repeat(3) }));
    const dense = f.check('B07', [4]);
    expect(dense.ok).toBe(false);
    expect(dense.issues.map(({ severity }) => severity)).toEqual(['error', 'error', 'error']);
  });

  it('honors a scoped allowance and appends a six-gate audit without exposing secrets in the reason', () => {
    const term = realLeak();
    const row = makeEntry('B07', 1, { content_core: '专名：清弦州。' });
    const where = f.single('B07', row, { lint_allow: [
      { rule: 'admin_division', term: '清弦州', entry_id: row.id, reason: '此处专名，不是行政区划。内部编审批记：' + term },
    ] });
    const args = ['validate', '--batch', 'B07', '--milestone', 'M1', '--gates', '4,6', '--write-audit'];
    expect(runLorePacks(args, f.files)).toMatchObject({ ok: true, issues: [] });
    const before = readFileSync(where.auditPath, 'utf8');
    expect(before).toMatch(/^## \d{4}-\d{2}-\d{2}T[\d:.]+Z · batch · M1$/mu);
    expect(before).toContain('### 六关结果');
    expect(before).toContain('| 6 | 跳过（第 6 关待 P3） |');
    expect(before).toContain('### 问题清单');
    expect(before).toContain('### 本次引用的 lint_allow');
    expect(before).toContain('| 批次 | admin_division | 清弦州 | ' + row.id + ' | 此处专名，不是行政区划。');
    expect(before).toContain('### 里程碑累计条数与配额');
    expect(before).toContain('| M1 | 未声明完成 | 1 / 140 | 1 / 5 |');
    expect(before.includes(term)).toBe(false);
    expect(before).toContain(mask(term));
    runLorePacks(args, f.files);
    const after = readFileSync(where.auditPath, 'utf8');
    expect(after.startsWith(before)).toBe(true);
    expect(after.match(/^## \d{4}-/gmu)).toHaveLength(2);
  });

  it('never accepts a batch waiver for real canon terms, manual guards, or leaked automatic candidates', () => {
    const real = realLeak();
    const manual = '澄镜测试暗符';
    const auto = '藏锋测试暗签';
    const row = makeEntry('B07', 1, { content_core: real + '、' + manual + '、' + auto + '。',
      content_secret: '内含' + manual + '和「' + auto + '」。', secret_gate: privateFront });
    f.single('B07', row, {
      leak_terms_guard: [{ entry_id: row.id, terms: [manual, '从未登记的测试词'] }],
      lint_allow: [
        { rule: 'leak_term', term: real, reason: '本批不应有权放行。' },
        { rule: 'guard_term', term: manual, entry_id: row.id, reason: '本批不应有权放行。' },
      ],
    });
    const report = f.check('B07', [4]);
    expect(report.issues.filter(({ code }) => code === 'G4.leak_term')).toHaveLength(1);
    expect(report.issues.filter(({ code }) => code === 'G4.guard_term')).toHaveLength(2);
    expect(report.issues.filter(({ code }) => code === 'G4.guard_invalid')).toHaveLength(2);
    for (const term of [real, manual, auto]) expect(JSON.stringify(report).includes(term)).toBe(false);
  });

  it('redacts malicious copies in IDs even when only a different gate runs', () => {
    const term = 'privateprobe';
    const row = makeEntry('B07', 1, { id: 'wrong.dongcang.' + term, content_secret: '测试专用 ' + term, secret_gate: privateFront });
    f.single('B07', row, { leak_terms_guard: [{ entry_id: row.id, terms: [term] }] });
    const report = f.check('B07', [1]);
    expect(codes(report)).toContain('G1.id_prefix');
    expect(JSON.stringify(report).includes(term)).toBe(false);
    expect(report.issues[0]?.entry_id).toContain(mask(term));
  });
});
