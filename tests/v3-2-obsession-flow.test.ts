import { describe, expect, it } from 'vitest';
import { AGENT_ROLES, DELTA_POLICY } from '../packages/shared/src/index.ts';
import { ROLE_PROMPTS } from '../apps/server/src/context/profiles/index.ts';
import { c5, prompt } from './c5-fixture.ts';
import { npcId, s5, say, successful } from './s5-fixture.ts';
import { decoded } from './s6-fixture.ts';

const patchJson = (path: string, body: unknown) => new Request('http://127.0.0.1' + path, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('V3.2 · dynamic obsession flow', () => {
  it('caps obsessionHistory at 10, skips duplicate-text shifts, clears stale polarity, and never exposes why', async () => {
    const ops = [
      ...Array.from({ length: 12 }, (_, i) => ({
        op: 'obsession.shift' as const,
        target: 'player',
        to: '执念' + (i + 1),
        polarity: (i % 2 === 0 ? 'positive' : 'negative') as 'positive' | 'negative',
        why: '秘密理由_' + (i + 1),
      })),
      { op: 'obsession.shift' as const, target: 'player', to: '执念12', polarity: 'neutral' as const, why: '同文换极性密注' },
      { op: 'obsession.shift' as const, target: 'player', to: '归隐山林', why: '放下旧执密注' },
    ];
    const f = s5({ judgement: successful(ops) });
    try {
      const id = f.save();
      await say(f.engine, id, '闭关问心后，我已修至筑基初期。');
      const state = f.engine.state(id);
      expect(state.player.obsession).toBe('归隐山林');
      expect(state.player.obsessionPolarity).toBeUndefined();
      expect(state.player.obsessionHistory).toHaveLength(10);
      expect(state.player.obsessionHistory?.[0]).toEqual({ from: '执念3', to: '执念4', polarity: 'negative' });
      expect(state.player.obsessionHistory?.[9]).toEqual({ from: '执念12', to: '归隐山林' });
      const raw = JSON.stringify(state);
      expect(raw).not.toContain('秘密理由_');
      expect(raw).not.toContain('同文换极性密注');
      expect(raw).not.toContain('放下旧执密注');
      expect(raw).not.toContain('"why"');
    } finally {
      f.cleanup();
    }
  });

  it('keeps default narrator obsession formatting unchanged, then injects player polarity, last 3 prior entries, and shifted NPC obsession', async () => {
    const f = c5();
    try {
      const e = f.engine, id = f.saveId;
      const initial = e.state(id).player.obsession;
      await say(e, id, '先打听一下渡口近况。');
      const firstPrompt = prompt(f.calls.findLast((c) => c.role === 'narrator')!);
      expect(firstPrompt).toContain('／执念「' + initial + '」。');
      expect(firstPrompt).not.toContain('当下执念「');

      await e.updateObsession(id, { obsession: '一念问剑', polarity: 'neutral' });
      await e.updateObsession(id, { obsession: '二念求丹', polarity: 'positive' });
      await e.updateObsession(id, { obsession: '三念寻仇', polarity: 'negative' });
      await e.updateObsession(id, { obsession: '四念护门', polarity: 'positive' });

      const app = f.http();
      const reopened = await decoded(await app.request('http://127.0.0.1/api/saves/' + id + '/state'), 'GET /api/saves/:id/state');
      expect(reopened.player.obsession).toBe('四念护门');
      expect(reopened.player.obsessionPolarity).toBe('positive');

      await say(e, id, '回望山门，我又开口了。');
      const secondPrompt = prompt(f.calls.findLast((c) => c.role === 'narrator')!);
      expect(secondPrompt).toContain('／当下执念「四念护门」（正向；曾执：一念问剑→二念求丹→三念寻仇）。');
    } finally {
      f.close();
    }
  });

  it('injects shifted NPC obsession into the narrator prompt without leaking why', async () => {
    const f = s5({
      judgement: successful([
        { op: 'obsession.shift', target: npcId, to: '夺回旧印', polarity: 'negative', why: '后台不可见NPC理由' },
      ]),
    });
    try {
      const id = f.save();
      await say(f.engine, id, '闭关问心后，我已修至筑基初期。');
      await say(f.engine, id, '我再问兰舟打算去哪里。');
      const narratorPrompt = f.sent.filter((c) => c.role === 'narrator').at(-1)?.messages.map((m) => m.text).join('\n') ?? '';
      expect(narratorPrompt).toContain('现执念「夺回旧印」（负向）');
      expect(narratorPrompt).not.toContain('后台不可见NPC理由');
    } finally {
      f.cleanup();
    }
  });

  it('allows manual PATCH /api/saves/:id/obsession through ledger-writer, rejects blanks, and skips no-ops', async () => {
    expect(DELTA_POLICY['obsession.shift']).toContain('system');
    const f = c5();
    try {
      const id = f.saveId, app = f.http();
      const endpoint = '/api/saves/' + id + '/obsession';
      const initial = f.engine.state(id).player.obsession;

      expect((await app.request(patchJson(endpoint, { obsession: '   ' }))).status).toBe(400);
      expect((await app.request(patchJson(endpoint, { obsession: '' }))).status).toBe(400);

      const okRes = await decoded(
        await app.request(patchJson(endpoint, { obsession: '  护住师门  ', polarity: 'positive' })),
        'PATCH /api/saves/:id/obsession',
      );
      expect(okRes).toEqual({ ok: true });

      const after = await decoded(await app.request('http://127.0.0.1/api/saves/' + id + '/state'), 'GET /api/saves/:id/state');
      expect(after.player.obsession).toBe('护住师门');
      expect(after.player.obsessionPolarity).toBe('positive');
      expect(after.player.obsessionHistory).toEqual([{ from: initial, to: '护住师门', polarity: 'positive' }]);
      expect(JSON.stringify(after)).not.toContain('玩家亲笔改写当下执念');

      const deltaCount = () => Number(f.raw((db) => db.get("SELECT COUNT(*) AS n FROM state_deltas WHERE op = 'obsession.shift'"))?.n ?? 0);
      expect(deltaCount()).toBe(1);
      const noopRes = await decoded(
        await app.request(patchJson(endpoint, { obsession: '护住师门', polarity: 'positive' })),
        'PATCH /api/saves/:id/obsession',
      );
      expect(noopRes).toEqual({ ok: true });
      expect(deltaCount()).toBe(1);

      const sameTextNewTone = await decoded(
        await app.request(patchJson(endpoint, { obsession: '护住师门', polarity: 'neutral' })),
        'PATCH /api/saves/:id/obsession',
      );
      expect(sameTextNewTone).toEqual({ ok: true });
      const afterTone = f.engine.state(id);
      expect(afterTone.player.obsessionPolarity).toBe('neutral');
      expect(afterTone.player.obsessionHistory).toHaveLength(1);
      expect(deltaCount()).toBe(2);

      f.restart();
      const persisted = f.engine.state(id);
      expect(persisted.player.obsession).toBe('护住师门');
      expect(persisted.player.obsessionPolarity).toBe('neutral');
      expect(persisted.player.obsessionHistory).toEqual([{ from: initial, to: '护住师门', polarity: 'positive' }]);
    } finally {
      f.close();
    }
  });

  it('keeps all 22 role prompts non-empty, free of em-dashes, and updates the six key prompts for dynamic obsession', () => {
    expect(AGENT_ROLES).toHaveLength(22);
    for (const role of AGENT_ROLES) {
      const text = ROLE_PROMPTS[role];
      expect(text.trim().length, role).toBeGreaterThan(0);
      expect(text, role).not.toContain('\u2014\u2014');
    }
    for (const role of ['narrator', 'npc_intent', 'tiandao_judge', 'extractor', 'lore_scribe', 'actor.npc'] as const) {
      expect(ROLE_PROMPTS[role], role).toMatch(/执念.*(动摇|转向|流转)/u);
    }
  });
});
