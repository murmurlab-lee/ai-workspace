import { ArrowRight, Copy, Download } from 'lucide-react'
import { formatDateTime } from '../../lib/date'
import { ArtifactVisual } from './ArtifactVisual'
import type { Artifact } from './types'

export function ArtifactDetail({ artifact, onCopy, onJob }: { artifact: Artifact; onCopy: () => void; onJob: () => void }) {
  const downloadable = artifact.file.storage === 'local'
  const downloadUrl = `/api/storage/files/${encodeURIComponent(artifact.file.id)}/content`
  return <div className="artifact-detail">
    <ArtifactVisual artifact={artifact} large />
    <div className="artifact-info">
      <p>{artifact.description}</p>
      <dl>
        <div><dt>所属项目</dt><dd>{artifact.project}</dd></div>
        <div><dt>提交成员</dt><dd>{artifact.owner}</dd></div>
        <div><dt>来源任务</dt><dd>{artifact.jobId}</dd></div>
        <div><dt>Skill 版本</dt><dd>{artifact.skillVersionId}</dd></div>
        <div><dt>文件大小</dt><dd>{artifact.size}</dd></div>
        <div><dt>创建时间</dt><dd>{formatDateTime(artifact.createdAt)}</dd></div>
      </dl>
      <div className="artifact-actions">
        {downloadable && <a className="button primary" href={downloadUrl} download={artifact.file.fileName}><Download size={15} />下载真实成果</a>}
        <button className={`button ${downloadable ? 'secondary' : 'primary'}`} onClick={onCopy}><Copy size={15} />复制成果信息</button>
        <button className="button secondary" onClick={onJob}>查看来源任务<ArrowRight size={15} /></button>
      </div>
      <small className="demo-disclaimer">{downloadable ? '真实 Worker 成果 · 文件保存在服务端本地存储，下载权限与项目权限一致。' : '当前模拟任务只登记成果元数据，没有对应的成果文件内容，因此不提供虚假的下载入口。'}</small>
    </div>
  </div>
}
