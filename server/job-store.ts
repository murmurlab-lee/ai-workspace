import { createHash, randomUUID } from 'node:crypto'
import { logServerError } from './log.ts'
import { existsSync } from 'node:fs'
import { readFile, rename } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { ApiIntegration, ApiProvider } from '../src/features/integrations/types'
import type {
  CompleteLeasedJobInput,
  EnqueueJobInput,
  FailLeasedJobInput,
  HeartbeatLeaseInput,
  JobQueueService,
  LeasedJob,
  LeaseNextJobInput,
  ProgressLeasedJobInput,
  QueueFailureResult,
  QueueLease,
  QueueProgressResult,
  QueueTicket,
} from '../src/features/jobs/queue-service'
import type { ConfirmationInput, CreateJobRequest, Job } from '../src/features/jobs/types'
import type { SkillManifest } from '../src/registry/types'
import type { FileRef } from '../src/storage/types.ts'
import { AppDatabase } from './db/index.ts'
import type { WorkspaceService } from './workspace/service.ts'
import { lightingValidationMessage, rebuildLightingConfirmation, type LightingConfirmationStage } from './workers/lighting-validation.ts'
import { rebuildPdfHtmlConfirmation } from './workers/pdf-html-confirmation.ts'
import { rebuildNightApproval } from './workers/lighting-night-confirmation.ts'

const LOCAL_QUEUE_KEY = 'local'
const MAX_LEASE_MS = 120_000
const MIN_LEASE_MS = 1_000
const MAX_IDEMPOTENCY_KEY_LENGTH = 200
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000
const MAX_STORED_OPERATIONS = 1_000

interface StoredLease extends QueueLease {
  requestId: string
}

interface StoredOperation {
  createdAt: string
  response: unknown
  fingerprint?: string
}

interface StoredLeaseRequest {
  leaseId: string
  createdAt: string
}

interface QueueState {
  version: 1
  initialized: boolean
  jobs: Job[]
  providers: ApiProvider[]
  integrations: ApiIntegration[]
  leases: Record<string, StoredLease>
  starts: Array<{ jobId: string; queueKey: string; startedAt: string }>
  leaseRequests: Record<string, StoredLeaseRequest>
  operations: Record<string, StoredOperation>
}

export interface JobStoreSnapshot {
  jobs: Job[]
  initialized: boolean
  activeLeases: number
  serverTime: string
}

export interface BootstrapJobStoreInput {
  jobs: Job[]
  providers: ApiProvider[]
  integrations: ApiIntegration[]
}

export interface JobDetailsInput {
  completionNotifyIds?: string[]
  projectId?: string | null
  project?: string
}

export interface JobCompletionRegistration {
  workspace: WorkspaceService
  generatedFiles?: Readonly<Record<string, FileRef>>
  validateGeneratedFiles?: (job: Job, files: Readonly<Record<string, FileRef>>) => void
}

export interface JobDetailsRegistration {
  workspace: WorkspaceService
}

export class JobStoreError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'JobStoreError'
    this.status = status
  }
}

function emptyState(): QueueState {
  return {
    version: 1,
    initialized: false,
    jobs: [],
    providers: [],
    integrations: [],
    leases: {},
    starts: [],
    leaseRequests: {},
    operations: {},
  }
}

function readQueueState(database: DatabaseSync): QueueState {
  const metadata = database.prepare('SELECT initialized FROM queue_state WHERE id = 1').get() as { initialized: number } | undefined
  if (!metadata) return emptyState()
  const jobs = database.prepare('SELECT payload_json FROM queue_jobs ORDER BY rowid').all()
    .map((row) => JSON.parse(String(row.payload_json)) as Job)
  const leases = Object.fromEntries(database.prepare('SELECT * FROM queue_leases').all().map((row) => {
    const lease: StoredLease = {
      jobId: String(row.job_id), queueKey: String(row.queue_key), attempt: Number(row.attempt),
      leaseId: String(row.lease_id), workerId: String(row.worker_id), leasedAt: String(row.leased_at),
      expiresAt: String(row.expires_at), requestId: String(row.request_id),
    }
    return [lease.jobId, lease]
  }))
  const leaseRequests = Object.fromEntries(database.prepare('SELECT request_id, worker_id, lease_id, created_at FROM queue_lease_requests').all()
    .map((row) => {
      const activeLease = Object.values(leases).find((lease) => lease.leaseId === String(row.lease_id) && lease.workerId === String(row.worker_id))
      const createdAt = String(row.created_at || activeLease?.leasedAt || new Date(0).toISOString())
      return [String(row.request_id), { leaseId: String(row.lease_id), createdAt }]
    }))
  const operations = Object.fromEntries(database.prepare('SELECT key, created_at, response_json, fingerprint FROM queue_operations ORDER BY created_at, key').all()
    .map((row) => [String(row.key), {
      createdAt: String(row.created_at), response: JSON.parse(String(row.response_json)) as unknown,
      fingerprint: row.fingerprint === null ? undefined : String(row.fingerprint),
    }]))
  return {
    version: 1,
    initialized: metadata.initialized === 1,
    jobs,
    providers: database.prepare('SELECT payload_json FROM queue_providers ORDER BY rowid').all().map((row) => JSON.parse(String(row.payload_json)) as ApiProvider),
    integrations: database.prepare('SELECT payload_json FROM queue_integrations ORDER BY rowid').all()
      .map((row) => JSON.parse(String(row.payload_json)) as ApiIntegration)
      .filter((integration) => typeof integration.id === 'string' && typeof integration.skillId === 'string' && integration.skillId.length > 0),
    leases,
    starts: database.prepare('SELECT job_id, queue_key, started_at FROM queue_starts ORDER BY id').all()
      .map((row) => ({ jobId: String(row.job_id), queueKey: String(row.queue_key), startedAt: String(row.started_at) })),
    leaseRequests,
    operations,
  }
}

