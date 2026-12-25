import { createHash } from 'node:crypto'
import type { SkillAdaptationReport } from '../../src/registry/types.ts'
import { analyzeSource, buildAdaptedManifest, testAdaptation, type SourceBundle } from '../../src/registry/source-analysis.ts'
import { HttpError } from '../http.ts'
import { parseSkillManifest } from './manifest.ts'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new HttpError(400, `${label}格式无效。`)
  return value.trim()
}

export function parseSourceBundle(value: unknown): SourceBundle {
  if (!record(value) || !['github', 'upload'].includes(String(value.kind)) || !Array.isArray(value.files)) {
    throw new HttpError(400, '源码导入包格式无效。')
  }
  if (value.files.length < 1 || value.files.length > 120) throw new HttpError(400, '源码导入需包含 1–120 个文本文件。')
  let totalBytes = 0
  const paths = new Set<string>()
  const files = value.files.map((file) => {
    if (!record(file)) throw new HttpError(400, '源码文件格式无效。')
    const path = text(file.path, '源码文件路径', 500).replaceAll('\\', '/')
    if (path.startsWith('/') || path.split('/').some((segment) => !segment || segment === '.' || segment === '..' || /^[a-z]:$/i.test(segment))) {
      throw new HttpError(400, '源码文件路径不安全。')
    }
    if (paths.has(path)) throw new HttpError(400, '源码导入包包含重复文件路径。')
    paths.add(path)
    const content = text(file.content, `源码文件 ${path}`, 200_000)
    if (typeof file.size !== 'number' || !Number.isInteger(file.size) || file.size < 1 || file.size > 200_000) {
      throw new HttpError(400, `源码文件 ${path} 大小无效。`)
    }
    totalBytes += Buffer.byteLength(content, 'utf8')
    if (totalBytes > 4_000_000) throw new HttpError(400, '读取的文本源码合计不能超过 4 MB。')
    return { path, content, size: file.size }
  })
  let repositoryUrl: string | undefined
  if (value.repositoryUrl !== undefined) {
    repositoryUrl = text(value.repositoryUrl, 'GitHub 仓库地址', 500)
    const url = new URL(repositoryUrl)
    if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname) || url.username || url.password) {
      throw new HttpError(400, '源码仓库地址必须是无凭据的 GitHub HTTPS 地址。')
    }
  }
  return {
    kind: value.kind as SourceBundle['kind'],
    label: text(value.label, '源码来源名称', 300),
    repositoryUrl,
    description: typeof value.description === 'string' ? value.description.slice(0, 2000) : undefined,
    branch: typeof value.branch === 'string' ? value.branch.slice(0, 200) : undefined,
    commit: typeof value.commit === 'string' && /^[a-f0-9]{7,64}$/i.test(value.commit) ? value.commit : undefined,
    license: typeof value.license === 'string' ? value.license.slice(0, 120) : undefined,
    truncated: value.truncated === true,
    files,
  }
}

function fingerprint(bundle: SourceBundle) {
  const hash = createHash('sha256')
  for (const file of [...bundle.files].sort((left, right) => left.path.localeCompare(right.path))) {
    hash.update(file.path)
    hash.update('\0')
    hash.update(file.content)
    hash.update('\0')
  }
  return hash.digest('hex')
}

export function buildSourceImport(value: unknown, sourceValue: unknown) {
  const requested = parseSkillManifest(value)
  const bundle = parseSourceBundle(sourceValue)
  const analysis = analyzeSource(bundle)
  const generated = buildAdaptedManifest(bundle, analysis)
  const manifest = parseSkillManifest({
    ...generated,
    name: requested.name,
    display_name: requested.display_name,
    short_name: requested.short_name,
    version: requested.version,
    category: requested.category,
    description: requested.description,
    icon: requested.icon,
    status: 'draft',
    job_title_template: requested.job_title_template,
    resources: { estimated_quota: requested.resources.estimated_quota },
    extensions: undefined,
    adaptation: generated.adaptation,
  })
  const checks = testAdaptation(manifest, analysis)
  const report: SkillAdaptationReport = {
    scope: 'structure',
    status: checks.every((check) => check.passed) ? 'passed' : 'failed',
    generatedAt: new Date().toISOString(),
    sourceFingerprint: fingerprint(bundle),
    summary: `服务端读取 ${analysis.fileCount} 个文本文件，生成 Registry 草案并执行 ${checks.length} 项结构适配检查。`,
    warnings: [...analysis.warnings, '本报告不执行第三方源码，也不代表真实 Worker 已接入或验收。'],
    checks,
  }
  return { manifest, report }
}

export function buildManifestReport(value: unknown) {
  const manifest = parseSkillManifest(value)
  const checks = [
    { id: 'identity', label: 'Registry 标识有效', detail: `${manifest.name}@${manifest.version}`, passed: true },
    { id: 'contract', label: '输入输出契约完整', detail: `${Object.keys(manifest.input_schema.properties).length} 个输入 · ${manifest.outputs.length} 个成果定义`, passed: true },
    { id: 'workflow', label: '任务阶段可映射', detail: `${manifest.workflow.length} 个阶段，最终进度 ${manifest.workflow.at(-1)?.progress ?? 0}%`, passed: manifest.workflow.at(-1)?.progress === 100 },
    { id: 'runtime', label: '真实执行边界独立判定', detail: '仅校验服务端 Manifest；Adapter 权限由服务端 Worker 白名单决定。', passed: true },
  ]
  const report: SkillAdaptationReport = {
    scope: 'structure',
    status: checks.every((check) => check.passed) ? 'passed' : 'failed',
    generatedAt: new Date().toISOString(),
    summary: '服务端完成 Manifest 与任务契约校验；未执行第三方源码。',
    warnings: ['结构适配通过不等于真实 Worker 已接入或验收。'],
    checks,
  }
  const clean = { ...manifest, status: 'draft' as const }
  delete clean.adaptation
  return { manifest: clean, report }
}
