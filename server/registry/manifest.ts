import type { SkillManifest } from '../../src/registry/types.ts'
import { HttpError } from '../http.ts'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, label: string, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new HttpError(400, `${label}格式无效。`)
  return value.trim()
}

function validDate(value: unknown) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

/** Validate the persisted contract instead of trusting a browser-side cast. */
export function parseSkillManifest(value: unknown): SkillManifest {
  if (!record(value)) throw new HttpError(400, 'Manifest 必须是 JSON 对象。')
  const name = text(value.name, 'Skill ID', 64)
  if (!/^[a-z][a-z0-9-]{2,63}$/.test(name)) throw new HttpError(400, 'Skill ID 需以字母开头，只使用小写字母、数字和连字符。')
  const version = text(value.version, 'Skill 版本', 32)
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw new HttpError(400, 'Skill 版本必须使用 semver，例如 1.0.0。')
  text(value.display_name, 'Skill 名称', 40)
  text(value.short_name, 'Skill 简称', 40)
  text(value.category, 'Skill 分类', 60)
  text(value.description, 'Skill 说明', 2000)
  const icon = text(value.icon, 'Skill 图标', 30)
  if (!['calendar', 'presentation', 'box', 'file', 'sparkles'].includes(icon)) throw new HttpError(400, 'Skill 图标无效。')
  if (!['draft', 'published', 'disabled'].includes(String(value.status))) throw new HttpError(400, 'Skill 状态无效。')
  text(value.job_title_template, '任务标题模板', 300)

  if (!record(value.input_schema) || value.input_schema.type !== 'object' || !record(value.input_schema.properties)) {
    throw new HttpError(400, 'Manifest input_schema 无效。')
  }
  const inputSchema = value.input_schema as { type: 'object'; required?: unknown; properties: Record<string, unknown> }
  const properties = Object.entries(inputSchema.properties)
  if (!properties.length || properties.length > 100) throw new HttpError(400, 'Manifest 输入字段数量无效。')
  for (const [key, field] of properties) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || !record(field)) throw new HttpError(400, 'Manifest 输入字段无效。')
    text(field.title, `输入字段 ${key} 标题`, 100)
    if (!['string', 'integer', 'number', 'boolean', 'file'].includes(String(field.type))) throw new HttpError(400, `输入字段 ${key} 类型无效。`)
  }
  if (inputSchema.required !== undefined) {
    if (!Array.isArray(inputSchema.required) || inputSchema.required.some((key) => typeof key !== 'string' || !Object.hasOwn(inputSchema.properties, key))) {
      throw new HttpError(400, 'Manifest required 字段无效。')
    }
  }

  if (!Array.isArray(value.workflow) || !value.workflow.length || value.workflow.length > 100) throw new HttpError(400, 'Manifest workflow 无效。')
  const stepIds = new Set<string>()
  for (const step of value.workflow) {
    if (!record(step)) throw new HttpError(400, 'Manifest 工作流步骤无效。')
    const id = text(step.id, '工作流步骤 ID', 64)
    if (stepIds.has(id) || !['script', 'agent', 'confirmation'].includes(String(step.type))) throw new HttpError(400, '工作流步骤 ID 或类型无效。')
    stepIds.add(id)
    text(step.title, '工作流步骤标题', 200)
    if (typeof step.progress !== 'number' || !Number.isSafeInteger(step.progress) || step.progress < 0 || step.progress > 100) throw new HttpError(400, '工作流进度无效。')
  }

  if (!Array.isArray(value.outputs) || !value.outputs.length || value.outputs.length > 100) throw new HttpError(400, 'Manifest outputs 无效。')
  for (const output of value.outputs) {
    if (!record(output)) throw new HttpError(400, 'Manifest 成果定义无效。')
    text(output.name, '成果 ID', 64)
    text(output.title, '成果标题', 200)
    text(output.extension, '成果扩展名', 20)
    text(output.name_template, '成果文件名模板', 300)
    if (!['excel', 'html', 'rhino', 'ghx', 'png', 'pdf', 'text', 'file'].includes(String(output.type))) throw new HttpError(400, '成果类型无效。')
  }
  if (!record(value.resources) || typeof value.resources.estimated_quota !== 'number' || !Number.isSafeInteger(value.resources.estimated_quota) || value.resources.estimated_quota < 0 || value.resources.estimated_quota > 1_000_000) {
    throw new HttpError(400, 'Manifest AI 点额度无效。')
  }
  if (value.extensions !== undefined) {
    if (!record(value.extensions)) throw new HttpError(400, 'Manifest extensions 无效。')
    const execution = value.extensions.execution
    if (execution !== undefined) {
      if (!record(execution)) throw new HttpError(400, 'Manifest 执行配置无效。')
      text(execution.adapter, 'Worker Adapter', 100)
      text(execution.queueKey, 'Worker 队列', 150)
      if (!['node', 'python'].includes(String(execution.runtime))) throw new HttpError(400, 'Manifest 执行 runtime 无效。')
      if (!Array.isArray(execution.providers) || execution.providers.length > 20) throw new HttpError(400, 'Manifest Provider 需求无效。')
      for (const provider of execution.providers) {
        if (!record(provider)) throw new HttpError(400, 'Manifest Provider 需求无效。')
        text(provider.role, 'Provider 角色', 80)
        text(provider.title, 'Provider 标题', 200)
        text(provider.description, 'Provider 说明', 1000)
        if (!['vision', 'image_generation'].includes(String(provider.kind))) throw new HttpError(400, 'Manifest Provider 类型无效。')
      }
    }
  }
  if (value.source !== undefined) {
    if (!record(value.source) || !['github', 'upload'].includes(String(value.source.kind))) throw new HttpError(400, 'Manifest 源码来源无效。')
    text(value.source.label, '源码来源名称', 300)
    text(value.source.entryFile, '源码入口文件', 500)
    if (typeof value.source.fileCount !== 'number' || !Number.isInteger(value.source.fileCount) || value.source.fileCount < 0 || !validDate(value.source.importedAt)) throw new HttpError(400, 'Manifest 源码溯源信息无效。')
    if (value.source.repositoryUrl !== undefined) {
      try {
        const url = new URL(String(value.source.repositoryUrl))
        if (url.protocol !== 'https:' || url.hostname !== 'github.com') throw new Error()
      } catch { throw new HttpError(400, '源码仓库地址必须是有效的 GitHub HTTPS 地址。') }
    }
    if (value.source.license !== undefined && (typeof value.source.license !== 'string' || value.source.license.length > 120)) throw new HttpError(400, '源码许可证字段无效。')
  }
  return JSON.parse(JSON.stringify(value)) as SkillManifest
}
