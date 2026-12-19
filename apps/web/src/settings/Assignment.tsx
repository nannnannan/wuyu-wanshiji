import { useId, useState } from 'react';
import { Check, ChevronRight, CirclePlus, ScanLine, X } from 'lucide-react';
import { modelId, SAMPLING_GUIDE, ROLE_SPECS } from '@wuyu/shared';
import type {
  EmbeddingRolePatch, ProfileBinding, RerankerRolePatch, RoleOverridePatch, RoleRoutingEntry, ServiceRole, ServiceTarget,
} from '@wuyu/shared';
import type { PaneProps } from './Settings.tsx';
import { roleBinding, serviceChannels, unlistedModel, validateWindows } from './logic.ts';
import type { Catalog, Channel, RoutePatch } from './logic.ts';
import { previewRouting, saveRouting } from './network.ts';

type Entry = {
  id: string;
  title: string;
  hint: string;
  edited: boolean;
  primary?: boolean;
};

function Target({ channels, target, onChange, skip, label }: {
  channels: Channel[];
  target: ServiceTarget | null;
  onChange: (target: ServiceTarget | null) => void;
  skip: string;
  label: string;
}) {
  const models = channels.find(c => c.id === target?.channel)?.models ?? [];
  const id = useId();
  return <div className="ms-grid">
    <label>{label}通道
      <select className="field" value={target?.channel ?? ''} onChange={e => {
        const channel = channels.find(c => c.id === e.currentTarget.value);
        const first = channel?.models?.[0];
        onChange(channel ? { channel: channel.id, model: first ? modelId(first) : '' } : null);
      }}>
        <option value="">{skip}</option>
        {channels.map(c => <option key={c.id} value={c.id}>{c.name ? c.name + ' · ' + c.id : c.id}</option>)}
      </select>
    </label>
    <label>{label}模型
      <input className="field" list={id} value={target?.model ?? ''} required={!!target} disabled={!target}
        spellCheck={false} autoComplete="off" maxLength={200} placeholder={target ? '选取或输入模型名' : skip}
        onChange={e => target && onChange({ ...target, model: e.currentTarget.value })} />
      <datalist id={id}>{models.map(item => <option key={modelId(item)} value={modelId(item)} />)}</datalist>
    </label>
  </div>;
}

function Binding({ binding, channels, skip, update }: {
  binding: ProfileBinding | null;
  channels: Channel[];
  skip: string;
  update: (binding: ProfileBinding | null) => void;
}) {
  const first = channels[0];
  const model = first?.models?.[0];
  return <>
    <Target label="主用" channels={channels} target={binding} skip={skip} onChange={next =>
      update(next && { ...next, fallback: binding?.fallback ?? [] })} />
    {binding && <div className="ms-backups">
      {binding.fallback.map((entry, index) => {
        function edit(target: ServiceTarget | null) {
          if (!binding) return;
          const fallback = [...binding.fallback];
          fallback.splice(index, 1, ...(target ? [target] : []));
          update({ ...binding, fallback });
        }
        return <div className="ms-backup" key={index}>
          <Target label={'备用 ' + (index + 1) + ' '} channels={channels} target={entry}
            skip="移除此项" onChange={edit} />
          <button className="quiet" type="button" aria-label={'移除备用 ' + (index + 1)} onClick={() => edit(null)}>
            <X size={17} aria-hidden />
          </button>
        </div>;
      })}
      {first && <button className="quiet" type="button" onClick={() => update({
        ...binding, fallback: [...binding.fallback, { channel: first.id, model: model ? modelId(model) : '' }],
      })}><CirclePlus size={16} aria-hidden />添加备用模型</button>}
    </div>}
  </>;
}

