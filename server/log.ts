const SECRET_NAME = /(?:API[_-]?KEY|ACCESS[_-]?KEY|TOKEN|SECRET|PASSWORD|AUTHORIZATION|COOKIE)/i

export function sensitiveEnvironmentValues(environment: NodeJS.ProcessEnv = process.env) {
  return Object.entries(environment)
    .filter(([key, value]) => SECRET_NAME.test(key) && typeof value === 'string' && value.length >= 6)
    .map(([, value]) => value!)
}

export function redactSensitiveText(value: unknown, secrets: readonly string[] = []) {
  let text = String(value)
  for (const secret of [...secrets].filter((item) => item.length >= 6).sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join('[REDACTED]')
  }
  return text
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?key|token|secret|password|authorization|cookie)["']?\s*[:=]\s*["']?)[^\s,"';&}]+/gi, '$1[REDACTED]')
    .slice(0, 12_000)
}

export function logServerError(scope: string, reason: unknown) {
  const detail = reason instanceof Error ? reason.stack || reason.message : reason
  console.error(`${scope} ${redactSensitiveText(detail, sensitiveEnvironmentValues())}`)
}
