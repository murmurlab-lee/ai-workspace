export interface FileRef {
  id: string
  fileName: string
  mimeType: string
  size: number
  storage: 'local' | 'local-metadata' | 'oss'
  ossKey?: string
}

export interface PrepareUploadInput {
  fileName: string
  mimeType: string
  size: number
  projectId?: string
  jobId?: string
}

export interface UploadSession {
  uploadId: string
  mode: 'metadata-only' | 'signed-url' | 'local-upload'
  uploadUrl?: string
  uploadMethod?: 'PUT' | 'POST'
  uploadHeaders?: Record<string, string>
  expiresAt?: string
  fileRef: FileRef
}

export interface StorageAdapter {
  prepareUpload(input: PrepareUploadInput): Promise<UploadSession>
  completeUpload(session: UploadSession): Promise<FileRef>
  getDownloadUrl(fileRef: FileRef): Promise<string>
}
