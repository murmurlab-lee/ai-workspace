import type { AddressInfo } from 'node:net'
import { loadAppConfig, loadDotEnv } from './config.ts'
import { createApplication } from './app.ts'
import { createLocalConsoleKey } from './local-console.ts'

loadDotEnv()
const config = loadAppConfig()
const localConsoleKey = createLocalConsoleKey()
const application = createApplication(config, { localConsoleKey })

await new Promise<void>((resolve, reject) => {
  application.server.once('error', reject)
  application.server.listen(config.port, config.host, () => resolve())
})
const address = application.server.address() as AddressInfo
console.log(`[atelier] ${config.mode} 模式已启动：http://localhost:${address.port}`)
console.log(`[atelier] SQLite：${config.databasePath}`)
console.log(`[atelier] 存储：服务端本地文件 ${config.storageDir}`)
console.log(`[atelier] 本机控制台授权码（存储目录检测／修改需要）：${localConsoleKey}`)

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await application.close()
}

process.on('SIGINT', () => { void shutdown().then(() => { process.exitCode = 0 }) })
process.on('SIGTERM', () => { void shutdown().then(() => { process.exitCode = 0 }) })
