import { useState } from 'react'
import { ArrowUpRight, Ban, BookOpen, Check, CheckCircle2, ClipboardCheck, FileArchive, Github, History, LoaderCircle, Pencil, Plus, Rocket, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react'
import { SkillGlyph } from '../components/common/SkillGlyph'
import type { ApiIntegration, ApiProvider, SkillProviderRoute } from '../features/integrations/types'
import type { SkillReviewStatus, SkillSummary, SkillVersion } from '../registry/types'
import { getSkillExecutionStatus } from '../registry/execution'

const registryLabels = { draft: '草稿', published: '已发布', disabled: '已卸载' } as const
const reviewLabels = { pending: '待人工审核', approved: '审核通过', changes_requested: '退回修改' } as const

type ReviewDecision = Extract<SkillReviewStatus, 'approved' | 'changes_requested'>

export function SkillsPage({ skills, integrations, providers, providerRoutes, demoMode, onRun, onNew, onApiChange, onRename, onReview, onPublish, onDisable, onRestore, onDelete }: {
  skills: SkillSummary[]
  demoMode: boolean
  integrations: ApiIntegration[]
  providers: ApiProvider[]
  providerRoutes: SkillProviderRoute[]
  onRun: (skillId: string) => void
  onNew: () => void
  onApiChange: (skill: SkillSummary, providerId: string | null, role?: string) => void
  onRename: (skill: SkillSummary, displayName: string) => Promise<void>
  onReview: (skill: SkillSummary, versionId: string, decision: ReviewDecision, note: string) => Promise<void>
  onPublish: (skill: SkillSummary, versionId: string) => Promise<void>
  onDisable: (skill: SkillSummary) => Promise<void>
  onRestore: (skill: SkillSummary) => Promise<void>
  onDelete: (skill: SkillSummary, confirmation: string) => Promise<void>
}) {
  const [nameEditor, setNameEditor] = useState<{ skillId: string; value: string } | null>(null)
  const [savingName, setSavingName] = useState(false)
  const [reviewEditor, setReviewEditor] = useState<{ skillId: string; versionId: string; decision: ReviewDecision; note: string } | null>(null)
  const [savingReview, setSavingReview] = useState(false)
  const [action, setAction] = useState<{ skillId: string; kind: 'publish' | 'disable' | 'restore' | 'delete'; versionId?: string } | null>(null)
  const [deleteEditor, setDeleteEditor] = useState<{ skillId: string; value: string } | null>(null)

  const saveName = async () => {
    if (!nameEditor) return
    const skill = skills.find((item) => item.id === nameEditor.skillId)
    if (!skill) return
    setSavingName(true)
    try {
      await onRename(skill, nameEditor.value)
      setNameEditor(null)
    } catch {
      // 保留编辑内容，具体错误由页面统一提示。
    } finally {
      setSavingName(false)
    }
  }

  const saveReview = async (skill: SkillSummary) => {
    if (!reviewEditor) return
    setSavingReview(true)
    try {
      await onReview(skill, reviewEditor.versionId, reviewEditor.decision, reviewEditor.note)
      setReviewEditor(null)
    } catch {
      // 保留审核意见，具体错误由统一 Toast 展示。
    } finally {
      setSavingReview(false)
    }
  }

  const runAction = async (skill: SkillSummary, kind: 'publish' | 'disable' | 'restore', versionId?: string) => {
    setAction({ skillId: skill.id, kind, versionId })
    try {
      if (kind === 'publish') await onPublish(skill, versionId ?? skill.latestVersion.id)
      else if (kind === 'restore') await onRestore(skill)
      else await onDisable(skill)
    } catch {
      // 错误由统一 Toast 展示。
    } finally {
      setAction(null)
    }
  }

  const runDelete = async (skill: SkillSummary) => {
    if (!deleteEditor || deleteEditor.skillId !== skill.id || deleteEditor.value !== skill.id) return
    setAction({ skillId: skill.id, kind: 'delete' })
    try {
      await onDelete(skill, deleteEditor.value)
      setDeleteEditor(null)
    } catch {
      // 删除失败时保留确认输入，具体原因由统一 Toast 展示。
    } finally {
      setAction(null)
    }
  }

  const canPublish = (version: SkillVersion) => version.reviewStatus === 'approved' && version.adaptationReport?.status !== 'failed'

  return <section>
    <div className="page-heading"><div><h1>Skill 管理</h1><p>{demoMode ? '查看本地版本化 Registry manifest 与执行 API。' : '管理源码导入、服务端适配报告、人工审核、不可变版本与执行 API。'}</p></div><button className="button primary heading-create-button" onClick={onNew}><Plus size={18} />新增 Skill</button></div>
    <div className="skill-admin-list">{skills.map((skill, index) => {
      const manifest = skill.latestVersion.manifest
      const executionStatus = getSkillExecutionStatus(manifest, demoMode ? 'demo' : 'team', skill.adapterStatus === 'ready')
      const binding = integrations.find((integration) => integration.skillId === skill.id)
      const source = skill.source ?? manifest.source
      const runnable = skill.registryStatus === 'published' && (demoMode || skill.adapterStatus === 'ready')
      const busy = action?.skillId === skill.id
      const structurePassed = skill.latestVersion.adaptationReport?.status === 'passed' || (!skill.latestVersion.adaptationReport && manifest.adaptation?.status === 'tested')
      return <article className={`skill-admin registry-${skill.registryStatus}`} key={skill.id}>
        <div className="skill-admin-index">{String(index + 1).padStart(2, '0')}</div>
        <div className="skill-admin-main">
          <div className="skill-admin-title"><span className="launch-icon"><SkillGlyph icon={skill.icon} size={23} /></span><div className="skill-admin-name">{nameEditor?.skillId === skill.id ? <form className="skill-name-editor" onSubmit={(event) => { event.preventDefault(); void saveName() }}>
            <input autoFocus aria-label={`修改 ${skill.displayName} 的名称`} maxLength={40} value={nameEditor.value} disabled={savingName} onChange={(event) => setNameEditor({ skillId: skill.id, value: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') setNameEditor(null) }} />
            <button type="submit" className="skill-name-action save" disabled={savingName || !nameEditor.value.trim()} aria-label="保存 Skill 名称" title="保存"><Check size={15} /></button>
            <button type="button" className="skill-name-action" disabled={savingName} onClick={() => setNameEditor(null)} aria-label="取消修改 Skill 名称" title="取消"><X size={15} /></button>
          </form> : <div className="skill-name-view"><h2>{skill.displayName}</h2><button type="button" className="skill-name-action skill-name-edit-trigger" onClick={() => setNameEditor({ skillId: skill.id, value: skill.displayName })} aria-label={`修改 ${skill.displayName} 的名称`} title="修改名称"><Pencil size={14} /></button></div>}<code>{skill.name}</code></div><span className={`registry-status ${skill.registryStatus}`}>{registryLabels[skill.registryStatus]}</span></div>
          <p>{skill.description}</p>
          <div className="registry-lifecycle" aria-label={`${skill.displayName} 安装状态`}>
            <span className="complete"><Check size={12} />已导入</span>
            <span className={skill.manifestStatus === 'valid' ? 'complete' : 'failed'}>{skill.manifestStatus === 'valid' ? <Check size={12} /> : <X size={12} />}Manifest {skill.manifestStatus === 'valid' ? '校验通过' : '异常'}</span>
            <span className={structurePassed ? 'complete' : 'pending'}>{structurePassed ? <Check size={12} /> : <History size={12} />}{structurePassed ? '结构适配通过' : '待结构适配'}</span>
            <span className={skill.latestVersion.reviewStatus === 'approved' ? 'complete' : skill.latestVersion.reviewStatus === 'changes_requested' ? 'failed' : 'pending'}>{skill.latestVersion.reviewStatus === 'approved' ? <ShieldCheck size={12} /> : <ClipboardCheck size={12} />}{reviewLabels[skill.latestVersion.reviewStatus]}</span>
            <span className={skill.adapterStatus === 'ready' ? 'complete' : 'pending'}>{skill.adapterStatus === 'ready' ? <Check size={12} /> : <History size={12} />}{skill.adapterStatus === 'ready' ? 'Adapter 就绪' : '未接入 Worker'}</span>
          </div>
          <div className="execution-badges">{executionStatus.badges.map((badge) => <span className="execution-badge" key={badge}>{badge}</span>)}</div>
          {source && <div className="skill-source-meta"><span>{source.kind === 'github' ? <Github size={13} /> : <FileArchive size={13} />}{source.label}</span><small>{source.fileCount} 个源码文件 · {source.entryFile}</small><small>{source.commit ? `commit ${source.commit.slice(0, 12)}` : '未登记 commit'} · {source.license ?? '未登记许可证'}</small>{structurePassed && <b><CheckCircle2 size={13} />服务端结构适配通过</b>}</div>}
          {manifest.extensions?.execution?.providers.length ? <div className="skill-provider-routes">{manifest.extensions.execution.providers.map((requirement) => {
            const route = providerRoutes.find((item) => item.skillId === skill.id && item.role === requirement.role)
            return <label key={requirement.role}><span>{requirement.title}<small>{requirement.description}</small></span><select aria-label={`${skill.displayName} ${requirement.title}`} value={route?.providerId ?? ''} onChange={(event) => onApiChange(skill, event.target.value || null, requirement.role)}><option value="">请选择真实 API</option>{providers.map((provider) => <option key={provider.id} value={provider.id} disabled={Boolean(provider.disabledAt)}>{provider.name} · {provider.model || provider.service}{provider.disabledAt ? '（已停用）' : ''}</option>)}</select></label>
          })}</div> : <div className="skill-api-control"><label><span>调用 API</span><select aria-label={`${skill.displayName} 调用 API`} value={binding?.providerId ?? ''} onChange={(event) => onApiChange(skill, event.target.value || null)}><option value="">本地执行（不调用外部 API）</option>{providers.map((provider) => <option key={provider.id} value={provider.id} disabled={Boolean(provider.disabledAt)}>{provider.name} · {provider.service}{provider.disabledAt ? '（已停用）' : ''}</option>)}</select></label><code>{binding?.endpoint ?? `local://${skill.id}`}</code></div>}
          <div className="io-grid"><div><span>输入</span>{Object.values(manifest.input_schema.properties).map((field) => <small key={field.title}>{field.title}</small>)}</div><div><span>输出</span>{manifest.outputs.map((output) => <small key={output.name}>{output.title}</small>)}</div><div><span>运行步骤</span><small>{manifest.workflow.length} 个阶段</small><small>{manifest.workflow.some((step) => step.type === 'confirmation') ? '包含人工确认门' : '全自动工作流'}</small></div></div>
          <details className="manifest-details registry-versions" open={!demoMode && skill.registryStatus === 'draft'}><summary><History size={14} />版本、审核与 Manifest <span>{skill.versions.length} 个版本</span></summary><div className="registry-version-list">{skill.versions.map((version) => <div className={`${version.id === skill.currentPublishedVersionId ? 'current' : ''} review-${version.reviewStatus}`} key={version.id}>
            <div className="registry-version-row"><div><code>{version.id}</code><small>{version.id === skill.currentPublishedVersionId ? '当前发布版本' : registryLabels[version.status]} · {reviewLabels[version.reviewStatus]}{version.publishedAt ? ` · ${new Date(version.publishedAt).toLocaleDateString('zh-CN')}` : ''}</small>{version.reviewNote && <p className="registry-review-note">审核意见：{version.reviewNote}</p>}</div><div className="registry-version-actions">
              {!demoMode && version.status === 'draft' && <button type="button" className="button secondary compact" disabled={savingReview} onClick={() => setReviewEditor({ skillId: skill.id, versionId: version.id, decision: version.reviewStatus === 'changes_requested' ? 'changes_requested' : 'approved', note: version.reviewNote ?? '' })}><ClipboardCheck size={13} />人工审核</button>}
              {!demoMode && version.id !== skill.currentPublishedVersionId && <button type="button" className="button secondary compact" disabled={busy || !canPublish(version)} title={!canPublish(version) ? '需先通过人工审核与结构适配检查' : undefined} onClick={() => { void runAction(skill, 'publish', version.id) }}>{busy && action?.kind === 'publish' && action.versionId === version.id ? <LoaderCircle className="spin" size={13} /> : <Rocket size={13} />}发布此版本</button>}
            </div></div>
            {!demoMode && reviewEditor?.versionId === version.id && <form className="registry-review-form" onSubmit={(event) => { event.preventDefault(); void saveReview(skill) }}>
              <div className="field-row"><label className="field"><span>审核决定</span><select value={reviewEditor.decision} onChange={(event) => setReviewEditor({ ...reviewEditor, decision: event.target.value as ReviewDecision })}><option value="approved">通过审核，允许发布</option><option value="changes_requested">退回修改</option></select></label><label className="field"><span>审核意见{reviewEditor.decision === 'changes_requested' && <b>*</b>}</span><input value={reviewEditor.note} maxLength={1000} required={reviewEditor.decision === 'changes_requested'} placeholder="记录审核依据或需要修改的内容" onChange={(event) => setReviewEditor({ ...reviewEditor, note: event.target.value })} /></label></div>
              <div className="registry-review-form-actions"><button type="button" className="button secondary compact" onClick={() => setReviewEditor(null)}>取消</button><button type="submit" className="button primary compact" disabled={savingReview}>{savingReview ? <LoaderCircle className="spin" size={13} /> : <ShieldCheck size={13} />}提交审核决定</button></div>
            </form>}
            {version.adaptationReport && <details className="version-adaptation-report"><summary>服务端结构适配报告 · {version.adaptationReport.status === 'passed' ? '通过' : '未通过'}</summary><p>{version.adaptationReport.summary}</p>{version.adaptationReport.sourceFingerprint && <code>SHA-256 {version.adaptationReport.sourceFingerprint}</code>}<div>{version.adaptationReport.checks.map((check) => <span className={check.passed ? 'passed' : 'failed'} key={check.id}>{check.passed ? <Check size={12} /> : <X size={12} />}<b>{check.label}</b><small>{check.detail}</small></span>)}</div>{version.adaptationReport.warnings.map((warning) => <small className="version-report-warning" key={warning}>{warning}</small>)}</details>}
          </div>)}</div><p>当前任务绑定不可变版本 ID：<code>{skill.latestVersion.id}</code></p><pre>{JSON.stringify(manifest, null, 2)}</pre></details>
          {deleteEditor?.skillId === skill.id && <form className="skill-delete-confirm" onSubmit={(event) => { event.preventDefault(); void runDelete(skill) }}>
            <div><strong>永久删除“{skill.displayName}”</strong><p>{demoMode ? '此操作会从当前浏览器的 Registry 中移除此 Skill，且无法撤销；不会影响 Team 服务端数据。' : '此操作会删除服务端 Registry 版本和 API 绑定，且无法撤销。已有任务或成果引用的 Skill 只能卸载。'}请输入 <code>{skill.id}</code> 确认。</p></div>
            <input autoFocus aria-label={`输入 ${skill.id} 以确认永久删除`} value={deleteEditor.value} placeholder={skill.id} disabled={busy} onChange={(event) => setDeleteEditor({ skillId: skill.id, value: event.target.value })} />
            <div className="skill-delete-actions"><button type="button" className="button secondary compact" disabled={busy} onClick={() => setDeleteEditor(null)}>取消</button><button type="submit" className="button secondary compact danger" disabled={busy || deleteEditor.value !== skill.id}>{busy && action?.kind === 'delete' ? <LoaderCircle className="spin" size={14} /> : <Trash2 size={14} />}确认永久删除</button></div>
          </form>}
        </div>
        <div className="skill-admin-side"><span className="version-tag">v{skill.latestVersion.version}</span><strong>{manifest.resources.estimated_quota} <small>AI 点 / 次</small></strong><button className="button secondary skill-run-button" disabled={!runnable} title={!runnable ? '仅已发布的 Skill 可以新建任务；Team 模式还要求真实 Worker 就绪' : undefined} onClick={() => onRun(skill.id)}>{skill.registryStatus === 'disabled' ? '已卸载' : skill.adapterStatus !== 'ready' && !demoMode ? '未接入 Worker' : skill.registryStatus === 'draft' ? '草稿不可运行' : '运行 Skill'}<ArrowUpRight size={15} /></button>
          <div className="registry-actions">
            {!demoMode && skill.registryStatus === 'draft' && <button className="button primary compact" disabled={busy || !canPublish(skill.latestVersion)} title={!canPublish(skill.latestVersion) ? '请在版本列表完成人工审核' : undefined} onClick={() => { void runAction(skill, 'publish', skill.latestVersion.id) }}>{busy && action?.kind === 'publish' ? <LoaderCircle className="spin" size={14} /> : <Rocket size={14} />}发布当前版本</button>}
            {skill.registryStatus === 'published' && <button className="button secondary compact" disabled={busy} title={demoMode ? '从当前浏览器卸载，之后可以重新加载' : '卸载后同事不能新建任务，之后可以重新加载'} onClick={() => { void runAction(skill, 'disable') }}>{busy && action?.kind === 'disable' ? <LoaderCircle className="spin" size={14} /> : <Ban size={14} />}卸载</button>}
            {skill.registryStatus === 'disabled' && <button className="button secondary compact" disabled={busy} title="恢复卸载前的发布版本与 API 绑定" onClick={() => { void runAction(skill, 'restore') }}>{busy && action?.kind === 'restore' ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} />}重新加载</button>}
            <button className="button secondary compact danger" disabled={busy} title={demoMode ? '从当前浏览器永久删除此 Skill，不保留恢复入口' : '永久删除未使用的 Skill，不保留恢复入口；有历史引用时只能卸载'} onClick={() => setDeleteEditor({ skillId: skill.id, value: '' })}><Trash2 size={14} />删除</button>
          </div>
        </div>
      </article>
    })}</div>
    <div className="inline-note"><BookOpen size={17} /><p>{demoMode ? '当前为本地演示 Registry。卸载后可重新加载；删除后不保留恢复入口。状态只保存于当前浏览器，人工审核与版本发布需在 Team 模式操作。' : '服务端结构适配报告、人工审核和真实 Adapter 状态分别记录。卸载后同事不能新建任务，重新加载会恢复原发布版本与 API 绑定；历史任务和成果不受影响。永久删除不保留恢复入口，仅适用于没有任务或成果引用的 Skill。'}</p></div>
  </section>
}