/** 在 AppDatabase 的 BEGIN IMMEDIATE 事务内写入完整的一致快照。 */
function writeQueueState(database: DatabaseSync, state: QueueState, legacySource?: string, importedAt?: string) {
  database.prepare(`INSERT INTO queue_state (id, initialized, legacy_source, imported_at) VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET initialized = excluded.initialized,
      legacy_source = COALESCE(excluded.legacy_source, queue_state.legacy_source),
      imported_at = COALESCE(excluded.imported_at, queue_state.imported_at)`)
    .run(state.initialized ? 1 : 0, legacySource ?? null, importedAt ?? null)
  for (const table of ['queue_lease_requests', 'queue_leases', 'queue_starts', 'queue_operations', 'queue_jobs', 'queue_integrations', 'queue_providers']) {
    database.exec(`DELETE FROM ${table}`)
  }
  const insertJob = database.prepare(`INSERT INTO queue_jobs (
    id, skill_id, skill_version_id, owner_id, owner_name, project_id, project_name,
    status, progress, cost, current_step, current_step_index, attempt, queue_key,
    queue_provider_name, created_at, updated_at, queued_at, available_at, started_at, payload_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const job of state.jobs) {
    insertJob.run(
      job.id, job.skillId, job.skillVersionId, job.ownerId, job.owner, job.projectId, job.project,
      job.status, job.progress, job.cost, job.currentStep, job.currentStepIndex, job.attempt,
      job.queueKey ?? null, job.queueProviderName ?? null, job.createdAt, job.updatedAt,
      job.queuedAt ?? null, job.availableAt ?? null, job.startedAt ?? null, JSON.stringify(job),
    )
  }
  // 队列表以一致快照重写，预占表独立保存；只清理已经不存在任务的预占。
  database.prepare('DELETE FROM quota_reservations WHERE job_id NOT IN (SELECT id FROM queue_jobs)').run()
  const insertLease = database.prepare(`INSERT INTO queue_leases (
    job_id, queue_key, attempt, lease_id, worker_id, request_id, leased_at, expires_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertRequest = database.prepare('INSERT INTO queue_lease_requests (request_id, worker_id, lease_id, created_at) VALUES (?, ?, ?, ?)')
  for (const lease of Object.values(state.leases)) {
    insertLease.run(lease.jobId, lease.queueKey, lease.attempt, lease.leaseId, lease.workerId, lease.requestId, lease.leasedAt, lease.expiresAt)
    insertRequest.run(lease.requestId, lease.workerId, lease.leaseId, state.leaseRequests[lease.requestId]?.createdAt ?? lease.leasedAt)
  }
  // 已完成或等待人工确认的请求保留有限时间，重复请求返回空结果而不是其他 Worker 的租约。
  for (const [requestId, request] of Object.entries(state.leaseRequests)) {
    if (!Object.values(state.leases).some((lease) => lease.requestId === requestId)) {
      insertRequest.run(requestId, '', request.leaseId, request.createdAt)
    }
  }
  const insertStart = database.prepare('INSERT INTO queue_starts (job_id, queue_key, started_at) VALUES (?, ?, ?)')
  for (const start of state.starts) insertStart.run(start.jobId, start.queueKey, start.startedAt)
  const insertOperation = database.prepare('INSERT INTO queue_operations (key, created_at, response_json, fingerprint) VALUES (?, ?, ?, ?)')
  for (const [key, operation] of Object.entries(state.operations)) insertOperation.run(key, operation.createdAt, JSON.stringify(operation.response), operation.fingerprint ?? null)
  const insertProvider = database.prepare('INSERT INTO queue_providers (id, name, max_concurrent, requests_per_minute, payload_json) VALUES (?, ?, ?, ?, ?)')
  for (const provider of state.providers) insertProvider.run(provider.id, provider.name, Math.max(1, Math.trunc(provider.maxConcurrent)), Math.max(1, Math.trunc(provider.requestsPerMinute)), JSON.stringify(provider))
  const insertIntegration = database.prepare('INSERT INTO queue_integrations (id, skill_id, provider_id, payload_json) VALUES (?, ?, ?, ?)')
  for (const integration of state.integrations) {
    // 早期浏览器演示数据可能包含尚未绑定 Skill 的无效路由；迁移时跳过，不能阻塞整个队列启动。
    if (
      typeof integration.id !== 'string'
      || typeof integration.skillId !== 'string'
      || integration.skillId.length === 0
    ) continue
    insertIntegration.run(integration.id, integration.skillId, integration.providerId ?? null, JSON.stringify(integration))
  }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function inputValueLabel(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'fileName' in value) return String(value.fileName)
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (value === undefined || value === null || value === '') return '未填写'
  return String(value)
}

function interpolate(template: string, input: Record<string, unknown>) {
  return template.replace(/\{([^}]+)\}/g, (_, key: string) => inputValueLabel(input[key]))
}

function summarizeInput(manifest: SkillManifest, input: Record<string, unknown>) {
  return Object.entries(manifest.input_schema.properties)
    .filter(([key]) => input[key] !== undefined && input[key] !== '')
    .map(([key, field]) => `${field.title}：${inputValueLabel(input[key])}${field.unit ? ` ${field.unit}` : ''}`)
    .join(' · ')
}

function requiredString(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new JobStoreError(400, `${label}不能为空。`)
  return value.trim()
}

function idempotencyKey(value: unknown) {
  const key = requiredString(value, '幂等键')
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) throw new JobStoreError(400, `幂等键不能超过 ${MAX_IDEMPOTENCY_KEY_LENGTH} 个字符。`)
  return key
}

function operationFingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value) ?? 'undefined').digest('hex')
}

