export type AccessRole = 'admin' | 'member'

export interface Member {
  id: string
  name: string
  username?: string
  initials: string
  role: string
  accessRole: AccessRole
  isOwner?: boolean
  used: number
  limit: number
  baseTasks: number
  lastActive: string
}

export interface MemberRef {
  id: string
  name: string
}

export interface SessionContext {
  currentMemberId: string
  workspaceId: string
}
