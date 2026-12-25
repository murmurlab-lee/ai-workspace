import type { AccessRole, Member } from './types'

export interface DemoMemberInput {
  displayName: string
  username: string
  jobTitle?: string
  password: string
  accessRole: AccessRole
}

export function buildDemoMember(input: DemoMemberInput, existing: Member[], canCreateAdmin: boolean): Member {
  const name = input.displayName.trim()
  if (!name || name.length > 40) throw new Error('姓名需为 1–40 个字符。')
  const username = input.username.trim().toLowerCase()
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new Error('用户名需为 3–32 位字母、数字、点、下划线或连字符。')
  if (existing.some((member) => member.username?.toLowerCase() === username)) throw new Error('登录用户名已存在。')
  if (input.password.length < 8 || input.password.length > 128) throw new Error('初始密码需为 8–128 个字符。')
  if (input.accessRole === 'admin' && !canCreateAdmin) throw new Error('只有超级管理员可以创建管理员。')
  return {
    id: `member-${globalThis.crypto.randomUUID()}`,
    username,
    name,
    initials: name.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase(),
    role: input.jobTitle?.trim().slice(0, 40) || '设计成员',
    accessRole: input.accessRole === 'admin' ? 'admin' : 'member',
    isOwner: false,
    used: 0,
    limit: 120,
    baseTasks: 0,
    lastActive: new Date().toISOString(),
  }
}