function RoleEditor({ role, edit, update }: {
  role: RoleRoutingEntry;
  edit: RoleOverridePatch;
  update: (patch: RoleOverridePatch) => void;
}) {
  const tuning = { ...role.tuning, ...edit.tuning };
  const { context } = role;
  const narrator = role.role === 'narrator';
  const source = context.excerptSource === 'legacy_focus' ? '沿用旧版重点内容'
    : (narrator ? context.excerptSource : context.focusSource) === 'role' ? '角色设置' : '系统默认';
  return <>
    <details>
      <summary>生成偏好{tuning.enabled === false && ' · 已停用'}</summary>
      {(narrator || ROLE_SPECS[role.role].output!=='text') && <p>采样建议（仅供参考）<br/>
        {SAMPLING_GUIDE.filter(r=>narrator?r.role==='主笔':r.role==='结构化后台')
          .map(r=><span key={r.channel}>{r.channel} · {r.values}<br/></span>)}</p>}
      <div className="ms-grid">
        {role.canDisable && <label>角色状态
          <select className="field" value={String(tuning.enabled ?? '')}
            onChange={e => update({ tuning: { ...edit.tuning, enabled: !e.target.value ? null : e.target.value === 'true' } })}>
            <option value="">随系统</option><option value="true">启用</option><option value="false">停用</option>
          </select>
        </label>}
        <label>思考强度
          <select className="field" value={tuning.thinking ?? ''} onChange={e => update({ tuning: {
            ...edit.tuning, thinking: e.target.value ? e.target.value as 'off' | 'low' | 'medium' | 'high' : null,
          } })}>
            <option value="">随模型</option><option value="off">关</option>
            <option value="low">低</option><option value="medium">中</option><option value="high">高</option>
          </select>
        </label>
        {([['temperature', '温度', 0, 2], ['topP', '采样概率 Top P', 0, 1], ['topK', '候选数 Top K', 1, 500]] as const)
          .map(([key, title, min, max]) => <label key={key}>{title}
            <input className="field" type="number" value={tuning[key] ?? ''} placeholder={'随模型 · ' + min + ' 至 ' + max}
              min={min} max={max} step={key === 'topK' ? 1 : 'any'} onChange={e => update({
                tuning: { ...edit.tuning, [key]: e.target.value === '' ? null : e.target.valueAsNumber },
              })} />
          </label>)}
      </div>
    </details>
    <details>
      <summary>上下文与输出</summary>
      <p>窗口按 Token 计。清空最大输出可恢复不限。</p>
      {context.modelWindowTokens !== undefined && <p role="status">
        {context.windowAssumed ? '模型窗口未登记，参考值为 ' : '通道登记的窗口为 '}{context.modelWindowTokens.toLocaleString('en-US')}，仅供参考。
      </p>}
      {context.effectiveWindow !== undefined && <p>
        当前可用输入 {context.effectiveWindow.toLocaleString('en-US')} Token。
        {narrator ? '世界书动态摘录' : '重点内容'}可用 {context.effectiveFocus?.toLocaleString('en-US')} Token（{source}），与其他材料共用窗口。
      </p>}
      <div className="ms-grid">
        {([['windowTokens', '总窗口', 1],
          [narrator ? 'narratorSoftExcerptTokens' : 'focusTokens', narrator ? '世界书动态摘录' : '重点内容', 0],
          ['maxOutputTokens', '最大输出', 1]] as const).map(([key, title, min]) =>
          <label key={key}>{title}
            <input className="field" type="number" value={edit.context?.[key] === undefined ? context[key] ?? '' : edit.context[key] ?? ''} min={min}
              placeholder={key === 'maxOutputTokens' ? '不限' : '随系统'}
              onChange={e => update({
                context: { ...edit.context, [key]: e.target.value === '' ? null : e.target.valueAsNumber },
              })} />
          </label>)}
      </div>
      <p>不限时，OpenAI 兼容和 Gemini 不发送输出上限。Anthropic 原生协议强制要求 max_tokens，自动填 64,000。模型自身的限制仍然生效。</p>
      {context.effectiveWindow === 0 && <p role="alert">请减小最大输出，或留空恢复不限。</p>}
      <button className="quiet" type="button"
        onClick={() => update({ context: { windowTokens: null, focusTokens: null, maxOutputTokens: null,
          ...(narrator ? { narratorSoftExcerptTokens: null } : {}) } })}>
        恢复本角色的默认窗口
      </button>
    </details>
  </>;
}

