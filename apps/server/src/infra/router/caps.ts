import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ModelCapsSchema, ProviderKindSchema } from '@wuyu/shared';
import type { ProviderKind } from '@wuyu/shared';
import { z } from 'zod';
import { resolveDataDirectory, WORKSPACE_ROOT } from '../paths/index.ts';
import { rejectedParameters, RouterError } from './types.ts';
import type { ModelCaps, ModelTarget, RejectedParameter } from './types.ts';

const ruleSchema = ModelCapsSchema.extend({
  provider: ProviderKindSchema,
  modelPattern: z.string(),
  tools: z.boolean().optional(),
});
const tableSchema = z.object({ schemaVersion: z.literal(1), rules: z.array(ruleSchema) });
const entrySchema = z.strictObject({
  channel: z.string(),
  kind: ProviderKindSchema,
  model: z.string(),
  disabled: z.array(z.enum(rejectedParameters)),
  jsonMode: ModelCapsSchema.shape.jsonMode,
  tools: z.boolean().optional(),
});
const overrideSchema = z.strictObject({ schemaVersion: z.literal(1), entries: z.array(entrySchema) });
type Entry = z.infer<typeof entrySchema>;

export const defaultCapsFile = join(WORKSPACE_ROOT, 'content', 'model-caps.json');

function emptyCaps(kind: ProviderKind): ModelCaps {
  // Responses has its own wire format even when a gateway also offers Chat Completions.
  if (kind === 'openai_responses') return {
    temperature: true, topP: true, topK: false, exclusiveTempTopP: false,
    maxOutputField: 'max_output_tokens', thinkingStyle: 'reasoning_effort', minCacheTokens: 1024,
    jsonMode: 'schema', tools: true, midSystem: true,
  };
  return {
    temperature: false, topP: false, topK: false, exclusiveTempTopP: kind === 'anthropic',
    maxOutputField: kind === 'openai_compat' ? 'max_completion_tokens' : kind === 'gemini' ? 'maxOutputTokens' : 'max_tokens',
    thinkingStyle: 'none', minCacheTokens: 1024, jsonMode: 'none', midSystem: false,
  };
}

const targetKey = ({ channel, kind, model }: ModelTarget) => JSON.stringify([channel, kind, model]);
const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')) as unknown;

export interface CapsOptions { rulesFile?: string; overrideFile?: string | false }

export class CapsStore {
  readonly #rules: { match: RegExp; kind: ProviderKind; caps: Partial<ModelCaps> }[];
  readonly #file: string | undefined;
  readonly #entries = new Map<string, Entry>();

