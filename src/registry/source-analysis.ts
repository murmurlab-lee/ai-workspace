import type { CreateSkillInput, SkillManifest } from './types'

export type SkillSourceKind = 'github' | 'upload'

export interface SourceFile {
  path: string
  content: string
  size: number
}

export interface SourceBundle {
  kind: SkillSourceKind
  label: string
  repositoryUrl?: string
  description?: string
  branch?: string
  commit?: string
  license?: string
  truncated?: boolean
  files: SourceFile[]
}

export interface SourceAnalysis {
  fileCount: number
  totalBytes: number
  languages: string[]
  keyFiles: string[]
  entryFile: string
  capabilities: string[]
  summary: string
  suggested: CreateSkillInput
  warnings: string[]
}

export interface AdaptationCheck {
  id: string
  label: string
  detail: string
  passed: boolean
}

const textExtensions = new Set(['md', 'json', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'toml', 'yaml', 'yml', 'txt', 'html', 'css'])
const ignoredSegments = ['node_modules/', 'dist/', 'build/', '.git/', '.next/', 'coverage/', '__pycache__/', '.venv/']

export function isTextSourcePath(path: string) {
  const normalized = path.replaceAll('\\', '/').replace(/^\//, '')
  if (!normalized || normalized.endsWith('/') || ignoredSegments.some((segment) => normalized.includes(segment))) return false
  const fileName = normalized.split('/').at(-1)?.toLowerCase() ?? ''
  if (['readme', 'license', 'makefile', 'dockerfile'].includes(fileName)) return true
  return textExtensions.has(fileName.split('.').pop() ?? '')
}

function safeSlug(value: string) {
  const slug = value.toLowerCase().replace(/^@/, '').replaceAll('/', '-').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-')
  return /^[a-z][a-z0-9-]{2,63}$/.test(slug) ? slug : 'imported-design-skill'
}

function titleFromSlug(value: string) {
  return value.split('-').filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') || 'Imported Skill'
}

function frontmatter(content: string) {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!match) return {}
  return Object.fromEntries(match[1].split('\n').map((line) => {
    const separator = line.indexOf(':')
    if (separator < 0) return ['', '']
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, '')]
  }).filter(([key]) => key))
}

function readPackage(files: SourceFile[]) {
  const file = files.find((item) => item.path.endsWith('package.json'))
  if (!file) return {}
  try {
    const value = JSON.parse(file.content) as { name?: string; description?: string; license?: string }
    return { name: value.name, description: value.description, license: value.license }
  } catch {
    return {}
  }
}

