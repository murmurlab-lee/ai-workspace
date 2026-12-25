import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApplication, type AtelierApplication } from '../app.ts'
import { loadAppConfig, type AppConfig } from '../config.ts'

async function listen(application: AtelierApplication) {
  await new Promise<void>((resolve) => application.server.listen(0, '127.0.0.1', () => resolve()))
  return `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
}

function cookie(response: Response) {
  const value = response.headers.get('set-cookie')
  assert.ok(value)
  return value.split(';')[0]
}

async function post(origin: string, path: string, body: unknown, session?: string) {
  return fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(session ? { Cookie: session } : {}) },
    body: JSON.stringify(body),
  })
}

test('安装、登录、退出、改密和会话在重启后保持有效', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-auth-'))
  const config: AppConfig = loadAppConfig({ APP_MODE: 'team', ATELIER_STORAGE_DRIVER: 'local', ATELIER_DATA_DIR: directory }, directory)
  let application = createApplication(config)
  let origin = await listen(application)
  try {
    const initial = await fetch(`${origin}/api/auth/status`)
    assert.equal(initial.status, 200)
    assert.deepEqual(await initial.json(), { mode: 'team', needsSetup: true, authenticated: false, user: null, profileSetupRequired: false, workspaceName: 'Atelier AI' })

    const setup = await post(origin, '/api/auth/setup', { username: 'LinRan', displayName: '林然', password: 'atelier-pass-1', workspaceName: '  Mur Mur Lab 设计事务所  ' })
    assert.equal(setup.status, 201)
    const ownerCookie = cookie(setup)
    const owner = await setup.json() as { user: { accessRole: string; isOwner: boolean; username: string }; workspaceName: string }
    assert.equal(owner.workspaceName, 'Mur Mur Lab 设计事务所')
    assert.equal(owner.user.accessRole, 'admin')
    assert.equal(owner.user.isOwner, true)
    assert.equal(owner.user.username, 'linran')
    assert.match(setup.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Lax; Path=\//)
    assert.equal((await post(origin, '/api/auth/setup', { username: 'other', displayName: '其他人', password: 'atelier-pass-2' })).status, 409)
    assert.equal((await post(origin, '/api/auth/setup', { username: 'x', displayName: '', password: 'x' })).status, 409, '已安装时必须在校验输入和哈希密码前拒绝')

    const me = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: ownerCookie } })
    assert.equal(me.status, 200)
    assert.equal((await post(origin, '/api/auth/logout', {}, ownerCookie)).status, 200)
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: ownerCookie } })).status, 401)
    assert.equal((await post(origin, '/api/auth/login', { username: 'linran', password: 'wrong-password' })).status, 401)

    const login = await post(origin, '/api/auth/login', { username: 'linran', password: 'atelier-pass-1' })
    assert.equal(login.status, 200)
    const loginCookie = cookie(login)
    assert.equal((await post(origin, '/api/auth/change-password', { currentPassword: 'bad-password', nextPassword: 'atelier-pass-3' }, loginCookie)).status, 400)
    assert.equal((await post(origin, '/api/auth/change-password', { currentPassword: 'atelier-pass-1', nextPassword: 'atelier-pass-3' }, loginCookie)).status, 200)

    const rejectedOrigin = await fetch(`${origin}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: loginCookie, Origin: 'https://attacker.example' },
    })
    assert.equal(rejectedOrigin.status, 403)

    await application.close()
    application = createApplication(config)
    origin = await listen(application)
    const restored = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: loginCookie } })
    assert.equal(restored.status, 200)
    const restoredStatus = await fetch(`${origin}/api/auth/status`).then((response) => response.json()) as { workspaceName?: string }
    assert.equal(restoredStatus.workspaceName, 'Mur Mur Lab 设计事务所')
    assert.equal((await post(origin, '/api/auth/login', { username: 'linran', password: 'atelier-pass-1' })).status, 401)
    assert.equal((await post(origin, '/api/auth/login', { username: 'linran', password: 'atelier-pass-3' })).status, 200)
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('P2 并发错误密码共享原子预占，不能放大登录尝试次数', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-auth-rate-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  const application = createApplication(config, { workerAdapters: [] })
  const origin = await listen(application)
  try {
    await post(origin, '/api/auth/setup', { username: 'limited', displayName: '限流测试', password: 'atelier-pass' })
    const responses = await Promise.all(Array.from({ length: 6 }, () => post(origin, '/api/auth/login', { username: 'limited', password: 'wrong-password' })))
    assert.deepEqual(responses.map((response) => response.status).sort(), [401, 401, 401, 401, 401, 429])
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('P2 管理员禁用成员会立即撤销全部会话，恢复后可重新登录', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-auth-disable-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  const application = createApplication(config, { workerAdapters: [] })
  const origin = await listen(application)
  try {
    const setup = await post(origin, '/api/auth/setup', { username: 'linran', displayName: '林然', password: 'atelier-pass' })
    const ownerCookie = cookie(setup)
    const member = await (await post(origin, '/api/members', { username: 'member', displayName: '成员', password: 'member-pass' }, ownerCookie)).json() as { id: string }
    const memberCookie = cookie(await post(origin, '/api/auth/login', { username: 'member', password: 'member-pass' }))
    const setDisabled = (memberId: string, disabled: boolean, session: string) => fetch(`${origin}/api/members/${memberId}/status`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: session }, body: JSON.stringify({ disabled }),
    })
    assert.equal((await setDisabled(member.id, true, memberCookie)).status, 403)
    assert.equal((await setDisabled(member.id, true, ownerCookie)).status, 200)
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: memberCookie } })).status, 401)
    assert.equal((await post(origin, '/api/auth/login', { username: 'member', password: 'member-pass' })).status, 401)
    assert.equal((await setDisabled(member.id, false, ownerCookie)).status, 200)
    assert.equal((await post(origin, '/api/auth/login', { username: 'member', password: 'member-pass' })).status, 200)
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})


