import type { SkillSummary } from './types'

type TaskOptionSkill = Pick<SkillSummary, 'registryStatus' | 'adapterStatus'>

/** 新建任务与 Registry 同步：已发布即显示，草稿、已卸载和已删除不显示。 */
export function getNewTaskSkills<T extends TaskOptionSkill>(skills: T[]): T[] {
  return skills.filter((skill) => skill.registryStatus === 'published')
}

/** Worker 状态只决定是否可运行，不再把已发布 Skill 从选择列表中隐藏。 */
export function canRunSkill(skill: TaskOptionSkill, teamMode: boolean): boolean {
  return skill.registryStatus === 'published' && (!teamMode || skill.adapterStatus === 'ready')
}
