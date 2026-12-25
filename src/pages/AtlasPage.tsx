import { useState } from 'react'
import { ArrowUpRight, Boxes, Database, Plus } from 'lucide-react'
import { NodeDrawing } from '../features/artifacts/ArtifactVisual'
import { drawingKindFor, visualToneFor } from '../features/artifacts/visual'
import type { AtlasNode } from '../features/artifacts/types'

export function AtlasPage({ nodes, query, onOpen, onNew }: { nodes: AtlasNode[]; query: string; onOpen: (node: AtlasNode) => void; onNew: () => void }) {
  const [category, setCategory] = useState('全部')
  const categories = ['全部', ...Array.from(new Set(nodes.map((node) => node.category)))]
  const filtered = nodes.filter((node) => (category === '全部' || node.category === category) && (!query || `${node.name}${node.category}${node.owner}`.toLowerCase().includes(query.toLowerCase())))
  return <section><div className="page-heading"><div><div className="atlas-title-line"><h1>Detail Atlas</h1><span>构造库</span></div><p>仅接收声明了 Atlas 扩展的节点建模成果，让参数化文件成为团队可复用资产。</p></div><button className="button primary" onClick={onNew}><Plus size={16} />新建节点</button></div>
    <div className="atlas-toolbar"><div className="tab-row">{categories.map((item) => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div><span><Boxes size={15} />{filtered.length} 个测试节点</span></div>
    {filtered.length ? <div className="atlas-grid">{filtered.map((node) => {
      const tone = visualToneFor(node.id)
      return <button className="atlas-card" key={node.id} onClick={() => onOpen(node)}><div className="atlas-visual" data-tone={tone}><NodeDrawing variant={node.variant} kind={drawingKindFor(node.id)} tone={tone} /><span>{node.id}</span></div><div className="atlas-card-copy"><small>{node.category} / 构件级参数化</small><h2>{node.name}</h2><p>{node.parameters.slice(0, 2).join(' · ')}</p><div><span>{node.owner} · {node.updated}</span><ArrowUpRight size={15} /></div></div></button>
    })}</div> : <div className="empty-state"><Boxes size={25} /><h3>没有匹配的节点</h3><p>尝试更换分类或搜索关键词。</p></div>}
    <div className="inline-note"><Database size={17} /><p>Detail Atlas 是 CAD Skill 的专用成果视图；平台任务与其他成果不依赖此专用视图。</p></div>
  </section>
}
