export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export class ApiClient {
  private readonly baseUrl: string

  constructor(baseUrl = import.meta.env.VITE_API_BASE_URL || '/api') {
    this.baseUrl = baseUrl
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...init.headers,
      },
      credentials: 'include',
    })
    if (!response.ok) {
      const text = await response.text()
      let message = text
      try {
        const payload = JSON.parse(text) as { error?: string }
        if (payload.error) message = payload.error
      } catch {
        // Preserve a non-JSON server response as the error message.
      }
      if (response.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('atelier:auth-required'))
      throw new ApiError(response.status, message || `请求失败：HTTP ${response.status}`)
    }
    return response.json() as Promise<T>
  }
}

export const apiClient = new ApiClient()
