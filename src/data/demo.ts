import { getLocalManifest } from '../registry/local'
import { hoursAgo } from '../lib/date'
import type { Member } from '../features/members/types'
import type { Job, JobStatus } from '../features/jobs/types'
import type { AtlasNode } from '../features/artifacts/types'
import { interpolate, summarizeInput } from '../features/jobs/utils'
import { makeArtifacts } from '../features/artifacts/utils'
import type { FileRef } from '../storage/types'
import type { Project } from '../features/projects/types'

export const initialMembers: Member[] = [
  { id: 'member-linran', name: '林然', initials: 'LR', role: '设计总监', accessRole: 'admin', isOwner: true, used: 46, limit: 120, baseTasks: 28, lastActive: '刚刚' },
  { id: 'member-zhouyu', name: '周屿', initials: 'ZY', role: '建筑设计师', accessRole: 'admin', used: 32, limit: 120, baseTasks: 19, lastActive: '今天 09:20' },
  { id: 'member-chenmo', name: '陈墨', initials: 'CM', role: '室内设计师', accessRole: 'member', used: 58, limit: 120, baseTasks: 24, lastActive: '昨天 17:42' },
  { id: 'member-zhaoyi', name: '赵一', initials: 'ZY', role: '景观设计师', accessRole: 'member', used: 21, limit: 80, baseTasks: 16, lastActive: '昨天 14:33' },
  { id: 'member-sunning', name: '孙宁', initials: 'SN', role: '建筑设计师', accessRole: 'member', used: 17, limit: 80, baseTasks: 12, lastActive: '11 月 1 日' },
  { id: 'member-xuchuan', name: '许川', initials: 'XC', role: '项目主管', accessRole: 'member', used: 29, limit: 80, baseTasks: 15, lastActive: '10 月 31 日' },
]

export const initialProjects: Project[] = [
  { id: 'project-binjiang', workspaceId: 'atelier-20', name: '滨江展示中心', description: '展示中心概念方案与交互汇报。', memberIds: ['member-chenmo'], createdBy: 'member-linran', createdAt: hoursAgo(96) },
  { id: 'project-yunqi', workspaceId: 'atelier-20', name: '云栖美术馆', description: '美术馆设计排期与成果归档。', memberIds: ['member-zhaoyi'], createdBy: 'member-zhouyu', createdAt: hoursAgo(90) },
  { id: 'project-luhu', workspaceId: 'atelier-20', name: '麓湖景观提升', description: '景观节点、栏杆构造与参数化成果。', memberIds: ['member-chenmo', 'member-zhaoyi'], createdBy: 'member-linran', createdAt: hoursAgo(84) },
  { id: 'project-nanshan', workspaceId: 'atelier-20', name: '南山书院', description: '书院方案、楼梯与庭院构造节点。', memberIds: ['member-chenmo', 'member-sunning'], createdBy: 'member-linran', createdAt: hoursAgo(78) },
  { id: 'project-linxia', workspaceId: 'atelier-20', name: '林下空间', description: '林下空间设计计划与静物汇报。', memberIds: ['member-zhaoyi'], createdBy: 'member-zhouyu', createdAt: hoursAgo(72) },
  { id: 'project-office', workspaceId: 'atelier-20', name: '总部办公改造', description: '办公改造与幕墙节点确认。', memberIds: ['member-xuchuan'], createdBy: 'member-zhouyu', createdAt: hoursAgo(66) },
  { id: 'project-reception', workspaceId: 'atelier-20', name: '接待中心', description: '接待中心方案汇报与任务记录。', memberIds: ['member-chenmo', 'member-sunning'], createdBy: 'member-linran', createdAt: hoursAgo(60) },
]

export const projectIdForName = (name: string) => initialProjects.find((project) => project.name === name)?.id ?? null

const memberByName = (name: string) => initialMembers.find((member) => member.name === name) ?? initialMembers[0]

const sampleFile = (fileName: string): FileRef => ({
  id: `demo-${fileName}`,
  fileName,
  mimeType: 'application/pdf',
  size: 0,
  storage: 'local-metadata',
})

interface SeedJob {
  id: string
  skillId: string
  owner: string
  project: string
  input: Record<string, unknown>
  status: JobStatus
  progress: number
  cost: number
  currentStep: string
  currentStepIndex: number
  hours: number
}

function seedJob(seed: SeedJob): Job {
  const manifest = getLocalManifest(seed.skillId)
  const owner = memberByName(seed.owner)
  const createdAt = hoursAgo(seed.hours)
  const step = manifest.workflow[seed.currentStepIndex]
  return {
    id: seed.id,
    title: interpolate(manifest.job_title_template, { ...seed.input, project: seed.project }),
    skillId: seed.skillId,
    skillVersionId: `${manifest.name}@${manifest.version}`,
    manifestSnapshot: manifest,
    ownerId: owner.id,
    owner: owner.name,
    projectId: projectIdForName(seed.project),
    project: seed.project,
    createdAt,
    updatedAt: createdAt,
    status: seed.status,
    progress: seed.progress,
    cost: seed.cost,
    currentStep: seed.currentStep,
    currentStepIndex: seed.currentStepIndex,
    attempt: 0,
    summary: summarizeInput(manifest, { ...seed.input, project: seed.project }),
    inputSnapshot: { ...seed.input, project: seed.project },
    pendingGate: seed.status === 'waiting_confirmation' ? step?.gate : undefined,
    events: [{
      id: `${seed.id}-seed`,
      event: seed.status === 'completed' ? 'job.completed' : seed.status === 'failed' ? 'job.failed' : 'step.progress',
      progress: seed.progress,
      message: seed.currentStep,
      time: createdAt,
    }],
  }
}

