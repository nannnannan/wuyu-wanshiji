import { join, resolve } from 'node:path';
import type { ChannelWrite } from '@wuyu/shared';
import { readRouterSettings } from '../infra/config.ts';
import { WORKSPACE_ROOT } from '../infra/paths/index.ts';
import { CapsStore, createCassetteFetch, createModelRouter, RouterError } from '../infra/router/index.ts';
import { print, runCommand, UsageError } from './index.ts';

const usage = 'pnpm router:probe [--cassette <dir> | --channel <id> [--model <model>] [--cache]]';
const demoChannels: ChannelWrite[] = [
  { id: 'openai', kind: 'openai_compat', baseUrl: 'https://openai.fixture.invalid/v1', models: ['gpt-4o-mini'] },
  { id: 'gemini', kind: 'gemini', baseUrl: 'https://gemini.fixture.invalid/v1beta', models: ['gemini-2.5-flash'] },
  { id: 'anthropic', kind: 'anthropic', baseUrl: 'https://anthropic.fixture.invalid/v1', models: ['claude-sonnet-4-6'] },
];

runCommand(async (args) => {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(usage + '\n无参数时回放内置夹具。--cache 仅在线使用，会额外发送两次同前缀的小请求。\n'
      + '只在显式设置 WUYU_CASSETTE_MODE=record 和 WUYU_CASSETTE_DIR 时录制。\n');
    return;
  }
  let channel: string | undefined;
  let model: string | undefined;
  let cassette: string | undefined;
  let cache = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--cache' && !cache) { cache = true; continue; }
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new UsageError(usage);
    if (flag === '--channel' && channel === undefined) channel = value;
    else if (flag === '--model' && model === undefined) model = value;
    else if (flag === '--cassette' && cassette === undefined) cassette = value;
    else throw new UsageError(usage);
  }
  if ((!channel || cassette) && (model || cache)) throw new UsageError(usage);
  if (cassette || !channel) {
    const dir = cassette ? resolve(cassette) : join(WORKSPACE_ROOT, 'tests', 'fixtures', 'router', 'probe');
    const targets = channel ? demoChannels.filter(({ id }) => id === channel) : demoChannels;
    if (!targets.length) throw new UsageError(usage);
    const router = createModelRouter({ channels: targets, caps: new CapsStore({ overrideFile: false }),
      fetch: createCassetteFetch({ dir, mode: 'replay' }) });
    const results = [];
    for (const { id } of targets) results.push({ channel: id, ...await router.probeChannel(id) });
    print({ ok: true, mode: 'replay', results });
    return;
  }
  const fetch = createCassetteFetch();
  const router = createModelRouter({ ...readRouterSettings(), fetch });
  const report = await router.probeChannel(channel, { ...(model ? { model } : {}), cache });
  await fetch.flush();
  print({ ok: true, ...report });
}, (error) => error instanceof RouterError
  ? '通道探活未通过（' + error.kind + '）。请核对本地设置或回放夹具。'
  : '通道探活未通过。请核对本地设置或回放夹具。');
