import type { View } from './types'

export const viewPaths: Record<View, string> = {
  home: '/',
  projects: '/projects',
  tasks: '/tasks',
  assets: '/artifacts',
  atlas: '/atlas',
  personal: '/personal',
  skills: '/skills',
  integrations: '/integrations',
  storage: '/storage',
  usage: '/usage',
  members: '/members',
  search: '/search',
}

export function viewFromPath(pathname: string): View {
  const section = pathname.split('/').filter(Boolean)[0]
  if (section === 'projects') return 'projects'
  if (section === 'tasks') return 'tasks'
  if (section === 'artifacts') return 'assets'
  if (section === 'atlas') return 'atlas'
  if (section === 'personal') return 'personal'
  if (section === 'skills') return 'skills'
  if (section === 'integrations') return 'integrations'
  if (section === 'storage') return 'storage'
  if (section === 'usage') return 'usage'
  if (section === 'members') return 'members'
  if (section === 'search') return 'search'
  return 'home'
}
