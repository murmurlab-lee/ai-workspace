import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiClient } from '../../api/client'
import { useRepositoryState } from '../../lib/repository-state'
import type { SkillSummary } from '../../registry/types'
import { apiProviders, initialIntegrations } from './data'
import { localIntegrationRepository } from './repository'
import { localApiProviderRepository } from './provider-repository'
import type { ApiConnectionResult, ApiIntegration, ApiProvider, ApiProviderInput, SkillProviderRoute } from './types'

const credentialLabel = (credentialEnv: string) => credentialEnv ? `服务端环境变量 ${credentialEnv}` : '无需服务端密钥环境变量'

interface IntegrationSnapshot {
  providers: ApiProvider[]
  integrations: ApiIntegration[]
  routes: SkillProviderRoute[]
}

const emptySnapshot: IntegrationSnapshot = { providers: [], integrations: [], routes: [] }

function localBinding(skill: SkillSummary): ApiIntegration {
  return {
    id: `integration-${skill.id}`,
    providerId: null,
    skillId: skill.id,
    fallbackSkillName: skill.displayName,
    capability: skill.category,
    provider: '本地 Registry',
    model: '本地模拟工作流',
    status: 'local',
    endpoint: `local://${skill.id}`,
    credential: '无需外部 API 密钥',
    description: '由本地 Registry 和模拟任务引擎执行。',
  }
}

