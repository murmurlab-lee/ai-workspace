import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApplication } from './app.ts'
import { loadAppConfig } from './config.ts'

test('独立 Node 服务同时提供 API、SPA、静态资源和自动 SQLite', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'atelier-app-'))
  const dist = join(directory, 'dist')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Atelier</title>')
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log("atelier")')
  const config = loadAppConfig({ APP_MODE: 'team', ATELIER_DATA_DIR: directory, ATELIER_DIST_DIR: dist }, directory)
  const application = createApplication(config)
  await new Promise<void>((resolve) => application.server.listen(0, '127.0.0.1', () => resolve()))
  const port = (application.server.address() as AddressInfo).port
  const origin = `http://127.0.0.1:${port}`
  try {
    const statusResponse = await fetch(`${origin}/api/server/status`)
    const status = await statusResponse.json() as { mode: string; storageDriver: string; storageConfigured: boolean }
    assert.equal(statusResponse.status, 200)
    assert.equal(status.mode, 'team')
    assert.equal(status.storageDriver, 'local')
    assert.equal(status.storageConfigured, true)
    const jobsResponse = await fetch(`${origin}/api/jobs`)
    assert.equal(jobsResponse.status, 401)
    assert.equal((await fetch(`${origin}/api/auth/status`)).status, 200)
    const spaResponse = await fetch(`${origin}/projects/demo`)
    assert.equal(spaResponse.status, 200)
    assert.match(await spaResponse.text(), /Atelier/)
    const assetResponse = await fetch(`${origin}/assets/app.js`)
    assert.equal(assetResponse.status, 200)
    assert.match(await assetResponse.text(), /console\.log/)
    assert.equal((await fetch(`${origin}/api/not-found`)).status, 401)
    assert.equal(existsSync(config.databasePath), true)
  } finally {
    await application.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
