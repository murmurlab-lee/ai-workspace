import { randomUUID } from 'node:crypto'
import type { Member } from '../../src/features/members/types.ts'
import type { ApiConnectionResult, ApiIntegration, ApiProvider, ApiProviderInput, ApiProviderStatus, IntegrationStatus, SkillProviderRoute } from '../../src/features/integrations/types.ts'
import type { SkillProviderContext } from '../../packages/skill-sdk/index.ts'
import type { AppDatabase } from '../db/index.ts'
import { HttpError } from '../http.ts'
import type { ProviderSecretBox } from './secrets.ts'
import { parseProviderUrl, type NetworkSafetyOptions } from '../network-safety.ts'
import { safeProviderFetch } from '../provider-fetch.ts'
import { assertAllowedProviderSecretName } from './secret-policy.ts'

interface ProviderRow {
  id: string
  name: string
  service: string
  model: string
  health_url: string
  base_url: string
  endpoint: string
  credential_env: string
  credential_ciphertext: string
  max_concurrent: number
  requests_per_minute: number
  status: ApiProviderStatus
  last_checked_at: string | null
  latency_ms: number | null
  http_status: number | null
  status_message: string
  description: string
  created_at: string
  updated_at: string
  disabled_at: string | null
}

interface BindingRow {
  id: string
  provider_id: string | null
  skill_id: string
  fallback_skill_name: string
  capability: string
}

function requireAdmin(actor: Member) {
  if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有管理员权限。')
}

