import assert from 'node:assert/strict'
import test from 'node:test'
import { serializeCsv } from '../src/lib/csv-core.ts'
import { memberTaskCount, totalTaskCount } from '../src/lib/usage.ts'
import type { Job } from '../src/features/jobs/types.ts'
import type { Member } from '../src/features/members/types.ts'

test('CSV 导出中和 Excel／WPS 公式前缀并保留正常文本', () => {
  const csv = serializeCsv([
    ['成员', '角色'],
    ['=HYPERLINK("https://invalid")', '普通成员'],
    ['  +SUM(1,2)', '-2+3'],
    ['@mention', '\t=1+1'],
    ['林然', '设计总监'],
  ])
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/invalid""\)"/)
  assert.match(csv, /"' {2}\+SUM\(1,2\)","'-2\+3"/)
  assert.match(csv, /"'@mention","'\t=1\+1"/)
  assert.match(csv, /"林然","设计总监"/)
})

test('额度与任务统计使用明确的累计口径，不伪装成月度账单', () => {
  const member = { id: 'member-a', baseTasks: 3 } as Member
  const jobs = [
    { ownerId: member.id, isNew: true },
    { ownerId: member.id, isNew: false },
    { ownerId: 'member-b', isNew: true },
  ] as Job[]
  assert.equal(memberTaskCount(member, jobs), 4)
  assert.equal(totalTaskCount([member], jobs), 4)
})
