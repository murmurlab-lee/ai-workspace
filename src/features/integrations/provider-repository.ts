import type { Repository } from '../../lib/repository-state'
import { apiProviders } from './data'
import type { ApiProvider } from './types'

const STORAGE_KEY = 'atelier-demo-api-providers-v2'

export class LocalApiProviderRepository implements Repository<ApiProvider[]> {
  read(fallback: ApiProvider[]): ApiProvider[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (!saved) return fallback
      const providers = (JSON.parse(saved) as ApiProvider[]).map((provider) => ({
        ...provider,
        maxConcurrent: provider.maxConcurrent ?? apiProviders.find((item) => item.id === provider.id)?.maxConcurrent ?? 1,
        requestsPerMinute: provider.requestsPerMinute ?? apiProviders.find((item) => item.id === provider.id)?.requestsPerMinute ?? 60,
        disabledAt: provider.disabledAt ?? null,
      }))
      const existing = new Set(providers.map((provider) => provider.id))
      return [...providers, ...apiProviders.filter((provider) => !existing.has(provider.id))]
    } catch {
      return fallback
    }
  }

  write(providers: ApiProvider[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(providers)) } catch { /* Keep metadata available in memory. */ }
  }
}

export const localApiProviderRepository = new LocalApiProviderRepository()
