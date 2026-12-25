import { BarChart3, Boxes, CloudCog, FolderKanban, FolderOpen, HardDrive, LayoutDashboard, ListTodo, UserRound, Users, WandSparkles } from 'lucide-react'
import type { View } from './types'

export const viewLabels: Record<View, string> = {
  home: '工作台',
  projects: '项目空间',
  tasks: '任务中心',
  assets: '成果库',
  atlas: 'Detail Atlas',
  personal: '个人工作站',
  skills: 'Skill 管理',
  integrations: 'API 接入',
  storage: '存储管理',
  usage: '团队额度',
  members: '成员与权限',
  search: '搜索结果',
}

export const adminViews: View[] = ['members', 'skills', 'integrations', 'storage', 'usage']

export const navGroups: { label: string; items: { id: View; icon: typeof LayoutDashboard }[] }[] = [
  { label: '工作区', items: [{ id: 'home', icon: LayoutDashboard }, { id: 'projects', icon: FolderKanban }, { id: 'tasks', icon: ListTodo }, { id: 'assets', icon: FolderOpen }, { id: 'atlas', icon: Boxes }] },
  { label: '个人', items: [{ id: 'personal', icon: UserRound }] },
  { label: '管理', items: [{ id: 'members', icon: Users }, { id: 'skills', icon: WandSparkles }, { id: 'integrations', icon: CloudCog }, { id: 'storage', icon: HardDrive }, { id: 'usage', icon: BarChart3 }] },
]
