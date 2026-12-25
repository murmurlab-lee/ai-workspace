import { useEffect, useState } from 'react'

export interface Repository<T> {
  read(fallback: T): T
  write(value: T): void
}

export function useRepositoryState<T>(repository: Repository<T>, initial: () => T) {
  const [state, setState] = useState<T>(() => repository.read(initial()))
  useEffect(() => repository.write(state), [repository, state])
  return [state, setState] as const
}
