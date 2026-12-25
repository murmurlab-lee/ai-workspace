import { unzipSync } from 'fflate'
import { isTextSourcePath, type SourceBundle, type SourceFile } from './source-analysis'

export * from './source-analysis'

const decoder = new TextDecoder()

async function filesFromZip(file: File): Promise<SourceFile[]> {
  if (file.size > 10 * 1024 * 1024) throw new Error('ZIP 文件不能超过 10 MB。')
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const files: SourceFile[] = []
  let totalBytes = 0
  for (const [path, bytes] of Object.entries(entries)) {
    if (!isTextSourcePath(path) || bytes.length > 200_000) continue
    totalBytes += bytes.length
    if (totalBytes > 2 * 1024 * 1024) break
    files.push({ path, content: decoder.decode(bytes).slice(0, 200_000), size: bytes.length })
    if (files.length >= 120) break
  }
  return files
}

export async function readUploadedFiles(fileList: FileList | File[]): Promise<SourceBundle> {
  const selected = Array.from(fileList)
  if (!selected.length) throw new Error('请选择 ZIP 或源代码文件。')
  const files: SourceFile[] = []
  for (const file of selected.slice(0, 120)) {
    const path = file.webkitRelativePath || file.name
    if (/\.zip$/i.test(file.name)) files.push(...await filesFromZip(file))
    else if (isTextSourcePath(path) && file.size <= 200_000) files.push({ path, content: (await file.text()).slice(0, 200_000), size: file.size })
  }
  const unique = [...new Map(files.map((file) => [file.path, file])).values()].slice(0, 120)
  if (!unique.length) throw new Error('没有读取到文本源码。请上传 ZIP、SKILL.md、README、JSON、TS、JS 或 Python 文件。')
  return { kind: 'upload', label: selected.length === 1 ? selected[0].name : `${selected[0].name} 等 ${selected.length} 个文件`, files: unique, truncated: selected.length > 120 || unique.length >= 120 }
}

export async function readGithubSource(url: string): Promise<SourceBundle> {
  const response = await fetch('/api/skills/import-github', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })
  const data = await response.json() as { error?: string; sourceLabel?: string; repositoryUrl?: string; description?: string; branch?: string; commit?: string; license?: string; truncated?: boolean; files?: SourceFile[] }
  if (!response.ok || !data.files) throw new Error(data.error || 'GitHub 源码读取失败。')
  return { kind: 'github', label: data.sourceLabel || url, repositoryUrl: data.repositoryUrl, description: data.description, branch: data.branch, commit: data.commit, license: data.license, truncated: data.truncated, files: data.files }
}
