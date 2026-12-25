import type { SkillArtifactOutput } from '../../packages/skill-sdk/index.ts'
import type { FileRef } from '../../src/storage/types.ts'
import { MAX_LOCAL_FILE_BYTES } from '../storage/service.ts'

export async function artifactContent(artifact: SkillArtifactOutput, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (typeof artifact.content === 'string') return Buffer.from(artifact.content, 'utf8')
  if (artifact.content instanceof Uint8Array) return Buffer.from(artifact.content.buffer, artifact.content.byteOffset, artifact.content.byteLength)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of artifact.content) {
    signal?.throwIfAborted()
    const buffer = Buffer.from(chunk)
    size += buffer.byteLength
    if (size > MAX_LOCAL_FILE_BYTES) throw new Error('Worker 成果超过本地文件大小限制。')
    chunks.push(buffer)
  }
  signal?.throwIfAborted()
  return Buffer.concat(chunks)
}

export function isLocalFileRef(value: unknown): value is FileRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const file = value as Partial<FileRef>
  return typeof file.id === 'string' && typeof file.fileName === 'string' && typeof file.mimeType === 'string'
    && typeof file.size === 'number' && Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= MAX_LOCAL_FILE_BYTES
    && file.storage === 'local'
}
