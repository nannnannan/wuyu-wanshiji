import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_NARRATIVE_PRESET as base, NarrativePresetConfigSchema, PRESET_CATALOG } from '@wuyu/shared';
import type { Archive } from '../almanac/index.ts';
import { PageContent, pages, type Page } from './pages.tsx';
import { rebasePreset } from './Presets.tsx';
import { presetDifferences } from './compare.ts';

const noop=()=>{};
const archive={key:'a',api:{cast:noop}} as unknown as Archive;
const render=(page:Page,config=base)=>renderToStaticMarkup(<PageContent page={page} config={config} archive={archive}
  change={noop} notes={{}} update={noop} studio={noop} settings={noop} focus=""/>);

describe('行文预设',()=>{
  it.each(Object.keys(pages) as Page[])('renders %s without leaking implementation data',page=>{
    const html=render(page);
    expect(html).not.toMatch(/content_secret|secretHint|moodNote|op\.why|\u2014{2}|OVERVIEW/u);
    expect(html.length).toBeGreaterThan(10);
  });
  it('renders the 11 independent buttons and previews using the same source as model input',()=>{
    const html=render('fidelity');
    expect(html.match(/查看实际提示词/gu)).toHaveLength(11);
    expect(html.match(/aria-pressed="true"/gu)).toHaveLength(10);
    for (const entry of PRESET_CATALOG.filter(e=>e.category==='fidelity')){
      expect(html).toContain(entry.titleZh);
      expect(html).toContain(entry.preview({...base,modules:{...base.modules,physicalTrace:true}}));
    }
    expect(render('view')).toMatch(/aria-pressed="true"><span>第三人称/u);
    expect(render('summary')).toContain('【场外，主角尚不知情】');
  });
  it('counts Unicode code points and shows zero retries without modifying tuning',()=>{
    const custom=NarrativePresetConfigSchema.parse({style:'custom',customStyle:'𠮷'.repeat(150),generation:{retryMaxAttempts:0}});
    expect(render('style',custom)).toContain('150 / 150');
    expect(render('generation',custom)).toContain('value="0" selected=""');
    expect(render('generation',custom)).toContain('留空 topP');
  });
  it('rebases only fields actually changed by this tab, down to individual switches',()=>{
    const server=NarrativePresetConfigSchema.parse({modules:{physicalTrace:true},pace:'brisk',summary:{entryCooldownRounds:0}});
    const draft=NarrativePresetConfigSchema.parse({pov:'first',modules:{antiRepetition:false},summary:{granularity:'detailed'}});
    expect(rebasePreset(base,draft,server)).toMatchObject({pov:'first',pace:'brisk',modules:{physicalTrace:true,antiRepetition:false},
      summary:{granularity:'detailed',entryCooldownRounds:0}});
    const lines=presetDifferences(server,draft);
    expect(lines).toContain('冷却轮数 · 服务端「0」 · 草稿「1」');
  });
});
