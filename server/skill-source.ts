import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { requestUser } from './auth/middleware.ts'
import { loadAppConfig, type AppConfig } from './config.ts'

type Next = (error?: unknown) => void

type ImportRequest = {
  url?: unknown
}

type GithubTreeItem = {
  path?: string
  type?: string
  size?: number
}

const textExtensions = new Set(['md', 'json', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'toml', 'yaml', 'yml', 'txt', 'html', 'css'])
const ignoredSegments = new Set(['node_modules', 'dist', 'build', '.git', '.next', 'coverage', '__pycache__', '.venv'])
const priorityNames = ['skill.md', 'readme.md', 'readme', 'package.json', 'pyproject.toml', 'requirements.txt', 'manifest.json']

function sendJson(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage): Promise<ImportRequest> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > 16_384) throw new Error('请求内容过大。')
  }
  if (!body) return {}
  const value: unknown = JSON.parse(body)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求格式无效。')
  return value as ImportRequest
}

function parseGithubUrl(value: string) {
  const url = new URL(value.trim())
  if (!['github.com', 'www.github.com'].includes(url.hostname) || url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('请输入不带凭据的 https://github.com/所有者/仓库 地址。')
  }
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) throw new Error('GitHub 地址需要包含仓库所有者和仓库名称。')
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/, '')
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) throw new Error('GitHub 仓库地址格式无效。')
  return { owner, repo }
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Atelier-Skill-Source-Import/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  return headers
}

async function githubFetch(url: string) {
  const response = await fetch(url, { headers: githubHeaders(), redirect: 'error', signal: AbortSignal.timeout(12_000) })
  if (!response.ok) {
    if (response.status === 404) throw new Error('没有找到这个公开仓库；私有仓库需要后续接入服务端授权。')
    if (response.status === 403 || response.status === 429) throw new Error('GitHub API 当前限流，请稍后重试，或改用源代码上传。')
    throw new Error(`GitHub 返回 HTTP ${response.status}，暂时无法读取源码。`)
  }
  return response
}

function isTextPath(path: string) {
  const segments = path.split('/')
  if (segments.some((segment) => ignoredSegments.has(segment))) return false
  const fileName = segments.at(-1)?.toLowerCase() ?? ''
  if (['readme', 'license', 'makefile', 'dockerfile'].includes(fileName)) return true
  const extension = fileName.split('.').pop() ?? ''
  return textExtensions.has(extension)
}

function sourcePriority(path: string) {
  const name = path.split('/').at(-1)?.toLowerCase() ?? ''
  const priority = priorityNames.indexOf(name)
  if (priority >= 0) return priority
  if (/\.(tsx?|jsx?|py)$/.test(name)) return 20
  return 40
}

export function createSkillSourceMiddleware(config?: AppConfig) {
  return async function middleware(request: IncomingMessage, response: ServerResponse, next: Next) {
  const pathname = (request.url ?? '').split('?')[0]
  if (pathname !== '/api/skills/import-github') { next(); return }
  if (request.method !== 'POST') { sendJson(response, 405, { error: '仅支持 POST 导入请求。' }); return }

  try {
    if (config?.mode === 'team') {
      const actor = requestUser(request)
      if (!actor) { sendJson(response, 401, { error: '请先登录。' }); return }
      if (actor.accessRole !== 'admin') { sendJson(response, 403, { error: '只有管理员可以导入 Skill 源码。' }); return }
    }
    const input = await readJson(request)
    if (typeof input.url !== 'string' || !input.url.trim()) {
      sendJson(response, 400, { error: '请输入 GitHub 仓库地址。' })
      return
    }
    const { owner, repo } = parseGithubUrl(input.url)
    const repositoryResponse = await githubFetch(`https://api.github.com/repos/${owner}/${repo}`)
    const repository = await repositoryResponse.json() as { default_branch?: string; full_name?: string; description?: string | null; license?: { spdx_id?: string } | null }
    const branch = repository.default_branch || 'main'
    const [treeResponse, commitResponse] = await Promise.all([
      githubFetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`),
      githubFetch(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`),
    ])
    const treeData = await treeResponse.json() as { tree?: GithubTreeItem[]; truncated?: boolean }
    const commitData = await commitResponse.json() as { sha?: string }
    const candidates = (treeData.tree ?? [])
      .filter((item) => item.type === 'blob' && item.path && isTextPath(item.path) && (item.size ?? 0) <= 200_000)
      .sort((a, b) => sourcePriority(a.path ?? '') - sourcePriority(b.path ?? '') || (a.path ?? '').localeCompare(b.path ?? ''))
    const selected = [...candidates.filter((item) => sourcePriority(item.path ?? '') < 20), ...candidates.filter((item) => sourcePriority(item.path ?? '') >= 20)]
      .filter((item, index, all) => all.findIndex((candidate) => candidate.path === item.path) === index)
      .slice(0, 18)
    if (!selected.length) throw new Error('仓库中没有找到可读取的文本源码或说明文件。')

    const files = await Promise.all(selected.map(async (item) => {
      const path = item.path as string
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch.split('/').map(encodeURIComponent).join('/')}/${path.split('/').map(encodeURIComponent).join('/')}`
      const fileResponse = await fetch(rawUrl, { headers: { 'User-Agent': 'Atelier-Skill-Source-Import/1.0' }, redirect: 'error', signal: AbortSignal.timeout(12_000) })
      if (!fileResponse.ok) return null
      const content = await fileResponse.text()
      return { path, content: content.slice(0, 200_000), size: item.size ?? content.length }
    }))

    sendJson(response, 200, {
      sourceLabel: repository.full_name || `${owner}/${repo}`,
      repositoryUrl: `https://github.com/${owner}/${repo}`,
      description: repository.description || '',
      branch,
      commit: commitData.sha,
      license: repository.license?.spdx_id && repository.license.spdx_id !== 'NOASSERTION' ? repository.license.spdx_id : undefined,
      truncated: Boolean(treeData.truncated) || candidates.length > selected.length,
      files: files.filter((file) => file !== null),
    })
  } catch (reason) {
    const message = reason instanceof Error && reason.name === 'TimeoutError'
      ? '读取 GitHub 超时，请稍后重试或改用源代码上传。'
      : reason instanceof TypeError || (reason instanceof Error && reason.message === 'fetch failed')
        ? 'GitHub 网络读取失败，请稍后重试或改用源代码上传。'
        : reason instanceof Error ? reason.message : 'GitHub 源码读取失败。'
    sendJson(response, 400, { error: message })
  }
  }
}

export function skillSourcePlugin(): Plugin {
  const middleware = createSkillSourceMiddleware(loadAppConfig())
  return {
    name: 'atelier-skill-source-api',
    configureServer(server) { server.middlewares.use((request, response, next) => { void middleware(request, response, next) }) },
    configurePreviewServer(server) { server.middlewares.use((request, response, next) => { void middleware(request, response, next) }) },
  }
}