function readmeSummary(files: SourceFile[]) {
  const readme = files.find((file) => /(^|\/)readme(\.md)?$/i.test(file.path))
  if (!readme) return ''
  const lines = readme.content.replace(/\r/g, '').split('\n')
  const paragraph: string[] = []
  for (const line of lines) {
    const clean = line.trim()
    if (!clean || clean.startsWith('#') || clean.startsWith('[!') || clean.startsWith('<') || clean.startsWith('---')) {
      if (paragraph.length) break
      continue
    }
    paragraph.push(clean.replace(/[`*_>[\]]/g, ''))
    if (paragraph.join(' ').length > 220) break
  }
  return paragraph.join(' ').slice(0, 220)
}

export function analyzeSource(bundle: SourceBundle): SourceAnalysis {
  const skillFile = bundle.files.find((file) => /(^|\/)skill\.md$/i.test(file.path))
  const metadata = skillFile ? frontmatter(skillFile.content) : {}
  const packageData = readPackage(bundle.files)
  const repoName = bundle.label.split('/').at(-1)?.replace(/\.zip$/i, '') || 'imported-skill'
  const slug = safeSlug(metadata.name || packageData.name || repoName)
  const extensionCounts = new Map<string, number>()
  const languageNames: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript React', js: 'JavaScript', jsx: 'JavaScript React', py: 'Python', md: 'Markdown', json: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', html: 'HTML', css: 'CSS' }
  for (const file of bundle.files) {
    const extension = file.path.split('.').pop()?.toLowerCase() ?? ''
    const language = languageNames[extension]
    if (language) extensionCounts.set(language, (extensionCounts.get(language) ?? 0) + 1)
  }
  const searchable = bundle.files.map((file) => `${file.path}\n${file.content.slice(0, 30_000)}`).join('\n').toLowerCase()
  const capabilities = [
    /pdf|document|markdown|html|文档|汇报/.test(searchable) ? '文档理解与内容生成' : '',
    /image|png|jpe?g|nano banana|图像|图片/.test(searchable) ? '图像输入或生成' : '',
    /video|seedance|视频/.test(searchable) ? '视频生成或处理' : '',
    /rhino|grasshopper|3d|模型|参数化/.test(searchable) ? '三维或参数化处理' : '',
    /api|fetch|request|http/.test(searchable) ? '外部 API 调用' : '',
  ].filter(Boolean)
  if (!capabilities.length) capabilities.push('自动化脚本与任务处理')
  const keyFiles = [...bundle.files].sort((a, b) => {
    const score = (path: string) => /(^|\/)skill\.md$/i.test(path) ? 0 : /(^|\/)readme(\.md)?$/i.test(path) ? 1 : /package\.json|pyproject\.toml/i.test(path) ? 2 : /\.(tsx?|jsx?|py)$/i.test(path) ? 3 : 4
    return score(a.path) - score(b.path) || a.path.localeCompare(b.path)
  }).slice(0, 8).map((file) => file.path)
  const entryFile = skillFile?.path || keyFiles.find((path) => /package\.json|pyproject\.toml|\.(tsx?|jsx?|py)$/i.test(path)) || keyFiles[0] || bundle.files[0]?.path || ''
  const description = metadata.description || packageData.description || bundle.description || readmeSummary(bundle.files) || `从 ${bundle.label} 读取源代码并适配为设计工作台 Skill。`
  const category = capabilities.includes('视频生成或处理') ? '视频生成' : capabilities.includes('图像输入或生成') ? '图像与视觉' : capabilities.includes('三维或参数化处理') ? '参数化设计' : '设计辅助'
  const warnings = bundle.truncated ? ['源码文件较多，本次只读取关键文件；完整执行包需在服务端接入后处理。'] : []
  if (!skillFile) warnings.push('未发现 SKILL.md，将根据 README、依赖和入口文件生成平台适配草案。')
  return {
    fileCount: bundle.files.length,
    totalBytes: bundle.files.reduce((sum, file) => sum + file.size, 0),
    languages: [...extensionCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    keyFiles,
    entryFile,
    capabilities,
    summary: description,
    suggested: { name: slug, displayName: titleFromSlug(slug), shortName: titleFromSlug(slug), category, description, icon: capabilities.includes('三维或参数化处理') ? 'box' : capabilities.includes('文档理解与内容生成') ? 'file' : 'sparkles', estimatedQuota: 1 },
    warnings,
  }
}

export function buildAdaptedManifest(bundle: SourceBundle, analysis: SourceAnalysis): SkillManifest {
  const now = new Date().toISOString()
  return {
    name: analysis.suggested.name,
    display_name: analysis.suggested.displayName,
    short_name: analysis.suggested.shortName,
    category: analysis.suggested.category,
    description: analysis.suggested.description,
    icon: analysis.suggested.icon,
    version: '1.0.0',
    status: 'published',
    job_title_template: `{project} · ${analysis.suggested.shortName}`,
    input_schema: {
      type: 'object',
      required: ['project', 'prompt'],
      properties: {
        project: { type: 'string', title: '任务名称', default: '新设计任务' },
        prompt: { type: 'string', title: '任务说明', format: 'textarea', description: `描述需要 ${analysis.suggested.shortName} 完成的内容。` },
        source: { type: 'file', title: '任务输入文件（可选）', format: 'file', description: '正式 Worker 接入后传递给原 Skill；本地演示只登记文件。' },
      },
    },
    workflow: [
      { id: 'read', type: 'script', title: '读取任务与适配配置', progress: 20, duration_ms: 450 },
      { id: 'execute', type: 'agent', title: '执行已适配的 Skill 工作流', progress: 70, duration_ms: 650 },
      { id: 'deliver', type: 'script', title: '登记并交付任务成果', progress: 100, duration_ms: 500 },
    ],
    outputs: [{ name: 'result', title: '任务成果', type: 'text', extension: 'txt', name_template: '{project}_任务成果', description: '本地演示成果；原 Skill 的真实输出需由 Worker 回写。', size: '2 KB', required: true, preview: 'file' }],
    resources: { estimated_quota: analysis.suggested.estimatedQuota },
    source: { kind: bundle.kind, label: bundle.label, repositoryUrl: bundle.repositoryUrl, branch: bundle.branch, commit: bundle.commit, license: bundle.license ?? readPackage(bundle.files).license, fileCount: bundle.files.length, entryFile: analysis.entryFile, importedAt: now },
    adaptation: { status: 'tested', runtime: 'local-demo', testedAt: now, changes: adaptationChanges(analysis) },
  }
}

export function adaptationChanges(analysis: SourceAnalysis) {
  return [
    `根据 ${analysis.entryFile || '源码说明'} 生成标准 Registry manifest。`,
    '统一项目空间、任务名称与任务说明输入，保留原能力的文件输入位置。',
    '把原执行入口映射为 Worker 调用边界，源代码不会在浏览器中直接运行。',
    '统一任务状态、额度扣减与成果登记，绑定 API 后可进入统一路由。',
  ]
}

export function testAdaptation(manifest: SkillManifest, analysis: SourceAnalysis): AdaptationCheck[] {
  return [
    { id: 'source', label: '源代码可读取', detail: `已读取 ${analysis.fileCount} 个文本文件，入口：${analysis.entryFile || '未识别'}`, passed: analysis.fileCount > 0 && Boolean(analysis.entryFile) },
    { id: 'identity', label: 'Registry 标识有效', detail: `${manifest.name}@v${manifest.version}`, passed: /^[a-z][a-z0-9-]{2,63}$/.test(manifest.name) && Boolean(manifest.display_name && manifest.short_name) },
    { id: 'contract', label: '输入输出契约完整', detail: `${Object.keys(manifest.input_schema.properties).length} 个输入 · ${manifest.outputs.length} 个成果定义`, passed: Boolean(manifest.input_schema.properties.prompt && manifest.outputs.length) },
    { id: 'workflow', label: '任务阶段可映射', detail: manifest.workflow.map((step) => step.title).join(' → '), passed: manifest.workflow.length >= 2 && manifest.workflow.at(-1)?.progress === 100 },
    { id: 'runtime', label: '本地演示运行边界', detail: '结构适配与演示流程可用；原代码的真实改写和执行仍需服务端 Worker。', passed: manifest.adaptation?.runtime === 'local-demo' },
  ]
}
