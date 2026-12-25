import { useState } from 'react'
import { ArrowRight, Braces, CheckCircle2, CircleDashed, Clock3, CloudCog, Database, LoaderCircle, LockKeyhole, PlugZap, Plus, Power, RefreshCw, Server, Settings2, ShieldCheck, Trash2 } from 'lucide-react'
import type { ApiIntegration, ApiProvider, ApiProviderId, ApiProviderStatus, IntegrationStatus } from '../features/integrations/types'
import { LOCAL_QUEUE_KEY, queueStatsForKey } from '../features/jobs/queue'
import type { Job } from '../features/jobs/types'
import type { SkillSummary } from '../registry/types'

const statusLabels: Record<IntegrationStatus, string> = {
  local: '本地演示',
  connected: '已连接',
  pending: '待接入',
  reserved: '预留能力',
}

const providerStatusLabels: Record<ApiProviderStatus, string> = {
  connected: '已连接',
  pending: '待配置',
  reserved: '预留',
  error: '连接异常',
}

const checkedAtLabel = (value: string | null) => value ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(value)) : '尚未检测'

export function ApiIntegrationsPage({ integrations, providers, skills, jobs, queueMode, canManageLifecycle, onAdd, onEdit, onTest, onToggleDisabled, onDelete }: {
  integrations: ApiIntegration[]
  providers: ApiProvider[]
  skills: SkillSummary[]
  jobs: Job[]
  queueMode: 'connecting' | 'server' | 'local' | 'unavailable'
  canManageLifecycle: boolean
  onAdd: () => void
  onEdit: (provider: ApiProvider) => void
  onTest: (provider: ApiProvider) => Promise<void>
  onToggleDisabled: (provider: ApiProvider) => void
  onDelete: (provider: ApiProvider) => void
}) {
  const [filter, setFilter] = useState<'all' | 'disabled' | ApiProviderStatus>('all')
  const [checkingId, setCheckingId] = useState('')
  const filteredProviders = providers.filter((provider) => filter === 'all' || (filter === 'disabled' ? Boolean(provider.disabledAt) : !provider.disabledAt && provider.status === filter))
  const localIntegrations = integrations.filter((integration) => integration.providerId === null)
  const localQueue = queueStatsForKey(LOCAL_QUEUE_KEY, jobs, integrations, providers)
  const skillFor = (integration: ApiIntegration) => skills.find((skill) => skill.id === integration.skillId)
  const bindingsFor = (providerId: ApiProviderId) => integrations.filter((integration) => integration.providerId === providerId)
  const runTest = async (provider: ApiProvider) => {
    setCheckingId(provider.id)
    try { await onTest(provider) } catch { /* App displays the actionable error. */ } finally { setCheckingId('') }
  }

  const queueTitle = queueMode === 'server' ? '服务端持久化队列与 Worker 租约已启用' : queueMode === 'unavailable' ? 'Team 服务端队列不可用' : '由本地服务端执行真实连接检测'
  const queueDescription = queueMode === 'server'
    ? '任务状态与队列路由由本地服务端持久化；Worker 通过原子租约、心跳和过期回收协调执行，多标签页不会重复领取同一任务。「设计项目排期表」由服务端独立生成真实 Excel；其他 Skill 仍为模拟工作流，尚未调用真实外部模型 API。'
    : queueMode === 'unavailable'
      ? '任务操作已暂停，系统没有回退到浏览器数据。请恢复服务端连接后重试。'
      : '连接检测由本地服务端真实发起；任务队列当前使用浏览器本地模拟调度，只验证容量与顺序，不会调用真实生成 API。'

  return <section className="integrations-page">
    <div className="page-heading"><div><h1>API 接入</h1><p>按 API 服务商管理连接、路由和已挂载的 Skills。</p></div><button className="button primary heading-create-button" onClick={onAdd}><Plus size={19} />新增 API</button></div>
    <div className="integration-disclaimer"><ShieldCheck size={19} /><div><strong>{queueTitle}</strong><p>{queueDescription}</p></div></div>
    <div className="integration-summary"><div><span>API 服务</span><strong>{providers.length}</strong></div><div><span>已连接</span><strong>{providers.filter((item) => !item.disabledAt && item.status === 'connected').length}</strong></div><div><span>待配置</span><strong>{providers.filter((item) => !item.disabledAt && item.status === 'pending').length}</strong></div><div><span>连接异常</span><strong>{providers.filter((item) => !item.disabledAt && item.status === 'error').length}</strong></div></div>
    <div className="integration-tabs tab-row">{([['all', '全部 API'], ['connected', '已连接'], ['pending', '待配置'], ['error', '连接异常'], ['reserved', '预留能力'], ['disabled', '已停用']] as const).map(([id, label]) => <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div>

    <div className="api-provider-list">{filteredProviders.map((provider) => {
      const bindings = bindingsFor(provider.id)
      const queue = queueStatsForKey(provider.id, jobs, integrations, providers)
      const checking = checkingId === provider.id
      return <article className={`api-provider-group ${provider.disabledAt ? 'is-disabled' : ''}`} key={provider.id} data-api-provider={provider.id}>
        <header className="api-provider-head">
          <span className={`api-provider-mark status-${provider.status}`}><PlugZap size={23} /></span>
          <div className="api-provider-title"><span>API PROVIDER</span><h2>{provider.name}</h2><p>{provider.service}</p></div>
          <div className="api-provider-head-side"><div className="api-provider-connection"><span className={`integration-status status-${provider.disabledAt ? 'pending' : provider.status}`}>{provider.disabledAt ? '已停用' : providerStatusLabels[provider.status]}</span><small>{checking ? '正在检测…' : provider.disabledAt ? '配置与密钥保留，不参与新任务' : `最近检测 ${checkedAtLabel(provider.lastCheckedAt)}`}</small></div><div className="api-provider-actions"><button className="button secondary" onClick={() => onEdit(provider)}><Settings2 size={14} />编辑</button><button className="button secondary" disabled={checking || Boolean(provider.disabledAt)} onClick={() => { void runTest(provider) }}>{checking ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}{checking ? '检测中' : '检测连接'}</button>{canManageLifecycle && <><button className="button secondary" onClick={() => onToggleDisabled(provider)}><Power size={14} />{provider.disabledAt ? '启用' : '停用'}</button><button className="button secondary danger" onClick={() => onDelete(provider)}><Trash2 size={14} />删除</button></>}</div></div>
        </header>
        <p className="api-provider-description">{provider.description}</p>
        <div className="api-provider-body">
          <div className="api-provider-config">
            <h3>连接与路由</h3>
            <dl className="integration-meta"><div><dt><Server size={14} />模型</dt><dd>{provider.model || '待配置'}</dd></div><div><dt><Braces size={14} />检查地址</dt><dd>{provider.healthUrl || '未配置'}</dd></div><div><dt><LockKeyhole size={14} />凭据</dt><dd>{provider.credential}</dd></div></dl>
            <div className="integration-endpoint"><span>API 服务端路由</span><code>{provider.endpoint}</code></div>
            <div className="api-provider-queue"><div><span>运行 / 并发</span><strong>{queue.running} / {queue.limit}</strong></div><div><span>排队任务</span><strong>{queue.queued}</strong></div><div><span>每分钟上限</span><strong>{queue.rpm}</strong></div></div>
            <div className={`integration-check-state status-${provider.disabledAt ? 'pending' : provider.status}`}>{!provider.disabledAt && provider.status === 'connected' ? <CheckCircle2 size={17} /> : <CircleDashed size={17} />}<div><strong>{provider.disabledAt ? 'API 已停用' : provider.statusMessage}</strong><p>{provider.disabledAt ? '停用期间不能绑定 Skill、新建任务、读取执行凭据或检测连接；点击“启用”即可恢复。' : provider.lastCheckedAt ? `${provider.httpStatus ? `HTTP ${provider.httpStatus} · ` : ''}${provider.latencyMs !== null ? `${provider.latencyMs} ms · ` : ''}${checkedAtLabel(provider.lastCheckedAt)}` : '完成健康检查 URL 与服务端密钥配置后，点击“检测连接”。'}</p></div></div>
          </div>
          <div className="api-provider-skills">
            <div className="api-provider-skills-title"><h3>挂载的 Skills</h3><span>{bindings.length} 个</span></div>
            {bindings.map((integration) => {
              const skill = skillFor(integration)
              return <div className="api-skill-binding" key={integration.id}>
                <div className="api-skill-binding-head"><div><strong>{skill?.displayName ?? integration.fallbackSkillName}</strong><small>{integration.capability}</small></div><span className={`integration-status status-${integration.status}`}>{statusLabels[integration.status]}</span></div>
                <div className="api-skill-binding-route"><b>{skill ? `Registry v${skill.latestVersion.version}` : '尚未绑定 Registry Skill'}</b><code>{integration.endpoint}</code></div>
              </div>
            })}
            {!bindings.length && <p className="api-provider-empty">还没有挂载 Skill，可在 Skill 管理中选择这个 API。</p>}
          </div>
        </div>
      </article>
    })}</div>

    <section className="local-integration-section">
      <div className="section-title"><div><h2>本地 Skills</h2><p>这些能力不经过外部 API，单独保留本地执行路由。</p></div><span className="soft-badge"><Clock3 size={14} />{localQueue.running}/{localQueue.limit} 运行 · {localQueue.queued} 排队</span></div>
      <div className="local-integration-list">{localIntegrations.map((integration) => <div className="local-integration-row" key={integration.id}><Database size={17} /><div><strong>{skillFor(integration)?.displayName ?? integration.fallbackSkillName}</strong><small>{integration.capability}</small></div><code>{integration.endpoint}</code><span className="integration-status status-local">{statusLabels[integration.status]}</span></div>)}</div>
    </section>

    <div className="integration-flow"><div className="section-title"><div><h2>统一接入路径</h2><p>Skill 不需要知道密钥，只通过服务端路由调用各自服务商。</p></div></div><div className="integration-flow-track"><div><Database size={18} /><span><strong>Skill Registry</strong><small>绑定不可变版本</small></span></div><ArrowRight size={16} /><div><CloudCog size={18} /><span><strong>API Router</strong><small>按 Skill 选择服务商</small></span></div><ArrowRight size={16} /><div><PlugZap size={18} /><span><strong>Provider</strong><small>内置或自行新增的 API</small></span></div><ArrowRight size={16} /><div><CheckCircle2 size={18} /><span><strong>Worker / Storage</strong><small>执行、文件与状态回写</small></span></div></div></div>
  </section>
}
