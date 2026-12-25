import assert from 'node:assert/strict'
import test from 'node:test'
import { canRunSkill, getNewTaskSkills } from '../src/registry/task-options.ts'

const skill = (id: string, registryStatus: 'draft' | 'published' | 'disabled', adapterStatus: 'ready' | 'missing' = 'ready') => ({ id, registryStatus, adapterStatus })

test('新建任务列表随 Registry 新增、卸载、删除与重新加载同步', () => {
  const initial = [skill('existing', 'published')]
  const added = [...initial, skill('new-skill', 'published')]
  assert.deepEqual(getNewTaskSkills(added).map((item) => item.id), ['existing', 'new-skill'])

  const disabled = added.map((item) => item.id === 'new-skill' ? skill(item.id, 'disabled') : item)
  assert.deepEqual(getNewTaskSkills(disabled).map((item) => item.id), ['existing'])

  const deleted = disabled.filter((item) => item.id !== 'new-skill')
  assert.deepEqual(getNewTaskSkills(deleted).map((item) => item.id), ['existing'])

  const restored = [...deleted, skill('new-skill', 'published')]
  assert.deepEqual(getNewTaskSkills(restored).map((item) => item.id), ['existing', 'new-skill'])
})

test('草稿不进入列表，Team Worker 未就绪只禁止运行而不隐藏已发布 Skill', () => {
  const draft = skill('draft-skill', 'draft')
  const pendingWorker = skill('pending-worker', 'published', 'missing')
  const options = getNewTaskSkills([draft, pendingWorker])

  assert.deepEqual(options.map((item) => item.id), ['pending-worker'])
  assert.equal(canRunSkill(pendingWorker, true), false)
  assert.equal(canRunSkill(pendingWorker, false), true)
  assert.equal(canRunSkill(skill('ready-skill', 'published'), true), true)
  assert.equal(canRunSkill(skill('removed-skill', 'disabled'), false), false)
})
