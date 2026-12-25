import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApplication } from './app.ts'
import { loadAppConfig } from './config.ts'

test('S5 真实 HTTP 限流返回 429 与 Retry-After，伪造代理头不能绕过', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-rate-limit-http-'))
  const config = loadAppConfig({ ATELIER_DATA_DIR: directory, ATELIER_API_RATE_LIMIT: '1' }, directory)
  const application = createApplication(config)
  await new Promise<void>((resolveListen) => application.server.listen(0, '127.0.0.1', resolveListen))
  const origin = `http://127.0.0.1:${(application.server.address() as AddressInfo).port}`
  t.after(async () => {
    await application.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  assert.equal((await fetch(`${origin}/api/auth/status`)).status, 200)
  const limited = await fetch(`${origin}/api/auth/status`, { headers: { 'X-Forwarded-For': '203.0.113.200' } })
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) >= 1)
  const body = await limited.json() as { error: string }
  assert.match(body.error, /API 请求过于频繁/)
})
