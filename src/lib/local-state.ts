import { useEffect, useState } from 'react'

export function useLocalState<T>(key: string, initial: () => T) {
  const [state, setState] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved ? JSON.parse(saved) as T : initial()
    } catch {
      return initial()
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state))
    } catch {
      // The UI remains usable when browser storage is unavailable or full.
    }
  }, [key, state])

  return [state, setState] as const
}
