import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createInitialArtifacts, createInitialJobs, initialAtlasNodes } from '../../data/demo'
import { useLocalState } from '../../lib/local-state'
import { atlasNodeFromJob, makeArtifacts } from '../artifacts/utils'
import type { Artifact } from '../artifacts/types'
import type { Member } from '../members/types'
import type { SkillVersion } from '../../registry/types'
import type { ApiIntegration, ApiProvider } from '../integrations/types'
import { localJobRepository } from './local-repository'
import { createDispatchPlan } from './queue'
import { serverJobRepository } from './server-repository'
import { BrowserJobWorker } from './server-worker'
import { canUseBrowserQueue, getRuntimeConfig } from '../../app/runtime-config.ts'
import type { ConfirmationInput, Job } from './types'

const COMPLETION_LEDGER_KEY = 'atelier-demo-settled-completions-v1'

type QueueMode = 'connecting' | 'server' | 'local' | 'unavailable'

function completionKey(job: Job) {
  return `${job.id}:${job.attempt}`
}

function readCompletionLedger(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(COMPLETION_LEDGER_KEY) ?? '[]') as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeCompletionLedger(keys: string[]) {
  try {
    localStorage.setItem(COMPLETION_LEDGER_KEY, JSON.stringify(keys.slice(0, 500)))
  } catch {
    // Completion remains usable when browser storage is unavailable.
  }
}

function markCompletionSettled(job: Job) {
  const key = completionKey(job)
  const ledger = readCompletionLedger()
  if (!ledger.includes(key)) writeCompletionLedger([key, ...ledger])
}

