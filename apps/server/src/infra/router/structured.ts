import { z } from 'zod';
import type { CanonicalMessage, ProviderKind, StructuredModePreference } from '@wuyu/shared';
import { RouterError } from './types.ts';
import type { FinalResult, ModelCall, ModelCaps, ModelOutput, StructuredMode, WireStructure } from './types.ts';

type JsonOutput<T> = Extract<ModelOutput<T>, { type: 'json' }>;

export function structureModes(kind: ProviderKind, caps: ModelCaps, preference: StructuredModePreference = 'auto'): StructuredMode[] {
  const modes: StructuredMode[] = [];
  if (kind !== 'anthropic' && caps.jsonMode === 'schema' && !caps.disabled?.includes('response_format')) modes.push('schema');
  if ((caps.tools ?? caps.jsonMode === 'tools') && !caps.disabled?.includes('tools')) modes.push('tools');
  if (preference === 'prompt') return ['prompt'];
  if (preference !== 'auto' && modes.includes(preference)) return [preference,...modes.filter(m => m !== preference),'prompt'];
  return [...modes, 'prompt'];
}

export function makeStructure(output: JsonOutput<unknown>, mode: StructuredMode, feedback?: string): WireStructure {
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u.test(output.name)) throw new RouterError('param');
  const schema: Record<string, unknown> = z.toJSONSchema(output.schema, {
    target: 'draft-07', io: 'input', unrepresentable: 'any',
  });
  delete schema.$schema;
  return { mode, name: output.name, schema, ...(feedback ? { feedback } : {}) };
}

export function wireStructure(call: ModelCall, kind: ProviderKind, caps: ModelCaps, provided?: WireStructure): WireStructure | undefined {
  if (call.output.type === 'text') return undefined;
  return provided ?? makeStructure(call.output, structureModes(kind, caps, call.structuredModePreference)[0] ?? 'prompt');
}

export function withStructurePrompt(messages: ModelCall['messages'], wire?: WireStructure): readonly CanonicalMessage[] {
  if (wire?.mode !== 'prompt') return messages;
  const text = '只返回一个可解析的 JSON 值，不要 Markdown、解释或前后缀。结构约束如下：\n'
    + JSON.stringify(wire.schema)
    + (wire.feedback ? '\n上一次输出未通过校验，请纠正：\n' + wire.feedback : '');
  const last = messages.at(-1);
  if (wire.name === 'lore_picks' && last?.kind === 'turn' && last.role === 'user') {
    // Keep the provider fallback schema out of the cached prefix and leave the player's input last.
    return [...messages.slice(0, -1), { kind: 'turn', role: 'user', text }, last];
  }
  return [...messages, { kind: 'injection', depth: 0, label: 'tail', text }];
}

export class StructureFailure extends RouterError {
  readonly feedback: string;
  constructor(feedback: string) {
    super('parse');
    this.feedback = feedback;
  }
}

function balancedJson(source: string): string {
  let start = -1;
  let quoted = false;
  let escaped = false;
  const close: string[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (start < 0) {
      if (char !== '{' && char !== '[') continue;
      let next = i + 1;
      while (next < source.length && /\s/u.test(source[next]!)) next++;
      // Prose such as [说明] is not an array, nor is a brace followed by an unquoted key valid JSON.
      if (!(char === '{' ? /["}]/u : /["\]{[0-9tfn-]/u).test(source[next] ?? '')) continue;
      start = i;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') close.push(char === '{' ? '}' : ']');
    else if (char === '}' || char === ']') {
      if (close.pop() !== char) return source;
      if (!close.length) return source.slice(start, i + 1);
    }
  }
  return source;
}

/** Fix syntax only. Never fabricate missing fields or change valid string contents. */
export function repairJson(text: string): string {
  const stripped = text.replace(/^\uFEFF/u, '')
    .replace(/<(think|analysis)\b[^>]*>[\s\S]*?<\/\1\s*>|"(?:\\[\s\S]|[^"\\])*"/giu,
      (match, tag: string | undefined) => tag ? '' : match).trim();
  const fence = /^[{\[]/u.test(stripped) ? undefined : /\x60{3}(?:json\b)?[ \t]*(?:\r?\n)?([\s\S]*?)\x60{3}/iu.exec(stripped);
  const source = balancedJson((fence?.[1] ?? stripped).trim());
  let result = '';
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char.charCodeAt(0) < 0x20) {
        result += JSON.stringify(char).slice(escaped ? 2 : 1, -1);
        escaped = false;
        continue;
      }
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      let next = i + 1;
      while (next < source.length && /[ \t\r\n]/u.test(source[next]!)) next++;
      if (source[next] === '}' || source[next] === ']') continue;
    }
    result += char;
  }
  return result;
}

function readJson(text: string): unknown {
  try { return JSON.parse(text) as unknown; }
  catch {
    try { return JSON.parse(repairJson(text)) as unknown; }
    catch { /* Preserve a short, safe error for the next attempt. */ }
    throw new StructureFailure('JSON 语法无效，或输出不完整。');
  }
}

export async function validateStructured<T>(result: FinalResult, output: JsonOutput<T>, mode: StructuredMode): Promise<T> {
  if (result.stopReason !== 'end') throw new StructureFailure('输出未正常结束。');
  let input: unknown;
  if (mode === 'tools') {
    const tool = result.toolCalls?.[0];
    if (!tool || result.toolCalls?.length !== 1 || tool.name !== output.name) {
      throw new StructureFailure('缺少唯一且名称正确的工具调用。');
    }
    input = typeof tool.input === 'string' ? readJson(tool.input) : tool.input;
  } else {
    if (result.toolCalls?.length) throw new StructureFailure('此模式不应返回工具调用。');
    input = readJson(result.text);
  }
  let valid: Awaited<ReturnType<typeof output.schema.safeParseAsync>>;
  try { valid = await output.schema.safeParseAsync(input); }
  catch { throw new StructureFailure('Zod 校验未能完成。'); }
  if (!valid.success) {
    const issues = valid.error.issues.slice(0, 6).map((issue) => {
      const path = issue.path.map((part) => typeof part === 'number' ? String(part)
        : typeof part === 'string' && /^[\p{L}\p{N}_-]{1,40}$/u.test(part) ? part : '?').join('.');
      const expected = issue.code === 'invalid_type' ? '（需要 ' + issue.expected + '）' : '';
      return (path || '根节点') + ' ' + issue.code + expected;
    });
    throw new StructureFailure('Zod 校验失败：' + issues.join('，'));
  }
  return valid.data;
}