export function useIntegrations(teamMode = false, isAdmin = true, skills: SkillSummary[] = []) {
  const [localIntegrations, setLocalIntegrations] = useRepositoryState(localIntegrationRepository, () => initialIntegrations.map((integration) => ({ ...integration })))
  const [localProviders, setLocalProviders] = useRepositoryState(localApiProviderRepository, () => apiProviders.map((provider) => ({ ...provider })))
  const [serverSnapshot, setServerSnapshot] = useState<IntegrationSnapshot>(emptySnapshot)
  const [localRoutes, setLocalRoutes] = useState<SkillProviderRoute[]>([])
  const [loading, setLoading] = useState(teamMode && isAdmin)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    if (!teamMode || !isAdmin) return
    try {
      const snapshot = await apiClient.request<IntegrationSnapshot>('/integrations')
      setServerSnapshot(snapshot)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Provider 配置读取失败。')
      throw reason
    }
  }, [teamMode, isAdmin])

  useEffect(() => {
    if (!teamMode || !isAdmin) return
    let active = true
    void apiClient.request<IntegrationSnapshot>('/integrations').then((snapshot) => {
      if (active) {
        setServerSnapshot(snapshot)
        setError('')
      }
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Provider 配置读取失败。')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [teamMode, isAdmin])

  const providers = teamMode ? serverSnapshot.providers : localProviders
  const integrations = useMemo(() => {
    if (!teamMode) return localIntegrations
    const boundSkillIds = new Set(serverSnapshot.integrations.map((integration) => integration.skillId))
    return [
      ...serverSnapshot.integrations,
      ...skills.filter((skill) => !boundSkillIds.has(skill.id)).map(localBinding),
    ]
  }, [teamMode, localIntegrations, serverSnapshot.integrations, skills])

  const syncBindings = (provider: ApiProvider) => {
    setLocalIntegrations((current) => current.map((integration) => integration.providerId === provider.id ? {
      ...integration,
      provider: provider.name,
      model: provider.model,
      credential: provider.credential,
      status: !provider.disabledAt && provider.status === 'connected' ? 'connected' : !provider.disabledAt && provider.status === 'reserved' ? 'reserved' : 'pending',
    } : integration))
  }

  const saveProvider = async (input: ApiProviderInput, providerId?: string) => {
    if (teamMode) {
      const provider = await apiClient.request<ApiProvider>(providerId ? `/integrations/providers/${encodeURIComponent(providerId)}` : '/integrations/providers', {
        method: providerId ? 'PATCH' : 'POST',
        body: JSON.stringify(input),
      })
      await refresh()
      return provider
    }
    const clean: ApiProviderInput = {
      ...input,
      name: input.name.trim(),
      service: input.service.trim(),
      model: input.model.trim(),
      healthUrl: input.healthUrl.trim(),
      baseUrl: input.baseUrl?.trim() ?? '',
      endpoint: input.endpoint.trim(),
      credentialEnv: input.credentialEnv.trim(),
      description: input.description.trim(),
      maxConcurrent: Math.trunc(input.maxConcurrent),
      requestsPerMinute: Math.trunc(input.requestsPerMinute),
    }
    if (!clean.name || !clean.service || !clean.endpoint || !clean.healthUrl) throw new Error('请填写 API 名称、服务类型、服务端路由和健康检查 URL。')
    if (!Number.isFinite(clean.maxConcurrent) || clean.maxConcurrent < 1 || clean.maxConcurrent > 100) throw new Error('最大并发数需为 1–100 的整数。')
    if (!Number.isFinite(clean.requestsPerMinute) || clean.requestsPerMinute < 1 || clean.requestsPerMinute > 100_000) throw new Error('每分钟请求上限需为 1–100000 的整数。')
    if (providers.some((provider) => provider.id !== providerId && (provider.name.toLowerCase() === clean.name.toLowerCase() || provider.endpoint === clean.endpoint))) {
      throw new Error('API 名称或服务端路由已存在。')
    }
    const previous = providers.find((provider) => provider.id === providerId)
    if (providerId && !previous) throw new Error('未找到要编辑的 API。')
    const provider: ApiProvider = {
      ...clean,
      baseUrl: clean.baseUrl ?? '',
      id: providerId ?? `api-${Date.now().toString(36)}`,
      credential: credentialLabel(clean.credentialEnv),
      credentialConfigured: false,
      status: 'pending',
      lastCheckedAt: null,
      latencyMs: null,
      httpStatus: null,
      statusMessage: '配置已保存，尚未检测',
      description: clean.description || '自定义 API 服务。',
      disabledAt: previous?.disabledAt ?? null,
    }
    setLocalProviders((current) => previous ? current.map((item) => item.id === provider.id ? provider : item) : [...current, provider])
    syncBindings(provider)
    return provider
  }

  const setProviderDisabled = async (provider: ApiProvider, disabled: boolean) => {
    if (teamMode) {
      const next = await apiClient.request<ApiProvider>(`/integrations/providers/${encodeURIComponent(provider.id)}/status`, {
        method: 'PATCH', body: JSON.stringify({ disabled }),
      })
      await refresh()
      return next
    }
    const next = { ...provider, disabledAt: disabled ? new Date().toISOString() : null }
    setLocalProviders((current) => current.map((item) => item.id === provider.id ? next : item))
    syncBindings(next)
    setLocalRoutes((current) => current.map((route) => route.providerId === provider.id ? { ...route, status: disabled ? 'pending' : route.status } : route))
    return next
  }

  const deleteProvider = async (provider: ApiProvider) => {
    if (teamMode) {
      await apiClient.request(`/integrations/providers/${encodeURIComponent(provider.id)}`, { method: 'DELETE' })
      await refresh()
      return
    }
    setLocalProviders((current) => current.filter((item) => item.id !== provider.id))
    setLocalRoutes((current) => current.filter((route) => route.providerId !== provider.id))
    setLocalIntegrations((current) => current.map((integration) => integration.providerId === provider.id ? {
      ...integration,
      providerId: null,
      provider: '本地 Registry',
      model: '本地模拟工作流',
      status: 'local',
      endpoint: `local://${integration.skillId ?? integration.id}`,
      credential: '无需外部 API 密钥',
      description: '原 API 已删除，当前演示路由已解除。',
    } : integration))
  }

  const testProvider = async (provider: ApiProvider) => {
    if (provider.disabledAt) throw new Error('这个 API 已停用，请先重新启用再检测连接。')
    if (teamMode) {
      const result = await apiClient.request<ApiConnectionResult>(`/integrations/providers/${encodeURIComponent(provider.id)}/test`, { method: 'POST', body: '{}' })
      await refresh()
      return result
    }
    const message = 'Demo 模式不提供外部连接检测；请在 Team 模式保存 Provider 后由管理员检测。'
    setLocalProviders((current) => current.map((item) => item.id === provider.id ? { ...item, status: 'error', statusMessage: message, lastCheckedAt: null } : item))
    throw new Error(message)
  }

  const bindSkill = async (skill: SkillSummary, providerId: string | null, role?: string) => {
    if (teamMode) {
      const snapshot = await apiClient.request<IntegrationSnapshot>(`/integrations/skills/${encodeURIComponent(skill.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ providerId, fallbackSkillName: skill.displayName, capability: skill.category, role }),
      })
      setServerSnapshot(snapshot)
      setError('')
      return
    }
    const provider = providers.find((item) => item.id === providerId) ?? null
    if (provider?.disabledAt) throw new Error('所选 API 已停用，请先由超级管理员重新启用。')
    if (role) {
      if (!provider) throw new Error('用途路由需要选择一个 API。')
      const route: SkillProviderRoute = { id: `route-${skill.id}-${role}`, skillId: skill.id, role, providerId: provider.id, provider: provider.name, model: provider.model, status: provider.status === 'connected' ? 'connected' : provider.status === 'reserved' ? 'reserved' : 'pending' }
      setLocalRoutes((current) => [...current.filter((item) => !(item.skillId === skill.id && item.role === role)), route])
      return
    }
    setLocalIntegrations((current) => {
      const existing = current.find((integration) => integration.skillId === skill.id)
      const binding: ApiIntegration = {
        id: existing?.id ?? `integration-${skill.id}`,
        providerId: provider?.id ?? null,
        skillId: skill.id,
        fallbackSkillName: skill.displayName,
        capability: existing?.capability ?? skill.category,
        provider: provider?.name ?? '本地 Registry',
        model: provider?.model ?? '本地模拟工作流',
        status: provider ? provider.status === 'connected' ? 'connected' : provider.status === 'reserved' ? 'reserved' : 'pending' : 'local',
        endpoint: provider ? `/api/integrations/${skill.id}` : `local://${skill.id}`,
        credential: provider?.credential ?? '无需外部 API 密钥',
        description: provider ? `通过 ${provider.name} 的服务端路由执行。` : '由本地 Registry 和模拟任务引擎执行。',
      }
      return existing ? current.map((integration) => integration.id === existing.id ? binding : integration) : [...current, binding]
    })
  }

  return {
    integrations,
    providers,
    routes: teamMode ? serverSnapshot.routes : localRoutes,
    saveProvider,
    setProviderDisabled,
    deleteProvider,
    testProvider,
    bindSkill,
    loading: teamMode && isAdmin ? loading : false,
    error: teamMode && isAdmin ? error : '',
  }
}
