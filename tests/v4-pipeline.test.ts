import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PIPELINE_SCRIPT = join(REPO_ROOT, 'scripts', 'v4_pipeline.mjs');

const tempDirs: string[] = [];

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'wuyu-v4-pipeline-test-'));
  tempDirs.push(root);
  const pipelineDir = join(root, 'pipeline');
  const shardsDir = join(root, 'content', 'lore-packs', 'B01_demo', 'shards');
  const b20ShardsDir = join(root, 'content', 'lore-packs', 'B20_npc_core', 'shards');
  const canonDir = join(root, '世界观正典');
  mkdirSync(shardsDir, { recursive: true });
  mkdirSync(b20ShardsDir, { recursive: true });
  mkdirSync(canonDir, { recursive: true });
  mkdirSync(pipelineDir, { recursive: true });

  const run = (args: string[], extraEnv: Record<string, string> = {}) => {
    const res = spawnSync(process.execPath, [PIPELINE_SCRIPT, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        V4_ROOT_DIR: root,
        V4_PIPELINE_DIR: pipelineDir,
        V4_LOCK_TIMEOUT_MS: '150',
        ...extraEnv,
      },
      timeout: 20_000,
    });
    let json: Record<string, unknown> | null = null;
    if (res.stdout?.trim()) {
      try {
        json = JSON.parse(res.stdout);
      } catch {
        json = null;
      }
    }
    return { status: res.status, signal: res.signal, stdout: res.stdout, stderr: res.stderr, json };
  };

  return { root, pipelineDir, shardsDir, b20ShardsDir, canonDir, run };
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function writeJson(filePath: string, data: unknown) {
  writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function readJson<T = Record<string, unknown>>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function approveReview(
  sandbox: ReturnType<typeof makeSandbox>,
  reviewId: string,
  ticketIds: string[],
  verdict: 'PASS' | 'REJECT' = 'PASS',
) {
  const revRes = sandbox.run(['build-review', reviewId, ...ticketIds]);
  expect(revRes.status, revRes.stderr || revRes.stdout).toBe(0);
  const revData = revRes.json as {
    revPath: string;
    reviewSha256: string;
    ticketDigests: Record<string, { outputSha256: string }>;
  };
  const reviewedOutputHashes: Record<string, string> = {};
  for (const tid of ticketIds) {
    reviewedOutputHashes[tid] = revData.ticketDigests[tid]!.outputSha256;
  }
  const verdictPath = join(sandbox.pipelineDir, 'reviews', `verdict_${reviewId}.json`);
  writeJson(verdictPath, {
    reviewId,
    ticketIds,
    verdict,
    reviewer: 'test-independent-reviewer',
    reviewSha256: revData.reviewSha256,
    reviewedOutputHashes,
    summary: verdict === 'PASS' ? '独立盲审通过：字段完整、阴阳平衡且无逻辑穿帮。' : '独立盲审驳回：发现待修复硬伤。',
    issues: verdict === 'PASS' ? [] : [{ id: 'demo.a', severity: 'high', problem: 'test issue', fixInstruction: 'fix it' }],
  });
  return { revData, verdictPath };
}

function makeDemoEntry(id = 'demo.a', overrides: Record<string, unknown> = {}) {
  return {
    id,
    category: 'law',
    batch_id: 'B01',
    schema_version: 2,
    title: '渡口须知',
    alignment: 'none',
    summary_compact: '清晨开渡，日暮收船，茶摊热汤供过路客歇脚。',
    content_core: '过江的旅人先往茶摊歇脚，掌柜端来温热粗茶，再按序排队验票上船。',
    content_secret: null,
    body_json: { mode: '每月验票', cost: '三文渡资' },
    ...overrides,
  };
}

function makeValidB20Core(overrides: { bridgeHeading?: string; transPrefix?: string; leakPrefix?: string } = {}) {
  const transPrefix = overrides.transPrefix ?? '第一面到第二面：';
  const leakPrefix = overrides.leakPrefix ?? '第一面运行中第二面的泄漏：';
  const bridgeBlock = overrides.bridgeHeading
    ? `${overrides.bridgeHeading}\n${transPrefix}从容收起茶盏转向案前核账。\n第二面到第三面：散席后披上外袍提灯巡巷。\n${leakPrefix}谈笑间指尖仍下意识叩着袖底账牌。\n第二面运行中第一面的泄漏：算账极严时仍不忘替冻手的伙计添一碗热汤。`
    : `过渡：\n${transPrefix}从容收起茶盏转向案前核账。\n第二面到第三面：散席后披上外袍提灯巡巷。\n渗透：\n${leakPrefix}谈笑间指尖仍下意识叩着袖底账牌。\n第二面运行中第一面的泄漏：算账极严时仍不忘替冻手的伙计添一碗热汤。`;

  return [
    '【一 · 角色基础信息】',
    '基本信息：',
    '沈清砚，年二十八，东苍渡口司账执事。',
    '外貌特征：',
    '左眉尾一道旧疤，常穿青布直裰，腰悬乌木算盘。',
    '背景设定：',
    '自幼随老掌柜在渡口理账，最熟水陆客商冷暖。',
    '关系设定：',
    '对老船工与过路客商多有照拂。',
    '【二 · 性格调色盘与多阶段演化】',
    '底色：踏实护契，不贪浮利。',
    '底色衍生一：每逢雨雪总先在檐下支起热姜汤锅。',
    '底色衍生二：核完渡票必亲手交还客商木牌。',
    '第一阶段 · 渡口初识',
    '主色调：清朗克制。',
    '衍生一：拱手迎客，先问航程冷暖。',
    '衍生二：按规查验渡票，半分不含糊。',
    '点缀：暗留热茶。',
    '衍生一：见客衣衫潮湿，顺手添一盏热茶。',
    '衍生二：留半块油纸替人裹好干粮。',
    '第二阶段 · 熟稔同行',
    '主色调：坦诚稳重。',
    '衍生一：行船遇风先替同行系牢缆绳。',
    '衍生二：夜间守灯同分热粥。',
    '点缀：偶露打趣。',
    '衍生一：笑说老船头又多算了半碗酒钱。',
    '衍生二：挑灯聊起岸边旧闻。',
    '第三阶段 · 倾心托付',
    '主色调：笃定长情。',
    '衍生一：归岸先递上烘干的旧披风。',
    '衍生二：把渡口私印与账匣钥匙放心相托。',
    '点缀：轻声叮嘱。',
    '衍生一：临行替人系严领口布扣。',
    '衍生二：夜半温着枣茶候人回港。',
    '【三 · 人物三面性】',
    '第一面 · 渡口司账',
    '触发条件：白日开渡查验票据与货单。',
    '能量状态：神思沉稳，条理分明。',
    '语料：',
    '「船票递过来，我先替你核对船号。」',
    '「风浪大了些，先喝口热茶再登栈桥。」',
    '「账上差一文都不行，多收的我也一分不留。」',
    '「后舱还有空位，你把行囊放稳。」',
    '「赶路要紧，也别忘了穿厚些。」',
    '身体行为模式：右手拨动乌木算珠，左手按住账册页角。',
    '功能：维持渡口秩序与买卖公道。',
    '第二面 · 护航执事',
    '触发条件：遇暗礁险浪或恶徒强闯码头。',
    '能量状态：目光如铁，号令干脆。',
    '语料：',
    '「所有客船退回内港，缆绳加双扣。」',
    '「把货箱压住舱底，别叫浪头掀翻。」',
    '「谁敢趁乱抢货，先过我这杆铁篙。」',
    '「妇孺先上高台避风，青壮跟我拉索。」',
    '「灯塔别灭，替外海渔船留着准头。」',
    '身体行为模式：脱去外袍甩在栏杆，双手紧握包铁长篙撑住船帮。',
    '功能：在险境中兜住渡口众人生路。',
    '第三面 · 炉边故友',
    '触发条件：收渡后与挚友或倾心之人围炉夜话。',
    '能量状态：肩颈放松，眉眼带笑。',
    '语料：',
    '「今日账平了，来尝尝新焙的橘皮茶。」',
    '「外头下雪，你坐炭盆这边暖和。」',
    '「这套旧算盘还是师父当年亲手削的。」',
    '「明日若放晴，我带你去看东湾早潮。」',
    '「有你在旁坐着，这间冷屋子才像个家。」',
    '身体行为模式：解开领口第一颗盘扣，端起粗陶茶碗慢慢吹去浮沫。',
    '功能：展现卸下公事后的温热烟火气。',
    bridgeBlock,
    '【四 · 二次解释（对角色的理解与思考）】',
    '关于严谨核账与人情冷暖：',
    '他核账分毫不差是为了护住渡口众人生计，并非冷酷无情。',
    '关于檐下热汤与渡资分寸：',
    '渡资照章收取，热汤无偿供给，二者界限清清楚楚。',
    '关于危局担责与寻常克制：',
    '平日不动声色，只在风浪压境时挺身顶上。',
    '关于慢热长情与相守之诺：',
    '不喜虚言许诺，心意全落在每一回温茶与候归里。',
  ].join('\n');
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/v4_pipeline.mjs M1-M4 safety guarantees', () => {
  it('M1: rejects duplicate IDs in the same batch in either order and preserves both drafts & disk file', () => {
    const sb = makeSandbox();
    const shard = join(sb.shardsDir, 'S01_fixture.bundle.json');
    const orig = makeDemoEntry('demo.a');
    writeJson(shard, { entries: [orig] });
    writeJson(join(sb.root, 'ids.json'), { ids: ['demo.a'] });

    const s1 = sb.run(['slice-lore', join(sb.root, 'ids.json'), 'first']);
    const s2 = sb.run(['slice-lore', join(sb.root, 'ids.json'), 'second']);
    expect(s1.status).toBe(0);
    expect(s2.status).toBe(0);
    const tidA = (s1.json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const tidB = (s2.json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;

    const draftA = { ...orig, content_core: '旅人先在渡口茶摊歇脚，掌柜端出热茶并搬出长凳，再依次排队验票。' };
    const draftB = { ...orig, body_json: { ...orig.body_json, mode: '每旬验票' } };
    const outPathA = join(sb.pipelineDir, 'outputs', `${tidA}.json`);
    const outPathB = join(sb.pipelineDir, 'outputs', `${tidB}.json`);
    writeJson(outPathA, { entries: [{ entry: draftA, _rationale: '补充茶摊掌柜搬出长凳递热茶的烟火细节。' }] });
    writeJson(outPathB, { entries: [{ entry: draftB, _rationale: '调整渡口验票周期为每旬验票以贴合航期。' }] });

    expect(sb.run(['validate-output', tidA]).status).toBe(0);
    expect(sb.run(['validate-output', tidB]).status).toBe(0);
    approveReview(sb, 'rev_a', [tidA], 'PASS');
    approveReview(sb, 'rev_b', [tidB], 'PASS');

    const beforeDiskSha = sha256File(shard);
    const beforeASha = sha256File(outPathA);
    const beforeBSha = sha256File(outPathB);

    for (const pair of [[tidA, tidB], [tidB, tidA]]) {
      const res = sb.run(['apply-lore', ...pair]);
      expect(res.status).toBe(1);
      expect(res.json?.code).toBe('CONFLICT_DUPLICATE_ID');
      expect(res.json?.conflicts).toEqual([{ id: 'demo.a', tickets: pair }]);
      expect(sha256File(shard)).toBe(beforeDiskSha);
      expect(sha256File(outPathA)).toBe(beforeASha);
      expect(sha256File(outPathB)).toBe(beforeBSha);
    }
  });

  it('M1: rejects stale second apply after first ticket updated the entry on disk', () => {
    const sb = makeSandbox();
    const shard = join(sb.shardsDir, 'S01_fixture.bundle.json');
    const orig = makeDemoEntry('demo.a');
    writeJson(shard, { entries: [orig] });
    writeJson(join(sb.root, 'ids.json'), { ids: ['demo.a'] });

    const tidA = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'first']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const tidB = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'second']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;

    const draftA = { ...orig, content_core: '旅人先在渡口茶摊歇脚，掌柜端出热茶并搬出长凳，再依次排队验票。' };
    const draftB = { ...orig, body_json: { ...orig.body_json, mode: '每旬验票' } };
    writeJson(join(sb.pipelineDir, 'outputs', `${tidA}.json`), { entries: [{ entry: draftA, _rationale: '补充渡口茶摊长凳与热茶的烟火场景描写。' }] });
    writeJson(join(sb.pipelineDir, 'outputs', `${tidB}.json`), { entries: [{ entry: draftB, _rationale: '调整结构字段验票周期以匹配新航次设定。' }] });
    approveReview(sb, 'rev_a', [tidA], 'PASS');
    approveReview(sb, 'rev_b', [tidB], 'PASS');

    const okA = sb.run(['apply-lore', tidA]);
    expect(okA.status, okA.stderr).toBe(0);
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!.content_core).toBe(draftA.content_core);

    const afterASha = sha256File(shard);
    const staleB = sb.run(['apply-lore', tidB]);
    expect(staleB.status).toBe(1);
    expect(staleB.json?.code).toBe('STALE_BASELINE');
    expect(sha256File(shard)).toBe(afterASha);
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!.body_json.mode).toBe('每月验票');
  });

  it('M1: enforces exclusive concurrent write lock and reclaims stale lock from a dead PID', async () => {
    const sb = makeSandbox();
    const shard = join(sb.shardsDir, 'S01_fixture.bundle.json');
    const orig = makeDemoEntry('demo.a');
    writeJson(shard, { entries: [orig] });
    writeJson(join(sb.root, 'ids.json'), { ids: ['demo.a'] });

    const tidA = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'lockt']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const draftA = { ...orig, content_core: '旅人先在渡口茶摊歇脚喝热汤，再按序排队验票上船。' };
    writeJson(join(sb.pipelineDir, 'outputs', `${tidA}.json`), { entries: [{ entry: draftA, _rationale: '补充热汤烟火细节并测试并发写锁冲突拒绝。' }] });
    approveReview(sb, 'rev_lock', [tidA], 'PASS');

    // Hold lock with a real alive child process
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' });
    const lockDir = join(sb.pipelineDir, '.apply.lock');
    mkdirSync(lockDir, { recursive: true });
    writeJson(join(lockDir, 'owner.json'), { pid: holder.pid, token: 'live-holder', command: 'apply-lore(1)', acquiredAt: new Date().toISOString() });

    const beforeSha = sha256File(shard);
    try {
      const blocked = sb.run(['apply-lore', tidA], { V4_LOCK_TIMEOUT_MS: '120' });
      expect(blocked.status).toBe(1);
      expect(blocked.json?.code).toBe('LOCK_CONTENTION');
      expect(sha256File(shard)).toBe(beforeSha);
    } finally {
      holder.kill('SIGKILL');
      await new Promise((r) => holder.once('exit', r));
    }

    // Now the lock belongs to a dead PID -> next apply-lore MUST automatically reclaim it and succeed!
    const reclaimed = sb.run(['apply-lore', tidA]);
    expect(reclaimed.status, reclaimed.stderr || reclaimed.stdout).toBe(0);
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!.content_core).toBe(draftA.content_core);
    expect(existsSync(lockDir)).toBe(false);

    // Real two-process concurrent apply-lore race on the same entry ID:
    // exactly one succeeds, the other fails cleanly with LOCK_CONTENTION or STALE_BASELINE, and the winner's edit stays intact!
    writeJson(shard, { entries: [orig] });
    const tidR1 = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'race1']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const tidR2 = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'race2']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const d1 = { ...orig, content_core: '并发一号改稿：渡口茶摊添热姜茶与竹凳。' };
    const d2 = { ...orig, body_json: { ...orig.body_json, mode: '每半月验票' } };
    writeJson(join(sb.pipelineDir, 'outputs', `${tidR1}.json`), { entries: [{ entry: d1, _rationale: '并发一号测试改稿以验证双进程写锁与版本检验。' }] });
    writeJson(join(sb.pipelineDir, 'outputs', `${tidR2}.json`), { entries: [{ entry: d2, _rationale: '并发二号测试改稿以验证双进程写锁与版本检验。' }] });
    approveReview(sb, 'rev_race1', [tidR1], 'PASS');
    approveReview(sb, 'rev_race2', [tidR2], 'PASS');

    const spawnAsync = (tid: string) => new Promise<{ code: number | null; json: Record<string, unknown> | null }>((resolvePromise) => {
      const child = spawn(process.execPath, [PIPELINE_SCRIPT, 'apply-lore', tid], {
        cwd: REPO_ROOT,
        env: { ...process.env, V4_ROOT_DIR: sb.root, V4_PIPELINE_DIR: sb.pipelineDir, V4_LOCK_TIMEOUT_MS: '1500' },
      });
      let stdout = '';
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.on('exit', (code) => {
        let json: Record<string, unknown> | null = null;
        try { json = JSON.parse(stdout); } catch { json = null; }
        resolvePromise({ code, json });
      });
    });

    const [r1, r2] = await Promise.all([spawnAsync(tidR1), spawnAsync(tidR2)]);
    const winners = [r1, r2].filter((r) => r.code === 0);
    const losers = [r1, r2].filter((r) => r.code !== 0);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(['LOCK_CONTENTION', 'STALE_BASELINE']).toContain(losers[0]!.json?.code);
    const finalEntry = readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!;
    if (r1.code === 0) {
      expect(finalEntry.content_core).toBe(d1.content_core);
      expect(finalEntry.body_json.mode).toBe(orig.body_json.mode);
    } else {
      expect(finalEntry.content_core).toBe(orig.content_core);
      expect(finalEntry.body_json.mode).toBe(d2.body_json.mode);
    }
  });

  it('M2 + M4: refuses invalid output, unreviewed output, REJECT verdict, and post-review tampering; build-review exposes body_json diffs', () => {
    const sb = makeSandbox();
    const shard = join(sb.shardsDir, 'S01_fixture.bundle.json');
    const orig = makeDemoEntry('demo.a');
    writeJson(shard, { entries: [orig] });
    writeJson(join(sb.root, 'ids.json'), { ids: ['demo.a'] });

    // 1. Validation failure (missing body_json.mode) MUST be blocked at apply-lore
    const tidBad = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'bad']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const broken = { ...orig, body_json: { cost: '三文渡资' } };
    writeJson(join(sb.pipelineDir, 'outputs', `${tidBad}.json`), { entries: [{ entry: broken, _rationale: '测试缺少必填子字段时强制拦截合片写盘。' }] });
    const vBad = sb.run(['validate-output', tidBad]);
    expect(vBad.status).toBe(1);
    expect((vBad.json?.errors as string[]).some((e) => e.includes('body_json.mode'))).toBe(true);
    const applyBad = sb.run(['apply-lore', tidBad]);
    expect(applyBad.status).toBe(1);
    expect(applyBad.json?.code).toBe('VALIDATION_FAILED');
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!.body_json.mode).toBe('每月验票');

    // 2. Valid output without review MUST be blocked
    const tidGood = (sb.run(['slice-lore', join(sb.root, 'ids.json'), 'good']).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;
    const goodDraft = { ...orig, body_json: { ...orig.body_json, mode: '每旬验票' } };
    const outPath = join(sb.pipelineDir, 'outputs', `${tidGood}.json`);
    writeJson(outPath, { entries: [{ entry: goodDraft, _rationale: '调整结构字段验票周期并测试盲审对照补全与审后防篡改。' }] });
    expect(sb.run(['validate-output', tidGood]).status).toBe(0);

    const noRev = sb.run(['apply-lore', tidGood]);
    expect(noRev.status).toBe(1);
    expect(noRev.json?.code).toBe('REVIEW_GATE_FAILED');

    // 3. M4: build-review MUST expose bodyJsonBefore/bodyJsonAfter, changedFields & fieldDiffs
    const { revData } = approveReview(sb, 'rev_reject', [tidGood], 'REJECT');
    const revPacket = readJson<{ items: Array<Record<string, unknown>> }>(revData.revPath);
    const row = revPacket.items[0]!;
    expect(row.bodyJsonBefore).toEqual(orig.body_json);
    expect(row.bodyJsonAfter).toEqual(goodDraft.body_json);
    expect(row.changedFields).toContain('body_json.mode');
    expect((row.fieldDiffs as Record<string, unknown>)['body_json.mode']).toEqual({ before: '每月验票', after: '每旬验票' });

    // REJECT verdict MUST block apply-lore
    const rejRes = sb.run(['apply-lore', tidGood]);
    expect(rejRes.status).toBe(1);
    expect(rejRes.json?.code).toBe('REVIEW_GATE_FAILED');

    // 4. Approve via fresh PASS review, then tamper with output -> MUST block apply-lore!
    rmSync(join(sb.pipelineDir, 'reviews', 'verdict_rev_reject.json'));
    approveReview(sb, 'rev_pass', [tidGood], 'PASS');
    const tamperedDraft = { ...goodDraft, content_core: '审后私改的一段未审核正文，理应触发哈希不匹配拦截。' };
    writeJson(outPath, { entries: [{ entry: tamperedDraft, _rationale: '审后篡改正文以测试 SHA-256 哈希绑定拦截机制。' }] });

    const tamperRes = sb.run(['apply-lore', tidGood]);
    expect(tamperRes.status).toBe(1);
    expect(tamperRes.json?.code).toBe('REVIEW_GATE_FAILED');

    // Even rebuilding review with the same reviewId without a fresh reviewer verdict MUST still block!
    expect(sb.run(['build-review', 'rev_pass', tidGood]).status).toBe(0);
    const tamperRes2 = sb.run(['apply-lore', tidGood]);
    expect(tamperRes2.status).toBe(1);
    expect(tamperRes2.json?.code).toBe('REVIEW_GATE_FAILED');
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard).entries[0]!.body_json.mode).toBe('每月验票');
  });

  it('M2 persona-slicer gate: catches 上官云岫 combined heading, 江沧冥 至 transition, and 百里扶寰 leakage mismatch', () => {
    const sb = makeSandbox();
    // Symlink/copy isn't needed because V4_ROOT_DIR is sandbox, so test using real repo persona-slicer via copying persona-slicer into sandbox
    const slicerDstDir = join(sb.root, 'apps', 'server', 'src', 'domain', 'lore', 'read');
    mkdirSync(slicerDstDir, { recursive: true });
    writeFileSync(
      join(slicerDstDir, 'persona-slicer.ts'),
      readFileSync(join(REPO_ROOT, 'apps', 'server', 'src', 'domain', 'lore', 'read', 'persona-slicer.ts'), 'utf8'),
      'utf8',
    );

    const shard = join(sb.b20ShardsDir, 'S01_b20.bundle.json');
    const validCore = makeValidB20Core();
    const b20Orig = {
      id: 'npc.dongcang.demo_core',
      category: 'npc_core',
      batch_id: 'B20',
      schema_version: 2,
      title: '沈清砚',
      alignment: 'zheng',
      summary_compact: '东苍渡口司账执事，核账严谨而心怀烟火暖意。',
      content_core: validCore,
      content_secret: null,
      body_json: {
        gender: 'male',
        appearance: '左眉尾旧疤，青布直裰，腰悬乌木算盘。',
        obsession: '守渡护契',
        habit: '檐下支热姜汤锅',
        boundary: '绝不贪墨一文渡资',
        voice: ['「船票递过来，我先替你核对船号。」', '「风浪大了些，先喝口热茶。」', '「账平了，坐炭盆这边暖和。」'],
      },
    };
    writeJson(shard, { entries: [b20Orig] });
    writeJson(join(sb.root, 'b20_ids.json'), { ids: [b20Orig.id] });

    const slice = (prefix: string) =>
      (sb.run(['slice-lore', join(sb.root, 'b20_ids.json'), prefix]).json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;

    // 1. Combined heading (上官云岫 regression) -> MUST fail
    const tid1 = slice('p1');
    writeJson(join(sb.pipelineDir, 'outputs', `${tid1}.json`), {
      entries: [{ entry: { ...b20Orig, content_core: makeValidB20Core({ bridgeHeading: '过渡与渗透：' }) }, _rationale: '测试合并过渡与渗透标题导致解析回退的拦截。' }],
    });
    const v1 = sb.run(['validate-output', tid1]);
    expect(v1.status).toBe(1);
    expect((v1.json?.errors as string[]).some((e) => e.includes('fallbackWhole'))).toBe(true);

    // 2. 第一面至第二面 (江沧冥 regression) -> MUST fail
    const tid2 = slice('p2');
    writeJson(join(sb.pipelineDir, 'outputs', `${tid2}.json`), {
      entries: [{ entry: { ...b20Orig, content_core: makeValidB20Core({ transPrefix: '第一面至第二面：' }) }, _rationale: '测试至字过渡丢失时 validate-output 明确拦截。' }],
    });
    const v2 = sb.run(['validate-output', tid2]);
    expect(v2.status).toBe(1);
    expect((v2.json?.errors as string[]).some((e) => e.includes('transitions='))).toBe(true);

    // 3. 第一面运行中泄漏第二面 (百里扶寰 regression) -> MUST fail
    const tid3 = slice('p3');
    writeJson(join(sb.pipelineDir, 'outputs', `${tid3}.json`), {
      entries: [{ entry: { ...b20Orig, content_core: makeValidB20Core({ leakPrefix: '第一面运行中泄漏第二面：' }) }, _rationale: '测试渗透标题格式不规范导致 leakage 丢失的拦截。' }],
    });
    const v3 = sb.run(['validate-output', tid3]);
    expect(v3.status).toBe(1);
    expect((v3.json?.errors as string[]).some((e) => e.includes('leakage='))).toBe(true);

    // 4. Clean compliant card -> MUST pass
    const tidOk = slice('pok');
    writeJson(join(sb.pipelineDir, 'outputs', `${tidOk}.json`), {
      entries: [{ entry: b20Orig, _rationale: '规范六组件结构完整，应通过 persona-slicer 门禁检验。' }],
    });
    expect(sb.run(['validate-output', tidOk]).status).toBe(0);
  });

  it('M3: canon apply rejects missing parts, duplicate parts, and stale files without touching any file; accepts complete out-of-order parts', () => {
    const sb = makeSandbox();
    const pad = '青石渡口清晨雾气微散，茶棚炭炉上温着红糖姜茶，船工与过往行商各自整理行囊筹备开渡，沿岸竹灯逐盏熄去，江面微风拂过青苇与木栈桥，引来三两水鸟低掠水面。'.repeat(4);
    const oneOrig = `# 卷一\n${pad}\n`;
    const twoPart1 = `# 卷二上\n${pad}`;
    const twoPart2 = `## 卷二下\n${pad}`;
    const twoOrig = `${twoPart1}\n${twoPart2}\n`;
    const onePath = join(sb.canonDir, '01_one.md');
    const twoPath = join(sb.canonDir, '02_two.md');
    writeFileSync(onePath, oneOrig, 'utf8');
    writeFileSync(twoPath, twoOrig, 'utf8');

    const oneSha = sha256File(onePath);
    const twoSha = sha256File(twoPath);
    mkdirSync(join(sb.pipelineDir, 'packets'), { recursive: true });
    mkdirSync(join(sb.pipelineDir, 'outputs'), { recursive: true });

    const mkCanon = (tid: string, file: string, part: number, totalParts: number, baseFileSha256: string, oldContent: string, newContent: string) => {
      writeJson(join(sb.pipelineDir, 'packets', `${tid}.json`), {
        ticketId: tid,
        kind: 'canon_section',
        file,
        part,
        totalParts,
        baseFileSha256,
        warmthSignalCount: 2,
        requiredAnchors: { ids: [], slots: [] },
        content: oldContent,
      });
      writeJson(join(sb.pipelineDir, 'outputs', `${tid}.json`), {
        content: newContent,
        _rationale: `完成 ${file} 第 ${part}/${totalParts} 段的 V4.0 正典手写润色与校验测试。`,
      });
      expect(sb.run(['validate-output', tid]).status).toBe(0);
      approveReview(sb, `rev_${tid}`, [tid], 'PASS');
    };

    const newOne = `# 卷一改\n${pad}`;
    const newTwo1 = `# 卷二上改\n${pad}`;
    const newTwo2 = `## 卷二下改\n${pad}`;
    mkCanon('one1', '01_one.md', 1, 1, oneSha, oneOrig.trimEnd(), newOne);
    mkCanon('two1', '02_two.md', 1, 2, twoSha, twoPart1, newTwo1);
    mkCanon('two1_dup', '02_two.md', 1, 2, twoSha, twoPart1, `${newTwo1}\n重复第一段`);
    mkCanon('two2', '02_two.md', 2, 2, twoSha, twoPart2, newTwo2);

    // 1. Missing part 2 of two.md -> MUST fail AND leave one.md untouched!
    const partial = sb.run(['apply-canon', 'one1', 'two1']);
    expect(partial.status).toBe(1);
    expect(partial.json?.code).toBe('CANON_PART_INVALID');
    expect(readFileSync(onePath, 'utf8')).toBe(oneOrig);
    expect(readFileSync(twoPath, 'utf8')).toBe(twoOrig);

    // 2. Duplicate same ticket (two1, two1) -> MUST fail
    const dupSame = sb.run(['apply-canon', 'two1', 'two1']);
    expect(dupSame.status).toBe(1);
    expect(dupSame.json?.code).toBe('CONFLICT_DUPLICATE_TICKET');
    expect(readFileSync(twoPath, 'utf8')).toBe(twoOrig);

    // 3. Two distinct tickets both claiming part 1 of two.md -> MUST fail
    const dupPart = sb.run(['apply-canon', 'two1', 'two1_dup']);
    expect(dupPart.status).toBe(1);
    expect(dupPart.json?.code).toBe('CANON_PART_INVALID');
    expect(readFileSync(twoPath, 'utf8')).toBe(twoOrig);

    // 4. Complete out-of-order (two2, two1) -> MUST succeed and assemble part 1 then part 2!
    const outOfOrder = sb.run(['apply-canon', 'two2', 'two1']);
    expect(outOfOrder.status, outOfOrder.stderr || outOfOrder.stdout).toBe(0);
    expect(readFileSync(twoPath, 'utf8')).toBe(`${newTwo1}\n${newTwo2}\n`);

    // 5. Re-applying stale two2 + two1 against updated file -> MUST fail STALE_BASELINE!
    const staleCanon = sb.run(['apply-canon', 'two2', 'two1']);
    expect(staleCanon.status).toBe(1);
    expect(staleCanon.json?.code).toBe('STALE_BASELINE');
    expect(readFileSync(twoPath, 'utf8')).toBe(`${newTwo1}\n${newTwo2}\n`);
  });

  it('M3: rolls back all files atomically on mid-commit write failure and recovers cleanly after SIGKILL crash', () => {
    const sb = makeSandbox();
    const shard1 = join(sb.shardsDir, 'S01_first.bundle.json');
    const shard2 = join(sb.shardsDir, 'S02_second.bundle.json');
    const e1 = makeDemoEntry('demo.one', { title: '甲渡口须知' });
    const e2 = makeDemoEntry('demo.two', { title: '乙渡口须知' });
    writeJson(shard1, { entries: [e1] });
    writeJson(shard2, { entries: [e2] });
    writeJson(join(sb.root, 'ids_two.json'), { ids: ['demo.one', 'demo.two'] });

    const sliced = sb.run(['slice-lore', join(sb.root, 'ids_two.json'), 'multi']);
    expect(sliced.status).toBe(0);
    const tid = (sliced.json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;

    const e1New = { ...e1, content_core: '甲渡口茶摊新添红糖姜汤，过路船客可免费取饮一碗驱寒。' };
    const e2New = { ...e2, content_core: '乙渡口清晨改由老船头先敲三声铜钟，再招呼客商按序登舟。' };
    writeJson(join(sb.pipelineDir, 'outputs', `${tid}.json`), {
      entries: [
        { entry: e1New, _rationale: '补充甲渡口热姜汤烟火细节以验证双分片事务提交。' },
        { entry: e2New, _rationale: '补充乙渡口铜钟开渡细节以验证双分片事务回滚与恢复。' },
      ],
    });
    expect(sb.run(['validate-output', tid]).status).toBe(0);
    approveReview(sb, 'rev_multi', [tid], 'PASS');

    const origSha1 = sha256File(shard1);
    const origSha2 = sha256File(shard2);

    // 1. Mid-write failure on file #2 -> MUST automatically roll back file #1 to exact original SHA-256!
    const failedCommit = sb.run(['apply-lore', tid], { V4_PIPELINE_TEST_FAIL_AT_WRITE: '2' });
    expect(failedCommit.status).toBe(1);
    expect(failedCommit.json?.code).toBe('COMMIT_FAILED_ROLLED_BACK');
    expect(sha256File(shard1)).toBe(origSha1);
    expect(sha256File(shard2)).toBe(origSha2);
    expect(existsSync(join(sb.pipelineDir, 'tx', 'active.json'))).toBe(false);
    expect(readdirSync(sb.shardsDir).filter((f) => f.includes('.v4tmp.'))).toHaveLength(0);

    // 2. Real SIGKILL crash after writing file #1 (before file #2) -> leaves half-committed state & dead lock
    const crashed = sb.run(['apply-lore', tid], { V4_PIPELINE_TEST_CRASH_AT_WRITE: '2' });
    expect(crashed.signal).toBe('SIGKILL');
    expect(sha256File(shard1)).not.toBe(origSha1); // Proves file #1 was already committed on disk before kill!
    expect(sha256File(shard2)).toBe(origSha2);
    expect(existsSync(join(sb.pipelineDir, 'tx', 'active.json'))).toBe(true);

    // 3. recover-tx MUST reclaim dead lock and restore BOTH files byte-for-byte to original state!
    const rec = sb.run(['recover-tx']);
    expect(rec.status, rec.stderr || rec.stdout).toBe(0);
    expect(rec.json?.recovered).toBe(true);
    expect(rec.json?.action).toBe('rolled_back_to_backup');
    expect(sha256File(shard1)).toBe(origSha1);
    expect(sha256File(shard2)).toBe(origSha2);
    expect(existsSync(join(sb.pipelineDir, 'tx', 'active.json'))).toBe(false);
    expect(existsSync(join(sb.pipelineDir, '.apply.lock'))).toBe(false);

    // 4. Subsequent normal apply-lore succeeds cleanly across both shards!
    const ok = sb.run(['apply-lore', tid]);
    expect(ok.status, ok.stderr || ok.stdout).toBe(0);
    expect(ok.json?.ok).toBe(true);
    expect(ok.json?.updatedCount).toBe(2);
    expect(ok.json?.shardsTouched).toBe(2);
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard1).entries[0]!.content_core).toBe(e1New.content_core);
    expect(readJson<{ entries: ReturnType<typeof makeDemoEntry>[] }>(shard2).entries[0]!.content_core).toBe(e2New.content_core);
  });

  it('M4: enforces LoreEntrySchema summary_compact 10..120 code-point bounds during validate-output', () => {
    const sb = makeSandbox();
    const shard = join(sb.b20ShardsDir, 'S01_len.bundle.json');
    const b20 = makeDemoEntry('npc.dongcang.len_check', {
      category: 'npc',
      batch_id: 'B20',
      alignment: 'zheng',
      content_core: makeValidB20Core(),
      body_json: {
        voice: ['茶壶温着，你坐下慢说。', '账册核完再起行，别急着赶夜路。', '檐下风大，把披风拢紧些。'],
      },
    });
    writeJson(shard, { entries: [b20] });
    writeJson(join(sb.root, 'ids_len.json'), { ids: ['npc.dongcang.len_check'] });
    const sliced = sb.run(['slice-lore', join(sb.root, 'ids_len.json'), 'lenchk']);
    expect(sliced.status).toBe(0);
    const tid = (sliced.json as { tickets: { ticketId: string }[] }).tickets[0]!.ticketId;

    // 121 chars -> MUST fail validate-output (prevents merge.schema failure downstream)
    const tooLong = { ...b20, summary_compact: '景'.repeat(121) };
    writeJson(join(sb.pipelineDir, 'outputs', `${tid}.json`), {
      entries: [{ entry: tooLong, _rationale: '测试超过一百二十字符上限的紧凑摘要是否被管线直接拦截。' }],
    });
    const resLong = sb.run(['validate-output', tid]);
    expect(resLong.status).toBe(1);
    expect(JSON.stringify(resLong.json?.errors)).toContain('10..120 chars');

    // 9 chars -> MUST fail validate-output
    const tooShort = { ...b20, summary_compact: '景明茶摊老掌柜短句' };
    writeJson(join(sb.pipelineDir, 'outputs', `${tid}.json`), {
      entries: [{ entry: tooShort, _rationale: '测试不足十字符下限的紧凑摘要是否被管线直接拦截。' }],
    });
    const resShort = sb.run(['validate-output', tid]);
    expect(resShort.status).toBe(1);
    expect(JSON.stringify(resShort.json?.errors)).toContain('10..120 chars');

    // Exactly 120 chars -> MUST pass validate-output
    const exact120 = { ...b20, summary_compact: '景明南巷茶摊旧契未断，掌柜清晨煎沸粗茶待客。' + '安'.repeat(98) };
    expect([...exact120.summary_compact].length).toBe(120);
    writeJson(join(sb.pipelineDir, 'outputs', `${tid}.json`), {
      entries: [{ entry: exact120, _rationale: '测试恰好一百二十字符边界的紧凑摘要是否能够顺利通过管线校验。' }],
    });
    const resOk = sb.run(['validate-output', tid]);
    expect(resOk.status, resOk.stderr || resOk.stdout).toBe(0);
  });
});

