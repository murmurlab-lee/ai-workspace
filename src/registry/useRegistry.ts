import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocalState } from '../lib/local-state'
import { localRegistry, manifestToSummary } from './local'
import { serverRegistry } from './server-repository'
import type { SourceBundle } from './source-analysis'
import type { CreateSkillInput, SkillManifest, SkillReviewStatus, SkillSummary } from './types'

export function useRegistry(teamMode = false) {
  const repository = teamMode ? serverRegistry : localRegistry
  const [skills, setSkills] = useState<SkillSummary[]>([])
  const [customManifests, setCustomManifests] = useLocalState<SkillManifest[]>('atelier-demo-custom-skills-v1', () => [])
  const [disabledSkillIds, setDisabledSkillIds] = useLocalState<string[]>('atelier-demo-disabled-skills-v1', () => [])
  const [deletedSkillIds, setDeletedSkillIds] = useLocalState<string[]>('atelier-demo-deleted-skills-v1', () => [])
  const [nameOverrides, setNameOverrides] = useLocalState<Record<string, string>>('atelier-skill-display-names-v1', () => ({}))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const items = await repository.listSkills()
      setSkills(items)
      setError('')
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Registry 加载失败。'
      setError(message)
      throw reason
    }
  }, [repository])

  useEffect(() => {
    let active = true
    repository.listSkills()
      .then((items) => {
        if (active) { setSkills(items); setError('') }
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Registry 加载失败。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [repository])

  const allSkills = useMemo(() => {
    const combined = teamMode ? skills : [...skills, ...customManifests.map(manifestToSummary)]
    if (teamMode) return combined
    return combined.filter((skill) => !deletedSkillIds.includes(skill.id)).map((skill) => {
      const nameOverride = nameOverrides[skill.id]
      const disabled = disabledSkillIds.includes(skill.id)
      if (!nameOverride && !disabled) return skill
      const displayName = nameOverride ?? skill.displayName
      const renameVersion = (version: SkillSummary['versions'][number]) => ({
        ...version,
        manifest: { ...version.manifest, display_name: displayName },
      })
      return {
        ...skill,
        displayName,
        registryStatus: disabled ? 'disabled' as const : skill.registryStatus,
        latestVersion: renameVersion(skill.latestVersion),
        versions: skill.versions.map(renameVersion),
      }
    })
  }, [teamMode, skills, customManifests, disabledSkillIds, deletedSkillIds, nameOverrides])

  const createSkill = async (input: CreateSkillInput, adaptedManifest?: SkillManifest, source?: SourceBundle) => {
    const clean = {
      ...input,
      name: input.name.trim(),
      displayName: input.displayName.trim(),
      shortName: input.shortName.trim(),
      category: input.category.trim(),
      description: input.description.trim(),
    }
    if (!/^[a-z][a-z0-9-]{2,63}$/.test(clean.name)) throw new Error('Skill ID 需以字母开头，只使用小写字母、数字和连字符。')
    if (!clean.displayName || !clean.shortName || !clean.category || !clean.description) throw new Error('请完整填写 Skill 名称、分类和说明。')
    if (!Number.isFinite(clean.estimatedQuota) || clean.estimatedQuota < 0) throw new Error('单次额度必须是大于或等于 0 的数字。')
    if (allSkills.some((skill) => skill.id === clean.name)) throw new Error('这个 Skill ID 已存在。')
    const localManifest: SkillManifest = {
      name: clean.name,
      display_name: clean.displayName,
      short_name: clean.shortName,
      version: '1.0.0',
      category: clean.category,
      description: clean.description,
      icon: clean.icon,
      status: teamMode ? 'draft' : 'published',
      job_title_template: `{project} · ${clean.shortName}`,
      input_schema: {
        type: 'object',
        required: ['project', 'prompt'],
        properties: {
          project: { type: 'string', title: '任务名称', default: '新设计任务' },
          prompt: { type: 'string', title: '任务说明', format: 'textarea', description: '描述需要这个 Skill 完成的内容。' },
        },
      },
      workflow: [
        { id: 'read', type: 'script', title: '读取任务与 API 配置', progress: 25, duration_ms: 500 },
        { id: 'execute', type: 'agent', title: '执行 Skill 工作流', progress: 72, duration_ms: 700 },
        { id: 'deliver', type: 'script', title: '登记并交付成果', progress: 100, duration_ms: 600 },
      ],
      outputs: [{ name: 'result', title: '任务成果', type: 'text', extension: 'txt', name_template: '{project}_任务成果', description: '由本地演示任务引擎登记的文本成果。', size: '2 KB', required: true, preview: 'file' }],
      resources: { estimated_quota: clean.estimatedQuota },
    }
    const manifest: SkillManifest = adaptedManifest ? {
      ...adaptedManifest,
      name: clean.name,
      display_name: clean.displayName,
      short_name: clean.shortName,
      version: '1.0.0',
      category: clean.category,
      description: clean.description,
      icon: clean.icon,
      status: teamMode ? 'draft' : 'published',
      job_title_template: `{project} · ${clean.shortName}`,
      resources: { estimated_quota: clean.estimatedQuota },
    } : localManifest
    if (teamMode) {
      const skill = await serverRegistry.create(manifest, source)
      await refresh()
      return skill
    }
    setDeletedSkillIds((current) => current.filter((id) => id !== manifest.name))
    setDisabledSkillIds((current) => current.filter((id) => id !== manifest.name))
    setNameOverrides((current) => {
      if (!(manifest.name in current)) return current
      const next = { ...current }
      delete next[manifest.name]
      return next
    })
    setCustomManifests((current) => [...current.filter((item) => item.name !== manifest.name), manifest])
    return manifestToSummary(manifest)
  }

  const renameSkill = async (skillId: string, value: string) => {
    const displayName = value.trim()
    if (!displayName) throw new Error('Skill 名称不能为空。')
    if (displayName.length > 40) throw new Error('Skill 名称不能超过 40 个字符。')
    if (!allSkills.some((skill) => skill.id === skillId)) throw new Error('要修改的 Skill 不存在。')
    if (allSkills.some((skill) => skill.id !== skillId && skill.displayName === displayName)) throw new Error('这个 Skill 名称已被使用。')
    if (teamMode) {
      await serverRegistry.rename(skillId, displayName)
      await refresh()
      return
    }
    setNameOverrides((current) => ({ ...current, [skillId]: displayName }))
  }

  const publishSkill = async (skillId: string, versionId: string) => {
    if (!teamMode) throw new Error('Demo 使用本地只读版本；请在 Team 模式管理发布状态。')
    await serverRegistry.publish(skillId, versionId)
    await refresh()
  }

  const reviewSkill = async (skillId: string, versionId: string, decision: Extract<SkillReviewStatus, 'approved' | 'changes_requested'>, note: string) => {
    if (!teamMode) throw new Error('Demo 使用本地只读版本；请在 Team 模式管理人工审核。')
    await serverRegistry.review(skillId, versionId, decision, note)
    await refresh()
  }

  const disableSkill = async (skillId: string) => {
    if (teamMode) {
      await serverRegistry.disable(skillId)
      await refresh()
      return
    }
    if (!allSkills.some((skill) => skill.id === skillId)) throw new Error('要卸载的 Skill 不存在。')
    setDisabledSkillIds((current) => current.includes(skillId) ? current : [...current, skillId])
  }

  const restoreSkill = async (skillId: string) => {
    if (teamMode) {
      await serverRegistry.enable(skillId)
      await refresh()
      return
    }
    const skill = allSkills.find((item) => item.id === skillId)
    if (!skill) throw new Error('要重新加载的 Skill 不存在。')
    if (skill.registryStatus !== 'disabled') throw new Error('只有已卸载的 Skill 可以重新加载。')
    setDisabledSkillIds((current) => current.filter((id) => id !== skillId))
  }

  const deleteSkill = async (skillId: string, confirmation: string) => {
    if (teamMode) {
      await serverRegistry.remove(skillId, confirmation)
      await refresh()
      return
    }
    if (confirmation !== skillId) throw new Error('请输入完整 Skill ID 以确认删除。')
    if (!allSkills.some((skill) => skill.id === skillId)) throw new Error('要删除的 Skill 不存在。')
    setCustomManifests((current) => current.filter((manifest) => manifest.name !== skillId))
    setDeletedSkillIds((current) => current.includes(skillId) ? current : [...current, skillId])
    setDisabledSkillIds((current) => current.filter((id) => id !== skillId))
    setNameOverrides((current) => {
      if (!(skillId in current)) return current
      const next = { ...current }
      delete next[skillId]
      return next
    })
  }

  return { skills: allSkills, loading, error, createSkill, renameSkill, reviewSkill, publishSkill, disableSkill, restoreSkill, deleteSkill, refresh }
}
