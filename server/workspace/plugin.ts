import type { Plugin } from 'vite'
import { AuthService } from '../auth/service.ts'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { createWorkspaceMiddleware } from './routes.ts'
import { WorkspaceService } from './service.ts'

export function workspacePlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const workspace = new WorkspaceService(database, new AuthService(database))
  const middleware = createWorkspaceMiddleware(config, workspace)
  const close = () => {
    try { database.close() } catch { /* Already closed during hot reload. */ }
  }
  return {
    name: 'atelier-workspace-api',
    configureServer(server) {
      server.middlewares.use((request, response, next) => { void middleware(request, response, next) })
      server.httpServer?.once('close', close)
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => { void middleware(request, response, next) })
      server.httpServer?.once('close', close)
    },
  }
}
