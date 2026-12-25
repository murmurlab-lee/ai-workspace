export type IntegrationStatus = 'local' | 'connected' | 'pending' | 'reserved'
export type ApiProviderId = string
export type ApiProviderStatus = 'connected' | 'pending' | 'reserved' | 'error'

export interface ApiProviderInput {
  name: string
  service: string
  model: string
  healthUrl: string
  baseUrl?: string
  endpoint: string
  credentialEnv: string
  apiKey?: string
  maxConcurrent: number
  requestsPerMinute: number
  description: string
}

export interface ApiProvider extends ApiProviderInput {
  id: ApiProviderId
  baseUrl: string
  status: ApiProviderStatus
  credential: string
  credentialConfigured: boolean
  lastCheckedAt: string | null
  latencyMs: number | null
  httpStatus: number | null
  statusMessage: string
  disabledAt: string | null
}

export interface SkillProviderRoute {
  id: string
  skillId: string
  role: string
  providerId: ApiProviderId
  provider: string
  model: string
  status: IntegrationStatus
}

export interface ApiConnectionResult {
  connected: boolean
  reachable: boolean
  httpStatus: number | null
  latencyMs: number
  checkedAt: string
  message: string
}

export interface ApiIntegration {
  id: string
  providerId: ApiProviderId | null
  skillId: string | null
  fallbackSkillName: string
  capability: string
  provider: string
  model: string
  status: IntegrationStatus
  endpoint: string
  credential: string
  description: string
}
