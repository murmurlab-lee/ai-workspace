import type { Member } from './types'

export function normalizeMembersWithBuiltIn(saved: Member[], initialMembers: Member[]): Member[] {
  const initialIds = new Set(initialMembers.map((member) => member.id))
  const builtIn = initialMembers.map((initial): Member => {
    const existing = saved.find((member) => member.id === initial.id)
    return {
      ...initial,
      ...existing,
      accessRole: initial.isOwner ? 'admin' : existing?.accessRole ?? initial.accessRole,
      isOwner: initial.isOwner,
    }
  })
  // 内置成员继续接收版本更新；用户新增的虚拟成员也必须在刷新后保留。
  const additions = saved.filter((member) => !initialIds.has(member.id)).map((member): Member => ({
    ...member,
    accessRole: member.accessRole === 'admin' ? 'admin' : 'member',
    isOwner: false,
  }))
  return [...builtIn, ...additions]
}
