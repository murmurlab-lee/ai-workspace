import assert from 'node:assert/strict'
import test from 'node:test'
import type { Member } from '../src/features/members/types.ts'
import { allocatedQuota, formatTokenEstimate, validateMemberQuotaLimit, validateTeamQuotaSettings } from '../src/features/usage/quota.ts'

const members: Member[] = [
  { id: 'a', name: '甲', initials: 'A', role: '', accessRole: 'admin', used: 40, limit: 100, baseTasks: 0, lastActive: '' },
  { id: 'b', name: '乙', initials: 'B', role: '', accessRole: 'member', used: 20, limit: 80, baseTasks: 0, lastActive: '' },
]

test('团队总额度必须覆盖成员已分配额度', () => {
  assert.deepEqual(validateTeamQuotaSettings({ totalLimit: 200, tokensPerPoint: 10_000 }, members), { totalLimit: 200, tokensPerPoint: 10_000 })
  assert.throws(() => validateTeamQuotaSettings({ totalLimit: 179, tokensPerPoint: 10_000 }, members), /已分配的 180/)
  assert.throws(() => validateTeamQuotaSettings({ totalLimit: 200, tokensPerPoint: 0 }, members), /Token/)
})

test('成员额度不能低于已用量，也不能超过团队总池', () => {
  assert.equal(validateMemberQuotaLimit('a', 40, members, 180), 40)
  assert.throws(() => validateMemberQuotaLimit('a', 39, members, 180), /不能低于已用量/)
  assert.throws(() => validateMemberQuotaLimit('a', 101, members, 180), /超过团队总额度/)
  assert.equal(allocatedQuota(members), 180)
})

test('Token 参考值只用于展示估算', () => {
  assert.equal(formatTokenEstimate(600, 10_000), '600 万 tokens')
  assert.equal(formatTokenEstimate(1, 10_000), '1 万 tokens')
  assert.equal(formatTokenEstimate(1, 5_000), '5,000 tokens')
})
