import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import { getRuntimeConfig } from '../../app/runtime-config'
import type { Member } from '../members/types'

interface AuthStatus {
  mode: 'demo' | 'team'
  needsSetup: boolean
  authenticated: boolean
  user: Member | null
  profileSetupRequired: boolean
  workspaceName: string
}

const initialStatus: AuthStatus = { mode: getRuntimeConfig().mode === 'team' ? 'team' : 'demo', needsSetup: false, authenticated: false, user: null, profileSetupRequired: false, workspaceName: 'Atelier AI' }

export function useAuth() {
  const [status, setStatus] = useState<AuthStatus>(initialStatus)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const next = await apiClient.request<AuthStatus>('/auth/status')
      setStatus(next)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法连接登录服务。')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const unauthorized = () => setStatus((current) => ({ ...current, authenticated: false, user: null, profileSetupRequired: false }))
    window.addEventListener('atelier:auth-required', unauthorized)
    return () => window.removeEventListener('atelier:auth-required', unauthorized)
  }, [refresh])

  const login = useCallback(async (username: string, password: string) => {
    const result = await apiClient.request<{ user: Member; profileSetupRequired: boolean }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
    setStatus((current) => ({ ...current, mode: 'team', needsSetup: false, authenticated: true, user: result.user, profileSetupRequired: result.profileSetupRequired }))
  }, [])

  const setup = useCallback(async (input: { username: string; displayName: string; jobTitle: string; password: string; workspaceName: string }) => {
    const result = await apiClient.request<{ user: Member; workspaceName: string }>('/auth/setup', { method: 'POST', body: JSON.stringify(input) })
    setStatus({ mode: 'team', needsSetup: false, authenticated: true, user: result.user, profileSetupRequired: false, workspaceName: result.workspaceName })
  }, [])

  const completeProfileSetup = useCallback(async (input: { username: string; displayName: string; password: string }) => {
    const result = await apiClient.request<{ user: Member }>('/auth/complete-profile', { method: 'POST', body: JSON.stringify(input) })
    setStatus((current) => ({ ...current, authenticated: true, user: result.user, profileSetupRequired: false }))
  }, [])

  const logout = useCallback(async () => {
    if (getRuntimeConfig().mode !== 'team') return
    await apiClient.request('/auth/logout', { method: 'POST', body: '{}' })
    setStatus((current) => ({ ...current, mode: 'team', needsSetup: false, authenticated: false, user: null, profileSetupRequired: false }))
  }, [])

  return { ...status, loading, error, login, setup, completeProfileSetup, logout, refresh }
}