export function createInitialJobs(): Job[] {
  return [
    seedJob({ id: 'A-1038', skillId: 'pdf-to-html-slides-v3', owner: '林然', project: '滨江展示中心', input: { source_pdf: sampleFile('滨江展示中心_概念汇报.pdf'), template: '自动匹配 8 类模板', bilingual: true }, status: 'completed', progress: 100, cost: 8, currentStep: 'HTML 已生成', currentStepIndex: 4, hours: 2 }),
    seedJob({ id: 'A-1037', skillId: 'design-timetable', owner: '周屿', project: '云栖美术馆', input: { start_date: '2026-11-09', duration: 50 }, status: 'completed', progress: 100, cost: 1, currentStep: 'Excel 校验通过', currentStepIndex: 3, hours: 3 }),
    seedJob({ id: 'A-1036', skillId: 'cad-detail-to-rhino-gh', owner: '陈墨', project: '麓湖景观提升', input: { drawing: sampleFile('排水沟节点详图.pdf'), category: '景观', width: 300, depth: 350, wall_thickness: 100, note: '构件级精度' }, status: 'completed', progress: 100, cost: 12, currentStep: '已交付并入库', currentStepIndex: 4, hours: 20 }),
    seedJob({ id: 'A-1035', skillId: 'pdf-to-html-slides-v3', owner: '林然', project: '南山书院', input: { source_pdf: sampleFile('南山书院_方案汇报.pdf'), template: '自动匹配 8 类模板', bilingual: true }, status: 'completed', progress: 100, currentStep: 'HTML 已生成', currentStepIndex: 4, cost: 8, hours: 24 }),
    seedJob({ id: 'A-1034', skillId: 'design-timetable', owner: '赵一', project: '林下空间', input: { start_date: '2026-11-05', duration: 75 }, status: 'completed', progress: 100, cost: 1, currentStep: 'Excel 校验通过', currentStepIndex: 3, hours: 27 }),
    seedJob({ id: 'A-1033', skillId: 'cad-detail-to-rhino-gh', owner: '周屿', project: '总部办公改造', input: { drawing: sampleFile('幕墙收口节点.pdf'), category: '幕墙', width: 200, depth: 80, wall_thickness: 3, note: '确认建模范围' }, status: 'waiting_confirmation', progress: 22, currentStep: '等待确认 2 项图面疑问', currentStepIndex: 1, cost: 0, hours: 30 }),
    seedJob({ id: 'A-1032', skillId: 'pdf-to-html-slides-v3', owner: '陈墨', project: '接待中心', input: { source_pdf: sampleFile('接待中心_文本.pdf'), template: '以图文分栏为主', bilingual: false }, status: 'failed', progress: 31, currentStep: '第 8 页图片提取失败', currentStepIndex: 1, cost: 0, hours: 33 }),
    seedJob({ id: 'A-1031', skillId: 'cad-detail-to-rhino-gh', owner: '林然', project: '南山书院', input: { drawing: sampleFile('庭院井盖节点.pdf'), category: '景观', width: 700, depth: 95, wall_thickness: 60, note: 'GHX 编译验证' }, status: 'completed', progress: 100, cost: 12, currentStep: '已交付并入库', currentStepIndex: 4, hours: 48 }),
  ]
}

export function createInitialArtifacts() {
  return createInitialJobs()
    .filter((job) => job.status === 'completed')
    .flatMap((job) => makeArtifacts(job, job.id.slice(2)))
}

export const initialAtlasNodes: AtlasNode[] = [
  { id: 'N-012', jobId: 'A-1036', name: '景观排水沟节点', category: '景观', ownerId: 'member-chenmo', owner: '陈墨', updated: '昨天 17:41', parameters: ['沟宽 300 mm', '沟深 350 mm', '壁厚 100 mm'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 0 },
  { id: 'N-011', jobId: 'A-1031', name: '庭院隐形井盖', category: '景观', ownerId: 'member-linran', owner: '林然', updated: '10 月 31 日', parameters: ['井径 700 mm', '框高 95 mm', '铺装厚 60 mm'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 1 },
  { id: 'N-010', jobId: 'A-1033', name: '铝板幕墙收口', category: '幕墙', ownerId: 'member-zhouyu', owner: '周屿', updated: '10 月 29 日', parameters: ['板厚 3 mm', '缝宽 20 mm', '龙骨 50 mm'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 2 },
  { id: 'N-009', jobId: 'A-1030', name: '室内架空地台', category: '室内', ownerId: 'member-chenmo', owner: '陈墨', updated: '10 月 26 日', parameters: ['架空高 120 mm', '面层 18 mm', '龙骨 40 mm'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 3 },
  { id: 'N-008', jobId: 'A-1029', name: '楼梯踏步灯槽', category: '照明', ownerId: 'member-sunning', owner: '孙宁', updated: '10 月 22 日', parameters: ['踏步宽 280 mm', '灯槽深 18 mm', '踢面高 160 mm'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 1 },
  { id: 'N-007', jobId: 'A-1028', name: '金属屋面天沟', category: '屋顶', ownerId: 'member-linran', owner: '林然', updated: '10 月 18 日', parameters: ['沟宽 250 mm', '板厚 2 mm', '找坡 1%'], files: ['Rhino 7', 'GHX', '轴测图'], variant: 0 },
]