export function useJobCenter(toast: (message: string) => void, { setMembers, currentMember, onCompleted, integrations, providers, canRunWorker }: {
  setMembers: Dispatch<SetStateAction<Member[]>>
  currentMember: Member
  onCompleted: (job: Job) => void | Promise<void>
  integrations: ApiIntegration[]
  providers: ApiProvider[]
  canRunWorker: boolean
}) {
  const teamMode = getRuntimeConfig().mode === 'team'
  const [jobs, setJobs] = useState<Job[]>(() => canUseBrowserQueue() ? localJobRepository.readSnapshot() : [])
  const [artifacts, setArtifacts] = useLocalState<Artifact[]>('atelier-demo-artifacts-v3', createInitialArtifacts)
  const [queueMode, setQueueMode] = useState<QueueMode>('connecting')
  const jobsRef = useRef(jobs)
  jobsRef.current = jobs
  const routingRef = useRef({ integrations, providers })
  routingRef.current = { integrations, providers }
  const modeRef = useRef<QueueMode>('connecting')
  const initialization = useRef<Promise<void> | null>(null)
  const timers = useRef(new Map<string, number>())
  const dispatching = useRef(false)
  const refreshing = useRef(false)
  const serverWorker = useRef<BrowserJobWorker | null>(null)
  const serverPoll = useRef<number | undefined>(undefined)
  const lastWorkerError = useRef(0)

  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      if (modeRef.current === 'unavailable') throw new Error('Team 模式服务端队列不可用，未回退到浏览器。')
      const next = modeRef.current === 'server' ? await serverJobRepository.listJobs() : await localJobRepository.listJobs()
      setJobs(next)
    } finally {
      refreshing.current = false
    }
  }, [])

  const finalizeCompletion = useCallback(async (completed: Job) => {
    const key = completionKey(completed)
    const ledger = readCompletionLedger()
    if (ledger.includes(key)) return
    writeCompletionLedger([key, ...ledger])
    if (teamMode) {
      await onCompleted(completed)
      toast(`任务 ${completed.id} 已完成，成果已归档到服务端`)
      return
    }
    setArtifacts((current) => {
      const existing = new Set(current.map((artifact) => `${artifact.jobId}:${artifact.file.fileName}`))
      const additions = makeArtifacts(completed).filter((artifact) => !existing.has(`${artifact.jobId}:${artifact.file.fileName}`))
      return [...additions, ...current]
    })
    setMembers((current) => current.map((member) => member.id === completed.ownerId ? { ...member, used: member.used + completed.cost, lastActive: '刚刚' } : member))
    onCompleted(completed)
    toast(`任务 ${completed.id} 已完成，成果已归档`)
  }, [setArtifacts, setMembers, onCompleted, toast, teamMode])

  useEffect(() => {
    let cancelled = false
    modeRef.current = 'connecting'
    setQueueMode('connecting')
    const worker = new BrowserJobWorker({
      onChanged: refresh,
      onCompleted: finalizeCompletion,
      onError: () => {
        const now = Date.now()
        if (now - lastWorkerError.current > 10_000) toast('服务端 Worker 暂时无法推进任务，将自动重试。')
        lastWorkerError.current = now
      },
    })
    serverWorker.current = worker
    const initialize = (async () => {
      try {
        let snapshot = await serverJobRepository.getSnapshot()
        const routing = routingRef.current
        if (canRunWorker) {
          if (!snapshot.initialized) snapshot = await serverJobRepository.bootstrap(jobsRef.current, routing.providers, routing.integrations)
          else await serverJobRepository.syncRouting(routing.providers, routing.integrations)
        }
        if (cancelled) return
        snapshot.jobs.filter((job) => job.isNew && job.status === 'completed').forEach(markCompletionSettled)
        modeRef.current = 'server'
        setQueueMode('server')
        setJobs(snapshot.jobs)
        worker.setQueueKeys(routing.providers.map((provider) => provider.id))
        if (canRunWorker) worker.start()
        serverPoll.current = window.setInterval(() => { void refresh().catch(() => undefined) }, 1_000)
      } catch {
        if (cancelled) return
        worker.stop()
        if (canUseBrowserQueue()) {
          modeRef.current = 'local'
          setQueueMode('local')
          setJobs(localJobRepository.readSnapshot())
          toast('服务端队列不可用，已回退到浏览器本地模式。')
        } else {
          modeRef.current = 'unavailable'
          setQueueMode('unavailable')
          setJobs([])
          toast('Team 模式服务端队列不可用，已停止任务操作，未回退到浏览器。')
        }
      }
    })()
    initialization.current = initialize
    return () => {
      cancelled = true
      worker.stop()
      if (serverPoll.current !== undefined) window.clearInterval(serverPoll.current)
      serverPoll.current = undefined
      if (serverWorker.current === worker) serverWorker.current = null
    }
  }, [refresh, finalizeCompletion, toast, canRunWorker])

  useEffect(() => {
    if (queueMode !== 'server') return
    serverWorker.current?.setQueueKeys(providers.map((provider) => provider.id))
    if (canRunWorker) void serverJobRepository.syncRouting(providers, integrations).catch(() => undefined)
  }, [queueMode, integrations, providers, canRunWorker])

  useEffect(() => {
    if (queueMode !== 'server') return
    for (const job of jobs) {
      if (job.isNew && job.status === 'completed' && !readCompletionLedger().includes(completionKey(job))) {
        void finalizeCompletion(job)
      }
    }
  }, [jobs, queueMode, finalizeCompletion])

  const dispatchQueued = useCallback(async () => {
    if (dispatching.current) return
    dispatching.current = true
    try {
      const current = await localJobRepository.listJobs()
      const plan = createDispatchPlan(current, integrations, providers)
      for (const { job, queueKey, providerName } of plan) {
        const latest = await localJobRepository.getJob(job.id)
        if (latest.status !== 'queued') continue
        const now = new Date().toISOString()
        const step = latest.manifestSnapshot.workflow[latest.currentStepIndex]
        await localJobRepository.updateJob({
          ...latest,
          status: 'running',
          currentStep: step?.title ?? '开始执行',
          queueKey,
          queueProviderName: providerName,
          startedAt: now,
          updatedAt: now,
          events: [...latest.events, { id: `${latest.id}-started-${now}`, event: 'job.started', stepId: step?.id, progress: latest.progress, message: `已获得 ${providerName} 执行名额`, time: now }],
        })
      }
      if (plan.length) await refresh()
    } finally {
      dispatching.current = false
    }
  }, [integrations, providers, refresh])

  useEffect(() => {
    if (queueMode !== 'local') return
    void dispatchQueued().catch((reason: unknown) => toast(reason instanceof Error ? reason.message : '队列调度失败。'))
  }, [queueMode, jobs, integrations, providers, dispatchQueued, toast])

  const completeLocalJob = useCallback(async (job: Job) => {
    const latest = await localJobRepository.getJob(job.id)
    if (latest.status !== 'running') return
    const now = new Date().toISOString()
    const manifest = latest.manifestSnapshot
    const completed: Job = {
      ...latest,
      status: 'completed',
      progress: 100,
      cost: manifest.resources.estimated_quota,
      currentStep: manifest.workflow[manifest.workflow.length - 1]?.title ?? '已完成',
      updatedAt: now,
      events: [
        ...latest.events,
        ...manifest.outputs.map((output, index) => ({ id: `${latest.id}-artifact-${now}-${index}`, event: 'artifact.created' as const, progress: 100, message: `成果已登记：${output.title}`, time: now })),
        { id: `${latest.id}-completed-${now}`, event: 'job.completed' as const, progress: 100, message: '任务已完成', time: now },
      ],
    }
    await localJobRepository.updateJob(completed)
    await finalizeCompletion(completed)
    await refresh()
  }, [refresh, finalizeCompletion])

  useEffect(() => {
    if (queueMode !== 'local') return
    const running = jobs.filter((job) => job.status === 'running')
    for (const job of running) {
      const key = `${job.id}:${job.attempt}:${job.currentStepIndex}`
      if (timers.current.has(key)) continue
      const step = job.manifestSnapshot.workflow[job.currentStepIndex]
      if (!step) {
        const timer = window.setTimeout(() => {
          timers.current.delete(key)
          void completeLocalJob(job)
        }, 0)
        timers.current.set(key, timer)
        continue
      }
      const timer = window.setTimeout(() => {
        timers.current.delete(key)
        void (async () => {
          const current = await localJobRepository.getJob(job.id)
          if (current.status !== 'running' || current.attempt !== job.attempt || current.currentStepIndex !== job.currentStepIndex) return
          const now = new Date().toISOString()
          if (step.type === 'confirmation') {
            await localJobRepository.updateJob({
              ...current,
              status: 'waiting_confirmation',
              progress: Math.max(current.progress, step.progress),
              currentStep: step.title,
              pendingGate: step.gate,
              updatedAt: now,
              events: [...current.events, { id: `${current.id}-confirm-${now}`, event: 'confirmation.required', stepId: step.id, progress: step.progress, message: step.title, time: now }],
            })
          } else if (job.currentStepIndex >= current.manifestSnapshot.workflow.length - 1) {
            await completeLocalJob(current)
            return
          } else {
            const nextIndex = current.currentStepIndex + 1
            const nextStep = current.manifestSnapshot.workflow[nextIndex]
            await localJobRepository.updateJob({
              ...current,
              currentStepIndex: nextIndex,
              currentStep: nextStep?.title ?? step.title,
              progress: Math.max(current.progress, step.progress),
              updatedAt: now,
              events: [...current.events, { id: `${current.id}-step-${now}`, event: 'step.progress', stepId: step.id, progress: step.progress, message: step.title, time: now }],
            })
          }
          await refresh()
        })().catch((reason: unknown) => toast(reason instanceof Error ? reason.message : '任务推进失败。'))
      }, step.duration_ms ?? 700)
      timers.current.set(key, timer)
    }
  }, [queueMode, jobs, completeLocalJob, refresh, toast])

  useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current.clear()
  }, [])

  const waitUntilReady = useCallback(async () => {
    if (initialization.current) await initialization.current
    if (modeRef.current === 'unavailable') throw new Error('Team 模式服务端队列不可用，请恢复服务后重试；系统未使用浏览器数据。')
    return modeRef.current
  }, [])

  const submitJob = useCallback(async (version: SkillVersion, input: Record<string, unknown>, projectId: string) => {
    const mode = await waitUntilReady()
    const currentJobs = mode === 'server' ? await serverJobRepository.listJobs() : await localJobRepository.listJobs()
    const reserved = currentJobs
      .filter((job) => job.ownerId === currentMember.id && ['queued', 'running', 'waiting_confirmation'].includes(job.status))
      .reduce((sum, job) => sum + job.manifestSnapshot.resources.estimated_quota, 0)
    const estimated = version.manifest.resources.estimated_quota
    if (currentMember.used + reserved + estimated > currentMember.limit) {
      throw new Error(`${currentMember.name} 的额度不足：已用 ${currentMember.used}，执行中与排队预占 ${reserved}，本次需要 ${estimated} AI 点。`)
    }
    const integration = integrations.find((item) => item.skillId === version.manifest.name)
    const provider = providers.find((item) => item.id === integration?.providerId)
    const request = {
      skillVersionId: version.id,
      input,
      projectId,
      owner: { id: currentMember.id, name: currentMember.name },
      queueKey: provider?.id ?? 'local',
      queueProviderName: provider?.name ?? '本地 Registry',
      manifest: version.manifest,
      idempotencyKey: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    }
    const job = mode === 'server' ? await serverJobRepository.createJob(request) : await localJobRepository.createJob(request)
    await refresh()
    return job
  }, [currentMember, integrations, providers, refresh, waitUntilReady])

  const confirmJob = useCallback(async (jobId: string, input: ConfirmationInput = { decision: 'confirm' }) => {
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.confirmJob(jobId, input)
    else await localJobRepository.confirmJob(jobId, input)
    await refresh()
    toast(input.decision === 'revise' ? '已退回夜景生成阶段' : '已确认，任务从后续阶段继续执行')
  }, [refresh, toast, waitUntilReady])

  const retryJob = useCallback(async (jobId: string) => {
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.retryJob(jobId)
    else await localJobRepository.retryJob(jobId)
    await refresh()
    toast('任务已重新进入队列')
  }, [refresh, toast, waitUntilReady])

  const setCompletionNotifications = useCallback(async (jobId: string, memberIds: string[]) => {
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.updateDetails(jobId, { completionNotifyIds: memberIds })
    else {
      const job = await localJobRepository.getJob(jobId)
      await localJobRepository.updateJob({ ...job, completionNotifyIds: memberIds, updatedAt: new Date().toISOString() })
    }
    await refresh()
    toast(memberIds.length ? '完成后将 @ 所选成员' : '已清除完成后提醒')
  }, [refresh, toast, waitUntilReady])

  const moveJob = useCallback(async (jobId: string, projectId: string, projectName: string) => {
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.updateDetails(jobId, { projectId, project: projectName })
    else {
      const job = await localJobRepository.getJob(jobId)
      await localJobRepository.updateJob({ ...job, projectId, project: projectName, inputSnapshot: { ...job.inputSnapshot, project: projectName }, updatedAt: new Date().toISOString() })
    }
    setArtifacts((current) => current.map((artifact) => artifact.jobId === jobId ? { ...artifact, projectId, project: projectName } : artifact))
    await refresh()
    toast(`任务已移入“${projectName}”`)
  }, [refresh, setArtifacts, toast, waitUntilReady])

  const removeProjectData = useCallback(async (projectId: string, projectName: string) => {
    if (teamMode) {
      await refresh()
      return
    }
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.deleteProject(projectId, projectName)
    else await localJobRepository.deleteProject(projectId, projectName)
    setArtifacts((current) => current.filter((artifact) => artifact.projectId !== projectId && (artifact.projectId !== null || artifact.project !== projectName)))
    await refresh()
  }, [refresh, setArtifacts, teamMode, waitUntilReady])

  const renameProject = useCallback(async (projectId: string, previousName: string, nextName: string) => {
    const mode = await waitUntilReady()
    if (mode === 'server') await serverJobRepository.renameProject(projectId, previousName, nextName)
    else {
      const currentJobs = await localJobRepository.listJobs()
      for (const job of currentJobs) {
        if (job.projectId === projectId || (!job.projectId && job.project === previousName)) {
          await localJobRepository.updateJob({ ...job, projectId, project: nextName, inputSnapshot: { ...job.inputSnapshot, project: nextName } })
        }
      }
    }
    setArtifacts((current) => current.map((artifact) => artifact.projectId === projectId || (!artifact.projectId && artifact.project === previousName) ? { ...artifact, projectId, project: nextName } : artifact))
    await refresh()
  }, [refresh, setArtifacts, waitUntilReady])

  const resetDemo = useCallback(async () => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current.clear()
    dispatching.current = false
    const mode = await waitUntilReady()
    if (mode === 'server') {
      serverWorker.current?.stop()
      try {
        await serverJobRepository.reset(createInitialJobs(), providers, integrations)
      } finally {
        serverWorker.current?.start()
      }
    } else await localJobRepository.reset()
    writeCompletionLedger([])
    setArtifacts(createInitialArtifacts())
    await refresh()
  }, [refresh, setArtifacts, providers, integrations, waitUntilReady])

  const atlasNodes = useMemo(() => [
    ...jobs.filter((job) => job.isNew).map(atlasNodeFromJob).filter((node) => node !== null),
    ...(teamMode ? [] : initialAtlasNodes),
  ], [jobs, teamMode])

  return {
    jobs,
    artifacts,
    atlasNodes,
    queueMode,
    submitJob,
    confirmJob,
    retryJob,
    setCompletionNotifications,
    moveJob,
    renameProject,
    removeProjectData,
    resetDemo,
  }
}
