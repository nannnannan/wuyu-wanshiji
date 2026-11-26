// Rebuild with node tests/fixtures/router/build.ts. The upstream is always a local synthetic mock.
import { createCassetteFetch, createModelRouter, CapsStore } from '../../../apps/server/src/infra/router/index.ts';
import { openaiJson, probeFixtureDir, probeSse, sseResponse, targets } from '../../router-fixtures.ts';

process.env.WUYU_CASSETTE_MODE = 'record';
const result = { ok: true };
const tool = 'probe_result';
const fetch = createCassetteFetch({
  dir: probeFixtureDir,
  async fetch(url, init) {
    const target = Object.values(targets).find(({ baseUrl }) => url.startsWith(baseUrl + '/'));
    if (!target || typeof init.body !== 'string') throw new Error('Unexpected offline fixture request');
    const body = JSON.parse(init.body);
    if (body.stream === true || url.endsWith(':streamGenerateContent?alt=sse')) return sseResponse(probeSse[target.kind], [53, 1, 71, 2, 19, 5]);
    if (target.kind === 'openai_compat') {
      return body.tools
        ? Response.json({ choices: [{ message: { tool_calls: [{ function: { name: tool, arguments: JSON.stringify(result) } }] }, finish_reason: 'tool_calls' }] })
        : openaiJson(JSON.stringify(result));
    }
    if (target.kind === 'gemini') {
      const parts = body.tools ? [{ functionCall: { name: tool, args: result } }] : [{ text: JSON.stringify(result) }];
      return Response.json({ candidates: [{ content: { parts }, finishReason: 'STOP' }] });
    }
    return Response.json({ content: [{ type: 'tool_use', name: tool, input: result }], stop_reason: 'tool_use' });
  },
});
const router = createModelRouter({ fetch, caps: new CapsStore({ overrideFile: false }) });
for (const target of Object.values(targets)) await router.probeChannel(target);
await fetch.flush();
