import type { Repository } from '../../lib/repository-state'
import type { TeamQuotaSettings } from './types'

const STORAGE_KEY = 'atelier-demo-team-quota-v1'

function validNumber(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback
}

export class LocalTeamQuotaRepository implements Repository<TeamQuotaSettings> {
  read(fallback: TeamQuotaSettings): TeamQuotaSettings {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<TeamQuotaSettings> | null
      if (!saved) return fallback
      return {
        totalLimit: validNumber(saved.totalLimit, fallback.totalLimit),
        tokensPerPoint: validNumber(saved.tokensPerPoint, fallback.tokensPerPoint),
      }
    } catch {
      return fallback
    }
  }

  write(settings: TeamQuotaSettings) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch { /* Keep in-memory state available. */ }
  }
}

export const localTeamQuotaRepository = new LocalTeamQuotaRepository()
