import type { SkillManifest } from '../../src/registry/types.ts'
import { CAD_DETAIL_QUEUE_KEY, CAD_DETAIL_SKILL_ID } from './cad-detail-adapter.ts'
import { DESIGN_TIMETABLE_QUEUE_KEY, DESIGN_TIMETABLE_SKILL_ID, designTimetableAdapter } from './design-timetable-adapter.ts'
import { LIGHTING_QUEUE_KEY, LIGHTING_SKILL_ID } from './lighting-consultant-adapter.ts'
import { PDF_HTML_QUEUE_KEY, PDF_HTML_SKILL_ID } from './pdf-html-adapter.ts'
import { SWISS_CARD_QUEUE_KEY, SWISS_CARD_SKILL_ID } from './swiss-card-adapter.ts'

export interface ServerExecutionRoute {
  adapterId: string
  queueKey: string
  queueProviderName: string
}

/**
 * Authoritative server-side Adapter allowlist. Registry metadata can describe
 * an Adapter, but can never grant execution permission by itself.
 */
function matchesExecution(manifest: SkillManifest, skillId: string, queueKey: string, runtime: 'node' | 'python') {
  const execution = manifest.extensions?.execution
  return manifest.name === skillId && execution?.adapter === skillId && execution.queueKey === queueKey && execution.runtime === runtime
}

export function findServerExecutionRoute(manifest: SkillManifest): ServerExecutionRoute | null {
  if (matchesExecution(manifest, DESIGN_TIMETABLE_SKILL_ID, DESIGN_TIMETABLE_QUEUE_KEY, 'node') && designTimetableAdapter.supports(manifest)) {
    return { adapterId: DESIGN_TIMETABLE_SKILL_ID, queueKey: DESIGN_TIMETABLE_QUEUE_KEY, queueProviderName: '服务端排期 Worker' }
  }
  if (matchesExecution(manifest, SWISS_CARD_SKILL_ID, SWISS_CARD_QUEUE_KEY, 'node')) return { adapterId: SWISS_CARD_SKILL_ID, queueKey: SWISS_CARD_QUEUE_KEY, queueProviderName: '服务端 Swiss 卡片 Worker' }
  if (matchesExecution(manifest, LIGHTING_SKILL_ID, LIGHTING_QUEUE_KEY, 'python')) return { adapterId: LIGHTING_SKILL_ID, queueKey: LIGHTING_QUEUE_KEY, queueProviderName: '服务端照明 Worker' }
  if (matchesExecution(manifest, PDF_HTML_SKILL_ID, PDF_HTML_QUEUE_KEY, 'python')) return { adapterId: PDF_HTML_SKILL_ID, queueKey: PDF_HTML_QUEUE_KEY, queueProviderName: '服务端 PDF / HTML Worker' }
  if (matchesExecution(manifest, CAD_DETAIL_SKILL_ID, CAD_DETAIL_QUEUE_KEY, 'python')) return { adapterId: CAD_DETAIL_SKILL_ID, queueKey: CAD_DETAIL_QUEUE_KEY, queueProviderName: '服务端节点建模 Worker' }
  return null
}

export const SERVER_WORKER_QUEUE_KEYS = [
  DESIGN_TIMETABLE_QUEUE_KEY,
  SWISS_CARD_QUEUE_KEY,
  LIGHTING_QUEUE_KEY,
  PDF_HTML_QUEUE_KEY,
  CAD_DETAIL_QUEUE_KEY,
] as const