test('新成员首次登录确认资料并设置新密码，已有账号不受影响', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-first-login-'))
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory }, directory)
  const application = createApplication(config, { workerAdapters: [] })
  const origin = await listen(application)
  try {
    const setup = await post(origin, '/api/auth/setup', { username: 'linran', displayName: '林然', password: 'atelier-pass' })
    const ownerCookie = cookie(setup)
    const ownerLogin = await post(origin, '/api/auth/login', { username: 'linran', password: 'atelier-pass' })
    assert.equal((await ownerLogin.json() as { profileSetupRequired: boolean }).profileSetupRequired, false)

    const created = await post(origin, '/api/members', {
      username: 'lili', displayName: '梨梨', password: 'initial-pass', jobTitle: '设计师', accessRole: 'member',
    }, ownerCookie)
    assert.equal(created.status, 201)
    const login = await post(origin, '/api/auth/login', { username: 'lili', password: 'initial-pass' })
    assert.equal(login.status, 200)
    const memberCookie = cookie(login)
    assert.equal((await login.json() as { profileSetupRequired: boolean }).profileSetupRequired, true)
    const otherCookie = cookie(await post(origin, '/api/auth/login', { username: 'lili', password: 'initial-pass' }))

    const pendingStatus = await fetch(`${origin}/api/auth/status`, { headers: { Cookie: memberCookie } }).then((response) => response.json()) as { profileSetupRequired: boolean; user: { username: string } }
    assert.equal(pendingStatus.profileSetupRequired, true)
    assert.equal(pendingStatus.user.username, 'lili')
    assert.equal((await post(origin, '/api/auth/complete-profile', {
      username: 'linran', displayName: '梨梨', password: 'next-secure-pass',
    }, memberCookie)).status, 409, '不能改成已存在的用户名')

    const completed = await post(origin, '/api/auth/complete-profile', {
      username: 'lili.new', displayName: '李丽', password: 'next-secure-pass',
    }, memberCookie)
    assert.equal(completed.status, 200)
    const completedBody = await completed.json() as { user: { name: string; username: string } }
    assert.equal(completedBody.user.name, '李丽')
    assert.equal(completedBody.user.username, 'lili.new')
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: memberCookie } })).status, 200)
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: otherCookie } })).status, 401, '完成首次设置后撤销其他会话')

    const readyStatus = await fetch(`${origin}/api/auth/status`, { headers: { Cookie: memberCookie } }).then((response) => response.json()) as { profileSetupRequired: boolean }
    assert.equal(readyStatus.profileSetupRequired, false)
    assert.equal((await post(origin, '/api/auth/complete-profile', {
      username: 'lili.new', displayName: '李丽', password: 'another-secure-pass',
    }, memberCookie)).status, 409)
    assert.equal((await post(origin, '/api/auth/login', { username: 'lili.new', password: 'initial-pass' })).status, 401)
    const nextLogin = await post(origin, '/api/auth/login', { username: 'lili.new', password: 'next-secure-pass' })
    assert.equal(nextLogin.status, 200)
    assert.equal((await nextLogin.json() as { profileSetupRequired: boolean }).profileSetupRequired, false)
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
