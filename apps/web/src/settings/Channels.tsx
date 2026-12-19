import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Cable, Check, ChevronRight, CirclePlus, KeyRound, Radio, Trash2 } from 'lucide-react';
import { modelId } from '@wuyu/shared';
import type { ChannelProbeResponse, ProviderKind } from '@wuyu/shared';
import { request } from '../net/index.ts';
import type { PaneProps } from './Settings.tsx';
import { buildChannel, mergeChannels, nextId, providers, removedBindings, usersOf } from './logic.ts';
import type { Channel } from './logic.ts';
import { loadCatalog, saveRouting } from './network.ts';

const caption = { none: '无密钥', inline: '已存密钥', env_ref: '环境变量' } as const;
const limits = [
  ['maxConcurrent', '最大并发数', 1, 1024],
  ['initialConcurrent', '初始并发数', 1, 256],
  ['minConcurrent', '最小并发数', 1, 64],
  ['rpmLimit', '每分钟请求上限', 1, 60000],
  ['minDispatchGapMs', '最短间隔（毫秒）', 0, 2000],
] as const;

export function Channels(props: PaneProps) {
  const { data, dirty, change } = props;
  const [selected, select] = useState<string | undefined>(data.channels[0]?.id);
  const [revision, redraw] = useState(0);
  const channel = data.channels.find(c => c.id === selected);
  function open(id?: string, force = false) {
    if (!force && selected === id) return;
    if (!force && dirty && !window.confirm('这个通道还有未保存的内容，确定放弃吗？')) return;
    change(false);
    select(id);
    redraw(n => n + 1);
  }
  const firstUse = data.channels.length === 0;
  return <div className={'ms-layout' + (firstUse ? ' ms-first' : '')}>
    {!firstUse && <aside className="ms-rail">
      <div className="ms-list">
        <div className="ms-rail-heading">本机通道 <span>{data.channels.length}</span></div>
        {data.channels.map(item => <button type="button" key={item.id} aria-pressed={item.id === selected}
          className="ms-list-item" onClick={() => open(item.id)}>
          <Cable size={18} aria-hidden />
          <span>{item.name || item.id}<small>{providers[item.kind].name} · {caption[item.credentialSource]}</small></span>
          <ChevronRight size={15} aria-hidden />
        </button>)}
      </div>
      <select className="field ms-mobile" aria-label="切换通道" value={selected ?? ''}
        onChange={e => open(e.currentTarget.value || undefined)}>
        <option value="">新通道</option>
        {data.channels.map(c => <option key={c.id} value={c.id}>{c.name || c.id}</option>)}
      </select>
      <button type="button" className="secondary ms-new" disabled={!channel} onClick={() => open()}>
        <CirclePlus size={16} aria-hidden />添加通道
      </button>
    </aside>}
    <ChannelForm key={revision} {...props} channel={channel} open={open} />
  </div>;
}

