import type { Plugin } from 'vite'
import { loadAppConfig } from '../config.ts'
import { AppDatabase } from '../db/index.ts'
import { createRegistryMiddleware } from './routes.ts'
import { SkillRegistryService } from './service.ts'

export function registryPlugin(): Plugin {
  const config = loadAppConfig()
  const database = new AppDatabase(config.databasePath)
  const service = new SkillRegistryService(database)
  const middleware = createRegistryMiddleware(config, service)
  const close = () => {
    try { database.close() } catch { /* Already closed during hot reload. */ }
  }
  return {
    name: 'atelier-skill-registry-api',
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
