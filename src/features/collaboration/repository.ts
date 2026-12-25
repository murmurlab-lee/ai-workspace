import type { Repository } from '../../lib/repository-state'
import type { MentionNotification } from './types'

const STORAGE_KEY = 'atelier-demo-mentions-v2'

export class LocalNotificationRepository implements Repository<MentionNotification[]> {
  read(fallback: MentionNotification[]): MentionNotification[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('atelier-demo-mentions-v1')
      return saved ? (JSON.parse(saved) as Array<Omit<MentionNotification, 'trigger'> & { trigger?: MentionNotification['trigger'] }>).map((notification) => ({ ...notification, trigger: notification.trigger ?? 'manual' })) : fallback
    } catch {
      return fallback
    }
  }

  write(notifications: MentionNotification[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications)) } catch { /* Keep in-memory state available. */ }
  }
}

export const localNotificationRepository = new LocalNotificationRepository()