function leaseRequestKey(workerId: string, requestId: string) {
  return JSON.stringify([workerId, requestId])
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateConfirmation(job: Job, input: ConfirmationInput) {
  if (input.decision !== 'confirm' && input.decision !== 'revise') throw new JobStoreError(400, '确认决定无效。')
  if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 2000)) throw new JobStoreError(400, '确认备注不能超过 2000 个字符。')
  if (input.data !== undefined && !record(input.data)) throw new JobStoreError(400, '确认数据必须是 JSON 对象。')
  if (JSON.stringify(input.data ?? {}).length > 1_500_000) throw new JobStoreError(413, '单次确认数据过大。')
  const step = job.manifestSnapshot.workflow[job.currentStepIndex]
  if (input.decision === 'revise' && step?.id !== 'night_review') throw new JobStoreError(409, '当前阶段不支持退回重新生成。')
  if (job.manifestSnapshot.name === 'cad-detail-to-rhino-gh') {
    if (step?.id !== 'review') throw new JobStoreError(409, '节点建模当前阶段不需要参数确认。')
    const spec = input.data?.spec
    const expected = job.executionState?.data.spec
    if (!record(spec) || spec.confirmed !== true || !Array.isArray(spec.sliders) || !record(expected) || !Array.isArray(expected.sliders)) {
      throw new JobStoreError(400, '请提交已确认的 13 项节点参数。')
    }
    if (spec.sliders.length !== 13 || expected.sliders.length !== 13) throw new JobStoreError(400, '节点参数数量无效。')
    const staticShape = (value: Record<string, unknown>) => ({
      ...value,
      confirmed: undefined,
      sliders: (value.sliders as unknown[]).map((item) => record(item) ? { ...item, value: 0 } : item),
    })
    if (JSON.stringify(staticShape(spec)) !== JSON.stringify(staticShape(expected))) {
      throw new JobStoreError(400, '参数模板结构被修改；本次只能调整滑块数值。')
    }
    spec.sliders.forEach((slider, index) => {
      if (!record(slider)) throw new JobStoreError(400, `第 ${index + 1} 项参数无效。`)
      const value = slider.value
      if (typeof value !== 'number' || !Number.isFinite(value) || typeof slider.min !== 'number' || typeof slider.max !== 'number' || value < slider.min || value > slider.max) {
        throw new JobStoreError(400, `第 ${index + 1} 项参数超出允许范围。`)
      }
      if (slider.digits === 0 && !Number.isInteger(value)) throw new JobStoreError(400, `第 ${index + 1} 项参数必须是整数。`)
    })
    return
  }
  if (job.manifestSnapshot.name === 'pdf-to-html-slides-v3') {
    if (step?.id !== 'review') throw new JobStoreError(409, 'PDF 转 HTML 当前阶段不需要版式确认。')
    try {
      const config = rebuildPdfHtmlConfirmation(input.data?.config, job.executionState?.data.config)
      const pageCount = job.executionState?.data.pageCount
      if (typeof pageCount !== 'number' || pageCount !== config.pages.length) throw new Error('确认配置的页数与原 PDF 不一致。')
      return { ...input, data: { config } }
    } catch (error) {
      throw new JobStoreError(400, error instanceof Error ? error.message : '页面版式确认无效。')
    }
  }
  if (job.manifestSnapshot.name !== 'lighting-consultant' || input.decision === 'revise') return
  const stage = step?.id
  if (stage === 'night_review') {
    try {
      const files = job.executionState?.data.intermediateFiles
      const approvedNight = rebuildNightApproval(job.executionState?.data.nightCandidate, record(files) ? files.night : undefined)
      return { ...input, data: { approvedNight } }
    } catch (error) {
      throw new JobStoreError(400, error instanceof Error ? error.message : '夜景候选验收无效。')
    }
  }
  if (stage !== 'camera' && stage !== 'boundary' && stage !== 'fixtures') return
  let base = record(job.executionState?.data.annotation) ? job.executionState.data.annotation : {}
  for (const previousStage of ['camera', 'boundary'] as const) {
    if (previousStage === stage) break
    const confirmed = job.executionState?.confirmations[previousStage]?.annotation
    if (record(confirmed)) base = { ...base, ...confirmed }
  }
  try {
    const annotation = rebuildLightingConfirmation(stage as LightingConfirmationStage, input.data?.annotation, base)
    return { ...input, data: { annotation } }
  } catch (error) {
    throw new JobStoreError(400, lightingValidationMessage(error))
  }
}

function findJob(state: QueueState, jobId: string) {
  const job = state.jobs.find((item) => item.id === jobId)
  if (!job) throw new JobStoreError(404, `任务 ${jobId} 不存在。`)
  return job
}

function queuedOrder(a: Job, b: Job) {
  return (a.queuedAt ?? a.createdAt).localeCompare(b.queuedAt ?? b.createdAt) || a.id.localeCompare(b.id)
}

export class JobQueueStore implements JobQueueService {
  private loading: Promise<void> | undefined
  private tail: Promise<void> = Promise.resolve()
  private readonly database: AppDatabase
  private readonly ownsDatabase: boolean
  private readonly filePath: string | undefined
  private readonly now: () => Date

  constructor(database: AppDatabase, legacyFilePath: string, now?: () => Date)
  constructor(filePath: string, now?: () => Date)
  constructor(
    databaseOrFilePath: AppDatabase | string,
    legacyFilePathOrNow?: string | (() => Date),
    suppliedNow?: () => Date,
  ) {
    if (typeof databaseOrFilePath === 'string') {
      this.filePath = databaseOrFilePath
      this.database = new AppDatabase(`${databaseOrFilePath}.sqlite`)
      this.ownsDatabase = true
      this.now = typeof legacyFilePathOrNow === 'function' ? legacyFilePathOrNow : () => new Date()
    } else {
      this.database = databaseOrFilePath
      this.filePath = legacyFilePathOrNow as string
      this.ownsDatabase = false
      this.now = suppliedNow ?? (() => new Date())
    }
  }

  private async load() {
    if (this.loading) return this.loading
    this.loading = (async () => {
      const existing = this.database.connection.prepare('SELECT id FROM queue_state WHERE id = 1').get()
      if (existing) return
      let state = emptyState()
      let imported = false
      if (this.filePath) {
        try {
          const parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as QueueState & {
            leaseRequests: Record<string, StoredLeaseRequest | string>
          }
          if (parsed.version !== 1 || !Array.isArray(parsed.jobs) || !parsed.leases || !parsed.operations) {
            throw new Error('旧版服务端队列文件格式无效；原文件未修改，请修复后再启动。')
          }
          state = { ...emptyState(), ...parsed }
          state.leaseRequests = Object.fromEntries(Object.entries(parsed.leaseRequests ?? {}).map(([key, request]) => [
            key, typeof request === 'string' ? { leaseId: request, createdAt: this.now().toISOString() } : request,
          ]))
          imported = true
        } catch (reason) {
          if ((reason as NodeJS.ErrnoException).code !== 'ENOENT') throw reason
        }
      }
      const importedAt = imported ? new Date().toISOString() : undefined
      this.database.transaction((database) => {
        if (!database.prepare('SELECT id FROM queue_state WHERE id = 1').get()) writeQueueState(database, state, imported ? this.filePath : undefined, importedAt)
      })
      if (imported && this.filePath) {
        const backup = existsSync(`${this.filePath}.migrated`) ? `${this.filePath}.migrated-${Date.now()}` : `${this.filePath}.migrated`
        try { await rename(this.filePath, backup) } catch (reason) {
          logServerError('[atelier-job-queue] SQLite 已提交；旧 JSON 备份改名失败，原文件仍保留且不会重复导入。', reason)
        }
      }
    })()
    return this.loading
  }

