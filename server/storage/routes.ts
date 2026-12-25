import { createReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { logServerError } from '../log.ts'
import type { PrepareUploadInput } from '../../src/storage/types.ts'
import { requestUser } from '../auth/middleware.ts'
import type { AppConfig } from '../config.ts'
import { HttpError, readJson, requestPath, sendJson, type Next } from '../http.ts'
import { MAX_LOCAL_FILE_BYTES, type LocalFileStorageService } from './service.ts'
import { activateStorageDirectoryConfiguration } from '../team-activation.ts'
import { currentDirectoryStatus, normalizeStorageDirectory, verifyStorageDirectory } from './settings.ts'
import { assertNoActiveJobsForRestart } from '../restart-guard.ts'
import { assertLocalConsoleAuthorization, createLocalConsoleKey } from '../local-console.ts'

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { throw new HttpError(400, '文件 ID 编码无效。') }
}

function checkDeclaredLength(request: IncomingMessage, expected: number) {
  const value = request.headers['content-length']
  if (value === undefined) return
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    request.resume()
    throw new HttpError(400, 'Content-Length 无效。')
  }
  const declared = Number(value)
  if (declared > MAX_LOCAL_FILE_BYTES) {
    request.resume()
    throw new HttpError(413, '单个文件不能超过 100 MB。')
  }
  if (declared !== expected) {
    request.resume()
    throw new HttpError(400, `文件大小不一致，应为 ${expected} 字节。`)
  }
}

function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

export interface StorageMiddlewareOptions {
  cwd?: string
  controlled?: boolean
  restart?: (targetPath: string) => void
  consoleKey?: string
}

export function createStorageMiddleware(config: AppConfig, storage: LocalFileStorageService, options: StorageMiddlewareOptions = {}) {
  const cwd = options.cwd ?? process.cwd()
  const controlled = options.controlled ?? typeof process.send === 'function'
  const consoleKey = options.consoleKey ?? createLocalConsoleKey()
  const restart = options.restart ?? (() => { setTimeout(() => process.exit(78), 150) })
  let activationStarted = false
  const configurationAvailable = controlled && ['127.0.0.1', 'localhost', '::1'].includes(config.host)
  const settings = () => ({
    driver: 'local',
    storagePath: config.storageDir,
    storageRoot: config.storageRoot,
    databasePath: config.databasePath,
    maxTotalBytes: config.storageMaxBytes,
    directoryStatus: currentDirectoryStatus(config.storageDir),
    configurationAvailable,
    ...storage.stats(),
  })
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
    const pathname = requestPath(request)
    if (!pathname.startsWith('/api/storage/')) { next(); return }
    if (config.mode === 'demo') { next(); return }
    try {
      const actor = requestUser(request)
      if (!actor) throw new HttpError(401, '请先登录。')
      if (pathname === '/api/storage/settings' && request.method === 'GET') {
        if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有存储管理权限。')
        sendJson(response, 200, settings())
        return
      }
      if (pathname === '/api/storage/settings/test' && request.method === 'POST') {
        if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有存储管理权限。')
        assertLocalConsoleAuthorization(request, consoleKey)
        const input = await readJson<{ path?: unknown }>(request)
        const result = verifyStorageDirectory(input.path, cwd, config.storageRoot)
        sendJson(response, 200, { ok: true, ...result, message: result.created ? '目录已创建，读写检测通过。' : '目录存在，读写检测通过。' })
        return
      }
      if (pathname === '/api/storage/settings' && request.method === 'PUT') {
        if (actor.accessRole !== 'admin') throw new HttpError(403, '当前账号没有存储管理权限。')
        assertLocalConsoleAuthorization(request, consoleKey)
        if (!configurationAvailable) throw new HttpError(503, '当前入口不支持自动重启，请通过 npm run dev 或 npm start 启动工作台。')
        if (activationStarted) throw new HttpError(409, '存储配置已经提交，请等待重启完成。')
        const input = await readJson<{ path?: unknown }>(request)
        const targetPath = normalizeStorageDirectory(input.path, cwd, config.storageRoot)
        if (targetPath === config.storageDir) {
          sendJson(response, 200, { restarting: false, settings: settings(), message: '存储目录没有变化。' })
          return
        }
        const stats = storage.stats()
        if (stats.fileCount > 0 || stats.pendingUploads > 0) {
          throw new HttpError(409, `当前已有 ${stats.fileCount} 个成果文件和 ${stats.pendingUploads} 个待完成上传。请先备份并迁移文件，不能直接切换目录。`)
        }
        assertNoActiveJobsForRestart(config.databasePath)
        const verified = verifyStorageDirectory(targetPath, cwd, config.storageRoot)
        activationStarted = true
        try {
          activateStorageDirectoryConfiguration(verified.path, config.mode, cwd)
        } catch (reason) {
          activationStarted = false
          throw reason
        }
        response.once('finish', () => { setImmediate(() => restart(verified.path)) })
        sendJson(response, 202, { restarting: true, targetPath: verified.path, message: '存储目录已保存，工作台正在重启。' })
        return
      }
      if (pathname === '/api/storage/uploads' && request.method === 'POST') {
        sendJson(response, 201, storage.prepare(actor, await readJson<PrepareUploadInput>(request)))
        return
      }
      const contentMatch = pathname.match(/^\/api\/storage\/uploads\/([^/]+)\/content$/)
      if (contentMatch && request.method === 'PUT') {
        const uploadId = decode(contentMatch[1])
        const session = storage.authorizeUpload(actor, uploadId)
        checkDeclaredLength(request, session.size)
        await storage.writeContentStream(actor, uploadId, request)
        sendJson(response, 200, { ok: true })
        return
      }
      const completeMatch = pathname.match(/^\/api\/storage\/uploads\/([^/]+)\/complete$/)
      if (completeMatch && request.method === 'POST') {
        sendJson(response, 200, storage.complete(actor, decode(completeMatch[1])))
        return
      }
      const downloadMatch = pathname.match(/^\/api\/storage\/files\/([^/]+)\/content$/)
      if (downloadMatch && request.method === 'GET') {
        const file = storage.download(actor, decode(downloadMatch[1]))
        response.statusCode = 200
        response.setHeader('Content-Type', file.mimeType)
        response.setHeader('Content-Length', file.size)
        response.setHeader('Content-Disposition', contentDisposition(file.fileName))
        response.setHeader('Cache-Control', 'private, no-store')
        const stream = createReadStream(file.path)
        stream.on('error', () => response.destroy())
        stream.pipe(response)
        return
      }
      throw new HttpError(404, '存储接口不存在。')
    } catch (reason) {
      const status = reason instanceof HttpError ? reason.status : 500
      if (status === 500) logServerError('[atelier-storage]', reason)
      sendJson(response, status, { error: reason instanceof Error ? reason.message : '存储请求处理失败。' })
    }
  }
}
