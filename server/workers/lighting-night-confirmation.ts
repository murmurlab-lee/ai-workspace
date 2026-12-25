function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown, label: string, allowZero = false) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < (allowZero ? 0 : 1)) throw new Error(`${label}无效。`)
  return value
}

function candidate(value: unknown) {
  if (!record(value) || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) {
    throw new Error('夜景候选身份无效，请重新生成并验收。')
  }
  return {
    sha256: value.sha256,
    attempt: positiveInteger(value.attempt, '夜景生成尝试次数', true),
    generation: positiveInteger(value.generation, '夜景生成序号'),
  }
}

export function nextNightGeneration(previous: unknown) {
  if (previous === undefined) return 1
  return candidate(previous).generation + 1
}

export function rebuildNightApproval(candidateValue: unknown, fileValue: unknown) {
  const current = candidate(candidateValue)
  if (!record(fileValue) || typeof fileValue.id !== 'string' || !fileValue.id.trim()) {
    throw new Error('夜景候选文件无效，请重新生成并验收。')
  }
  return { fileId: fileValue.id, ...current }
}

export function isMatchingNightApproval(approval: unknown, expected: ReturnType<typeof rebuildNightApproval>) {
  return record(approval)
    && approval.fileId === expected.fileId
    && approval.sha256 === expected.sha256
    && approval.attempt === expected.attempt
    && approval.generation === expected.generation
}
