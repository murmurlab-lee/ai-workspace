import type { Plugin } from 'vite'
import { AuthService } from '../auth/service.ts'
import { loadAppConfig } from '../config.ts'
import { logServerError } from '../log.ts'
import { completeStorageDirectoryConfiguration, rollbackStorageDirectoryConfiguration } from '../team-activation.ts'
import { AppDatabase } from '../db/index.ts'
import { WorkspaceService } from '../workspace/service.ts'
import { createStorageMiddleware } from './routes.ts'
import { LocalFileStorageService } from './service.ts'
import { createLocalConsoleKey } from '../local-console.ts'

export function storagePlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const workspace = new WorkspaceService(database, new AuthService(database))
  const storage = new LocalFileStorageService(database, workspace, config.storageDir, { maxTotalBytes: config.storageMaxBytes })
  const localConsoleKey = createLocalConsoleKey()
  const previewMiddleware = createStorageMiddleware(config, storage, { controlled: false, consoleKey: localConsoleKey })
  const close = () => {
    try { database.close() } catch { /* Already closed during hot reload. */ }
  }
  return {
    name: 'atelier-local-storage-api',
    configureServer(server) {
      const restartStorage = async (targetPath: string) => {
        const previousDirectory = process.env.ATELIER_STORAGE_DIR
        try {
          // loadEnvFile 不覆盖已存在的环境变量；进程内重启前必须同步更新当前进程。
          process.env.ATELIER_STORAGE_DIR = targetPath
          await server.restart()
        } catch (reason) {
          logServerError('[atelier-storage:restart]', reason)
          try { rollbackStorageDirectoryConfiguration() } catch (rollbackReason) {
            logServerError('[atelier-storage:rollback]', rollbackReason)
          }
          if (previousDirectory === undefined) delete process.env.ATELIER_STORAGE_DIR
          else process.env.ATELIER_STORAGE_DIR = previousDirectory
          try { await server.restart() } catch (rollbackRestartReason) {
            logServerError('[atelier-storage:rollback-restart]', rollbackRestartReason)
          }
        }
      }
      const middleware = createStorageMiddleware(config, storage, {
        controlled: true,
        consoleKey: localConsoleKey,
        restart: (targetPath) => { void restartStorage(targetPath) },
      })
      console.log(`[atelier-storage] 本机控制台授权码（存储目录检测／修改需要）：${localConsoleKey}`)
      server.middlewares.use((request, response, next) => { void middleware(request, response, next) })
      // 给新服务留出稳定时间后清理备份；目标不匹配时不能误删其他配置的状态。
      const completion = setTimeout(() => completeStorageDirectoryConfiguration(config.storageDir), 10_000)
      completion.unref()
      server.httpServer?.once('close', () => { clearTimeout(completion); close() })
    },
    configurePreviewServer(server) {
      console.log(`[atelier-storage] 本机控制台授权码（存储目录检测需要）：${localConsoleKey}`)
      server.middlewares.use((request, response, next) => { void previewMiddleware(request, response, next) })
      server.httpServer?.once('close', close)
    },
  }
}
