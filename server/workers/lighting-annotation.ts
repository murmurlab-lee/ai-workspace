import type { Job } from '../../src/features/jobs/types.ts'
import type { FileRef } from '../../src/storage/types.ts'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function array(value: unknown) {
  return Array.isArray(value) ? value : []
}

function safeJson(value: unknown) {
  return JSON.stringify(value)
    .replaceAll('&', '\\u0026')
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll(String.fromCharCode(0x2028), '\\u2028')
    .replaceAll(String.fromCharCode(0x2029), '\\u2029')
}

function fileRef(value: unknown): FileRef {
  const file = record(value)
  if (typeof file.id !== 'string' || file.storage !== 'local') throw new Error('标注文件尚未完成服务端存储。')
  return file as unknown as FileRef
}

function fileUrl(value: unknown) {
  return `/api/storage/files/${encodeURIComponent(fileRef(value).id)}/content`
}

function confirmedAnnotation(job: Job) {
  const state = job.executionState
  let annotation = record(state?.data.annotation)
  for (const stage of ['camera', 'boundary', 'fixtures']) {
    const confirmed = record(state?.confirmations[stage]?.annotation)
    if (Object.keys(confirmed).length) annotation = { ...annotation, ...confirmed }
  }
  return annotation
}

function annotationMode(job: Job) {
  if (job.skillId !== 'lighting-consultant' || job.status !== 'waiting_confirmation') throw new Error('照明任务当前不需要打开标注台。')
  const step = job.manifestSnapshot.workflow[job.currentStepIndex]
  const modes: Record<string, string> = { camera: 'camera', boundary: 'boundary', fixtures: 'lamp' }
  const mode = step ? modes[step.id] : undefined
  if (!mode) throw new Error('当前确认阶段不是三阶段标注。')
  return mode
}

export function renderLightingAnnotation(source: string, job: Job) {
  annotationMode(job)
  return source
}

export function renderLightingAnnotationData(job: Job) {
  const mode = annotationMode(job)
  const data = record(job.executionState?.data)
  const annotation = confirmedAnnotation(job)
  const boundary = record(annotation.boundary)
  const payload = {
    JOB_ID: job.id,
    PROJECT: job.project,
    HEIGHT_M: Number(job.inputSnapshot.height_m),
    INITIAL_MODE: mode,
    PLAN_GEO: record(data.planGeo),
    PLAN_MODEL: record(data.planModel),
    PRESETS: array(data.presets),
    PRESET_CAMERA: annotation.camera ?? null,
    PRESET_CORRESPONDENCES: array(annotation.correspondences),
    PRESET_BOUNDARY: array(boundary.nodes),
    PRESET_BOUNDARY_SMOOTH: Boolean(boundary.smooth),
    PRESET_POINTS: array(annotation.points),
    PRESET_AREAS: array(annotation.area_sources),
    DAYLIGHT_URL: fileUrl(job.inputSnapshot.daylight_image),
    PLAN_URL: fileUrl(record(data.intermediateFiles).plan_base),
  }
  return `globalThis.ATELIER_LIGHTING=${safeJson(payload)};\n`
}
