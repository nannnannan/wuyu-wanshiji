import { createRng } from '../../infra/rng.ts';

const names = ['player', 'player.realm', 'player.region', 'npc', 'npc.title', 'season', 'solar_term', 'shichen', 'era_year', 'location'] as const;
type Name = typeof names[number];
export type MacroValues = Readonly<Record<Name, string>>;
export interface MacroSeed { saveId: string; templateId: string; seasonIndex: number }
type Condition = { key: Name; negated: boolean; compare?: string };
type Node = { type: 'text'; text: string } | { type: 'value'; key: Name }
  | { type: 'if'; condition: Condition; yes: Node[]; no: Node[] }
  | { type: 'pick'; options: string[]; index: number };

function readName(name: string): Name {
  if (!(names as readonly string[]).includes(name)) throw new Error('Unknown macro: ' + name.slice(0, 80));
  return name as Name;
}

function conditionOf(text: string): Condition {
  const match = /^(!)?([a-z_.]+)(?:\s*(==|!=)\s*(?:"([^"]*)"|'([^']*)'))?$/u.exec(text);
  if (!match || (match[1] && match[3])) throw new Error('Invalid macro condition');
  return { key: readName(match[2]!), negated: !!match[1] || match[3] === '!=',
    ...(match[3] ? { compare: match[4] ?? match[5] ?? '' } : {}) };
}

function parse(template: string): Node[] {
  const root: Node[] = [];
  const stack: { parent: Node[]; conditional: Extract<Node, { type: 'if' }>; seenElse: boolean }[] = [];
  let out = root;
  let cursor = 0;
  let picks = 0;
  while (cursor < template.length) {
    const open = template.indexOf('{{', cursor);
    if (open < 0) {
      out.push({ type: 'text', text: template.slice(cursor) });
      break;
    }
    const close = template.indexOf('}}', open + 2);
    if (close < 0) throw new Error('Unclosed macro');
    if (open > cursor) out.push({ type: 'text', text: template.slice(cursor, open) });
    const token = template.slice(open + 2, close).trim();
    cursor = close + 2;
    if (token.startsWith('#if ')) {
      if (stack.length >= 16) throw new Error('Macro nesting exceeds 16');
      const conditional: Extract<Node, { type: 'if' }> = { type: 'if', condition: conditionOf(token.slice(4).trim()), yes: [], no: [] };
      out.push(conditional);
      stack.push({ parent: out, conditional, seenElse: false });
      out = conditional.yes;
    } else if (token === 'else') {
      const frame = stack.at(-1);
      if (!frame || frame.seenElse) throw new Error('Unexpected macro else');
      frame.seenElse = true;
      out = frame.conditional.no;
    } else if (token === '/if') {
      const frame = stack.pop();
      if (!frame) throw new Error('Unexpected macro /if');
      out = frame.parent;
    } else if (token.startsWith('pick::')) {
      const options = token.slice(6).split('::').map((option) => option.trim());
      if (options.length < 2 || options.some((option) => !option || option.includes('{{'))) throw new Error('Invalid macro pick alternatives');
      out.push({ type: 'pick', options, index: picks++ });
    } else {
      out.push({ type: 'value', key: readName(token) });
    }
  }
  if (stack.length) throw new Error('Unclosed macro if');
  return root;
}

export function validateMacros(template: string): void { parse(template); }

export function renderMacros(template: string, values: MacroValues, seed: MacroSeed): string {
  if (!template.includes('{{')) return template;
  function visit(nodes: readonly Node[]): string {
    return nodes.map((node): string => {
      switch (node.type) {
        case 'text': return node.text;
        case 'value': return values[node.key];
        case 'if': {
          const value = values[node.condition.key];
          const passes = node.condition.compare === undefined ? value !== '' : value === node.condition.compare;
          return visit(passes !== node.condition.negated ? node.yes : node.no);
        }
        case 'pick': {
          const rng = createRng(JSON.stringify([seed.saveId, seed.templateId, seed.seasonIndex, node.index]));
          return node.options[Math.floor(rng.next() * node.options.length)]!;
        }
      }
    }).join('');
  }
  return visit(parse(template));
}
