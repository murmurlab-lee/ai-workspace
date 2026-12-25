import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDemoMember } from '../src/features/members/demo.ts'
import { normalizeMembersWithBuiltIn } from '../src/features/members/normalize.ts'
import type { Member } from '../src/features/members/types.ts'

const builtIn: Member[] = [
  { id: 'member-owner', name: '林然', initials: 'LR', role: '设计总监', accessRole: 'admin', isOwner: true, used: 0, limit: 120, baseTasks: 0, lastActive: '' },
  { id: 'member-existing', name: '周屿', initials: 'ZY', role: '建筑设计', accessRole: 'admin', used: 0, limit: 120, baseTasks: 0, lastActive: '' },
]
const input = { displayName: '测试成员', username: 'Test.Member', jobTitle: '视觉设计', password: 'demo-pass-8', accessRole: 'member' as const }

test('Demo 可创建虚拟成员但不保存密码，登录名唯一且角色受限', () => {
  const member = buildDemoMember(input, builtIn, false)
  assert.equal(member.name, '测试成员')
  assert.equal(member.username, 'test.member')
  assert.equal(member.accessRole, 'member')
  assert.equal(member.isOwner, false)
  assert.equal('password' in member, false)
  assert.throws(() => buildDemoMember(input, [...builtIn, member], false), /登录用户名已存在/)
  assert.throws(() => buildDemoMember({ ...input, username: 'another-admin', accessRole: 'admin' }, builtIn, false), /只有超级管理员/)
})

test('Demo 成员归一化保留新增虚拟成员并保护内置超级管理员', () => {
  const added = buildDemoMember(input, builtIn, false)
  const restored = normalizeMembersWithBuiltIn([...builtIn, added], builtIn)
  assert.ok(restored.some((member) => member.id === added.id && member.name === added.name))
  assert.equal(restored.filter((member) => member.isOwner).length, 1)
  assert.equal(restored.find((member) => member.isOwner)?.id, 'member-owner')
})
