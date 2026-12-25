import { formatDateTime } from '../../lib/date.ts'
import type { Job } from '../jobs/types'
import { interpolate, inputValueLabel } from '../jobs/utils.ts'
import type { FileRef } from '../../storage/types'
import type { Artifact, AtlasNode } from './types'

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function makeArtifacts(job: Job, stamp: number | string = Date.now(), generatedFiles: Readonly<Record<string, FileRef>> = {}): Artifact[] {
  return job.manifestSnapshot.outputs.map((output, index) => {
    const generatedFile = generatedFiles[output.name]
    return {
    id: `F-${stamp}-${index}`,
    name: interpolate(output.name_template, job.inputSnapshot),
    type: output.type,
    extension: output.extension,
    preview: output.preview ?? 'file',
    skillId: job.skillId,
    skillVersionId: job.skillVersionId,
    jobId: job.id,
    ownerId: job.ownerId,
    owner: job.owner,
    projectId: job.projectId,
    project: job.project,
    createdAt: job.updatedAt,
    size: generatedFile ? fileSize(generatedFile.size) : output.size,
    description: output.description,
    file: generatedFile ?? {
      id: `file-${stamp}-${index}`,
      fileName: `${interpolate(output.name_template, job.inputSnapshot)}.${output.extension}`,
      mimeType: 'application/octet-stream',
      size: 0,
      storage: 'local-metadata',
    },
    }
  })
}

export function atlasNodeFromJob(job: Job, index: number): AtlasNode | null {
  const atlas = job.manifestSnapshot.extensions?.atlas
  if (!atlas?.enabled || job.status !== 'completed') return null
  const confirmationSpec = job.executionState?.confirmations.review?.spec
  const confirmedSpec: Record<string, unknown> | null = confirmationSpec && typeof confirmationSpec === 'object' && !Array.isArray(confirmationSpec) ? confirmationSpec as Record<string, unknown> : null
  const sliders: Record<string, unknown>[] = atlas.parameter_source === 'confirmed_spec' && confirmedSpec && Array.isArray(confirmedSpec.sliders)
    ? confirmedSpec.sliders.filter((slider): slider is Record<string, unknown> => typeof slider === 'object' && slider !== null && !Array.isArray(slider))
    : []
  const parameters = atlas.parameter_fields.map((key) => {
    const slider = sliders.find((item) => item.var === key)
    if (slider) return `${typeof slider.nick === 'string' ? slider.nick : key} ${inputValueLabel(slider.value)} mm`
    const field = job.manifestSnapshot.input_schema.properties[key]
    const unit = field?.unit ? ` ${field.unit}` : ''
    return `${field?.title ?? key} ${inputValueLabel(job.inputSnapshot[key])}${unit}`
  })
  const nodeName = atlas.name_field ? inputValueLabel(job.inputSnapshot[atlas.name_field]) : ''
  return {
    id: `N-${String(13 + index).padStart(3, '0')}`,
    jobId: job.id,
    name: nodeName && nodeName !== '未填写' ? nodeName : `${job.project}节点`,
    category: inputValueLabel(job.inputSnapshot[atlas.category_field]),
    ownerId: job.ownerId,
    owner: job.owner,
    updated: formatDateTime(job.updatedAt),
    parameters,
    files: job.manifestSnapshot.outputs.map((output) => output.title),
    variant: index % 4,
  }
}
