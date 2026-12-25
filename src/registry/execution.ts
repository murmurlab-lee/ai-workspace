import type { RuntimeMode } from '../app/runtime-config'
import type { SkillManifest } from './types'

export interface SkillExecutionStatus {
  hasRealWorker: boolean
  requiresExternalApi: boolean
  demoBlocked: boolean
  badges: string[]
  notice: string
}

/** Registry-driven execution guidance shared by Skill cards and the run form. */
export function getSkillExecutionStatus(manifest: SkillManifest, mode: RuntimeMode, adapterReady?: boolean): SkillExecutionStatus {
  const execution = manifest.extensions?.execution
  const hasRealWorker = adapterReady ?? Boolean(execution?.adapter)
  const requiresExternalApi = Boolean(execution?.providers.length)
  const demo = mode === 'demo' ? execution?.demo : undefined
  const demoBlocked = demo?.allow_new_tasks === false
  const badges = demo
    ? [demo.label, ...(demo.scope_label ? [demo.scope_label] : [])]
    : [
        hasRealWorker ? '真实 Worker' : '演示 Worker',
        ...(requiresExternalApi ? ['需接入真实 API'] : []),
      ]

  return {
    hasRealWorker,
    requiresExternalApi,
    demoBlocked,
    badges,
    notice: demo?.description ?? (requiresExternalApi
      ? '真实执行前，请由管理员在 Skill 管理中完成 Provider 绑定与连接检测。'
      : hasRealWorker
        ? '此 Skill 已声明真实服务端 Worker，运行依赖以 manifest 和启动文档为准。'
        : '当前为演示工作流；导入源码或生成 manifest 不等于已具备真实执行能力。'),
  }
}
