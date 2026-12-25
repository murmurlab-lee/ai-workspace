import { useState, type FormEvent } from 'react'
import { AlertCircle, ArrowRight, LoaderCircle, ShieldCheck } from 'lucide-react'
import type { ApiProvider, ApiProviderInput } from './types'

export function ApiProviderForm({ provider, teamMode, onCancel, onSubmit }: {
  provider?: ApiProvider
  teamMode: boolean
  onCancel: () => void
  onSubmit: (input: ApiProviderInput) => void | Promise<void>
}) {
  const [input, setInput] = useState<ApiProviderInput>({
    name: provider?.name ?? '',
    service: provider?.service ?? '',
    model: provider?.model ?? '',
    healthUrl: provider?.healthUrl ?? '',
    baseUrl: provider?.baseUrl ?? '',
    endpoint: provider?.endpoint ?? '/api/providers/',
    credentialEnv: provider?.credentialEnv ?? '',
    apiKey: '',
    maxConcurrent: provider?.maxConcurrent ?? 1,
    requestsPerMinute: provider?.requestsPerMinute ?? 60,
    description: provider?.description ?? '',
  })
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const update = <K extends keyof ApiProviderInput>(key: K, value: ApiProviderInput[K]) => setInput((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const url = new URL(input.healthUrl)
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('健康检查 URL 仅支持 HTTP／HTTPS。')
      if (!/^\/api\/providers\/[a-z0-9][a-z0-9-]*$/i.test(input.endpoint)) throw new Error('服务端路由需使用 /api/providers/provider-name 格式。')
      if (input.credentialEnv && (!/^[A-Z][A-Z0-9_]*$/.test(input.credentialEnv) || !input.credentialEnv.endsWith('_API_KEY'))) throw new Error('环境变量名需使用大写字母、数字和下划线，并以 _API_KEY 结尾。')
      await onSubmit(input)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'API 配置无效。')
    } finally {
      setSubmitting(false)
    }
  }

  return <form className="task-form" onSubmit={submit}>
    <div className="field-row"><label className="field"><span>API 名称<b>*</b></span><input autoFocus required value={input.name} onChange={(event) => update('name', event.target.value)} placeholder="例如：Kimi" /></label><label className="field"><span>服务类型<b>*</b></span><input required value={input.service} onChange={(event) => update('service', event.target.value)} placeholder="例如：模型网关" /></label></div>
    <label className="field"><span>模型名称</span><input value={input.model} onChange={(event) => update('model', event.target.value)} placeholder="例如：待配置模型版本" /></label>
    <div className="field-row"><label className="field"><span>最大并发数<b>*</b></span><input required type="number" min={1} max={100} step={1} value={input.maxConcurrent} onChange={(event) => update('maxConcurrent', Number(event.target.value))} /><small className="field-help">同一个 API 账号最多同时运行多少个任务。</small></label><label className="field"><span>每分钟请求上限<b>*</b></span><input required type="number" min={1} max={100000} step={1} value={input.requestsPerMinute} onChange={(event) => update('requestsPerMinute', Number(event.target.value))} /><small className="field-help">达到上限后，剩余任务留在队列中等待下一分钟窗口。</small></label></div>
    <label className="field"><span>健康检查 URL<b>*</b></span><input required type="url" value={input.healthUrl} onChange={(event) => update('healthUrl', event.target.value)} placeholder="https://provider.example.com/v1/models" /><small className="field-help">服务端会向这个地址发送 GET 请求；2xx 才标记为已连接。</small></label>
    <label className="field"><span>真实 API 基地址</span><input type="url" value={input.baseUrl ?? ''} onChange={(event) => update('baseUrl', event.target.value)} placeholder="https://api.moonshot.cn/v1" /><small className="field-help">Worker 调用模型时使用，例如 OpenAI 兼容服务的 /v1 根地址；只保留健康检查时可为空。</small></label>
    <label className="field"><span>服务端路由<b>*</b></span><input required value={input.endpoint} onChange={(event) => update('endpoint', event.target.value)} placeholder="/api/providers/provider-name" /></label>
    {teamMode && <label className="field"><span>API Key</span><input type="password" autoComplete="new-password" value={input.apiKey ?? ''} onChange={(event) => update('apiKey', event.target.value)} placeholder={provider?.credentialConfigured ? '已保存加密密钥；留空则保持不变' : '可选：粘贴 API Key'} /><small className="field-help">直接填写时由服务端加密保存；编辑已有密钥时留空即可保留。</small></label>}
    <label className="field"><span>{teamMode ? '或密钥环境变量名' : '密钥环境变量名'}</span><input value={input.credentialEnv} onChange={(event) => update('credentialEnv', event.target.value.toUpperCase())} placeholder="例如：KIMI_API_KEY" /><small className="field-help">只填写变量名。公开健康检查可留空；变量值需在启动工作台的服务端环境中配置。</small></label>
    <label className="field"><span>说明</span><textarea rows={3} value={input.description} onChange={(event) => update('description', event.target.value)} placeholder="说明这个 API 用于哪些能力。" /></label>
    <div className="form-note"><ShieldCheck size={16} /><span>{teamMode ? 'API Key 只提交到服务端并加密保存，不写入 localStorage，也不会通过管理接口返回。检测请求由服务端发起。' : '密钥由本地服务端环境变量读取，不会写入网页、localStorage 或检测结果。Demo 不提供服务端 Provider 配置持久化。'}</span></div>
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" disabled={submitting} onClick={onCancel}>取消</button><button type="submit" className="button primary" disabled={submitting}>{submitting ? <LoaderCircle className="spin" size={15} /> : null}{submitting ? '正在保存…' : provider ? '保存 API' : '新增 API'}{!submitting && <ArrowRight size={15} />}</button></div>
  </form>
}
