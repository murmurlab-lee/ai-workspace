import type { SkillManifest } from '../../registry/types'
import type { FileRef } from '../../storage/types'

const isFileRef = (value: unknown): value is FileRef => (
  typeof value === 'object' && value !== null && 'fileName' in value && 'storage' in value
)

export function inputValueLabel(value: unknown): string {
  if (isFileRef(value)) return value.fileName
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (value === undefined || value === null || value === '') return '未填写'
  return String(value)
}

export function interpolate(template: string, input: Record<string, unknown>): string {
  return template.replace(/\{([^}]+)\}/g, (_, key: string) => inputValueLabel(input[key]))
}

export function summarizeInput(manifest: SkillManifest, input: Record<string, unknown>): string {
  return Object.entries(manifest.input_schema.properties)
    .filter(([key]) => input[key] !== undefined && input[key] !== '')
    .map(([key, field]) => {
      const unit = field.unit ? ` ${field.unit}` : ''
      return `${field.title}：${inputValueLabel(input[key])}${unit}`
    })
    .join(' · ')
}

export function projectFromInput(manifest: SkillManifest, input: Record<string, unknown>): string {
  const projectField = manifest.input_schema.properties.project
  return projectField ? inputValueLabel(input.project) : manifest.display_name
}
