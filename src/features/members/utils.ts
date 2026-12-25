import { initialMembers } from '../../data/demo'
import type { Member } from './types'
import { normalizeMembersWithBuiltIn } from './normalize'

export function normalizeMembers(saved: Member[]): Member[] {
  return normalizeMembersWithBuiltIn(saved, initialMembers)
}

export const accessRoleLabel = (member: Member) => member.isOwner ? '超级管理员' : member.accessRole === 'admin' ? '管理员' : '成员'
