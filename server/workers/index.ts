import { loadAppConfig, loadDotEnv } from '../config.ts'
import { createDefaultWorkerAdapters } from './default-adapters.ts'
import { RemoteSkillWorkerGateway } from './remote-gateway.ts'
import { SkillWorkerRuntime } from './runtime.ts'

loadDotEnv()
const config = loadAppConfig()
if (config.mode !== 'team') throw new Error('独立 Worker 需要 APP_MODE=team。')
if (!config.workerToken) throw new Error('独立 Worker 需要至少 32 字符的 ATELIER_WORKER_TOKEN。')

const gateway = new RemoteSkillWorkerGateway({ apiUrl: config.workerApiUrl, token: config.workerToken })
const runtime = new SkillWorkerRuntime({
  gateway,
  adapters: createDefaultWorkerAdapters(config),
  queueKeys: ['worker:design-timetable', 'worker:guizang-social-card-skill', 'worker:lighting-consultant', 'worker:pdf-to-html-slides-v3', 'worker:cad-detail-to-rhino-gh'],
  executionTimeoutMs: config.jobTimeoutMs,
})
runtime.start()
console.log(`[atelier-worker] 独立 Worker 已启动，API：${config.workerApiUrl}`)
console.log('[atelier-worker] 凭据仅从服务端环境读取，不会写入任务状态或日志。')

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await runtime.stop()
}

function exitAfterShutdown() {
  void shutdown().then(
    () => process.exit(0),
    (reason) => {
      console.error('[atelier-worker] 停止失败', reason)
      process.exit(1)
    },
  )
}

process.on('SIGINT', exitAfterShutdown)
process.on('SIGTERM', exitAfterShutdown)
