import assert from 'node:assert/strict'
import test from 'node:test'
import { getAboutWorkspaceContent } from '../src/app/about-workspace.ts'

test('Team 关于说明覆盖运行结构、存储、API 与 Worker，不显示 Demo 提示', () => {
  const content = getAboutWorkspaceContent(true)
  assert.equal(content.demoNotice, null)
  assert.deepEqual(content.sections.map((section) => section.title), [
    '整体运行原理', '项目与权限结构', 'Skill Registry', '数据与文件存储', 'API 与 Provider', 'Worker 与任务队列',
  ])
  assert.match(content.sections.map((section) => section.description).join('\n'), /SQLite/)
  assert.match(content.intro, /不代表数据已经上传到云端/)
  assert.match(content.intro, /部署工作台/)
  assert.match(content.intro, /localhost 仅供本机使用/)
})

test('Demo 关于说明首先明确虚拟身份、浏览器存储和外部 API 边界', () => {
  const content = getAboutWorkspaceContent(false)
  assert.match(content.demoNotice ?? '', /虚拟工作区/)
  assert.match(content.demoNotice ?? '', /localStorage/)
  assert.match(content.demoNotice ?? '', /不是真实登录或服务端权限隔离/)
  assert.match(content.demoNotice ?? '', /不调用真实外部模型 API/)
  assert.match(content.intro, /Demo 与 Team 的差异请先看上方说明/)
  assert.doesNotMatch(content.intro, /部署工作台|localhost 仅供本机使用/)
})

test('关于说明标注当前版本和 AGPL 许可证', () => {
  for (const teamMode of [true, false]) {
    const content = getAboutWorkspaceContent(teamMode)
    assert.equal(content.version, '0.3.0')
    assert.equal(content.license, 'AGPL-3.0-only')
  }
})