  close() {
    if (this.ownsDatabase) this.database.close()
  }

  private async transaction<T>(mutate: boolean, action: (state: QueueState, database: DatabaseSync) => T): Promise<T> {
    const run = this.tail.then(async () => {
      await this.load()
      return this.database.transaction((database) => {
        // 每次从事务内重读，避免多个 Store 实例使用过期内存状态。
        const state = readQueueState(database)
        const pruned = this.pruneIdempotencyRecords(state)
        const reclaimed = this.reclaimExpiredLeases(state)
        this.restoreQuotaReservations(database, state)
        const result = action(state, database)
        const prunedAfterAction = this.pruneIdempotencyRecords(state)
        if (mutate || reclaimed || pruned || prunedAfterAction) writeQueueState(database, state)
        return clone(result)
      })
    })
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  private routeForJob(state: QueueState, job: Job) {
    const queueKey = job.queueKey ?? state.integrations.find((integration) => integration.skillId === job.skillId)?.providerId ?? LOCAL_QUEUE_KEY
    const queueProviderName = job.queueProviderName ?? state.providers.find((provider) => provider.id === queueKey)?.name ?? '本地 Registry'
    return { queueKey, queueProviderName }
  }

  private limitsFor(state: QueueState, queueKey: string) {
    if (queueKey === LOCAL_QUEUE_KEY) return { concurrent: 2, rpm: 120 }
    const provider = state.providers.find((item) => item.id === queueKey)
    return {
      concurrent: Math.max(1, Math.trunc(provider?.maxConcurrent ?? 1)),
      rpm: Math.max(1, Math.trunc(provider?.requestsPerMinute ?? 60)),
    }
  }

  private quotaPoints(job: Job) {
    const points = job.manifestSnapshot.resources.estimated_quota
    if (!Number.isSafeInteger(points) || points < 0) throw new JobStoreError(409, 'Skill 的额度点数必须是非负安全整数。')
    return points
  }

  private nextJobId(database: DatabaseSync) {
    const sequence = database.prepare('SELECT last_number FROM job_number_sequence WHERE id = 1').get() as { last_number: number } | undefined
    if (!sequence) throw new JobStoreError(409, '任务编号序列尚未初始化。')
    let lastNumber = Number(sequence.last_number)
    const historical = database.prepare('SELECT id FROM queue_jobs UNION SELECT job_id AS id FROM usage_ledger').all()
    for (const row of historical) {
      const match = /^A-(\d+)$/.exec(String(row.id))
      if (!match) continue
      const value = Number(match[1])
      if (!Number.isSafeInteger(value)) throw new JobStoreError(409, '历史任务编号超出安全整数范围，请先修复任务数据。')
      lastNumber = Math.max(lastNumber, value)
    }
    const nextNumber = lastNumber + 1
    if (!Number.isSafeInteger(nextNumber)) throw new JobStoreError(409, '任务编号已用尽，请联系管理员处理。')
    database.prepare('UPDATE job_number_sequence SET last_number = ? WHERE id = 1').run(nextNumber)
    return `A-${nextNumber}`
  }

  private restoreQuotaReservations(database: DatabaseSync, state: QueueState) {
    const userExists = database.prepare('SELECT 1 AS present FROM users WHERE id = ?')
    const findReservation = database.prepare('SELECT 1 AS present FROM quota_reservations WHERE job_id = ?')
    const insert = database.prepare('INSERT INTO quota_reservations (job_id, user_id, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    for (const job of state.jobs) {
      if (!['queued', 'running', 'waiting_confirmation'].includes(job.status)) continue
      if (!userExists.get(job.ownerId) || findReservation.get(job.id)) continue
      // 升级前已经存在的活跃任务也要纳入预占；只补记录，不让历史超占阻塞队列启动。
      const now = job.updatedAt || this.now().toISOString()
      insert.run(job.id, job.ownerId, this.quotaPoints(job), now, now)
    }
  }

  private reserveQuota(database: DatabaseSync, job: Job) {
    const user = database.prepare('SELECT quota_used, quota_limit FROM users WHERE id = ?').get(job.ownerId) as { quota_used: number; quota_limit: number } | undefined
    // Demo 队列没有服务端用户，不启用团队额度；Team 模式所有任务均由已登录用户创建。
    if (!user) return
    const points = this.quotaPoints(job)
    const memberReserved = Number((database.prepare('SELECT COALESCE(SUM(points), 0) AS points FROM quota_reservations WHERE user_id = ? AND job_id <> ?').get(job.ownerId, job.id) as { points: number }).points)
    if (user.quota_used + memberReserved + points > user.quota_limit) {
      throw new JobStoreError(409, `成员额度不足：已用 ${user.quota_used} 点，其他任务预占 ${memberReserved} 点，本次需要 ${points} 点，上限 ${user.quota_limit} 点。`)
    }
    const metadata = database.prepare("SELECT value FROM app_metadata WHERE key = 'teamQuota'").get() as { value: string } | undefined
    let teamLimit = 600
    if (metadata) {
      try { teamLimit = Number((JSON.parse(metadata.value) as { totalLimit: number }).totalLimit) } catch { /* 使用默认值，设置接口会校验新值。 */ }
    }
    const teamUsed = Number((database.prepare('SELECT COALESCE(SUM(quota_used), 0) AS points FROM users').get() as { points: number }).points)
    const teamReserved = Number((database.prepare(`SELECT COALESCE(SUM(qr.points), 0) AS points
      FROM quota_reservations qr JOIN users u ON u.id = qr.user_id WHERE qr.job_id <> ?`).get(job.id) as { points: number }).points)
    if (teamUsed + teamReserved + points > teamLimit) {
      throw new JobStoreError(409, `团队额度不足：已用 ${teamUsed} 点，其他任务预占 ${teamReserved} 点，本次需要 ${points} 点，上限 ${teamLimit} 点。`)
    }
    const now = this.now().toISOString()
    database.prepare(`INSERT INTO quota_reservations (job_id, user_id, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(job_id) DO UPDATE SET user_id = excluded.user_id, points = excluded.points, updated_at = excluded.updated_at`)
      .run(job.id, job.ownerId, points, now, now)
  }

  private releaseQuota(database: DatabaseSync, jobId: string) {
    database.prepare('DELETE FROM quota_reservations WHERE job_id = ?').run(jobId)
  }

  private reclaimExpiredLeases(state: QueueState) {
    const now = this.now()
    let changed = false
    for (const [jobId, lease] of Object.entries(state.leases)) {
      if (new Date(lease.expiresAt).getTime() > now.getTime()) continue
      const job = state.jobs.find((item) => item.id === jobId)
      if (job?.status === 'running') {
        const time = now.toISOString()
        job.status = 'queued'
        job.currentStep = '等待 API 执行名额'
        job.queuedAt = time
        job.availableAt = time
        job.startedAt = undefined
        job.updatedAt = time
        job.events.push({ id: `${job.id}-lease-expired-${time}`, event: 'job.queued', progress: job.progress, message: 'Worker 租约已过期，任务已重新排队', time })
      }
      delete state.leases[jobId]
      changed = true
    }
    return changed
  }

  private pruneIdempotencyRecords(state: QueueState) {
    const cutoff = this.now().getTime() - IDEMPOTENCY_TTL_MS
    const timestamp = (value: string) => {
      const parsed = new Date(value).getTime()
      return Number.isFinite(parsed) ? parsed : 0
    }
    let changed = false
    for (const [key, operation] of Object.entries(state.operations)) {
      if (timestamp(operation.createdAt) >= cutoff) continue
      delete state.operations[key]
      changed = true
    }
    const operations = Object.entries(state.operations).sort((left, right) => timestamp(left[1].createdAt) - timestamp(right[1].createdAt))
    for (const [key] of operations.slice(0, Math.max(0, operations.length - MAX_STORED_OPERATIONS))) {
      delete state.operations[key]
      changed = true
    }

    const activeRequestIds = new Set(Object.values(state.leases).map((lease) => lease.requestId))
    const inactive = Object.entries(state.leaseRequests).filter(([key]) => !activeRequestIds.has(key))
    const expired = inactive.filter(([, request]) => timestamp(request.createdAt) < cutoff)
    for (const [key] of expired) {
      delete state.leaseRequests[key]
      changed = true
    }
    const remaining = inactive.filter(([key]) => state.leaseRequests[key])
      .sort((left, right) => timestamp(left[1].createdAt) - timestamp(right[1].createdAt))
    for (const [key] of remaining.slice(0, Math.max(0, remaining.length - MAX_STORED_OPERATIONS))) {
      delete state.leaseRequests[key]
      changed = true
    }
    return changed
  }

  private idempotent<T>(state: QueueState, key: string, fingerprint: string, action: () => T): T {
    const existing = state.operations[key]
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new JobStoreError(409, '幂等键已用于其他任务、租约或请求内容，请使用新的幂等键。')
      return existing.response as T
    }
    const response = action()
    state.operations[key] = { createdAt: this.now().toISOString(), response: clone(response), fingerprint }
    return response
  }