function Services({ data, patch, service, change }: {
  data: Catalog; patch: RoutePatch; service: ServiceRole; change: (next: RoutePatch) => void;
}) {
  const embed = service === 'embedding';
  const eligible = serviceChannels(service, data.channels);
  const changes = patch.services?.[service];
  const embedding = { ...data.services.embedding.config, ...patch.services?.embedding };
  const reranker = { ...data.services.reranker.config, ...patch.services?.reranker };
  const active = embed ? embedding : reranker;
  const keyword = embed ? 'queryInstruction' : 'instruction';
  const instruction = embed ? embedding.queryInstruction : reranker.instruction;
  function set(values: EmbeddingRolePatch | RerankerRolePatch) {
    change({ services: { ...patch.services, [service]: { ...changes, ...values } } });
  }
  return <>
    <p>{embed ? '用向量匹配语义相近的词条，支持 OpenAI 兼容与 Gemini 通道。'
      : '对检索到的词条重新排序，支持 OpenAI 兼容通道。'}未指定时由服务自动选择。</p>
    <Target label="检索" channels={eligible} target={active.binding ?? null} skip="自动选择" onChange={binding => set({ binding })} />
    {!eligible.length && <p>当前还没有符合条件的通道。</p>}
    <div className="ms-grid">
      <label>超时（毫秒）
        <input type="number" className="field" min={100} max={10000} value={active.timeoutMs ?? ''}
          placeholder="自动 · 100 至 10000" onChange={e => set({ timeoutMs: e.target.value ? e.target.valueAsNumber : null })} />
      </label>
      {embed ? <>
        <label>向量维度
          <input type="number" className="field" min={1} max={8192} placeholder="自动 · 1 至 8192"
            value={embedding.dimensions ?? ''}
            onChange={e => set({ dimensions: e.target.value ? e.target.valueAsNumber : null })} />
        </label>
        <label>请求时附上维度
          <select className="field" value={String(embedding.sendDimensions ?? '')}
            onChange={e => set({ sendDimensions: e.target.value ? e.target.value === 'true' : null })}>
            <option value="">自动判断</option><option value="true">附上</option><option value="false">省略</option>
          </select>
        </label>
      </> : <label>精排候选数
        <input type="number" className="field" min={2} max={64} placeholder="自动 · 2 至 64" value={reranker.topK ?? ''}
          onChange={e => set({ topK: e.target.value ? e.target.valueAsNumber : null })} />
      </label>}
    </div>
    <label>{embed ? '查询指令' : '精排指令'}
      <textarea className="field" rows={4} maxLength={600} placeholder="可选，最多 600 字" value={instruction ?? ''}
        onChange={e => set({ [keyword]: e.target.value || null })} />
    </label>
  </>;
}