function requireSuperAdmin(actor: Member) {
  if (!actor.isOwner) throw new HttpError(403, '只有超级管理员可以停用、启用或删除 API。')
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function cleanInput(input: ApiProviderInput, network: NetworkSafetyOptions) {
  const clean = {
    name: text(input.name),
    service: text(input.service),
    model: text(input.model),
    healthUrl: text(input.healthUrl),
    baseUrl: text(input.baseUrl),
    endpoint: text(input.endpoint),
    credentialEnv: text(input.credentialEnv),
    maxConcurrent: Number(input.maxConcurrent),
    requestsPerMinute: Number(input.requestsPerMinute),
    description: text(input.description) || '自定义 API 服务。',
  }
  if (!clean.name || !clean.service || !clean.healthUrl || !clean.endpoint) throw new HttpError(400, '请填写 API 名称、服务类型、健康检查 URL 和服务端路由。')
  if (clean.name.length > 80 || clean.service.length > 100 || clean.model.length > 160 || clean.description.length > 1000) throw new HttpError(400, 'Provider 文本配置过长。')
  parseProviderUrl(clean.healthUrl, '健康检查 URL', network)
  if (clean.baseUrl) {
    const baseUrl = parseProviderUrl(clean.baseUrl, 'API 基地址', network)
    if (baseUrl.search || baseUrl.hash) throw new HttpError(400, 'API 基地址不能包含查询参数或锚点。')
    clean.baseUrl = clean.baseUrl.replace(/\/$/, '')
  }
  if (!/^\/api\/providers\/[a-z0-9][a-z0-9-]*$/i.test(clean.endpoint)) throw new HttpError(400, '服务端路由需使用 /api/providers/provider-name 格式。')
  assertAllowedProviderSecretName(clean.credentialEnv)
  if (!Number.isInteger(clean.maxConcurrent) || clean.maxConcurrent < 1 || clean.maxConcurrent > 100) throw new HttpError(400, '最大并发数需为 1–100 的整数。')
  if (!Number.isInteger(clean.requestsPerMinute) || clean.requestsPerMinute < 1 || clean.requestsPerMinute > 100_000) throw new HttpError(400, '每分钟请求上限需为 1–100000 的整数。')
  const apiKey = text(input.apiKey)
  if (apiKey.length > 8192) throw new HttpError(400, 'API Key 长度无效。')
  return { clean, apiKey }
}

export class ProviderService {
  private readonly database: AppDatabase
  private readonly secrets: ProviderSecretBox
  private readonly fetcher: typeof fetch
  private readonly network: NetworkSafetyOptions

  constructor(database: AppDatabase, secrets: ProviderSecretBox, fetcher: typeof fetch = fetch, network: NetworkSafetyOptions = {}) {
    this.database = database
    this.secrets = secrets
    this.fetcher = fetcher
    this.network = network
  }

  private row(id: string) {
    return this.database.connection.prepare('SELECT * FROM api_providers WHERE id = ?').get(id) as unknown as ProviderRow | undefined
  }

  private publicProvider(row: ProviderRow): ApiProvider {
    const credentialConfigured = Boolean(row.credential_ciphertext)
    return {
      id: row.id,
      name: row.name,
      service: row.service,
      model: row.model,
      healthUrl: row.health_url,
      baseUrl: row.base_url ?? '',
      endpoint: row.endpoint,
      credentialEnv: row.credential_env,
      credential: credentialConfigured ? '服务端加密密钥已保存' : row.credential_env ? `服务端环境变量 ${row.credential_env}` : '未配置密钥',
      credentialConfigured,
      maxConcurrent: row.max_concurrent,
      requestsPerMinute: row.requests_per_minute,
      status: row.status,
      lastCheckedAt: row.last_checked_at,
      latencyMs: row.latency_ms,
      httpStatus: row.http_status,
      statusMessage: row.status_message,
      description: row.description,
      disabledAt: row.disabled_at ?? null,
    }
  }

  private providers() {
    return this.database.connection.prepare('SELECT * FROM api_providers ORDER BY created_at').all() as unknown as ProviderRow[]
  }

  list(): { providers: ApiProvider[]; integrations: ApiIntegration[]; routes: SkillProviderRoute[] } {
    const providerRows = this.providers()
    const providers = providerRows.map((row) => this.publicProvider(row))
    const providerMap = new Map(providerRows.map((row) => [row.id, row]))
    const bindings = this.database.connection.prepare('SELECT * FROM skill_integrations ORDER BY created_at').all() as unknown as BindingRow[]
    const integrations = bindings.map((row) => {
      const provider = row.provider_id ? providerMap.get(row.provider_id) : undefined
      const status: IntegrationStatus = !row.provider_id ? 'local' : !provider?.disabled_at && provider?.status === 'connected' ? 'connected' : !provider?.disabled_at && provider?.status === 'reserved' ? 'reserved' : 'pending'
      return {
        id: row.id,
        providerId: provider?.id ?? null,
        skillId: row.skill_id,
        fallbackSkillName: row.fallback_skill_name,
        capability: row.capability,
        provider: provider?.name ?? '本地 Registry',
        model: provider?.model ?? '本地模拟工作流',
        status,
        endpoint: provider ? `/api/integrations/${row.skill_id}` : `local://${row.skill_id}`,
        credential: provider ? this.publicProvider(provider).credential : '无需外部 API 密钥',
        description: provider ? `通过 ${provider.name} 的服务端路由执行。` : '由本地 Registry 和模拟任务引擎执行。',
      }
    })
    const routeRows = this.database.connection.prepare('SELECT * FROM skill_provider_routes ORDER BY created_at').all() as unknown as Array<{ id: string; skill_id: string; role: string; provider_id: string }>
    const routes = routeRows.map((row) => {
      const provider = providerMap.get(row.provider_id)
      if (!provider) throw new HttpError(500, 'Skill 的 API 用途路由引用了不存在的 Provider。')
      const status: IntegrationStatus = !provider.disabled_at && provider.status === 'connected' ? 'connected' : !provider.disabled_at && provider.status === 'reserved' ? 'reserved' : 'pending'
      return { id: row.id, skillId: row.skill_id, role: row.role, providerId: provider.id, provider: provider.name, model: provider.model, status }
    })
    return { providers, integrations, routes }
  }

  save(actor: Member, input: ApiProviderInput, providerId?: string) {
    requireAdmin(actor)
    const { clean, apiKey } = cleanInput(input, this.network)
    const previous = providerId ? this.row(providerId) : undefined
    if (providerId && !previous) throw new HttpError(404, '未找到要编辑的 API。')
    const credentialEnv = apiKey ? '' : clean.credentialEnv || previous?.credential_env || ''
    if (credentialEnv && !actor.isOwner) {
      throw new HttpError(403, '部署方环境变量凭据及其 Provider 配置只能由超级管理员管理。')
    }
    const previousBaseOrigin = previous?.base_url ? new URL(previous.base_url).origin : ''
    const nextBaseOrigin = clean.baseUrl ? new URL(clean.baseUrl).origin : ''
    const originChanged = previous && (
      new URL(previous.health_url).origin !== new URL(clean.healthUrl).origin
      || Boolean(nextBaseOrigin && nextBaseOrigin !== (previousBaseOrigin || new URL(previous.health_url).origin))
    )
    if (originChanged && !apiKey && (previous.credential_ciphertext || previous.credential_env)) {
      throw new HttpError(400, 'API 服务 Origin 已变化；为防止旧密钥发往新服务，请重新输入 API Key。')
    }
    const duplicate = this.database.connection.prepare('SELECT id FROM api_providers WHERE id != ? AND (name = ? COLLATE NOCASE OR endpoint = ?)').get(providerId ?? '', clean.name, clean.endpoint)
    if (duplicate) throw new HttpError(409, 'API 名称或服务端路由已存在。')
    const now = new Date().toISOString()
    const id = previous?.id ?? `api-${randomUUID()}`
    const credentialCiphertext = apiKey ? this.secrets.encrypt(apiKey) : clean.credentialEnv ? '' : previous?.credential_ciphertext ?? ''
    this.database.connection.prepare(`INSERT INTO api_providers (
      id, name, service, model, health_url, base_url, endpoint, credential_env, credential_ciphertext,
      max_concurrent, requests_per_minute, status, last_checked_at, latency_ms, http_status,
      status_message, description, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, service = excluded.service, model = excluded.model,
      health_url = excluded.health_url, base_url = excluded.base_url, endpoint = excluded.endpoint,
      credential_env = excluded.credential_env, credential_ciphertext = excluded.credential_ciphertext,
      max_concurrent = excluded.max_concurrent, requests_per_minute = excluded.requests_per_minute,
      status = 'pending', last_checked_at = NULL, latency_ms = NULL, http_status = NULL,
      status_message = excluded.status_message, description = excluded.description, updated_at = excluded.updated_at`)
      .run(id, clean.name, clean.service, clean.model, clean.healthUrl, clean.baseUrl, clean.endpoint, credentialEnv, credentialCiphertext,
        clean.maxConcurrent, clean.requestsPerMinute, '配置已保存，尚未检测', clean.description, previous?.created_at ?? now, now)
    return this.publicProvider(this.row(id)!)
  }

  setDisabled(actor: Member, providerId: string, disabled: boolean) {
    requireSuperAdmin(actor)
    const provider = this.row(providerId)
    if (!provider) throw new HttpError(404, 'API Provider 不存在。')
    this.database.connection.prepare('UPDATE api_providers SET disabled_at = ?, updated_at = ? WHERE id = ?')
      .run(disabled ? new Date().toISOString() : null, new Date().toISOString(), providerId)
    return this.publicProvider(this.row(providerId)!)
  }

  deleteProvider(actor: Member, providerId: string) {
    requireSuperAdmin(actor)
    const provider = this.row(providerId)
    if (!provider) throw new HttpError(404, 'API Provider 不存在。')
    this.database.transaction((database) => {
      const active = database.prepare(`SELECT COUNT(*) AS count FROM queue_jobs q
        WHERE q.status IN ('queued', 'running', 'waiting_confirmation') AND (
          q.queue_key = ?
          OR EXISTS (SELECT 1 FROM skill_integrations si WHERE si.skill_id = q.skill_id AND si.provider_id = ?)
          OR EXISTS (SELECT 1 FROM skill_provider_routes sr WHERE sr.skill_id = q.skill_id AND sr.provider_id = ?)
        )`).get(providerId, providerId, providerId) as { count: number }
      if (active.count > 0) throw new HttpError(409, '这个 API 仍被排队、运行或待确认任务使用，请先等待任务结束，再删除配置。')
      const queueBindings = database.prepare('SELECT id, payload_json FROM queue_integrations WHERE provider_id = ?').all(providerId) as unknown as Array<{ id: string; payload_json: string }>
      for (const binding of queueBindings) {
        const integration = JSON.parse(binding.payload_json) as ApiIntegration
        const local: ApiIntegration = {
          ...integration,
          providerId: null,
          provider: '本地 Registry',
          model: '本地模拟工作流',
          status: 'local',
          endpoint: `local://${integration.skillId}`,
          credential: '无需外部 API 密钥',
          description: '原 API 已删除，当前服务端路由已解除。',
        }
        database.prepare('UPDATE queue_integrations SET provider_id = NULL, payload_json = ? WHERE id = ?').run(JSON.stringify(local), binding.id)
      }
      database.prepare('DELETE FROM queue_providers WHERE id = ?').run(providerId)
      database.prepare('DELETE FROM api_providers WHERE id = ?').run(providerId)
    })
  }

  bindSkill(actor: Member, input: { skillId: unknown; providerId: unknown; fallbackSkillName: unknown; capability?: unknown; role?: unknown }) {
    requireAdmin(actor)
    const skillId = text(input.skillId)
    const providerId = text(input.providerId)
    const fallbackSkillName = text(input.fallbackSkillName)
    if (!skillId || skillId.length > 160 || !fallbackSkillName || fallbackSkillName.length > 160) throw new HttpError(400, 'Skill 绑定信息无效。')
    const selectedProvider = providerId ? this.row(providerId) : undefined
    if (providerId && !selectedProvider) throw new HttpError(400, '所选 API 不存在。')
    if (selectedProvider?.disabled_at) throw new HttpError(409, '所选 API 已停用，请先由超级管理员重新启用。')
    const role = text(input.role)
    const now = new Date().toISOString()
    if (role) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(role) || !providerId) throw new HttpError(400, '用途路由需要有效的角色和 Provider。')
      const existingRoute = this.database.connection.prepare('SELECT id FROM skill_provider_routes WHERE skill_id = ? AND role = ?').get(skillId, role) as { id: string } | undefined
      this.database.connection.prepare(`INSERT INTO skill_provider_routes (id, skill_id, role, provider_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(skill_id, role) DO UPDATE SET provider_id = excluded.provider_id, updated_at = excluded.updated_at`)
        .run(existingRoute?.id ?? `route-${randomUUID()}`, skillId, role, providerId, now, now)
      return this.list()
    }
    const existing = this.database.connection.prepare('SELECT id FROM skill_integrations WHERE skill_id = ?').get(skillId) as { id: string } | undefined
    const id = existing?.id ?? `integration-${randomUUID()}`
    this.database.connection.prepare(`INSERT INTO skill_integrations (id, provider_id, skill_id, fallback_skill_name, capability, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(skill_id) DO UPDATE SET provider_id = excluded.provider_id, fallback_skill_name = excluded.fallback_skill_name,
      capability = excluded.capability, updated_at = excluded.updated_at`)
      .run(id, providerId || null, skillId, fallbackSkillName, text(input.capability).slice(0, 200), now, now)
    return this.list()
  }

  assertSkillRoutesEnabled(skillId: string) {
    const binding = this.database.connection.prepare('SELECT provider_id FROM skill_integrations WHERE skill_id = ?').get(skillId) as { provider_id: string | null } | undefined
    const provider = binding?.provider_id ? this.row(binding.provider_id) : undefined
    if (provider?.disabled_at) throw new HttpError(409, `${provider.name} 已停用，不能为这个 Skill 新建任务。`)
    const routes = this.database.connection.prepare(`SELECT p.name FROM skill_provider_routes sr
      JOIN api_providers p ON p.id = sr.provider_id
      WHERE sr.skill_id = ? AND p.disabled_at IS NOT NULL`).all(skillId)
    if (routes.length) throw new HttpError(409, `${String(routes[0].name)} 已停用，不能为这个 Skill 新建任务。`)
  }

  routeForSkill(skillId: string) {
    const binding = this.database.connection.prepare('SELECT provider_id FROM skill_integrations WHERE skill_id = ?').get(skillId) as { provider_id: string | null } | undefined
    const provider = binding?.provider_id ? this.row(binding.provider_id) : undefined
    const available = provider && !provider.disabled_at ? provider : undefined
    return { queueKey: available?.id ?? 'local', queueProviderName: available?.name ?? '本地 Registry' }
  }

  executionProviders(skillId: string, roles: readonly string[]): Record<string, SkillProviderContext> {
    const contexts: Record<string, SkillProviderContext> = {}
    for (const role of roles) {
      const route = this.database.connection.prepare('SELECT provider_id FROM skill_provider_routes WHERE skill_id = ? AND role = ?').get(skillId, role) as { provider_id: string } | undefined
      if (!route) throw new HttpError(400, `请先在 Skill 管理中为照明顾问绑定${role === 'vision' ? '视觉理解' : '夜景生图'} API。`)
      const provider = this.row(route.provider_id)
      if (!provider) throw new HttpError(400, '绑定的 API Provider 不存在。')
      if (provider.disabled_at) throw new HttpError(409, `${provider.name} 已停用，不能用于任务执行。`)
      if (!provider.base_url) throw new HttpError(400, `${provider.name} 尚未填写真实 API 基地址。`)
      contexts[role] = {
        id: provider.id,
        service: provider.service,
        model: provider.model,
        baseUrl: provider.base_url,
        resolveSecret: async () => {
          const secret = await this.credentialForExecution(provider.id)
          if (!secret) throw new HttpError(400, `${provider.name} 尚未配置 API Key。`)
          return secret
        },
      }
    }
    return contexts
  }

  async executionProviderCredentials(skillId: string, roles: readonly string[]) {
    const contexts = this.executionProviders(skillId, roles)
    const credentials: Record<string, { id: string; service: string; model?: string; baseUrl?: string; secret: string }> = {}
    for (const [role, context] of Object.entries(contexts)) {
      credentials[role] = {
        id: context.id,
        service: context.service,
        model: context.model,
        baseUrl: context.baseUrl,
        secret: await context.resolveSecret(''),
      }
    }
    return credentials
  }

  credentialForExecution(providerId: string) {
    const row = this.row(providerId)
    if (!row) throw new HttpError(404, 'API Provider 不存在。')
    if (row.disabled_at) throw new HttpError(409, `${row.name} 已停用，不能读取执行凭据。`)
    if (row.credential_ciphertext) return this.secrets.decrypt(row.credential_ciphertext)
    if (row.credential_env) {
      assertAllowedProviderSecretName(row.credential_env)
      const value = process.env[row.credential_env]
      if (!value) throw new HttpError(400, `服务端尚未配置环境变量 ${row.credential_env}。`)
      return value
    }
    return null
  }

  private recordCheck(id: string, result: ApiConnectionResult) {
    this.database.connection.prepare(`UPDATE api_providers SET status = ?, last_checked_at = ?, latency_ms = ?, http_status = ?, status_message = ?, updated_at = ? WHERE id = ?`)
      .run(result.connected ? 'connected' : 'error', result.checkedAt, result.latencyMs, result.httpStatus, result.message, result.checkedAt, id)
  }

  async test(actor: Member, providerId: string): Promise<ApiConnectionResult> {
    requireAdmin(actor)
    const row = this.row(providerId)
    if (!row) throw new HttpError(404, 'API Provider 不存在。')
    if (row.disabled_at) throw new HttpError(409, `${row.name} 已停用，请先重新启用再检测连接。`)
    const startedAt = performance.now()
    const checkedAt = new Date().toISOString()
    try {
      const apiKey = this.credentialForExecution(providerId)
      const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'Atelier-Local-Connection-Check/1.0' }
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`
      const externalResponse = await safeProviderFetch(row.health_url, {
        method: 'GET', headers, signal: AbortSignal.timeout(8_000),
      }, {
        ...this.network, label: '健康检查 URL', maxBytes: 64_000,
        secrets: apiKey ? [apiKey] : [], fetcher: this.fetcher,
      })
      void externalResponse.body?.cancel().catch(() => undefined)
      const result = {
        connected: externalResponse.ok,
        reachable: true,
        httpStatus: externalResponse.status,
        latencyMs: Math.round(performance.now() - startedAt),
        checkedAt,
        message: externalResponse.ok ? `HTTP ${externalResponse.status} · 连接正常` : `HTTP ${externalResponse.status} · 服务返回错误`,
      }
      this.recordCheck(providerId, result)
      return result
    } catch (reason) {
      const result = {
        connected: false,
        reachable: false,
        httpStatus: null,
        latencyMs: Math.round(performance.now() - startedAt),
        checkedAt,
        message: reason instanceof HttpError ? reason.message : reason instanceof Error && reason.name === 'TimeoutError' ? '连接超时（8 秒）' : '无法连接 Provider，请检查网络和健康检查地址。',
      }
      this.recordCheck(providerId, result)
      return result
    }
  }
}
