import { ArrowRight, SlidersHorizontal } from 'lucide-react'
import { NodeDrawing } from './ArtifactVisual'
import { drawingKindFor, visualToneFor } from './visual'
import type { AtlasNode } from './types'

export function AtlasNodeDetail({ node, onSimilar }: { node: AtlasNode; onSimilar: () => void }) {
  const tone = visualToneFor(node.id)
  return <div className="artifact-detail"><div className="atlas-detail-visual" data-tone={tone}><NodeDrawing variant={node.variant} kind={drawingKindFor(node.id)} tone={tone} large /></div><div className="artifact-info"><div className="node-tags"><span>{node.category}</span><span>构件级</span><span>参数化</span></div><p>由声明了 Atlas 扩展的节点建模任务归档。平台通用成果库与其他 Skill 不依赖此专用视图。</p><dl><div><dt>入库成员</dt><dd>{node.owner}</dd></div><div><dt>更新时间</dt><dd>{node.updated}</dd></div><div><dt>成果文件</dt><dd>{node.files.join(' / ')}</dd></div></dl><h3>主要参数</h3><ul className="parameter-list">{node.parameters.map((parameter) => <li key={parameter}><SlidersHorizontal size={14} />{parameter}</li>)}</ul><button className="button secondary" onClick={onSimilar}>新建相似节点<ArrowRight size={16} /></button></div></div>
}
