import { useState, type FormEvent } from 'react'
import { AlertCircle, ArrowRight, File, Upload } from 'lucide-react'
import { SkillGlyph } from '../../components/common/SkillGlyph'
import { registerLocalFile, registerSampleFile } from '../../storage/local'
import type { InputFieldSchema, SkillVersion } from '../../registry/types'
import type { Project } from '../projects/types'
import { getSkillExecutionStatus } from '../../registry/execution'

interface FileSelection {
  file?: File
  sample?: string
}

function initialValues(version: SkillVersion) {
  return Object.fromEntries(Object.entries(version.manifest.input_schema.properties).map(([key, field]) => {
    if (field.default !== undefined) return [key, field.default]
    if (field.format === 'date') return [key, new Date().toISOString().slice(0, 10)]
    if (field.type === 'boolean') return [key, false]
    return [key, '']
  }))
}

export function SchemaForm({ version, adapterReady, projects, initialProjectId, demoMode, onCancel, onSubmit }: {
  version: SkillVersion
  adapterReady?: boolean
  projects: Project[]
  initialProjectId?: string | null
  demoMode: boolean
  onCancel: () => void
  onSubmit: (input: Record<string, unknown>, projectId: string) => Promise<void>
}) {
  const { manifest } = version
  const executionStatus = getSkillExecutionStatus(manifest, demoMode ? 'demo' : 'team', adapterReady)
  const [projectId, setProjectId] = useState(() => projects.some((project) => project.id === initialProjectId) ? initialProjectId! : projects[0]?.id ?? '')
  const [values, setValues] = useState<Record<string, unknown>>(() => initialValues(version))
  const [files, setFiles] = useState<Record<string, FileSelection>>({})
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const required = new Set(manifest.input_schema.required ?? [])

  const update = (key: string, value: unknown) => setValues((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (executionStatus.demoBlocked) return
    setError('')
    const entries = Object.entries(manifest.input_schema.properties)
    for (const [key, field] of entries) {
      if (key === 'project' || !required.has(key)) continue
      if (field.type === 'file' && !files[key]) { setError(`请上传${field.title}${demoMode ? '，或使用示例文件' : ''}。`); return }
      if (field.type !== 'file' && (values[key] === '' || values[key] === undefined)) { setError(`请填写${field.title}。`); return }
    }

    if (!projectId) { setError('请选择一个可访问的项目空间。'); return }
    setSubmitting(true)
    try {
      const input: Record<string, unknown> = { ...values, project: projects.find((project) => project.id === projectId)?.name ?? values.project }
      for (const [key, field] of entries) {
        if (field.type !== 'file') continue
        const selection = files[key]
        if (selection?.file) input[key] = await registerLocalFile(selection.file, { projectId })
        else if (selection?.sample) input[key] = await registerSampleFile(selection.sample, { projectId })
      }
      await onSubmit(input, projectId)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '任务提交失败，请重试。')
    } finally {
      setSubmitting(false)
    }
  }

  const renderField = (key: string, field: InputFieldSchema) => {
    const label = <span>{field.title}{field.unit ? `（${field.unit}）` : ''}{required.has(key) && <b>*</b>}</span>
    if (field.type === 'file') {
      const selection = files[key]
      const fileName = selection?.file?.name ?? selection?.sample
      return <div className="field" key={key}>
        <span className="field-label">{field.title}{required.has(key) && <b>*</b>}</span>
        <label className="upload-zone"><Upload size={22} /><strong>{fileName || '点击选择本地文件'}</strong><small>{field.description}</small><input type="file" accept={field.accept?.join(',')} onChange={(event) => setFiles((current) => ({ ...current, [key]: { file: event.target.files?.[0] } }))} /></label>
        {demoMode && field.sample && <button type="button" className="text-button sample-button" onClick={() => setFiles((current) => ({ ...current, [key]: { sample: field.sample } }))}><File size={14} />使用示例文件</button>}
      </div>
    }
    if (field.type === 'boolean') {
      return <label className="check-row" key={key}><input type="checkbox" checked={Boolean(values[key])} onChange={(event) => update(key, event.target.checked)} /><span><strong>{field.title}</strong>{field.description && <small>{field.description}</small>}</span></label>
    }
    if (field.enum) {
      return <label className="field" key={key}>{label}<select value={String(values[key] ?? '')} onChange={(event) => update(key, event.target.value)}>{field.enum.map((option, index) => <option key={String(option)} value={String(option)}>{field.enum_names?.[index] ?? option}</option>)}</select></label>
    }
    if (field.format === 'textarea') {
      return <label className="field" key={key}>{label}<textarea rows={3} value={String(values[key] ?? '')} onChange={(event) => update(key, event.target.value)} /></label>
    }
    if (field.type === 'integer' || field.type === 'number') {
      return <label className="field" key={key}>{label}<input type="number" value={String(values[key] ?? '')} min={field.minimum} max={field.maximum} required={required.has(key)} onChange={(event) => update(key, event.target.value === '' ? '' : Number(event.target.value))} /></label>
    }
    return <label className="field" key={key}>{label}<input type={field.format === 'date' ? 'date' : 'text'} value={String(values[key] ?? '')} required={required.has(key)} onChange={(event) => update(key, event.target.value)} /></label>
  }

  return <form onSubmit={(event) => { void submit(event) }} className="task-form">
    <div className="skill-form-intro"><span className="skill-form-icon"><SkillGlyph icon={manifest.icon} size={24} /></span><div><strong>{manifest.name}</strong><span>v{manifest.version} · 预计 {manifest.resources.estimated_quota} AI 点</span></div></div>
    {(demoMode || executionStatus.requiresExternalApi || !executionStatus.hasRealWorker) && <div className="execution-guidance">
      <div className="execution-badges">{executionStatus.badges.map((badge) => <span className="execution-badge" key={badge}>{badge}</span>)}</div>
      <div className="form-note execution-notice"><AlertCircle size={16} /><span>{executionStatus.notice}</span></div>
    </div>}
    <label className="field"><span>所属项目空间<b>*</b></span><select value={projectId} onChange={(event) => { const nextId = event.target.value; setProjectId(nextId); update('project', projects.find((project) => project.id === nextId)?.name ?? '') }}><option value="" disabled>选择项目</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
    {Object.entries(manifest.input_schema.properties).filter(([key]) => key !== 'project').map(([key, field]) => renderField(key, field))}
    {manifest.workflow.some((step) => step.type === 'confirmation') && <div className="form-note"><AlertCircle size={16} /><span>此 Skill 包含人工确认门；任务会在需要确认时暂停，确认后从后续阶段继续。</span></div>}
    {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="submit" className="button primary" disabled={submitting || executionStatus.demoBlocked}>{executionStatus.demoBlocked ? '当前仅支持查看示例' : submitting ? '正在提交…' : '提交测试任务'}<ArrowRight size={16} /></button></div>
  </form>
}
