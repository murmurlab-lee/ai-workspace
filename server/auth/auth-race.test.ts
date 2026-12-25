import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AppDatabase } from '../db/index.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { verifyPassword } from './password.ts'
import { AuthService } from './service.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((accept) => { resolve = accept })
  return { promise, resolve }
}

async function fixture(directory: string) {
  const database = new AppDatabase(join(directory, 'atelier.sqlite'))
  const verifierGate = deferred()
  const verifierEntered = deferred()
  let pauseNextValidVerification = false
  const auth = new AuthService(database, async (password, encoded) => {
    const valid = await verifyPassword(password, encoded)
    if (valid && pauseNextValidVerification) {
      pauseNextValidVerification = false
      verifierEntered.resolve()
      await verifierGate.promise
    }
    return valid
  })
  const workspace = new WorkspaceService(database, auth)
  const owner = (await auth.setup({ username: 'owner', displayName: '超级管理员', password: 'owner-pass' })).user
  const member = await workspace.createMember(owner, { username: 'member', displayName: '成员', password: 'member-pass' })
  return {
    database, auth, workspace, owner, member,
    pauseNextLogin() { pauseNextValidVerification = true },
    verifierEntered,
    verifierGate,
  }
}

test('P1 旧密码验证期间重置密码，放行后不能创建有效会话', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-reset-race-'))
  let database: AppDatabase | undefined
  try {
    const context = await fixture(directory)
    database = context.database
    const existing = await context.auth.login('member', 'member-pass')
    context.pauseNextLogin()
    const pendingLogin = context.auth.login('member', 'member-pass')
    await context.verifierEntered.promise

    await context.workspace.resetMemberPassword(context.owner, context.member.id, 'replacement-pass')
    context.verifierGate.resolve()
    await assert.rejects(pendingLogin, /用户名或密码错误/)

    assert.equal(context.auth.resolveToken(existing.session.token), null)
    assert.equal((context.database.connection.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(context.member.id) as { count: number }).count, 0)
    assert.equal((context.database.connection.prepare('SELECT auth_version FROM users WHERE id = ?').get(context.member.id) as { auth_version: number }).auth_version, 2)
    const replacement = await context.auth.login('member', 'replacement-pass')
    assert.ok(context.auth.resolveToken(replacement.session.token))
  } finally {
    database?.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('P1 旧密码验证期间禁用账号，放行后不能留下会话', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-disable-race-'))
  let database: AppDatabase | undefined
  try {
    const context = await fixture(directory)
    database = context.database
    const existing = await context.auth.login('member', 'member-pass')
    context.pauseNextLogin()
    const pendingLogin = context.auth.login('member', 'member-pass')
    await context.verifierEntered.promise

    context.workspace.setMemberDisabled(context.owner, context.member.id, true)
    context.verifierGate.resolve()
    await assert.rejects(pendingLogin, /用户名或密码错误/)

    assert.equal(context.auth.resolveToken(existing.session.token), null)
    assert.equal((context.database.connection.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(context.member.id) as { count: number }).count, 0)
    assert.equal((context.database.connection.prepare('SELECT auth_version FROM users WHERE id = ?').get(context.member.id) as { auth_version: number }).auth_version, 2)
    context.workspace.setMemberDisabled(context.owner, context.member.id, false)
    const restored = await context.auth.login('member', 'member-pass')
    assert.ok(context.auth.resolveToken(restored.session.token))
  } finally {
    database?.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
