import { randomUUID } from 'node:crypto'
import type { LeasedJob } from '../../src/features/jobs/queue-service.ts'
import type { SkillExecutionResult, WorkerAdapter } from '../../packages/skill-sdk/index.ts'
import type { SkillWorkerGateway } from './gateway.ts'
import { DESIGN_TIMETABLE_QUEUE_KEY, designTimetableAdapter } from './design-timetable-adapter.ts'
import { LIGHTING_QUEUE_KEY } from './lighting-consultant-adapter.ts'
import { PDF_HTML_QUEUE_KEY } from './pdf-html-adapter.ts'
import { CAD_DETAIL_QUEUE_KEY } from './cad-detail-adapter.ts'
import { logServerError, redactSensitiveText, sensitiveEnvironmentValues } from '../log.ts'

const LEASE_MS = 60_000
const HEARTBEAT_MS = 5_000
const POLL_MS = 500
const DEFAULT_EXECUTION_TIMEOUT_MS = 2_700_000
const ABORT_SETTLE_MS = 2_000
const HEARTBEAT_SAFETY_MS = 10_000
const STOP_GRACE_MS = 5_000
const LEASE_LOST_RETRY_MS = 1_000

async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason ?? new Error('Worker 已取消。')
  const abort = () => signal.reason ?? new Error('Worker 已取消。')
  let onAbort: (() => void) | undefined
  const cancellation = new Promise<never>((_, reject) => {
    onAbort = () => reject(abort())
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([promise, cancellation])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

async function raceAdapterWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let settleTimer: NodeJS.Timeout | undefined
  try {
    return await raceWithAbort(promise, signal)
  } catch (reason) {
    if (signal.aborted) {
      // 给进程 Adapter 一个有限的收尾窗口，让它终止子进程树；不协作的 Adapter 不能无限阻塞关闭。
      const settled = promise.then(() => undefined, () => undefined)
      await Promise.race([
        settled,
        new Promise<void>((resolve) => { settleTimer = setTimeout(resolve, ABORT_SETTLE_MS) }),
      ])
    }
    throw reason
  } finally {
    if (settleTimer) clearTimeout(settleTimer)
  }
}

export interface SkillWorkerRuntimeDependencies {
  gateway: SkillWorkerGateway
  adapters?: readonly WorkerAdapter[]
  queueKeys?: readonly string[]
  workerId?: string
  executionTimeoutMs?: number
  heartbeatIntervalMs?: number
  heartbeatSafetyMs?: number
  stopGraceMs?: number
}

export class SkillWorkerRuntime {
  private readonly workerId: string
  private readonly dependencies: SkillWorkerRuntimeDependencies
  private readonly adapters: readonly WorkerAdapter[]
  private readonly queueKeys: readonly string[]
  private readonly executionTimeoutMs: number
  private readonly heartbeatIntervalMs: number
  private readonly heartbeatSafetyMs: number
  private readonly stopGraceMs: number
  private timer: NodeJS.Timeout | undefined
  private currentTick: Promise<void> | undefined
  private currentLease: AbortController | undefined
  private currentExecution: AbortController | undefined
  private stopped = true

  constructor(dependencies: SkillWorkerRuntimeDependencies) {
    this.dependencies = dependencies
    this.workerId = dependencies.workerId ?? `server-worker-${randomUUID()}`
    this.adapters = dependencies.adapters ?? [designTimetableAdapter]
    this.queueKeys = dependencies.queueKeys ?? (this.adapters.length > 1 ? [DESIGN_TIMETABLE_QUEUE_KEY, 'worker:guizang-social-card-skill', LIGHTING_QUEUE_KEY, PDF_HTML_QUEUE_KEY, CAD_DETAIL_QUEUE_KEY] : [DESIGN_TIMETABLE_QUEUE_KEY])
    this.executionTimeoutMs = dependencies.executionTimeoutMs ?? DEFAULT_EXECUTION_TIMEOUT_MS
    this.heartbeatIntervalMs = dependencies.heartbeatIntervalMs ?? HEARTBEAT_MS
    this.heartbeatSafetyMs = dependencies.heartbeatSafetyMs ?? HEARTBEAT_SAFETY_MS
    this.stopGraceMs = dependencies.stopGraceMs ?? STOP_GRACE_MS
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    void this.tick()
    this.timer = setInterval(() => { void this.tick() }, POLL_MS)
    this.timer.unref()
  }

  async stop() {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.currentLease?.abort(new Error('Worker 已停止。'))
    this.currentExecution?.abort(new Error('Worker 已停止。'))
    const tick = this.currentTick
    if (!tick) return
    let graceTimer: NodeJS.Timeout | undefined
    try {
      // 网络请求或第三方 Adapter 不协作时，关闭也必须有界；服务端租约负责最终接管。
      await Promise.race([
        tick,
        new Promise<void>((resolve) => { graceTimer = setTimeout(resolve, this.stopGraceMs) }),
      ])
    } finally {
      if (graceTimer) clearTimeout(graceTimer)
    }
  }

  private tick() {
    if (this.stopped || this.currentTick) return this.currentTick
    const promise = this.runTick().finally(() => {
      if (this.currentTick === promise) this.currentTick = undefined
    })
    this.currentTick = promise
    return promise
  }

  private async runTick() {
    try {
      for (let count = 0; count < 4 && !this.stopped; count += 1) {
        const leaseController = new AbortController()
        this.currentLease = leaseController
        let leased: LeasedJob | null
        try {
          leased = await raceWithAbort(this.dependencies.gateway.leaseNext({
            workerId: this.workerId,
            queueKeys: [...this.queueKeys],
            leaseMs: LEASE_MS,
            requestId: randomUUID(),
          }, leaseController.signal), leaseController.signal)
        } finally {
          if (this.currentLease === leaseController) this.currentLease = undefined
        }
        if (!leased) break
        await this.execute(leased)
      }
    } catch (reason) {
      if (!this.stopped) logServerError('[atelier-skill-worker]', reason)
    }
  }

  private async execute(leased: LeasedJob) {
    const { gateway } = this.dependencies
    const { job, lease } = leased
    const controller = new AbortController()
    this.currentExecution = controller
    if (this.stopped) controller.abort(new Error('Worker 已停止。'))
    const adapter = this.adapters.find((candidate) => candidate.supports(job.manifestSnapshot))
    let timedOut = false
    let leaseLost = false
    let leaseExpiresAt = Date.parse(lease.expiresAt)
    let heartbeatInFlight = false
    const executionTimeout = setTimeout(() => {
      timedOut = true
      controller.abort(new Error(`任务执行超过 ${Math.round(this.executionTimeoutMs / 1000)} 秒，已取消。`))
    }, this.executionTimeoutMs)
    executionTimeout.unref()
    const loseLease = () => {
      if (controller.signal.aborted || this.stopped || timedOut) return
      leaseLost = true
      controller.abort(new Error('Worker 心跳续租失败，租约即将失效，任务已安全重排。'))
    }
    const protectLease = () => {
      if (controller.signal.aborted) return
      if (leaseExpiresAt - Date.now() <= this.heartbeatSafetyMs) {
        loseLease()
        return
      }
      if (heartbeatInFlight) return
      heartbeatInFlight = true
      void gateway.heartbeat(
        { jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, extendMs: LEASE_MS },
        controller.signal,
      ).then((renewed) => {
        const expiresAt = Date.parse(renewed.expiresAt)
        if (Number.isFinite(expiresAt)) leaseExpiresAt = expiresAt
      }).catch(() => {
        // 单次网络抖动不判死；下一次心跳仍可恢复租约。
        if (!controller.signal.aborted && leaseExpiresAt - Date.now() <= this.heartbeatSafetyMs) loseLease()
      }).finally(() => {
        heartbeatInFlight = false
        if (!controller.signal.aborted && leaseExpiresAt - Date.now() <= this.heartbeatSafetyMs) loseLease()
      })
    }
    const heartbeat = setInterval(protectLease, this.heartbeatIntervalMs)
    heartbeat.unref()
    try {
      controller.signal.throwIfAborted()
      if (!adapter) throw new Error('任务 manifest 没有匹配的服务端 Worker Adapter。')
      if (!job.projectId) throw new Error('任务项目归属无效。')
      const files = await raceWithAbort(gateway.inputFiles(leased, controller.signal), controller.signal)
      const providers = await raceWithAbort(gateway.providerContexts(leased, controller.signal), controller.signal)
      let currentJob = job
      let finalResult: SkillExecutionResult | undefined

      while (true) {
        const stepIndex = currentJob.currentStepIndex
        const step = currentJob.manifestSnapshot.workflow[stepIndex]
        if (!step) throw new Error('任务工作流阶段无效。')
        if (step.type === 'confirmation') {
          const waiting = await raceWithAbort(gateway.progress({ jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, attempt: job.attempt, stepIndex }, controller.signal), controller.signal)
          if (waiting.next === 'waiting') return
          throw new Error('确认阶段未能进入人工等待状态。')
        }
        let progressIndex = stepIndex
        const result = await raceAdapterWithAbort(adapter.execute({
          jobId: currentJob.id,
          attempt: currentJob.attempt,
          executionId: lease.leaseId,
          projectId: currentJob.projectId!,
          skillVersionId: currentJob.skillVersionId,
          manifest: currentJob.manifestSnapshot,
          input: currentJob.inputSnapshot,
          files,
          stepId: step.id,
          executionState: currentJob.executionState,
          providers,
        }, {
          signal: controller.signal,
          reportProgress: async (update) => {
            const currentStep = currentJob.manifestSnapshot.workflow[progressIndex]
            if (!currentStep || update.stepId !== currentStep.id) throw new Error(`Worker 进度阶段无效：收到 ${update.stepId ?? '未指定'}，应为 ${currentStep?.id ?? '无'}。`)
            const progressed = await raceWithAbort(gateway.progress({ jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, attempt: job.attempt, stepIndex: progressIndex }, controller.signal), controller.signal)
            currentJob = progressed.job
            if (progressed.next === 'continue') progressIndex += 1
            if (progressed.next === 'waiting') throw new Error('Worker 在确认等待后仍尝试继续执行。')
          },
        }), controller.signal)
        if (controller.signal.aborted) throw controller.signal.reason ?? new Error('Worker 租约已失效，执行已取消。')

        const executionData = { ...result.executionData }
        if (result.intermediates?.length) {
          const uploaded = await raceWithAbort(gateway.uploadArtifacts(leased, result.intermediates, controller.signal), controller.signal)
          const previous = currentJob.executionState?.data.intermediateFiles
          executionData.intermediateFiles = {
            ...(previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}),
            ...uploaded,
          }
        }
        if (Object.keys(executionData).length) {
          currentJob = await raceWithAbort(gateway.saveExecution({ jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, data: executionData }, controller.signal), controller.signal)
        }

        if (result.advance) {
          if (result.advance.stepId !== step.id) throw new Error(`Worker 回报阶段 ${result.advance.stepId} 与当前阶段 ${step.id} 不一致。`)
          if (result.artifacts.length && stepIndex < currentJob.manifestSnapshot.workflow.length - 1) throw new Error('中间执行阶段不能登记最终成果。')
          const progressed = await raceWithAbort(gateway.progress({ jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, attempt: job.attempt, stepIndex }, controller.signal), controller.signal)
          currentJob = progressed.job
          if (progressed.next === 'waiting') return
          if (progressed.next === 'continue') continue
          finalResult = result
          break
        }

        if (progressIndex !== currentJob.manifestSnapshot.workflow.length - 1) throw new Error('Worker 未回报完整工作流，已停止成果登记。')
        finalResult = result
        break
      }

      if (!finalResult) throw new Error('Worker 未返回最终执行结果。')
      if (finalResult.usagePoints !== undefined && finalResult.usagePoints !== job.manifestSnapshot.resources.estimated_quota) {
        throw new Error('Worker 回报额度与 manifest 不一致，已停止结算。')
      }
      const generatedFiles = await raceWithAbort(gateway.uploadArtifacts(leased, finalResult.artifacts, controller.signal), controller.signal)
      await raceWithAbort(gateway.complete(
        { jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId, idempotencyKey: `${lease.leaseId}:complete` },
        generatedFiles,
        controller.signal,
      ), controller.signal)
      console.log(`[atelier-skill-worker] ${job.id} 真实 ${job.skillId} 成果已生成并入库`)
    } catch (reason) {
      const operationalStop = this.stopped && !timedOut
      const retryable = operationalStop || leaseLost
      const message = redactSensitiveText(
        operationalStop ? '工作台停止，任务已重新排队。' : timedOut ? `任务执行超过 ${Math.round(this.executionTimeoutMs / 1000)} 秒，已终止。` : leaseLost ? 'Worker 心跳续租失败，任务已安全重排。' : reason instanceof Error ? reason.message : '真实 Worker 执行失败。',
        sensitiveEnvironmentValues(),
      ).slice(0, 4000)
      try {
        await gateway.fail({
          jobId: job.id, leaseId: lease.leaseId, workerId: this.workerId,
          idempotencyKey: `${lease.leaseId}:fail`,
          retryAfterMs: operationalStop ? 0 : leaseLost ? LEASE_LOST_RETRY_MS : undefined,
          resumeStrategy: adapter?.resumeStrategy ?? 'checkpoint',
          error: {
            code: operationalStop ? 'WORKER_STOPPED' : timedOut ? 'WORKER_TIMEOUT' : leaseLost ? 'WORKER_LEASE_LOST' : 'WORKER_EXECUTION_FAILED',
            message,
            retryable,
          },
        })
      } catch (failureReason) {
        if (!this.stopped) logServerError('[atelier-skill-worker] 失败状态回写未完成', failureReason)
      }
    } finally {
      clearTimeout(executionTimeout)
      clearInterval(heartbeat)
      if (this.currentExecution === controller) this.currentExecution = undefined
    }
  }
}
