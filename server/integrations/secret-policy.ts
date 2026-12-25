import { HttpError } from '../http.ts'

const DEFAULT_PROVIDER_SECRETS = ['KIMI_API_KEY', 'SEEDANCE_API_KEY', 'NANO_BANANA_API_KEY']
const SECRET_NAME = /^[A-Z][A-Z0-9_]*_API_KEY$/

export function allowedProviderSecretNames(environment: NodeJS.ProcessEnv = process.env) {
  const configured = (environment.ATELIER_PROVIDER_SECRET_NAMES ?? '')
    .split(',').map((name) => name.trim()).filter(Boolean)
  return new Set([...DEFAULT_PROVIDER_SECRETS, ...configured])
}

export function assertAllowedProviderSecretName(name: string, environment: NodeJS.ProcessEnv = process.env) {
  if (!name) return ''
  if (!SECRET_NAME.test(name)) throw new HttpError(400, '密钥环境变量名需使用大写字母、数字和下划线，并以 _API_KEY 结尾。')
  if (!allowedProviderSecretNames(environment).has(name)) {
    throw new HttpError(400, `环境变量 ${name} 不在 Provider 密钥白名单中；部署方可通过 ATELIER_PROVIDER_SECRET_NAMES 显式允许。`)
  }
  return name
}