export function Assignment({ data, dirty, change, run, saved, navigate, services }: PaneProps & { services: boolean }) {
  const [selected, select] = useState(services ? 'embedding' : 'default');
  const [patch, setPatch] = useState<RoutePatch>({});
  const [preview, setPreview] = useState<Catalog | null>(null);
  const shown = preview ?? data;
  const defaults = patch.defaults === undefined ? data.defaults : patch.defaults;
  const list: Entry[] = [];
  if (services) {
    for (const key of ['embedding', 'reranker'] as const) {
      const item = shown.services[key];
      list.push({ id: key, title: item.nameZh, hint: item.effective?.model ?? '未匹配模型',
        edited: patch.services?.[key] !== undefined, primary: true });
    }
  } else {
    list.push({ id: 'default', title: '默认模型', hint: defaults?.model || '未分配', edited: patch.defaults !== undefined, primary: true });
    for (const family of data.families) {
      const chosen = patch.families?.[family.family];
      const binding = chosen === undefined ? family.binding : chosen;
      list.push({ id: family.family, title: family.nameZh + '组', hint: binding?.model || '随默认', edited: chosen !== undefined, primary: true });
      for (const role of data.roles.filter(item => item.family === family.family)) {
        const { source, binding: own } = roleBinding(data, patch, role.role);
        list.push({ id: role.role, title: role.nameZh, hint: unlistedModel(own, data.channels) ? '模型已移除' : source,
          edited: patch.roles?.[role.role] !== undefined });
      }
    }
  }
  const current = list.find(item => item.id === selected)!;
  const family = data.families.find(item => item.family === selected);
  const role = data.roles.find(item => item.role === selected);
  const roleEdit = role ? patch.roles?.[role.role] ?? {} : {};
  const service = selected === 'embedding' ? 'embedding' : 'reranker';
  const familyEdit = family ? patch.families?.[family.family] : undefined;
  const roleDraft = role && roleBinding(data, patch, role.role);
  const groupBinding = familyEdit === undefined ? family?.binding ?? null : familyEdit;
  const binding = roleDraft ? roleDraft.binding : family ? groupBinding : defaults;
  const previewRole = preview?.roles.find(item => item.role === selected);
  const previewFamily = preview?.families.find(item => item.family === selected);
  const effective = services ? shown.services[service].effective
    : previewRole ? previewRole.effective : previewFamily ? previewFamily.effective
    : roleDraft ? roleDraft.effective : binding ?? defaults;
  const channel = shown.channels.find(c => c.id === effective?.channel);

  function update(next: RoutePatch) {
    change(true);
    setPatch(next);
    setPreview(null);
  }
  function editRole(part: RoleOverridePatch) {
    if (role) update({ ...patch, roles: { ...patch.roles, [role.role]: { ...roleEdit, ...part } } });
  }
  function editBinding(value: ProfileBinding | null) {
    if (role) editRole({ binding: value });
    else if (family) update({ ...patch, families: { ...patch.families, [family.family]: value } });
    else update({ ...patch, defaults: value });
  }

  const count = list.filter(item => item.edited).length;
  function validate() {
    run('正在本机校验…', async signal => {
      validateWindows(data, patch);
      const result = await previewRouting(patch,signal);
      setPreview(result);
      return (dirty ? '通过本机校验，尚未保存。' : '当前设置通过本机校验。')
        + (services ? '' : result.roles.filter(r => r.effective).length + ' 个角色已分配模型。');
    });
  }
  function apply() {
    run('正在校验并保存…', async signal => {
      validateWindows(data, patch);
      const result = await saveRouting(patch,signal);
      saved(result);
      setPatch({});
      setPreview(null);
      return services ? '检索设置已保存。' : '角色分派已保存。';
    });
  }

  return <div className="ms-layout">
    <aside className="ms-rail">
      <div className="ms-list">
        {list.map(item => <button type="button" key={item.id} aria-pressed={selected === item.id}
          className={'ms-list-item ' + (item.primary ? 'ms-group' : 'ms-child')} onClick={() => select(item.id)}>
          <span>{item.title}{item.edited && <i aria-label="有改动"> ·</i>}</span><small>{item.hint}</small>
        </button>)}
      </div>
      <select className="field ms-mobile" value={selected} aria-label={services ? '切换服务' : '切换分派对象'}
        onChange={e => select(e.currentTarget.value)}>
        {list.map(item => <option key={item.id} value={item.id}>{item.primary ? '◇ ' : '　'}{item.title}{item.edited && ' · 有改动'}</option>)}
      </select>
    </aside>
    <div className="ms-form">
      <div className="ms-scroll" key={selected}>
        <header className="ms-head">
          <div><h3>{current.title}</h3>
            {!services && <p>{role ? '角色单独指定的模型优先，留空时沿用分组或默认模型。'
              : family ? '同组角色共用此模型，单独指定的角色不受影响。' : '先设一个通用模型，再按需为分组或角色另选。'}</p>}
          </div>
        </header>
        <div className="ms-effective">
          <span>{preview ? '校验结果' : services || !dirty ? '当前使用' : '修改后'}</span>
          {effective ? <strong>{channel?.name || effective.channel}　{effective.model || '待填写模型名'}</strong> : '尚未分配'}
        </div>
        {!data.channels.length && <button type="button" className="secondary" onClick={() => navigate('channels')}>
          先添加通道 <ChevronRight size={16} aria-hidden /></button>}
        {services ? <Services data={data} patch={patch} change={update} service={service} /> : <>
          {unlistedModel(binding, data.channels) && <div className="ms-warning" role="alert">
            <p>该模型已不在当前通道列表中</p>
            {(role || family) && <button type="button" className="secondary" onClick={() => editBinding(null)}>清除覆盖，跟随默认</button>}
          </div>}
          <Binding binding={binding} channels={data.channels} skip={role ? '跟随分组' : family ? '跟随默认' : '不设默认'}
            update={editBinding} />
          {role && <RoleEditor role={previewRole ?? role} edit={roleEdit} update={editRole} />}
        </>}
      </div>
      <div className="ms-footer">
        {dirty && <button type="button" className="quiet" onClick={() => {
          setPatch({});
          setPreview(null);
          change(false);
        }}>放弃更改</button>}
        <button type="button" className="secondary" onClick={validate}><ScanLine size={16} aria-hidden />校验</button>
        <button type="button" className="primary" disabled={!dirty} onClick={apply}>
          <Check size={16} aria-hidden />保存{count > 0 ? ' ' + count + ' 项' : services ? '检索' : '分派'}
        </button>
      </div>
    </div>
  </div>;
}
