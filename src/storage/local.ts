import { apiClient } from '../api/client'
import { getRuntimeConfig } from '../app/runtime-config'
import type { FileRef, PrepareUploadInput, StorageAdapter, UploadSession } from './types'

const localFileRef = (input: PrepareUploadInput): FileRef => ({
  id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  fileName: input.fileName,
  mimeType: input.mimeType,
  size: input.size,
  storage: 'local-metadata',
})

function metadataSession(input: PrepareUploadInput): UploadSession {
  return { uploadId: `upload-${Date.now()}`, mode: 'metadata-only', fileRef: localFileRef(input) }
}

async function uploadContent(file: File, session: UploadSession) {
  if (session.mode !== 'local-upload' || !session.uploadUrl) return
  const response = await fetch(session.uploadUrl, {
    method: session.uploadMethod ?? 'PUT',
    headers: session.uploadHeaders,
    body: file,
    credentials: 'include',
  })
  if (response.ok) return
  const payload = await response.json().catch(() => null) as { error?: string } | null
  if (response.status === 401) window.dispatchEvent(new Event('atelier:auth-required'))
  throw new Error(payload?.error || `文件上传失败：HTTP ${response.status}`)
}

export class LocalStorageAdapter implements StorageAdapter {
  async prepareUpload(input: PrepareUploadInput): Promise<UploadSession> {
    if (getRuntimeConfig().mode !== 'team') return metadataSession(input)
    return apiClient.request<UploadSession>('/storage/uploads', { method: 'POST', body: JSON.stringify(input) })
  }

  async completeUpload(session: UploadSession): Promise<FileRef> {
    if (session.mode !== 'local-upload') return session.fileRef
    return apiClient.request<FileRef>(`/storage/uploads/${encodeURIComponent(session.uploadId)}/complete`, { method: 'POST' })
  }

  async getDownloadUrl(fileRef: FileRef): Promise<string> {
    if (fileRef.storage === 'local') return `/api/storage/files/${encodeURIComponent(fileRef.id)}/content`
    throw new Error(`演示环境未保存 ${fileRef.fileName} 的文件内容，无法生成下载地址。`)
  }
}

export const localStorageAdapter = new LocalStorageAdapter()

export async function registerLocalFile(file: File, context: Pick<PrepareUploadInput, 'projectId' | 'jobId'> = {}): Promise<FileRef> {
  const session = await localStorageAdapter.prepareUpload({
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    ...context,
  })
  await uploadContent(file, session)
  return localStorageAdapter.completeUpload(session)
}

export async function registerSampleFile(fileName: string, context: Pick<PrepareUploadInput, 'projectId' | 'jobId'> = {}): Promise<FileRef> {
  void context
  const session = metadataSession({ fileName, mimeType: 'application/octet-stream', size: 0 })
  return localStorageAdapter.completeUpload(session)
}
