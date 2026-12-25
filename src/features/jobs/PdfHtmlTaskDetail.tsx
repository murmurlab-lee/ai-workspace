import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, Check, CheckCircle2, Circle, Clock3, Download, FileCode2, LoaderCircle, Presentation, RotateCcw } from 'lucide-react'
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

export function PdfHtmlTaskDetail({ job, artifacts, onConfirm, onRetry, onArtifact }: {
  job: Job
  artifacts: Artifact[]
  onConfirm: (input: ConfirmationInput) => Promise<void>
  onRetry: () => void
  onArtifact: (artifact: Artifact) => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [previewResult, setPreviewResult] = useState<{ key: string; state: 'ready' | 'missing' } | null>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const step = job.manifestSnapshot.workflow[job.currentStepIndex]
  const waiting = job.status === 'waiting_confirmation' && step?.id === 'review'
  const confirmationUnavailable = job.status === 'waiting_confirmation' && !waiting
  const previewUrl = `/api/jobs/${encodeURIComponent(job.id)}/html-preview/`
  const previewKey = `${previewUrl}:${waiting ? 'waiting' : 'inactive'}`
  const previewState = previewResult?.key === previewKey ? previewResult.state : 'loading'
  const pageCount = typeof job.executionState?.data.pageCount === 'number' ? job.executionState.data.pageCount : 0

  useEffect(() => {
    if (!waiting) return
    let active = true
    void fetch(previewUrl, { cache: 'no-store' })
      .then((response) => { if (active) setPreviewResult({ key: previewKey, state: response.ok ? 'ready' : 'missing' }) })
      .catch(() => { if (active) setPreviewResult({ key: previewKey, state: 'missing' }) })
    return () => { active = false }
  }, [previewKey, previewUrl, waiting])

  useEffect(() => {
    if (!waiting || previewState !== 'ready') return
    const receive = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.source !== iframeRef.current?.contentWindow) return
      const message = event.data as { type?: string; jobId?: string; config?: Record<string, unknown> }
      if (message.type !== 'atelier:pdf-html:confirm' || message.jobId !== job.id || !message.config || saving) return
      setSaving(true)
      setError('')
      void onConfirm({ decision: 'confirm', data: { config: message.config } })
        .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '版式确认失败，请重试。'))
        .finally(() => setSaving(false))
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [job.id, onConfirm, previewState, saving, waiting])

  return <div className="lighting-task pdf-html-task">
    <div className="lighting-task-overview">
      <div><StatusBadge status={job.status} /><span>真实 Python Worker</span></div>
      <div><strong>{job.progress}%</strong><span>预占 {job.manifestSnapshot.resources.estimated_quota} AI 点</span></div>
    </div>
    <ProgressBar value={job.progress} />
    <ol className="lighting-stage-rail pdf-html-stage-rail">{job.manifestSnapshot.workflow.map((item, index) => {
      const done = job.status === 'completed' || index < job.currentStepIndex
      const active = index === job.currentStepIndex && job.status !== 'completed'
      return <li key={item.id} className={done ? 'done' : active ? 'active' : ''}>
        <span>{done ? <Check size={13} /> : <Circle size={10} fill={active ? 'currentColor' : 'none'} />}</span><small>{item.title}</small>
      </li>
    })}</ol>

    <div className="lighting-workspace">
      <section className="lighting-execution-panel">
        {waiting && previewState === 'ready' && <div className="lighting-annotation-shell pdf-html-preview-shell">
          <iframe key={`${job.id}:${job.attempt}`} ref={iframeRef} src={previewUrl} title="PDF 页面版式预览与确认" sandbox="allow-scripts" />
          {saving && <div className="lighting-saving"><LoaderCircle className="spin" size={24} /><strong>正在保存版式并构建最终 HTML</strong></div>}
        </div>}

        {waiting && previewState !== 'ready' && <EmptyExecution icon={previewState === 'loading' ? <LoaderCircle size={28} className="spin" /> : <FileCode2 size={28} />} title={previewState === 'loading' ? '正在读取版式预览' : '版式预览暂不可用'}>
          {previewState === 'loading' ? <p>正在检查 Worker 生成的真实预览文件。</p> : <><p>当前任务没有可读取的 Worker 预览文件。请重新运行 Worker 生成预览后再确认版式。</p><small>平台不会用示例页面代替真实预览。</small></>}
        </EmptyExecution>}

        {confirmationUnavailable && <EmptyExecution icon={<AlertCircle size={30} />} title="当前确认阶段不可用">
          <p>这个任务的执行状态与当前 Skill 版本不一致，没有可显示的版式确认步骤。请重新运行真实 Skill 后再继续。</p><small>平台不会用空白页面或示例内容替代真实确认步骤。</small>
        </EmptyExecution>}

        {(job.status === 'queued' || job.status === 'running') && <EmptyExecution icon={<LoaderCircle size={28} className={job.status === 'running' ? 'spin' : ''} />} title={job.status === 'queued' ? '等待服务端 Worker' : step?.title ?? 'Worker 正在执行'}>
          <p>{job.status === 'queued' ? '任务会按队列顺序自动启动，无需重复提交。' : '正在实际提取 PDF 页面、图片和文字，或按已确认配置构建 HTML。'}</p>
          <small>{job.currentStep}</small>
        </EmptyExecution>}

        {job.status === 'failed' && <EmptyExecution icon={<AlertCircle size={30} />} title="真实处理在以下阶段停止"><p>{job.currentStep}</p><small>不会以示例 HTML 或预置成果替代。重试会从当前失败阶段继续。</small><button className="button primary" onClick={onRetry}><RotateCcw size={16} />从失败阶段重试</button></EmptyExecution>}

        {job.status === 'completed' && <div className="pdf-html-complete">
          <div className="pdf-html-complete-mark"><Presentation size={30} /></div>
          <span>REAL WORKER OUTPUT</span>
          <h3>{pageCount} 页交互汇报已交付</h3>
          <p>图片、脚本、样式与页面数据均已内嵌。下载一个 HTML 文件即可离线打开，不需要再部署资源目录。</p>
          <div className="pdf-html-artifacts">{artifacts.map((artifact) => <article key={artifact.id}>
            <FileCode2 size={28} />
            <button onClick={() => onArtifact(artifact)}><strong>{artifact.name}</strong><small>{artifact.file.fileName} · {artifact.size}</small></button>
            <a href={fileUrl(artifact.file) ?? undefined} download={artifact.file.fileName} aria-label={`下载 ${artifact.name}`}><Download size={18} /></a>
          </article>)}</div>
        </div>}
        {error && <div className="form-error lighting-error" role="alert"><AlertCircle size={16} />{error}</div>}
      </section>

      <aside className="lighting-task-aside">
        <div className="lighting-current-step"><span>当前阶段</span><h3>{step?.title ?? (job.status === 'completed' ? '任务已交付' : '确认阶段不可用')}</h3><p>{step?.gate?.description ?? (job.status === 'completed' ? '真实 HTML 成果已归档到项目成果库。' : confirmationUnavailable ? '请重新运行真实 Skill，生成与当前版本匹配的版式确认步骤。' : 'Worker 会自动推进到版式确认。')}</p></div>
        <dl><div><dt>项目空间</dt><dd>{job.project}</dd></div><div><dt>提交成员</dt><dd>{job.owner}</dd></div><div><dt>Skill</dt><dd>{job.manifestSnapshot.display_name} v{job.manifestSnapshot.version}</dd></div><div><dt>页面</dt><dd>{pageCount || '处理中'}</dd></div><div><dt>运行方式</dt><dd>Python / PyMuPDF</dd></div></dl>
        <div className="lighting-confirmation-ledger"><h4>人工确认记录</h4><div>{job.executionState?.confirmations.review ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}<span>逐页版式</span><small>{job.executionState?.confirmations.review ? '已保存' : '待确认'}</small></div></div>
        <div className="lighting-output-contract"><h4>交付约定</h4><span><ArrowRight size={13} />单文件自包含 HTML</span><span><ArrowRight size={13} />8 类原始模板</span><span><ArrowRight size={13} />无需外部 API</span></div>
      </aside>
    </div>
  </div>
}
