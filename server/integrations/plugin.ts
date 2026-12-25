import type { Plugin } from 'vite'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { createIntegrationMiddleware } from './routes.ts'
import { ProviderSecretBox } from './secrets.ts'
import { ProviderService } from './service.ts'

export function integrationsPlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const service = new ProviderService(database, new ProviderSecretBox(config.dataDir))
  const middleware = createIntegrationMiddleware(config, service)
  const close = () => {
    try { database.close() } catch { /* Already closed during hot reload. */ }
  }
  return {
    name: 'atelier-provider-api',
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