  constructor({ rulesFile = defaultCapsFile, overrideFile = join(resolveDataDirectory(), 'cache', 'model-caps-overrides.json') }: CapsOptions = {}) {
    try {
      this.#rules = tableSchema.parse(readJson(rulesFile)).rules.map(({ provider, modelPattern, tools, ...raw }) => ({
        match: new RegExp(modelPattern, 'iu'), kind: provider,
        caps: { ...ModelCapsSchema.parse(raw), ...(tools === undefined ? {} : { tools }) } as Partial<ModelCaps>,
      }));
    } catch { throw new RouterError('param'); }
    this.#file = overrideFile || undefined;
    if (this.#file) this.#readOverrides();
  }

  resolve(target: ModelTarget): ModelCaps {
    const model = target.model.replace(/^models\//iu, '');
    const caps = emptyCaps(target.kind);
    for (const rule of this.#rules) {
      if (rule.kind === target.kind && rule.match.test(model)) Object.assign(caps, rule.caps);
    }
    const entry = this.#entries.get(targetKey(target));
    if (!entry) return caps;
    const disabled = new Set(entry.disabled);
    if (entry.jsonMode !== undefined) caps.jsonMode = entry.jsonMode;
    if (entry.tools !== undefined) caps.tools = entry.tools;
    if (disabled.has('temperature')) caps.temperature = false;
    if (disabled.has('top_p')) caps.topP = false;
    if (disabled.has('top_k')) caps.topK = false;
    if (disabled.has('mid_system')) caps.midSystem = false;
    if (disabled.has('thinking') || disabled.has('reasoning_effort') || disabled.has('output_config')) caps.thinkingStyle = 'none';
    if (disabled.has('tools')) {
      caps.tools = false;
      if (caps.jsonMode === 'tools') caps.jsonMode = 'prompt';
    }
    if (disabled.has('response_format') && caps.jsonMode === 'schema') caps.jsonMode = caps.tools ? 'tools' : 'prompt';
    if (target.kind === 'openai_compat' && disabled.has(caps.maxOutputField)) {
      const alternate = caps.maxOutputField === 'max_completion_tokens' ? 'max_tokens' : 'max_completion_tokens';
      if (!disabled.has(alternate)) caps.maxOutputField = alternate;
    }
    if (disabled.size) caps.disabled = [...disabled];
    return caps;
  }

  reject(target: ModelTarget, parameter: RejectedParameter): void {
    this.#update(target, (entry) => ({
      ...entry, disabled: [...new Set([...entry.disabled, parameter])].sort(),
    }));
  }

  observeStructure(target: ModelTarget, jsonMode: ModelCaps['jsonMode'], tools?: boolean): void {
    this.#update(target, (entry) => ({ ...entry, jsonMode, ...(tools === undefined ? {} : { tools }) }));
  }

  #readOverrides(): void {
    if (!this.#file) return;
    try {
      const { entries } = overrideSchema.parse(readJson(this.#file));
      for (const entry of entries) this.#entries.set(targetKey(entry), entry);
    } catch (error) {
      if (!isMissing(error)) throw new RouterError('param');
    }
  }

  #update(target: ModelTarget, update: (entry: Entry) => Entry): void {
    // Read prior writes (e.g. from a probe CLI) before replacing the file, and store only allowlisted metadata.
    this.#readOverrides();
    const { channel, kind, model } = target;
    const key = targetKey(target);
    const previous = this.#entries.get(key);
    const next = update(previous ?? { channel, kind, model, disabled: [] });
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (this.#file) {
      const rows = new Map(this.#entries).set(key, next);
      const entries = [...rows.keys()].sort().map((id) => rows.get(id));
      const stage = this.#file + '.' + randomUUID() + '.tmp';
      try {
        mkdirSync(dirname(stage), { recursive: true });
        writeFileSync(stage, JSON.stringify({ schemaVersion: 1, entries }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(stage, this.#file);
      } catch {
        try { rmSync(stage, { force: true }); } catch { /* No paths or raw errors in public failures. */ }
        throw new RouterError('param');
      }
    }
    this.#entries.set(key, next);
  }
}

const aliases: Record<RejectedParameter, string> = {
  temperature: 'temperature',
  top_p: 'top_p|topP',
  top_k: 'top_k|topK',
  max_completion_tokens: 'max_completion_tokens',
  max_tokens: 'max_tokens',
  maxOutputTokens: 'generationConfig\\.max_output_tokens|maxOutputTokens',
  max_output_tokens: 'max_output_tokens',
  reasoning_effort: 'reasoning_effort|reasoning\\.effort',
  thinking: 'thinking|thinking_config|thinkingConfig|thinking_budget|thinkingBudget|thinking_level|thinkingLevel',
  output_config: 'output_config',
  stream_options: 'stream_options|include_usage',
  response_format: 'response_format|text\\.format|json_schema|response_schema|responseSchema|response_mime_type|responseMimeType',
  tools: 'tools|tool_choice|tool_config|toolConfig|function_declarations|functionDeclarations',
  parallel_tool_calls: 'parallel_tool_calls',
  cache_control: 'cache_control',
  mid_system: 'mid_system',
  dimensions: 'dimensions',
  instruction: 'instruction',
};
const parameterPatterns = rejectedParameters.map((param) => [param, new RegExp('\\b(?:' + aliases[param] + ')\\b', 'iu')] as const);
const unsupported = /\b(?:unsupported|unrecognized|unknown|unexpected|extra inputs? (?:are )?not permitted|not (?:supported|allowed|permitted|recognized|accepted)|does not (?:support|accept)|not a valid (?:parameter|field|argument)|only (?:default|the default|allowed|supported|accepted))\b/iu;
const unsupportedCode = /^(?:unsupported_(?:parameter|value|argument|field)|unknown_(?:parameter|argument|field)|unrecognized_parameter|extra_forbidden)$/iu;
const asObject = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const asText = (value: unknown) => typeof value === 'string' ? value : '';

/** Only learn a capability rejection, not bad values, bad schema shapes, or HTTP errors quoting the prompt. */
export function rejectedParameter(body: unknown): RejectedParameter | undefined {
  const root = asObject(body);
  const error = asObject(root.error ?? root);
  const reports = [typeof body === 'string' ? { message: body }
    : typeof root.error === 'string' ? { message: root.error } : error];
  for (const detail of Array.isArray(error.details) ? error.details : []) {
    const fields = asObject(detail).fieldViolations;
    if (Array.isArray(fields)) for (const field of fields) reports.push(asObject(field));
  }
  for (const issue of Array.isArray(root.detail) ? root.detail : []) {
    const report = asObject(issue);
    const field = Array.isArray(report.loc) ? report.loc.filter((part) => typeof part === 'string').join('.') : '';
    reports.push({ code: report.type, message: report.msg, field });
  }
  for (const report of reports) {
    const message = asText(report.message ?? report.description);
    const code = asText(report.code ?? report.type);
    if (/\bsystem\b/iu.test(message) && /\b(?:mid.stream|middle|first message|at the (?:start|beginning))\b/iu.test(message)
      && (unsupported.test(message) || /\bmust (?:be|appear)\b/iu.test(message))) return 'mid_system';
    if (!unsupported.test(message) && !unsupportedCode.test(code)) continue;
    if (/\b(?:invalid schema|schema validation|schema keyword)\b/iu.test(message)) continue;
    const field = asText(report.param ?? report.parameter ?? report.field);
    if (field === 'reasoning' || (!field && /['"]reasoning['"]/iu.test(message))) return 'reasoning_effort';
    if (field === 'text' || (!field && /['"]text['"]/iu.test(message))) return 'response_format';
    const match = parameterPatterns.map(([name, pattern]) => ({ name, match: pattern.exec(field || message) }))
      .filter(({ match }) => match !== null)
      .sort((a, b) => a.match!.index - b.match!.index)[0];
    if (match) return match.name;
  }
  return undefined;
}

/** Do not learn from an error describing a parameter this attempt never sent. */
export function requestUsed(body: BodyInit | null | undefined, parameter: RejectedParameter): boolean {
  if (typeof body !== 'string') return false;
  const root = asObject(JSON.parse(body) as unknown);
  const config = asObject(root.generationConfig);
  if (parameter === 'mid_system') {
    const messages = root.messages ?? root.input;
    return Array.isArray(messages) && messages.slice(1).some((message: unknown) => asObject(message).role === 'system');
  }
  if (parameter === 'response_format' && asObject(root.text).format !== undefined) return true;
  if (parameter === 'reasoning_effort' && asObject(root.reasoning).effort !== undefined) return true;
  if (parameter === 'cache_control') {
    const hasMarker = (blocks: unknown) => Array.isArray(blocks) && blocks.some((block: unknown) => 'cache_control' in asObject(block));
    return hasMarker(root.system) || (Array.isArray(root.messages) && root.messages.some((message: unknown) => hasMarker(asObject(message).content)));
  }
  const pattern = parameterPatterns.find(([name]) => name === parameter)?.[1];
  return Object.keys(root).concat(Object.keys(config)).some((key) => pattern?.test(key));
}
