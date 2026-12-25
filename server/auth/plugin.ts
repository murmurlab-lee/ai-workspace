import type { Plugin } from 'vite'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { createAuthMiddleware } from './middleware.ts'
import { AuthService } from './service.ts'

export function authPlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const middleware = createAuthMiddleware(config, new AuthService(database))
  const close = () => {
    try { database.close() } catch { /* Already closed during hot reload. */ }
  }
  return {
    name: 'atelier-auth-api',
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