  private assertLease(state: QueueState, input: { jobId: string; leaseId: string; workerId: string }) {
    const job = findJob(state, input.jobId)
    const lease = state.leases[input.jobId]
    if (job.status !== 'running' || !lease || lease.leaseId !== input.leaseId || lease.workerId !== input.workerId) {
      throw new JobStoreError(409, 'Worker 租约已失效，不能继续修改任务。')
    }
    if (new Date(lease.expiresAt).getTime() <= this.now().getTime()) {
      throw new JobStoreError(409, 'Worker 租约已过期，请重新领取任务。')
    }
    return { job, lease }
  }

  private normalizeImportedJobs(state: QueueState, jobs: Job[]) {
    const now = this.now().toISOString()
    return jobs.map((source) => {
      const job = clone(source)
      const route = this.routeForJob(state, job)
      if (job.status === 'running') {
        job.status = 'queued'
        job.currentStep = '等待 API 执行名额'
        job.queuedAt = now
        job.startedAt = undefined
        job.events.push({ id: `${job.id}-server-migrated-${now}`, event: 'job.queued', progress: job.progress, message: '任务已迁移到服务端持久化队列', time: now })
      }
      if (job.status === 'queued') {
        job.queueKey = route.queueKey
        job.queueProviderName = route.queueProviderName
        job.queuedAt ??= now
        job.availableAt ??= now
      }
      return job
    })
  }

  snapshot(): Promise<JobStoreSnapshot> {
    return this.transaction(false, (state) => ({
      jobs: state.jobs,
      initialized: state.initialized,
      activeLeases: Object.keys(state.leases).length,
      serverTime: this.now().toISOString(),
    }))
  }

  snapshotForProjects(projectIds: readonly string[]): Promise<JobStoreSnapshot> {
    const visibleProjects = new Set(projectIds)
    return this.transaction(false, (state) => {
      const jobs = state.jobs.filter((job) => job.projectId !== null && visibleProjects.has(job.projectId))
      const visibleJobs = new Set(jobs.map((job) => job.id))
      return {
        jobs,
        initialized: state.initialized,
        activeLeases: Object.keys(state.leases).filter((jobId) => visibleJobs.has(jobId)).length,
        serverTime: this.now().toISOString(),
      }
    })
  }

  async listJobs(): Promise<Job[]> {
    return (await this.snapshot()).jobs
  }

  getJob(jobId: string): Promise<Job> {
    return this.transaction(false, (state) => findJob(state, jobId))
  }

  getLeasedJob(input: { jobId: string; leaseId: string; workerId: string }): Promise<Job> {
    return this.transaction(false, (state) => this.assertLease(state, input).job)
  }

  bootstrap(input: BootstrapJobStoreInput): Promise<JobStoreSnapshot> {
    return this.transaction(true, (state) => {
      if (!state.initialized) {
        state.providers = clone(input.providers)
        state.integrations = clone(input.integrations)
        state.jobs = this.normalizeImportedJobs(state, input.jobs)
        state.initialized = true
      }
      return { jobs: state.jobs, initialized: true, activeLeases: Object.keys(state.leases).length, serverTime: this.now().toISOString() }
    })
  }

  syncRouting(providers: ApiProvider[], integrations: ApiIntegration[]): Promise<JobStoreSnapshot> {
    return this.transaction(true, (state) => {
      state.providers = clone(providers)
      state.integrations = clone(integrations)
      return { jobs: state.jobs, initialized: state.initialized, activeLeases: Object.keys(state.leases).length, serverTime: this.now().toISOString() }
    })
  }

