import type { Repository } from '../../lib/repository-state'
import type { Member } from './types'
import { normalizeMembers } from './utils'

const STORAGE_KEY = 'atelier-demo-members-v5'

export class LocalMemberRepository implements Repository<Member[]> {
  read(fallback: Member[]): Member[] {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('atelier-demo-members-v4') ?? localStorage.getItem('atelier-demo-members-v3')
      return normalizeMembers(saved ? JSON.parse(saved) as Member[] : fallback)
    } catch {
      return normalizeMembers(fallback)
    }
  }

  write(members: Member[]) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(members)) } catch { /* Keep in-memory state available. */ }
  }
}

export const localMemberRepository = new LocalMemberRepository()
