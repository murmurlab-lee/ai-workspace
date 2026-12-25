import { useState, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, Box, Check, CheckCircle2, Circle, Clock3, Download, FileCode2, FileImage, LoaderCircle, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { ProgressBar } from '../../components/common/ProgressBar'
import { StatusBadge } from '../../components/common/StatusBadge'
import type { Artifact } from '../artifacts/types'
import type { ConfirmationInput, Job } from './types'

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function fileUrl(value: unknown) {
  const file = object(value)
  return typeof file.id === 'string' && file.storage === 'local' ? `/api/storage/files/${encodeURIComponent(file.id)}/content` : null
}

function EmptyExecution({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="lighting-execution-empty"><span>{icon}</span><h3>{title}</h3><div>{children}</div></div>
}

export function CadDetailTaskDetail({ job, artifacts, onConfirm, onRetry, onArtifact }: {
  job: Job
  artifacts: Artifact[]
  onConfirm: (input: ConfirmationInput) => Promise<void>
  onRetry: () => void
  onArtifact: (artifact: Artifact) => void
}) {
  const step = job.manifestSnapshot.workflow[job.currentStepIndex]
  const waiting = job.status === 'waiting_confirmation' && step?.id === 'review'
  const spec = object(job.executionState?.data.spec)
  const sliders = Array.isArray(spec.sliders) ? spec.sliders.map(object) : []
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const referenceUrl = `/api/jobs/${encodeURIComponent(job.id)}/cad-reference/page-1.png`
  const [failedReference, setFailedReference] = useState('')
  const [values, setValues] = useState<Record<string, number>>(() => Object.fromEntries(sliders.filter((slider) => typeof slider.var === 'string' && typeof slider.value === 'number').map((slider) => [String(slider.var), Number(slider.value)])))
  const objectCount = typeof job.executionState?.data.objectCount === 'number' ? job.executionState.data.objectCount : null
  const compileCheck = object(job.executionState?.data.compileCheck)

  const confirm = async () => {
    setSaving(true)
    setError('')
    try {
      const confirmedSliders = sliders.map((slider) => ({ ...slider, value: typeof slider.var === 'string' ? values[slider.var] : slider.value }))
      await onConfirm({ decision: 'confirm', data: { spec: { ...spec, sliders: confirmedSliders, confirmed: true } } })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '参数确认失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return <div className="lighting-task cad-detail-task">
    <div className="lighting-task-overview">
      <div><StatusBadge status={job.status} /><span>真实 Python / rhino3dm Worker</span></div>
      <div><strong>{job.progress}%</strong><span>预占 {job.manifestSnapshot.resources.estimated_quota} AI 点</span></div>
    </div>
    <ProgressBar value={job.progress} />
    <ol className="lighting-stage-rail cad-stage-rail">{job.manifestSnapshot.workflow.map((item, index) => {
      const done = job.status === 'completed' || index < job.currentStepIndex
      const active = index === job.currentStepIndex && job.status !== 'completed'
      return <li key={item.id} className={done ? 'done' : active ? 'active' : ''}>
        <span>{done ? <Check size={13} /> : <Circle size={10} fill={active ? 'currentColor' : 'none'} />}</span><small>{item.title}</small>
      </li>
    })}</ol>

    <div className="lighting-workspace">
      <section className="lighting-execution-panel">
        {waiting && <div className="cad-review">
          <div className="cad-review-heading"><div><span>PARAMETER REVIEW</span><h3>核对图面与井盖参数</h3></div><span className="cad-scope-badge">当前模板 · 隐形铺装井盖</span></div>
          <div className="cad-reference">
            {failedReference === referenceUrl ? <div className="cad-reference-missing"><FileImage size={26} /><strong>参照图暂不可用</strong><p>当前任务没有可读取的 Worker 参照图。请重新运行 Worker，或依据原始 PDF 核对参数。</p></div> : <img src={referenceUrl} alt="Worker 实际栅格化的节点 PDF 首页" onError={() => setFailedReference(referenceUrl)} />}
            <div><strong>图面仅作人工核对参照</strong><p>当前版本没有声明自动读取图面尺寸。请以图纸为准调整右侧参数；其他节点类型需要新增几何模板。</p></div>
          </div>
          <div className="cad-parameter-grid">{sliders.map((slider, index) => {
            const key = typeof slider.var === 'string' ? slider.var : String(index)
            const value = values[key]
            return <label key={key}><span>{typeof slider.nick === 'string' ? slider.nick : key}<small>{key} · mm</small></span><div><input type="number" required min={typeof slider.min === 'number' ? slider.min : undefined} max={typeof slider.max === 'number' ? slider.max : undefined} step={slider.digits === 0 ? 1 : 0.1} value={value ?? ''} onChange={(event) => setValues((current) => ({ ...current, [key]: Number(event.target.value) }))} /><small>{String(slider.min)}–{String(slider.max)}</small></div></label>
          })}</div>
          <div className="cad-review-actions"><p><AlertCircle size={15} />确认后将按这些数值生成真实几何；不会用示例成果替代。</p><button className="button primary" disabled={saving || sliders.length !== 13 || sliders.some((slider) => typeof slider.var !== 'string' || !Number.isFinite(values[slider.var]))} onClick={() => { void confirm() }}>{saving ? <LoaderCircle className="spin" size={16} /> : <SlidersHorizontal size={16} />}确认参数并开始建模<ArrowRight size={15} /></button></div>
          {saving && <div className="lighting-saving"><LoaderCircle className="spin" size={24} /><strong>正在保存参数并启动真实建模</strong></div>}
        </div>}

        {(job.status === 'queued' || job.status === 'running') && <EmptyExecution icon={<LoaderCircle size={28} className={job.status === 'running' ? 'spin' : ''} />} title={job.status === 'queued' ? '等待节点建模 Worker' : step?.title ?? 'Worker 正在执行'}>
          <p>{job.status === 'queued' ? '任务已进入独立队列，会按顺序自动启动。' : '正在真实栅格化 PDF、生成 Rhino 构件、渲染轴测图或校验 GHX。'}</p>
          <small>{job.currentStep}</small>
        </EmptyExecution>}

        {job.status === 'failed' && <EmptyExecution icon={<AlertCircle size={30} />} title="真实建模在以下阶段停止"><p>{job.currentStep}</p><small>不会以预置模型或模拟成功替代。重试会从当前失败阶段继续。</small><button className="button primary" onClick={onRetry}><RotateCcw size={16} />从失败阶段重试</button></EmptyExecution>}

        {job.status === 'completed' && <div className="cad-complete">
          <div className="cad-complete-heading"><span><Box size={25} /></span><div><small>REAL WORKER OUTPUT</small><h3>三项节点成果已交付</h3><p>{objectCount ?? '—'} 个真实构件已写入 Rhino 7；成果已进入项目本地 Atlas，未调用 OSS。</p></div></div>
          <div className="cad-artifact-grid">{artifacts.map((artifact) => <article key={artifact.id}>
            <button className="cad-artifact-preview" onClick={() => onArtifact(artifact)}>{artifact.type === 'png' ? <img src={fileUrl(artifact.file) ?? ''} alt={artifact.name} /> : artifact.type === 'rhino' ? <Box size={38} /> : <FileCode2 size={38} />}</button>
            <div><button onClick={() => onArtifact(artifact)}><strong>{artifact.name}</strong><small>{artifact.file.fileName} · {artifact.size}</small></button><a href={fileUrl(artifact.file) ?? undefined} download={artifact.file.fileName} aria-label={`下载 ${artifact.name}`}><Download size={17} /></a></div>
          </article>)}</div>
          <div className="cad-validation-note"><CheckCircle2 size={16} /><span>GHX 五重结构校验通过；模拟编译{compileCheck.status === 'passed' ? '通过' : '未执行（本机无 dotnet）'}。Rhino／Grasshopper 本机打开仍需用户侧验收。</span></div>
        </div>}
        {error && <div className="form-error lighting-error" role="alert"><AlertCircle size={16} />{error}</div>}
      </section>

      <aside className="lighting-task-aside">
        <div className="lighting-current-step"><span>当前阶段</span><h3>{step?.title ?? '任务已交付'}</h3><p>{step?.gate?.description ?? (job.status === 'completed' ? '真实模型、参数化文件和轴测图已归档。' : 'Worker 会先准备图面参照和参数模板。')}</p></div>
        <dl><div><dt>项目空间</dt><dd>{job.project}</dd></div><div><dt>提交成员</dt><dd>{job.owner}</dd></div><div><dt>Skill</dt><dd>节点建模 v{job.manifestSnapshot.version}</dd></div><div><dt>真实构件</dt><dd>{objectCount ?? '待生成'}</dd></div><div><dt>Atlas 存储</dt><dd>项目本地</dd></div></dl>
        <div className="lighting-confirmation-ledger"><h4>人工确认记录</h4><div>{job.executionState?.confirmations.review ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}<span>13 项尺寸</span><small>{job.executionState?.confirmations.review ? '已保存' : '待确认'}</small></div></div>
        <div className="lighting-output-contract"><h4>交付约定</h4><span><ArrowRight size={13} />Rhino 7 · .3dm</span><span><ArrowRight size={13} />Grasshopper · .ghx</span><span><ArrowRight size={13} />真实几何轴测 · .png</span><span><FileImage size={13} />不调用外部模型或 OSS</span></div>
      </aside>
    </div>
  </div>
}