  deleteProject(projectId: string, projectName: string): Promise<void> {
    return this.transaction(true, (state) => {
      const belongsToProject = (job: Job) => job.projectId === projectId || (!job.projectId && job.project === projectName)
      const removed = state.jobs.filter(belongsToProject)
      if (removed.some((job) => ['queued', 'running', 'waiting_confirmation'].includes(job.status))) {
        throw new JobStoreError(409, '项目仍有排队、运行或待确认任务，请先等待任务结束，再删除项目。')
      }
      const removedIds = new Set(removed.map((job) => job.id))
      state.jobs = state.jobs.filter((job) => !removedIds.has(job.id))
      state.starts = state.starts.filter((start) => !removedIds.has(start.jobId))
      for (const jobId of removedIds) delete state.leases[jobId]
      state.operations = Object.fromEntries(Object.entries(state.operations).filter(([, operation]) => {
        if (!record(operation.response)) return true
        return operation.response.projectId !== projectId && !removedIds.has(String(operation.response.id))
      }))
    })
  }

  createJob(input: CreateJobRequest, actorId?: string): Promise<Job> {
    return this.transaction(true, (state, database) => {
      if (!state.initialized) throw new JobStoreError(409, '服务端任务仓库尚未初始化。')
      const manifest = input.manifest
      if (!manifest || `${manifest.name}@${manifest.version}` !== input.skillVersionId) {
        throw new JobStoreError(400, 'Skill manifest 与版本 ID 不一致。')
      }
      if (!input.input || typeof input.input !== 'object' || Array.isArray(input.input) || !input.owner?.id || !input.owner.name) {
        throw new JobStoreError(400, '任务输入与提交成员不能为空。')
      }
      const key = JSON.stringify(['create-v2', actorId ?? input.owner.id, idempotencyKey(input.idempotencyKey)])
      const fingerprint = operationFingerprint({
        skillVersionId: input.skillVersionId, projectId: input.projectId, input: input.input,
        queueKey: input.queueKey, queueProviderName: input.queueProviderName,
      })
      return this.idempotent(state, key, fingerprint, () => {
        const id = this.nextJobId(database)
        const now = this.now().toISOString()
        const queueKey = input.queueKey ?? state.integrations.find((integration) => integration.skillId === manifest.name)?.providerId ?? LOCAL_QUEUE_KEY
        const queueProviderName = input.queueProviderName ?? state.providers.find((provider) => provider.id === queueKey)?.name ?? (queueKey === LOCAL_QUEUE_KEY ? '本地 Registry' : queueKey)
        const job: Job = {
          id,
          title: interpolate(manifest.job_title_template, input.input),
          skillId: manifest.name,
          skillVersionId: input.skillVersionId,
          manifestSnapshot: clone(manifest),
          ownerId: input.owner.id,
          owner: input.owner.name,
          projectId: input.projectId ?? null,
          project: inputValueLabel(input.input.project) || manifest.display_name,
          createdAt: now,
          updatedAt: now,
          status: 'queued',
          progress: 0,
          cost: 0,
          currentStep: '等待 API 执行名额',
          currentStepIndex: 0,
          attempt: 0,
          summary: summarizeInput(manifest, input.input),
          inputSnapshot: clone(input.input),
          executionState: manifest.extensions?.execution ? { version: 1, confirmations: {}, data: {} } : undefined,
          queueKey,
          queueProviderName,
          queuedAt: now,
          availableAt: now,
          isNew: true,
          events: [{ id: `${id}-queued-${now}`, event: 'job.queued', progress: 0, message: `任务已进入 ${queueProviderName} 服务端队列`, time: now }],
        }
        state.jobs.unshift(job)
        this.reserveQuota(database, job)
        return job
      })
    })
  }

  confirmJob(jobId: string, input: ConfirmationInput): Promise<Job> {
    return this.transaction(true, (state) => {
      const job = findJob(state, jobId)
      if (job.status !== 'waiting_confirmation') throw new JobStoreError(409, '任务当前不需要确认。')
      const validated = validateConfirmation(job, input) ?? input
      const step = job.manifestSnapshot.workflow[job.currentStepIndex]
      const nextIndex = validated.decision === 'revise' ? job.currentStepIndex - 1 : job.currentStepIndex + 1
      const nextStep = job.manifestSnapshot.workflow[nextIndex]
      if (!step || !nextStep) throw new JobStoreError(409, '任务后续阶段无效。')
      const now = this.now().toISOString()
      const executionState = job.executionState ?? { version: 1 as const, confirmations: {}, data: {} }
      executionState.confirmations[step.id] = clone(validated.data ?? {})
      const route = this.routeForJob(state, job)
      Object.assign(job, {
        status: 'queued' as const,
        currentStepIndex: nextIndex,
        currentStep: '等待 API 执行名额',
        confirmationData: { ...validated, confirmedAt: now },
        executionState,
        pendingGate: undefined,
        queueKey: route.queueKey,
        queueProviderName: route.queueProviderName,
        queuedAt: now,
        availableAt: now,
        startedAt: undefined,
        attempt: job.attempt + 1,
        updatedAt: now,
      })
      job.events.push({ id: `${jobId}-confirmed-${now}`, event: 'job.queued', stepId: nextStep.id, progress: job.progress, message: validated.decision === 'revise' ? '夜景未通过验收，已退回生成阶段' : `${step.title}已保存，任务从后续阶段继续`, time: now })
      return job
    })
  }

  retryJob(jobId: string): Promise<Job> {
    return this.transaction(true, (state, database) => {
      const job = findJob(state, jobId)
      if (job.status !== 'failed') throw new JobStoreError(409, '只有失败任务可以重试。')
      this.reserveQuota(database, job)
      const now = this.now().toISOString()
      const route = this.routeForJob(state, job)
      const resumeStage = Boolean(job.manifestSnapshot.extensions?.execution)
      Object.assign(job, {
        status: 'queued' as const,
        progress: resumeStage ? job.progress : 0,
        cost: 0,
        currentStepIndex: resumeStage ? job.currentStepIndex : 0,
        currentStep: '等待 API 执行名额',
        pendingGate: undefined,
        queueKey: route.queueKey,
        queueProviderName: route.queueProviderName,
        queuedAt: now,
        availableAt: now,
        startedAt: undefined,
        attempt: job.attempt + 1,
        updatedAt: now,
      })
      job.events.push({ id: `${jobId}-retry-${now}`, event: 'job.queued', progress: job.progress, message: resumeStage ? `从失败阶段重新进入服务端队列（第 ${job.attempt + 1} 次尝试）` : `第 ${job.attempt + 1} 次运行已进入服务端队列`, time: now })
      return job
    })
  }

