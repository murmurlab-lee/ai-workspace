import type { Repository } from '../../lib/repository-state'
import type { ActivityRecord } from './types'

const STORAGE_KEY = 'atelier-demo-activity-v1'

export class LocalActivityRepository implements Repository<ActivityRecord[]> {
  read(fallback: ActivityRecord[]): ActivityRecord[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      return saved ? JSON.parse(saved) as ActivityRecord[] : fallback
    } catch {
      return fallback
    }
  }

  write(records: ActivityRecord[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records.slice(0, 500))) } catch { /* Keep in-memory state available. */ }
  }
}

export const localActivityRepository = new LocalActivityRepository()
