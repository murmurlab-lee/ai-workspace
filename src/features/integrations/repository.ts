import type { Repository } from '../../lib/repository-state'
import { initialIntegrations } from './data'
import type { ApiIntegration, ApiProviderId } from './types'

const STORAGE_KEY = 'atelier-demo-integrations-v1'
const legacyProviderIds: Record<string, ApiProviderId | null> = {
  '本地 Registry': null,
  'Kimi AgentGW': 'kimi',
  Seedance: 'seedance',
  'Nano Banana': 'nano-banana',
}

export class LocalIntegrationRepository implements Repository<ApiIntegration[]> {
  read(fallback: ApiIntegration[]): ApiIntegration[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (!saved) return fallback
      const integrations = (JSON.parse(saved) as ApiIntegration[]).map((integration) => ({
        ...integration,
        providerId: integration.providerId ?? legacyProviderIds[integration.provider] ?? null,
      }))
      const existing = new Set(integrations.map((integration) => integration.id))
      return [...integrations, ...initialIntegrations.filter((integration) => !existing.has(integration.id))]
    } catch {
      return fallback
    }
  }

  write(integrations: ApiIntegration[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(integrations)) } catch { /* Keep metadata available in memory. */ }
  }
}

export const localIntegrationRepository = new LocalIntegrationRepository()