function ChannelForm({ data, dirty, change, run, saved, navigate, channel, open }: PaneProps & {
  channel: Channel | undefined; open: (id?: string, force?: boolean) => void;
}) {
  const [kind, setKind] = useState<ProviderKind>(channel?.kind ?? 'openai_compat');
  const [source, setSource] = useState(channel?.credentialSource === 'env_ref' ? 'env' : 'key');
  const [testing, setTesting] = useState(false);
  const [modelList, setModelList] = useState(channel?.models?.map(modelId).join('\n') ?? '');
  const impact = removedBindings(data, channel, modelList.split(/[\n,，]/u).map(name => name.trim()));
  const modelListId = useId();
  const references = channel ? usersOf(channel.id, data) : [];
  const defaultHere = data.defaults?.channel === channel?.id && !!channel;

  async function reload(signal:AbortSignal,selected?: string) {
    try {
      // Recreate the editor only after its updated row exists. Otherwise its
      // protocol and credential selector initialize from the empty form.
      const result = await loadCatalog(signal);
      saved(result);
      open(selected, true);
    } catch {
      signal.throwIfAborted();
      saved(null);
      throw new Error('通道已更新，但未能重新读取设置，请重试。');
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const clear = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('name') === 'clear-overrides';
    run('正在保存通道…', async signal => {
      const edited = buildChannel(values, channel);
      const useFirst = values.get('default') === 'on';
      const first = edited.models?.[0];
      if (useFirst && !first) throw new Error('请先填入要设为默认的模型名。');
      const fresh = await loadCatalog(signal);
      const current = removedBindings(fresh, channel, edited.models?.map(modelId) ?? []);
      if (JSON.stringify(current) !== JSON.stringify(impact)) throw new Error('模型分派刚有变化，请重新读取后核对受影响的角色。');
      if (useFirst && JSON.stringify(fresh.defaults) !== JSON.stringify(data.defaults)) {
        throw new Error('默认模型已在别处更改，请重新读取后再试。');
      }
      const body = mergeChannels(fresh.channels, channel, edited);
      await request('/api/settings/channels', { method: 'PUT', body, signal });
      signal.throwIfAborted();
      form.reset();
      if (clear || (useFirst && first)) {
        try {
          const patch = clear ? current.patch : {};
          if (useFirst && first) patch.defaults = { channel: edited.id, model: modelId(first), fallback: data.defaults?.fallback ?? [] };
          const result = await saveRouting(patch,signal);
          open(edited.id, true);
          saved(result);
          return '通道已保存。' + (clear ? '已清除失效的角色和分组绑定。' : '')
            + (useFirst && first ? '默认模型为 ' + modelId(first) + '。' : '');
        } catch {
          signal.throwIfAborted();
          await reload(signal,edited.id);
          throw new Error('通道已保存，模型分派未能确认。请到“角色分派”核对。');
        }
      }
      await reload(signal,edited.id);
      return '通道已保存。';
    });
  }

  function remove() {
    if (!channel || references.length) return;
    if (!window.confirm('移除“' + (channel.name || channel.id) + '”及其本机凭据？此操作不能撤销。')) return;
    run('正在移除通道…', async signal => {
      const fresh = await loadCatalog(signal);
      const body = mergeChannels(fresh.channels, channel, null);
      await request('/api/settings/channels', { method: 'PUT', body, signal });
      await reload(signal,body[0]?.id);
      return '已移除通道。';
    });
  }

  function probe() {
    if (!channel || dirty || !testing) return;
    setTesting(false);
    run('正在向模型发送测试请求…', async signal => {
      const fresh = await loadCatalog(signal);
      if (JSON.stringify(fresh.channels.find(c => c.id === channel.id)) !== JSON.stringify(channel)) {
        throw new Error('通道信息有变化，请重新读取设置后再测试。');
      }
      const result = await request<ChannelProbeResponse>('/api/channels/' + encodeURIComponent(channel.id) + '/probe',
        { method: 'POST', signal });
      return '连接成功，首次请求耗时 ' + Math.round(result.latencyMs) + ' 毫秒。';
    });
  }

  return <form className="ms-form" autoComplete="off" onSubmit={submit} onChange={() => {
    change(true);
    setTesting(false);
  }}>
    <div className="ms-scroll ms-channel-scroll">
      <header className="ms-head">
        <div><h3>{channel ? channel.name || channel.id : '添加模型通道'}</h3>
          <p>{channel ? defaultHere ? '默认模型 · ' + data.defaults?.model : caption[channel.credentialSource]
            : '模型设置保存在本机，所有存档共用。'}</p></div>
        {channel && <button type="button" className="secondary" onClick={() => setTesting(!testing)}
          aria-expanded={testing} disabled={dirty} title={dirty ? '先保存更改再测试' : undefined}>
          <Radio size={16} aria-hidden />测试连接
        </button>}
      </header>
      {testing && channel && <div className="ms-warning" role="alert">
        <p>测试会向 {channel.baseUrl ?? providers[channel.kind].url} 的
          {channel.models?.[0] ? ' ' + modelId(channel.models[0]) + ' ' : '已分派模型'}发送多次请求，可能产生费用。</p>
        <div className="ms-row">
          <button type="button" className="secondary" onClick={() => setTesting(false)}>取消</button>
          <button type="button" className="primary" onClick={probe}>确认测试</button>
        </div>
      </div>}
      <div className="ms-grid">
        <label>通道名称<input className="field" name="name" placeholder="例如，主笔专线" defaultValue={channel?.name} /></label>
        <label>通道编号<input className="field" name="id" required spellCheck={false} defaultValue={channel?.id ?? nextId(data.channels)}
          readOnly={!!channel} title={channel ? '已有通道编号固定，避免影响角色分派' : undefined} /></label>
        <label>接口协议<select className="field" name="kind" value={kind} onChange={e => setKind(e.currentTarget.value as ProviderKind)}>
          {Object.entries(providers).map(([id, provider]) => <option key={id} value={id}>{provider.name}</option>)}
        </select></label>
        <label>接口根地址<input className="field" type="url" name="baseUrl" spellCheck={false} defaultValue={channel?.baseUrl}
          placeholder="留空使用官方地址" /></label>
        <label>凭据来源<select className="field" name="source" value={source} onChange={e => setSource(e.currentTarget.value)}>
          <option value="key">本机密钥</option><option value="env">服务端环境变量</option>
        </select></label>
        <label><span><KeyRound size={14} aria-hidden /> {source === 'env' ? '环境变量名' : 'API 密钥'}</span>
          <input className="field" key={source} type={source === 'env' ? 'text' : 'password'}
            name="secret" autoComplete="new-password" spellCheck={false}
            placeholder={channel?.hasCredential ? '留空沿用现有凭据' : source === 'env' ? 'WUYU_API_KEY' : '本地免密服务可留空'} />
        </label>
      </div>
      <p className="ms-hint">官方根地址为 {providers[kind].url}。{kind === 'openai_responses'
        ? '使用 /responses 生成正文和结构化结果。检索服务请另选通道。'
        : kind === 'openai_compat' ? '使用 /chat/completions 生成正文。' : ''}{source === 'env'
        ? '只填变量名，服务启动时需能读取该变量。' : '密钥会写入本机配置文件，页面不回显旧密钥。'}</p>
      <div>
        <div className="ms-model-heading">
          <label htmlFor={modelListId}>模型清单</label>
          <label className="ms-check"><input type="checkbox" name="default" defaultChecked={!data.defaults && !channel} />
            把首行模型设为全局默认</label>
        </div>
        <textarea className="field" id={modelListId} rows={3} name="models" spellCheck={false} placeholder="每行一个模型名，测试连接时先用首行模型"
          value={modelList} onChange={e => setModelList(e.currentTarget.value)} />
        {impact.defaultRemoved && <p className="ms-warning" role="alert">全局默认模型已从清单移除。可勾选“把首行模型设为全局默认”一并更新。</p>}
        {!!impact.names.length && <div className="ms-warning" role="alert">
          <p>以下分派仍在使用移除或改名的模型。{impact.names.join('、')}</p>
          <button className="secondary" type="submit" name="clear-overrides">保存并清除覆盖，跟随默认</button>
          <p>只移除失效的绑定，保留其他参数。直接保存通道会保留原分派。</p>
        </div>}
        {!!channel?.models?.length && <details>
          <summary>登记模型窗口（Token）</summary>
          <p>登记值只供参考。模型实际窗口较小时，上游可能拒绝长请求。</p>
          <div className="ms-grid">{channel.models.map(entry => <label key={modelId(entry)}>{modelId(entry)}
            <input className="field" name={'model-window:' + modelId(entry)} type="number" min={1}
              defaultValue={typeof entry === 'string' ? '' : entry.contextWindowTokens ?? ''} placeholder="参考值 1,000,000" />
          </label>)}</div>
        </details>}
      </div>
      <details>
        <summary>通道请求限制</summary>
        <div className="ms-grid">
          {limits.map(([key, label, min, max]) => <label key={key}>{label}
            <input className="field" type="number" name={key} min={min} max={max} placeholder="随系统"
              defaultValue={channel?.[key] ?? ''} /></label>)}
        </div>
      </details>
      {channel && <details>
        <summary>移除通道</summary>
        {references.length > 0 ? <p>请先更改以下分派，再移除这个通道。{references.join('、')}</p>
          : <button className="quiet ms-danger" type="button" disabled={dirty} onClick={remove}>
            <Trash2 size={16} aria-hidden />移除通道与本机凭据
          </button>}
      </details>}
    </div>
    <div className="ms-footer">
      {dirty || !channel ? <button type="button" className="quiet" onClick={() => open(channel?.id ?? data.channels[0]?.id, true)}>
        {channel ? '放弃更改' : data.channels.length ? '取消添加' : '重填'}
      </button> : <button type="button" className="quiet" onClick={() => navigate('roles')}>查看角色分派 <ChevronRight size={16} aria-hidden /></button>}
      <button type="submit" className="primary" disabled={!dirty && !!channel}><Check size={16} aria-hidden />保存通道</button>
    </div>
  </form>;
}
