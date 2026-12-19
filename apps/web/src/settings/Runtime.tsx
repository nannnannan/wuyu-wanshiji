import { useState } from 'react';
import type { FormEvent } from 'react';
import { BookOpen, Check, Gauge } from 'lucide-react';
import { DEFAULT_MODEL_WINDOW_TOKENS } from '@wuyu/shared';
import { request } from '../net/index.ts';
import { loadCatalog } from './network.ts';
import type { PaneProps } from './Settings.tsx';
import { fields, runtimePatch } from './runtime-fields.ts';
import type { Section } from './runtime-fields.ts';

const tabs = [
  { id: 'context', title: '上下文', icon: BookOpen },
  { id: 'concurrency', title: '并发与日常', icon: Gauge },
] as const;

type Receipt = Record<string, Record<string, unknown>>;

export function Runtime({ run, data, dirty, change, saved }: PaneProps) {
  const [section, setSection] = useState<Section>('context');
  const [receipt, setReceipt] = useState<Partial<Record<Section, Receipt>>>({});
  const [serial, redraw] = useState(0);
  const title = tabs.find(tab => tab.id === section)?.title;

  function switchTo(next: Section) {
    if (next === section) return;
    if (dirty && !window.confirm('还有未保存的参数，确定放弃吗？')) return;
    change(false);
    setSection(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run('正在更新参数…', async signal => {
      const body = runtimePatch(section, form);
      const result = await request<Receipt>('/api/settings/' + section, { method: 'PUT', body, signal });
      setReceipt(old => ({ ...old, [section]: result }));
      redraw(n => n + 1);
      if (section === 'context' || result.scribe) {
        try {
          saved(await loadCatalog(signal));
        } catch {
          signal.throwIfAborted();
          saved(null);
          throw new Error('参数已保存，未能重新读取设置。请重试。');
        }
      } else saved(data);
      return title + '已保存。';
    });
  }

  return <div className="ms-layout">
    <aside className="ms-rail ms-sections">
      {tabs.map(({ id, title, icon: Icon }) =>
        <button key={id} type="button" className="ms-list-item" aria-pressed={section === id} onClick={() => switchTo(id)}>
          <Icon size={17} aria-hidden /><span>{title}</span>
        </button>)}
    </aside>
    <form className="ms-form" key={section + serial} onSubmit={submit} onChange={() => change(true)}>
      <div className="ms-scroll">
        <div className="ms-head">
          <div><h3>{title}</h3>
            <p>只填要改的项目。留空会保留当前值。</p></div>
        </div>
        {section === 'concurrency' && <p className="ms-hint">司书专线和普通后台分开计数。每次填词条都可能产生模型费用，可单独关闭自动填词条。</p>}
        {fields[section].map(group => <div className="ms-param-section" key={group.id}>
          <h4>{group.title}</h4>
          <div className="ms-grid">
            {group.fields.map(([key, label, rule, max, step]) => {
              const current = receipt[section]?.[group.id]?.[key] ?? (group.id === 'scribe'
                ? data.scribe?.[key as keyof NonNullable<typeof data.scribe>]
                : key === 'defaultModelWindowTokens' ? data.defaultModelWindowTokens ?? DEFAULT_MODEL_WINDOW_TOKENS : undefined);
              const known = current === undefined ? undefined : current === null ? '不限'
                : typeof rule === 'number' ? Number(current).toLocaleString('en-US') : rule[String(current)];
              const name = group.id + '.' + key;
              return <label key={key}>{label}
                {typeof rule === 'number'
                  ? <input className="field" name={name} type="number" min={rule} max={max} step={step || 1}
                    placeholder={known !== undefined ? '当前 ' + known : max === undefined ? '不修改' : '不修改 · ' + rule + ' 至 ' + max} />
                  : <select className="field" name={name} defaultValue="">
                    <option value="">{known ? '当前 ' + known : '不修改'}</option>
                    {Object.entries(rule).map(([value, caption]) => <option key={value} value={value}>{caption}</option>)}
                  </select>}
              </label>;
            })}
          </div>
        </div>)}
      </div>
      <div className="ms-footer">
        <button type="reset" className="quiet" disabled={!dirty} onClick={() => change(false)}>放弃更改</button>
        <button type="submit" className="primary" disabled={!dirty}><Check size={16} aria-hidden />保存参数</button>
      </div>
    </form>
  </div>;
}
