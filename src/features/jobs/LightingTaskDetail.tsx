import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, Check, CheckCircle2, Circle, Clock3, Download, FileText, LoaderCircle, RotateCcw, Sparkles } from 'lucide-react'
import { StatusBadge } from '../../components/common/StatusBadge'
import { ProgressBar } from '../../components/common/ProgressBar'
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

export function LightingTaskDetail({ job, artifacts, onConfirm, onRetry, onArtifact }: {
  job: Job
  artifacts: Artifact[]
  onConfirm: (input: ConfirmationInput) => Promise<void>
  onRetry: () => void
  onArtifact: (artifact: Artifact) => void
}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const step = job.manifestSnapshot.workflow[job.currentStepIndex]
  const confirmationStages: Record<string, string> = { camera: 'camera', boundary: 'boundary', fixtures: 'lamp' }
  const annotationMode = step ? confirmationStages[step.id] : undefined
  const waitingAnnotation = job.status === 'waiting_confirmation' && Boolean(annotationMode)
  const intermediateFiles = object(job.executionState?.data.intermediateFiles)
  const daylightUrl = fileUrl(job.inputSnapshot.daylight_image)
  const nightUrl = fileUrl(intermediateFiles.night)

  useEffect(() => {
    setError('')
    setSaving(false)
    setNote('')
  }, [job.id, job.currentStepIndex, job.attempt])

  useEffect(() => {
    if (!waitingAnnotation) return
    const receive = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.source !== iframeRef.current?.contentWindow) return
      const message = event.data as { type?: string; jobId?: string; stage?: string; annotation?: Record<string, unknown> }
      if (message.type !== 'atelier:lighting:confirm' || message.jobId !== job.id || message.stage !== annotationMode || !message.annotation) return
      if (saving) return
      setSaving(true)
      setError('')
      void onConfirm({ decision: 'confirm', data: { annotation: message.annotation } })
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '标注保存失败，请重试。'))
        .finally(() => setSaving(false))
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [annotationMode, job.id, onConfirm, saving, waitingAnnotation])

  const review = async (decision: 'confirm' | 'revise') => {
    setSaving(true)
    setError('')
    try { await onConfirm({ decision, note: note.trim() || undefined }) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '夜景验收提交失败。') }
    finally { setSaving(false) }
  }

  return <div className="lighting-task">
    <div className="lighting-task-overview">
      <div><StatusBadge status={job.status} /><span>{job.queueProviderName}</span></div>
      <div><strong>{job.progress}%</strong><span>预占 {job.manifestSnapshot.resources.estimated_quota} AI 点</span></div>
    </div>
    <ProgressBar value={job.progress} />
    <ol className="lighting-stage-rail">{job.manifestSnapshot.workflow.map((item, index) => {
      const done = job.status === 'completed' || index < job.currentStepIndex
      const active = index === job.currentStepIndex && job.status !== 'completed'
      return <li key={item.id} className={done ? 'done' : active ? 'active' : ''} title={item.title}>
        <span>{done ? <Check size={13} /> : active ? <Circle size={10} fill="currentColor" /> : <Circle size={10} />}</span><small>{item.title}</small>
      </li>
    })}</ol>

    <div className="lighting-workspace">
      <section className="lighting-execution-panel">
        {waitingAnnotation && <div className="lighting-annotation-shell">
          <iframe key={`${job.id}:${job.currentStepIndex}:${job.attempt}`} ref={iframeRef} src={`/api/jobs/${encodeURIComponent(job.id)}/annotation`} title={`${step?.title} · 灯光标注台`} sandbox="allow-scripts allow-modals allow-downloads" />
          {saving && <div className="lighting-saving"><LoaderCircle className="spin" size={24} /><strong>正在保存标注并恢复执行</strong></div>}
        </div>}

        {job.status === 'waiting_confirmation' && step?.id === 'night_review' && <div className="night-review">
          <div className="night-comparison">
            <figure><figcaption>日景底图 · 固定视角</figcaption>{daylightUrl ? <img src={daylightUrl} alt="已上传的日景底图" /> : <span>日景文件不可用</span>}</figure>
            <figure><figcaption>AI 夜景 · 等待人工验收</figcaption>{nightUrl ? <img src={nightUrl} alt="Worker 实际生成并待验收的夜景" /> : <span>夜景文件不可用</span>}</figure>
          </div>
          <div className="night-review-actions">
            <label><span>退回说明（可选）</span><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={2000} placeholder="例如：保留空间结构，降低射灯眩光并恢复暗部细节。" /></label>
            <div><button className="button secondary" disabled={saving} onClick={() => { void review('revise') }}><RotateCcw size={16} />退回重新生成</button><button className="button primary" disabled={saving || !nightUrl} onClick={() => { void review('confirm') }}>{saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}通过验收并计算照度</button></div>
          </div>
        </div>}

        {(job.status === 'queued' || job.status === 'running') && <EmptyExecution icon={<LoaderCircle size={28} className={job.status === 'running' ? 'spin' : ''} />} title={job.status === 'queued' ? '任务正在等待服务端 Worker' : step?.title ?? 'Worker 正在执行'}>
          <p>{job.status === 'queued' ? '队列会按 Provider 并发和频率限制自动推进，无需重复提交。' : '正在执行真实文件处理或 Provider 请求；页面刷新不会丢失已保存阶段。'}</p>
          <small>{job.currentStep}</small>
        </EmptyExecution>}

        {job.status === 'failed' && <EmptyExecution icon={<AlertCircle size={30} />} title="执行在真实阶段停止"><p>{job.currentStep}</p><small>不会使用预置图片或模拟成果替代。重试会从当前失败阶段继续。</small><button className="button primary" onClick={onRetry}><RotateCcw size={16} />从失败阶段重试</button></EmptyExecution>}

        {job.status === 'completed' && <div className="lighting-deliverables">
          <div className="lighting-deliverables-heading"><span><Sparkles size={20} /></span><div><h3>四项照明成果已交付</h3><p>夜景已经人工验收，照度与分析文件来自实际 Worker 输出。</p></div></div>
          <div className="lighting-artifact-grid">{artifacts.map((artifact) => <article key={artifact.id}>
            <button className="lighting-artifact-preview" onClick={() => onArtifact(artifact)}>{artifact.type === 'png' ? <img src={fileUrl(artifact.file) ?? ''} alt={artifact.name} /> : <FileText size={40} />}</button>
            <div><button onClick={() => onArtifact(artifact)}><strong>{artifact.name}</strong><small>{artifact.file.fileName}</small></button><a href={fileUrl(artifact.file) ?? undefined} download={artifact.file.fileName} aria-label={`下载 ${artifact.name}`}><Download size={16} /></a></div>
          </article>)}</div>
        </div>}
        {error && <div className="form-error lighting-error" role="alert"><AlertCircle size={16} />{error}</div>}
      </section>

      <aside className="lighting-task-aside">
        <div className="lighting-current-step"><span>当前阶段</span><h3>{step?.title ?? '任务已交付'}</h3><p>{step?.gate?.description ?? (job.status === 'completed' ? '成果已归档到项目成果库。' : 'Worker 会自动推进到下一处人工确认。')}</p></div>
        <dl><div><dt>项目空间</dt><dd>{job.project}</dd></div><div><dt>提交成员</dt><dd>{job.owner}</dd></div><div><dt>Skill</dt><dd>{job.manifestSnapshot.display_name} v{job.manifestSnapshot.version}</dd></div><div><dt>运行方式</dt><dd>Python / Radiance</dd></div></dl>
        <div className="lighting-confirmation-ledger"><h4>人工确认记录</h4>{['camera', 'boundary', 'fixtures', 'night_review'].map((id) => {
          const saved = Boolean(job.executionState?.confirmations[id]) || (id === 'night_review' && (job.currentStepIndex > 6 || job.status === 'completed'))
          return <div key={id}>{saved ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}<span>{{ camera: '相机', boundary: '空间边界', fixtures: '灯具参数', night_review: '夜景验收' }[id]}</span><small>{saved ? '已保存' : '待确认'}</small></div>
        })}</div>
        <div className="lighting-output-contract"><h4>交付约定</h4>{job.manifestSnapshot.outputs.map((output) => <span key={output.name}><ArrowRight size={13} />{output.title}</span>)}</div>
      </aside>
    </div>
  </div>
}