  updateDetails(jobId: string, input: JobDetailsInput, registration?: JobDetailsRegistration): Promise<Job> {
    return this.transaction(true, (state) => {
      const job = findJob(state, jobId)
      const previousProjectId = job.projectId
      if (input.completionNotifyIds) job.completionNotifyIds = [...new Set(input.completionNotifyIds)]
      if (input.projectId !== undefined) job.projectId = input.projectId
      if (input.project !== undefined) {
        job.project = requiredString(input.project, '项目名称')
        job.inputSnapshot.project = job.project
      }
      if (job.projectId !== previousProjectId) registration?.workspace.syncJobMoveInTransaction(job, previousProjectId)
      job.updatedAt = this.now().toISOString()
      return job
    })
  }

  renameProject(projectId: string, previousName: string, nextName: string): Promise<Job[]> {
    return this.transaction(true, (state) => {
      for (const job of state.jobs) {
        if (job.projectId === projectId || (!job.projectId && job.project === previousName)) {
          job.projectId = projectId
          job.project = nextName
          job.inputSnapshot.project = nextName
        }
      }
      return state.jobs
    })
  }

  enqueue(input: EnqueueJobInput, actorId = 'demo'): Promise<QueueTicket> {
    return this.transaction(true, (state, database) => {
      const key = JSON.stringify(['enqueue-v2', actorId, idempotencyKey(input.idempotencyKey)])
      const fingerprint = operationFingerprint({
        jobId: input.jobId, queueKey: input.queueKey, attempt: input.attempt, reason: input.reason, notBefore: input.notBefore,
      })
      return this.idempotent(state, key, fingerprint, () => {
        const job = findJob(state, input.jobId)
        if (job.attempt !== input.attempt) throw new JobStoreError(409, '任务尝试次数已变化，请刷新后重试。')
        if (!['queued', 'waiting_confirmation', 'failed'].includes(job.status)) throw new JobStoreError(409, '任务当前不能重新入队。')
        if (job.status === 'failed') this.reserveQuota(database, job)
        const enqueuedAt = this.now().toISOString()
        job.status = 'queued'
        job.queueKey = requiredString(input.queueKey, '队列路由')
        job.queueProviderName = state.providers.find((provider) => provider.id === job.queueKey)?.name ?? (job.queueKey === LOCAL_QUEUE_KEY ? '本地 Registry' : job.queueKey)
        job.queuedAt = enqueuedAt
        job.availableAt = input.notBefore ?? enqueuedAt
        job.startedAt = undefined
        job.currentStep = '等待 API 执行名额'
        job.updatedAt = enqueuedAt
        job.events.push({ id: `${job.id}-enqueued-${enqueuedAt}`, event: 'job.queued', progress: job.progress, message: `任务已进入 ${job.queueProviderName} 服务端队列`, time: enqueuedAt })
        return { jobId: job.id, queueKey: job.queueKey, attempt: job.attempt, enqueuedAt }
      })
    })
  }

  leaseNext(input: LeaseNextJobInput, canLease?: (job: Job) => boolean): Promise<LeasedJob | null> {
    return this.transaction(true, (state) => {
      const workerId = requiredString(input.workerId, 'Worker ID')
      const requestId = idempotencyKey(input.requestId)
      const scopedRequestId = leaseRequestKey(workerId, requestId)
      const previousRequest = state.leaseRequests[scopedRequestId] ?? state.leaseRequests[requestId]
      if (previousRequest) {
        const previous = Object.values(state.leases).find((lease) => lease.leaseId === previousRequest.leaseId && lease.workerId === workerId)
        if (!previous) return null
        return { lease: previous, job: findJob(state, previous.jobId) }
      }
      const queueKeys = new Set(input.queueKeys)
      if (!queueKeys.size) throw new JobStoreError(400, 'Worker 至少需要订阅一个队列。')
      const now = this.now()
      const time = now.toISOString()
      const cutoff = now.getTime() - 60_000
      state.starts = state.starts.filter((start) => new Date(start.startedAt).getTime() >= cutoff)
      const queued = state.jobs.filter((job) => {
        if (job.status !== 'queued' || (canLease && !canLease(job))) return false
        if (job.availableAt && new Date(job.availableAt).getTime() > now.getTime()) return false
        return queueKeys.has(this.routeForJob(state, job).queueKey)
      }).sort(queuedOrder)

      for (const job of queued) {
        const route = this.routeForJob(state, job)
        const limits = this.limitsFor(state, route.queueKey)
        const running = state.jobs.filter((item) => item.status === 'running' && state.leases[item.id] && this.routeForJob(state, item).queueKey === route.queueKey).length
        const recent = state.starts.filter((start) => start.queueKey === route.queueKey).length
        if (running >= limits.concurrent || recent >= limits.rpm) continue
        const leaseMs = Math.min(MAX_LEASE_MS, Math.max(MIN_LEASE_MS, Math.trunc(input.leaseMs)))
        const lease: StoredLease = {
          jobId: job.id,
          queueKey: route.queueKey,
          attempt: job.attempt,
          leaseId: randomUUID(),
          workerId,
          leasedAt: time,
          expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
          requestId: scopedRequestId,
        }
        state.leases[job.id] = lease
        state.leaseRequests[scopedRequestId] = { leaseId: lease.leaseId, createdAt: time }
        state.starts.push({ jobId: job.id, queueKey: route.queueKey, startedAt: time })
        job.status = 'running'
        job.queueKey = route.queueKey
        job.queueProviderName = route.queueProviderName
        job.currentStep = job.manifestSnapshot.workflow[job.currentStepIndex]?.title ?? '开始执行'
        job.startedAt = time
        job.availableAt = undefined
        job.updatedAt = time
        job.events.push({ id: `${job.id}-started-${time}`, event: 'job.started', stepId: job.manifestSnapshot.workflow[job.currentStepIndex]?.id, progress: job.progress, message: `${workerId} 已获得 ${route.queueProviderName} 执行租约`, time })
        return { lease, job }
      }
      return null
    })
  }

  heartbeat(input: HeartbeatLeaseInput): Promise<QueueLease> {
    return this.transaction(true, (state) => {
      const { lease } = this.assertLease(state, input)
      const extendMs = Math.min(MAX_LEASE_MS, Math.max(MIN_LEASE_MS, Math.trunc(input.extendMs)))
      lease.expiresAt = new Date(this.now().getTime() + extendMs).toISOString()
      return lease
    })
  }

