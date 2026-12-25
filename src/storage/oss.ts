import { apiClient } from '../api/client'
import type { FileRef, PrepareUploadInput, StorageAdapter, UploadSession } from './types'

interface DownloadUrlResponse {
  url: string
  expiresAt: string
}

/**
 * OSS integration contract. Credentials stay on the backend: it returns a
 * short-lived upload session and later authorizes downloads per file/member.
 * This adapter is not selected by the local demo and never fabricates success.
 */
export class OssStorageAdapter implements StorageAdapter {
  async prepareUpload(input: PrepareUploadInput): Promise<UploadSession> {
    return apiClient.request<UploadSession>('/storage/uploads', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  }

  async completeUpload(session: UploadSession): Promise<FileRef> {
    return apiClient.request<FileRef>(`/storage/uploads/${encodeURIComponent(session.uploadId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({ fileRef: session.fileRef }),
    })
  }

  async getDownloadUrl(fileRef: FileRef): Promise<string> {
    if (fileRef.storage !== 'oss' || !fileRef.ossKey) {
      throw new Error('该文件没有可下载的 OSS 对象。')
    }
    const response = await apiClient.request<DownloadUrlResponse>(`/storage/files/${encodeURIComponent(fileRef.id)}/download-url`, {
      method: 'POST',
      body: JSON.stringify({ ossKey: fileRef.ossKey }),
    })
    return response.url
  }
}

export const ossStorageAdapter = new OssStorageAdapter()
