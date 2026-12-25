import { useState, type FormEvent } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, Code2, FileArchive, FileCode2, FolderUp, Github, LoaderCircle, Sparkles, Upload } from 'lucide-react'
import type { ApiProvider } from '../features/integrations/types'
import type { CreateSkillInput, SkillIcon, SkillManifest } from './types'
import { adaptationChanges, analyzeSource, buildAdaptedManifest, readGithubSource, readUploadedFiles, testAdaptation, type AdaptationCheck, type SkillSourceKind, type SourceAnalysis, type SourceBundle } from './source-adapter'

const steps = ['导入源代码', '理解源代码', '适配测试', '注册 Skill']

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function SkillCreateForm({ providers, onCancel, onSubmit }: {
  providers: ApiProvider[]
  onCancel: () => void
  onSubmit: (input: CreateSkillInput, providerId: string | null, manifest: SkillManifest, source: SourceBundle) => void | Promise<void>
}) {
  const [step, setStep] = useState(0)
  const [method, setMethod] = useState<SkillSourceKind>('github')
  const [githubUrl, setGithubUrl] = useState('')
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [bundle, setBundle] = useState<SourceBundle | null>(null)
  const [analysis, setAnalysis] = useState<SourceAnalysis | null>(null)
  const [manifest, setManifest] = useState<SkillManifest | null>(null)
  const [checks, setChecks] = useState<AdaptationCheck[]>([])
  const [input, setInput] = useState<CreateSkillInput | null>(null)
  const [providerId, setProviderId] = useState('')
  const [loading, setLoading] = useState<'source' | 'test' | 'submit' | null>(null)
  const [error, setError] = useState('')

  const update = <K extends keyof CreateSkillInput>(key: K, value: CreateSkillInput[K]) => setInput((current) => current ? { ...current, [key]: value } : current)
  const tested = checks.length > 0 && checks.every((check) => check.passed)

  const importSource = async () => {
    setError('')
    setLoading('source')
    try {
      const source = method === 'github' ? await readGithubSource(githubUrl) : await readUploadedFiles(selectedFiles)
      const result = analyzeSource(source)
      setBundle(source)
      setAnalysis(result)
      setInput(result.suggested)
      setManifest(buildAdaptedManifest(source, result))
      setChecks([])
      setStep(1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '源代码读取失败。')
    } finally {
      setLoading(null)
    }
  }

  const runTests = () => {
    if (!manifest || !analysis) return
    setError('')
    setLoading('test')
    try {
      const results = testAdaptation(manifest, analysis)
      setChecks(results)
      if (results.some((check) => !check.passed)) setError('部分适配检查未通过，请返回检查源码和 manifest。')
    } finally {
      setLoading(null)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!input || !manifest || !bundle) return
    setError('')
    setLoading('submit')
    try {
      await onSubmit(input, providerId || null, {
        ...manifest,
        name: input.name.trim(),
        display_name: input.displayName.trim(),
        short_name: input.shortName.trim(),
        category: input.category.trim(),
        description: input.description.trim(),
        icon: input.icon,
        resources: { estimated_quota: input.estimatedQuota },
      }, bundle)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Skill 创建失败。')
    } finally {
      setLoading(null)
    }
  }

  const mergeFiles = (files: FileList | null) => {
    if (!files) return
    setSelectedFiles((current) => [...current, ...Array.from(files)].slice(0, 120))
    setError('')
  }

  return <form className="skill-import-form" onSubmit={submit}>
    <ol className="skill-import-steps" aria-label="新增 Skill 步骤">
      {steps.map((label, index) => <li key={label} className={`${index === step ? 'active' : ''} ${index < step ? 'complete' : ''}`}>
        <button type="button" disabled={index > step || loading !== null} onClick={() => { if (index < step) { setStep(index); setError('') } }} aria-current={index === step ? 'step' : undefined}>
          <span>{index < step ? <Check size={13} /> : index + 1}</span><b>{label}</b>
        </button>
      </li>)}
    </ol>

    {step === 0 && <div className="skill-import-stage">
      <div className="import-stage-heading"><div><h3>选择源代码来源</h3><p>读取关键文件后生成适配草案，不会直接执行仓库中的代码。</p></div><Code2 size={23} /></div>
      <div className="source-method-grid" role="group" aria-label="源代码来源">
        <button type="button" className={method === 'github' ? 'selected' : ''} onClick={() => { setMethod('github'); setError('') }} aria-pressed={method === 'github'}>
          <Github size={24} /><span><strong>GitHub 仓库</strong><small>输入公开仓库地址，读取 README、SKILL.md、依赖与入口源码。</small></span>{method === 'github' && <CheckCircle2 size={18} />}
        </button>
        <button type="button" className={method === 'upload' ? 'selected' : ''} onClick={() => { setMethod('upload'); setError('') }} aria-pressed={method === 'upload'}>
          <FileArchive size={24} /><span><strong>上传源代码</strong><small>上传 ZIP、多个源文件或整个文件夹，在浏览器本地解包读取。</small></span>{method === 'upload' && <CheckCircle2 size={18} />}
        </button>
      </div>

      {method === 'github' ? <label className="field source-address-field"><span>GitHub 仓库地址<b>*</b></span><div><Github size={17} /><input type="url" required value={githubUrl} onChange={(event) => setGithubUrl(event.target.value)} placeholder="https://github.com/owner/repository" /></div><small className="field-help">当前支持公开仓库；私有仓库需后续配置服务端 GitHub 授权。</small></label> : <div className="source-upload-area">
        <label className="source-upload-zone"><Upload size={26} /><strong>选择 ZIP 或多个源代码文件</strong><small>ZIP ≤ 10 MB；文本源码最多读取 120 个文件，单文件 ≤ 200 KB</small><input type="file" multiple accept=".zip,.md,.json,.ts,.tsx,.js,.jsx,.py,.toml,.yaml,.yml,.txt,.html,.css" onChange={(event) => mergeFiles(event.target.files)} /></label>
        <label className="button secondary source-folder-button"><FolderUp size={16} />选择源代码文件夹<input type="file" multiple ref={(element) => { if (element) { element.setAttribute('webkitdirectory', ''); element.setAttribute('directory', '') } }} onChange={(event) => mergeFiles(event.target.files)} /></label>
        {selectedFiles.length > 0 && <div className="source-selected-files"><div><strong>已选择 {selectedFiles.length} 个文件</strong><button type="button" onClick={() => setSelectedFiles([])}>清空</button></div><ul>{selectedFiles.slice(0, 4).map((file, index) => <li key={`${file.name}-${index}`}><FileCode2 size={14} /><span>{file.name}</span><small>{formatBytes(file.size)}</small></li>)}{selectedFiles.length > 4 && <li>另有 {selectedFiles.length - 4} 个文件…</li>}</ul></div>}
      </div>}

      <div className="form-note"><Sparkles size={16} /><span>“理解源代码”会真实读取文件结构、说明和入口；“适配测试”会生成并校验本平台 manifest。原能力的 AI 代码改写与真实 Worker 执行仍需服务端接入。</span></div>
      {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="modal-actions"><button type="button" className="button secondary" onClick={onCancel}>取消</button><button type="button" className="button primary" disabled={loading !== null || (method === 'github' ? !githubUrl.trim() : selectedFiles.length === 0)} onClick={() => { void importSource() }}>{loading === 'source' ? <><LoaderCircle className="spin" size={16} />正在读取源码…</> : <>读取并理解源代码<ArrowRight size={16} /></>}</button></div>
    </div>}

    {step === 1 && bundle && analysis && <div className="skill-import-stage">
      <div className="import-stage-heading"><div><span className="source-kind-label">{bundle.kind === 'github' ? <Github size={14} /> : <FileArchive size={14} />}{bundle.label}</span><h3>源代码理解结果</h3><p>{analysis.summary}</p></div><span className="analysis-status"><CheckCircle2 size={15} />读取完成</span></div>
      <div className="source-analysis-metrics"><div><strong>{analysis.fileCount}</strong><span>文本文件</span></div><div><strong>{analysis.languages.length}</strong><span>语言／格式</span></div><div><strong>{formatBytes(analysis.totalBytes)}</strong><span>已分析源码</span></div></div>
      <div className="source-analysis-grid"><section><h4>识别到的能力</h4><div className="capability-tags">{analysis.capabilities.map((capability) => <span key={capability}>{capability}</span>)}</div><h4>主要语言与格式</h4><p>{analysis.languages.join(' · ') || '未识别'}</p><h4>推断执行入口</h4><code>{analysis.entryFile}</code></section><section><h4>关键文件</h4><div className="source-file-list">{analysis.keyFiles.map((path) => {
        const file = bundle.files.find((item) => item.path === path)
        return <details key={path}><summary><FileCode2 size={14} /><span>{path}</span><small>{file ? formatBytes(file.size) : ''}</small></summary>{file && <pre>{file.content.slice(0, 5000)}</pre>}</details>
      })}</div></section></div>
      {analysis.warnings.map((warning) => <div className="form-note" key={warning}><AlertCircle size={16} /><span>{warning}</span></div>)}
      {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="modal-actions split"><button type="button" className="button secondary" onClick={() => setStep(0)}><ArrowLeft size={16} />返回来源</button><button type="button" className="button primary" onClick={() => { setManifest(buildAdaptedManifest(bundle, analysis)); setChecks([]); setStep(2) }}>生成适配方案<ArrowRight size={16} /></button></div>
    </div>}

    {step === 2 && manifest && analysis && <div className="skill-import-stage">
      <div className="import-stage-heading"><div><h3>适配测试</h3><p>将源代码能力映射为工作台的 Registry、任务输入、执行边界和成果契约。</p></div><span className={`analysis-status ${tested ? '' : 'pending'}`}>{tested ? <CheckCircle2 size={15} /> : <Code2 size={15} />}{tested ? '测试通过' : '等待测试'}</span></div>
      <div className="adaptation-layout"><section><h4>本次适配修改</h4><ol className="adaptation-changes">{adaptationChanges(analysis).map((change) => <li key={change}><Check size={14} /><span>{change}</span></li>)}</ol><details className="adapted-manifest"><summary>查看生成的平台 manifest</summary><pre>{JSON.stringify(manifest, null, 2)}</pre></details></section><section className="adaptation-tests"><h4>测试项目</h4>{checks.length === 0 ? <div className="adaptation-empty"><Code2 size={24} /><p>运行测试以验证标识、输入输出、任务阶段和运行边界。</p></div> : checks.map((check) => <div className={`adaptation-check ${check.passed ? 'passed' : 'failed'}`} key={check.id}>{check.passed ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}<div><strong>{check.label}</strong><p>{check.detail}</p></div><span>{check.passed ? '通过' : '未通过'}</span></div>)}</section></div>
      <div className="form-note"><AlertCircle size={16} /><span>测试通过表示平台结构适配有效，并不表示原仓库代码已被 AI 完整改写或已在 Worker 中运行。Team 模式注册后先保存为草稿，由管理员审核发布。</span></div>
      {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="modal-actions split"><button type="button" className="button secondary" onClick={() => setStep(1)}><ArrowLeft size={16} />返回理解结果</button><div>{!tested && <button type="button" className="button primary" disabled={loading !== null} onClick={runTests}>{loading === 'test' ? <LoaderCircle className="spin" size={16} /> : <Code2 size={16} />}运行适配测试</button>}{tested && <button type="button" className="button primary" onClick={() => { setStep(3); setError('') }}>填写注册信息<ArrowRight size={16} /></button>}</div></div>
    </div>}

    {step === 3 && input && <div className="skill-import-stage">
      <div className="import-stage-heading"><div><h3>确认 Registry 注册信息</h3><p>可调整从源码推断出的名称和说明，并选择这个 Skill 调用的 API。</p></div><span className="analysis-status"><CheckCircle2 size={15} />适配测试通过</span></div>
      <div className="field-row"><label className="field"><span>Skill 名称<b>*</b></span><input autoFocus required value={input.displayName} onChange={(event) => update('displayName', event.target.value)} /></label><label className="field"><span>简称<b>*</b></span><input required value={input.shortName} onChange={(event) => update('shortName', event.target.value)} /></label></div>
      <label className="field"><span>Skill ID<b>*</b></span><input required value={input.name} onChange={(event) => update('name', event.target.value.toLowerCase().replace(/\s+/g, '-'))} /><small className="field-help">作为 Registry 与路由标识，请使用小写字母、数字和连字符。</small></label>
      <div className="field-row"><label className="field"><span>分类<b>*</b></span><input required value={input.category} onChange={(event) => update('category', event.target.value)} /></label><label className="field"><span>图标</span><select value={input.icon} onChange={(event) => update('icon', event.target.value as SkillIcon)}><option value="sparkles">通用 AI</option><option value="file">文件</option><option value="presentation">汇报</option><option value="box">模型</option><option value="calendar">计划</option></select></label></div>
      <label className="field"><span>功能说明<b>*</b></span><textarea required rows={3} value={input.description} onChange={(event) => update('description', event.target.value)} /></label>
      <div className="field-row"><label className="field"><span>调用 API</span><select value={providerId} onChange={(event) => setProviderId(event.target.value)}><option value="">本地执行（不调用外部 API）</option>{providers.map((provider) => <option key={provider.id} value={provider.id} disabled={Boolean(provider.disabledAt)}>{provider.name} · {provider.service}{provider.disabledAt ? '（已停用）' : ''}</option>)}</select><small className="field-help">创建后仍可在 Skill 管理中更换。</small></label><label className="field"><span>单次额度（AI 点）</span><input type="number" min={0} step={1} value={input.estimatedQuota} onChange={(event) => update('estimatedQuota', Number(event.target.value))} /></label></div>
      {error && <div className="form-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="modal-actions split"><button type="button" className="button secondary" onClick={() => setStep(2)}><ArrowLeft size={16} />返回适配测试</button><button type="submit" className="button primary" disabled={loading !== null}>{loading === 'submit' ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}注册 Skill</button></div>
    </div>}
  </form>
}