  saveExecution(input: { jobId: string; leaseId: string; workerId: string; data: Record<string, unknown> }): Promise<Job> {
    return this.transaction(true, (state) => {
      const { job } = this.assertLease(state, input)
      if (JSON.stringify(input.data).length > 2_000_000) throw new JobStoreError(413, '任务执行状态过大。')
      const executionState = job.executionState ?? { version: 1 as const, confirmations: {}, data: {} }
      executionState.data = { ...executionState.data, ...clone(input.data) }
      job.executionState = executionState
      job.updatedAt = this.now().toISOString()
      return job
    })
  }

  progress(input: ProgressLeasedJobInput): Promise<QueueProgressResult> {
    return this.transaction(true, (state) => {
      const { job } = this.assertLease(state, input)
      if (job.attempt !== input.attempt || job.currentStepIndex !== input.stepIndex) {
        throw new JobStoreError(409, '任务阶段已变化，请停止旧 Worker 的执行。')
      }
      const step = job.manifestSnapshot.workflow[job.currentStepIndex]
      if (!step) return { job, next: 'complete' as const }
      const now = this.now().toISOString()
      if (step.type === 'confirmation') {
        job.status = 'waiting_confirmation'
        job.progress = Math.max(job.progress, step.progress)
        job.currentStep = step.title
        job.pendingGate = step.gate
        job.updatedAt = now
        job.events.push({ id: `${job.id}-confirm-${now}`, event: 'confirmation.required', stepId: step.id, progress: step.progress, message: step.title, time: now })
        delete state.leases[job.id]
        return { job, next: 'waiting' as const }
      }
      if (job.currentStepIndex >= job.manifestSnapshot.workflow.length - 1) return { job, next: 'complete' as const }
      const nextIndex = job.currentStepIndex + 1
      const nextStep = job.manifestSnapshot.workflow[nextIndex]
      job.currentStepIndex = nextIndex
      job.currentStep = nextStep?.title ?? step.title
      job.progress = Math.max(job.progress, step.progress)
      job.updatedAt = now
      job.events.push({ id: `${job.id}-step-${now}`, event: 'step.progress', stepId: step.id, progress: step.progress, message: step.title, time: now })
      return { job, next: 'continue' as const }
    })
  }

  complete(input: CompleteLeasedJobInput, registration?: JobCompletionRegistration): Promise<Job> {
    const key = JSON.stringify(['complete-v2', input.workerId, idempotencyKey(input.idempotencyKey)])
    const fingerprint = operationFingerprint({ jobId: input.jobId, leaseId: input.leaseId, workerId: input.workerId })
    return this.transaction(true, (state, database) => this.idempotent(state, key, fingerprint, () => {
      const { job } = this.assertLease(state, input)
      const now = this.now().toISOString()
      const manifest = job.manifestSnapshot
      job.status = 'completed'
      job.progress = 100
      job.cost = manifest.resources.estimated_quota
      job.currentStep = manifest.workflow[manifest.workflow.length - 1]?.title ?? '已完成'
      job.updatedAt = now
      job.availableAt = undefined
      for (const [index, output] of manifest.outputs.entries()) {
        job.events.push({ id: `${job.id}-artifact-${now}-${index}`, event: 'artifact.created', progress: 100, message: `成果已登记：${output.title}`, time: now })
      }
      job.events.push({ id: `${job.id}-completed-${now}`, event: 'job.completed', progress: 100, message: '任务已完成', time: now })
      delete state.leases[job.id]
      // 与队列提交共用同一个 BEGIN IMMEDIATE 事务；失败时任务、成果和额度一起回滚。
      registration?.validateGeneratedFiles?.(job, registration.generatedFiles ?? {})
      registration?.workspace.registerCompletionInTransaction(job, registration.generatedFiles ?? {})
      this.releaseQuota(database, job.id)
      return job
    }))
  }

  fail(input: FailLeasedJobInput): Promise<QueueFailureResult> {
    const key = JSON.stringify(['fail-v2', input.workerId, idempotencyKey(input.idempotencyKey)])
    const fingerprint = operationFingerprint({ jobId: input.jobId, leaseId: input.leaseId, workerId: input.workerId })
    return this.transaction(true, (state, database) => this.idempotent(state, key, fingerprint, () => {
      const { job } = this.assertLease(state, input)
      const now = this.now()
      const time = now.toISOString()
      const message = requiredString(input.error.message, '失败原因')
      let result: QueueFailureResult
      if (input.error.retryable) {
        const retryAt = new Date(now.getTime() + Math.max(0, input.retryAfterMs ?? 0)).toISOString()
        job.status = 'queued'
        job.currentStep = '等待 API 执行名额'
        if (input.resumeStrategy === 'restart') {
          // 这类 Adapter 每次都会从文件头重新执行，旧步骤不是可恢复检查点。
          job.currentStepIndex = 0
          job.progress = 0
          job.cost = 0
          job.pendingGate = undefined
          job.confirmationData = undefined
          if (job.executionState) job.executionState = { version: 1, confirmations: {}, data: {} }
        }
        job.queuedAt = time
        job.availableAt = retryAt
        job.startedAt = undefined
        job.updatedAt = time
        job.events.push({ id: `${job.id}-retry-scheduled-${time}`, event: 'job.queued', progress: job.progress, message: `${message}；已安排自动重试`, time })
        result = { job, outcome: 'retry-scheduled', retryAt }
      } else {
        job.status = 'failed'
        job.currentStep = message
        job.updatedAt = time
        job.events.push({ id: `${job.id}-failed-${time}`, event: 'job.failed', progress: job.progress, message, time })
        this.releaseQuota(database, job.id)
        result = { job, outcome: 'failed' }
      }
      delete state.leases[job.id]
      return result
    }))
  }

  reset(input: BootstrapJobStoreInput): Promise<JobStoreSnapshot> {
    return this.transaction(true, (state) => {
      const fresh = emptyState()
      fresh.providers = clone(input.providers)
      fresh.integrations = clone(input.integrations)
      fresh.jobs = this.normalizeImportedJobs(fresh, input.jobs)
      fresh.initialized = true
      Object.assign(state, fresh)
      return { jobs: state.jobs, initialized: true, activeLeases: 0, serverTime: this.now().toISOString() }
    })
  }
}
