import { File } from 'lucide-react'
import type { Artifact } from './types'
import { drawingKindFor, visualSeed, visualToneFor } from './visual'
import type { DrawingKind, PreviewTone } from './visual'

function RailingDrawing({ colors }: { colors: string[] }) {
  return <g>
    <path d="M45 150 L167 89 L277 137 L155 199 Z" fill={colors[2]} stroke="#817b72" strokeWidth="1" />
    <path d="M45 150 L155 199 L155 185 L45 136 Z" fill={colors[1]} stroke="#817b72" strokeWidth="1" />
    <path d="M155 199 L277 137 L277 149 L155 207 Z" fill={colors[0]} stroke="#817b72" strokeWidth="1" />
    <path d="M74 137 L177 83 M74 107 L177 53 M74 80 L177 26" fill="none" stroke="#68716c" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M74 137 V80 M100 122 V65 M126 108 V51 M151 94 V37 M177 83 V26" fill="none" stroke="#68716c" strokeWidth="3" strokeLinecap="round" />
    <path d="M66 139 L82 131 M92 125 L108 117 M118 111 L134 103 M143 97 L159 89 M169 86 L185 78" fill="none" stroke="#817b72" strokeWidth="1.2" />
    <path d="M196 166 L239 144 M204 173 L247 151" fill="none" stroke="#8b857d" strokeWidth="1" strokeDasharray="3 3" />
  </g>
}

function StairsDrawing({ colors }: { colors: string[] }) {
  return <g>
    <path d="M43 166 L143 205 L280 141 L178 94 Z" fill={colors[2]} stroke="#817b72" strokeWidth="1" />
    {Array.from({ length: 6 }, (_, index) => 5 - index).map((step) => {
      const x = 49 + step * 23
      const y = 137 - step * 18
      return <g key={step}>
        <path d={`M${x} ${y} l64 30 l27 -14 l-64 -30 Z`} fill={colors[2]} stroke="#817b72" strokeWidth="1" />
        <path d={`M${x} ${y} l64 30 v12 l-64 -30 Z`} fill={colors[1]} stroke="#817b72" strokeWidth="1" />
        <path d={`M${x + 64} ${y + 30} l27 -14 v12 l-27 14 Z`} fill={colors[0]} stroke="#817b72" strokeWidth="1" />
      </g>
    })}
    <path d="M49 137 V96 M95 108 V67 M141 79 V38 M164 64 V23 M49 96 L164 23" fill="none" stroke="#68716c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M59 175 L79 185 M211 151 L238 136" fill="none" stroke="#8b857d" strokeWidth="1" strokeDasharray="3 3" />
  </g>
}

const palettes: Record<PreviewTone, string[][]> = {
  orange: [['#5a3524', '#33231b', '#74452d'], ['#513426', '#30221c', '#684631'], ['#593a28', '#34251b', '#714c32'], ['#4d3327', '#2c211c', '#644332']],
  copper: [['#563c2c', '#30251e', '#70513b'], ['#4c3528', '#2d221c', '#664834'], ['#5b4030', '#35271f', '#76533c'], ['#4f392c', '#2d241e', '#684c39']],
  yellow: [['#5a4b22', '#332e1b', '#74612c'], ['#51451f', '#302a19', '#6b5a29'], ['#5d4e24', '#352e1b', '#77652f'], ['#50451f', '#2f2a19', '#695b2a']],
  blue: [['#30485c', '#1f2e3b', '#3e5d74'], ['#2c4255', '#1c2a36', '#3a556c'], ['#334b60', '#202f3d', '#425f77'], ['#2d4153', '#1d2a35', '#3b566b']],
}

export function NodeDrawing({ variant = 0, large = false, kind: kindProp, tone = 'orange' }: { variant?: number; large?: boolean; kind?: DrawingKind; tone?: PreviewTone }) {
  const kind = kindProp ?? drawingKindFor(variant)
  const colors = palettes[tone][variant % 4]
  const drawingLabel = kind === 'railing' ? '栏杆构造轴测示意' : kind === 'stairs' ? '楼梯构造轴测示意' : '构造节点轴测示意'
  return <svg className={`node-drawing ${large ? 'node-drawing-large' : ''}`} viewBox="0 0 320 210" role="img" aria-label={drawingLabel} data-drawing={kind} data-tone={tone}>
    {kind === 'railing' ? <RailingDrawing colors={colors} /> : kind === 'stairs' ? <StairsDrawing colors={colors} /> : <g transform={variant % 2 ? 'translate(18 2)' : 'translate(0 0)'}>
      <path d="M52 139 L165 82 L271 132 L158 193 Z" fill={colors[2]} stroke="#817b72" strokeWidth="1" />
      <path d="M52 139 L158 193 L158 174 L52 122 Z" fill={colors[1]} stroke="#817b72" strokeWidth="1" />
      <path d="M158 193 L271 132 L271 151 L158 211 Z" fill={colors[0]} stroke="#817b72" strokeWidth="1" />
      <path d="M89 106 L152 73 L215 102 L151 137 Z" fill={colors[2]} stroke="#817b72" strokeWidth="1" />
      <path d="M89 106 L151 137 L151 163 L89 132 Z" fill={colors[1]} stroke="#817b72" strokeWidth="1" />
      <path d="M151 137 L215 102 L215 128 L151 163 Z" fill={colors[0]} stroke="#817b72" strokeWidth="1" />
      <path d="M126 75 L126 47 L179 24 L179 52 Z" fill={colors[1]} stroke="#817b72" strokeWidth="1" />
      <path d="M126 47 L153 61 L205 37 L179 52 Z" fill={colors[2]} stroke="#817b72" strokeWidth="1" />
      <path d="M153 61 L153 89 L205 64 L205 37 Z" fill={colors[1]} stroke="#817b72" strokeWidth="1" />
      <path d="M69 153 L69 164 M69 159 L112 181 M228 161 L228 172 M184 158 L228 136" fill="none" stroke="#8b857d" strokeWidth="1" strokeDasharray="3 3" />
    </g>}
  </svg>
}

function FormatLabel({ type }: { type: Artifact['type'] }) {
  return <span className="artifact-format-label">{type.toUpperCase()}</span>
}

export function ArtifactVisual({ artifact, large = false }: { artifact: Artifact; large?: boolean }) {
  const seed = visualSeed(artifact.id)
  const constructionKind = drawingKindFor(artifact.id)
  const tone = visualToneFor(artifact.id)
  const stillLife = artifact.project === '滨江展示中心'
  if (artifact.preview === 'image' && artifact.file.storage === 'local' && artifact.file.id) return <div className={`artifact-visual real-image-visual ${large ? 'visual-large' : ''}`}><img src={`/api/storage/files/${encodeURIComponent(artifact.file.id)}/content`} alt={artifact.name} /><FormatLabel type={artifact.type} /></div>
  if (artifact.type === 'ghx') return <div className={`artifact-visual cad-visual ghx-visual ${large ? 'visual-large' : ''}`} data-tone={tone}><NodeDrawing variant={seed} large={large} kind={constructionKind} tone={tone} /><FormatLabel type={artifact.type} /></div>
  if (artifact.preview === 'node') return <div className={`artifact-visual cad-visual ${large ? 'visual-large' : ''}`} data-tone={tone}><NodeDrawing variant={seed} large={large} kind={constructionKind} tone={tone} /><FormatLabel type={artifact.type} /></div>
  if (artifact.preview === 'slides') return <div className={`artifact-visual slides-visual ${large ? 'visual-large' : ''}`} data-tone={tone}><FormatLabel type={artifact.type} /><div className={`mini-slide ${stillLife ? 'still-life-slide' : ''}`}><span>{stillLife ? 'ATELIER / STILL LIFE' : 'ATELIER / 2026'}</span><strong>{stillLife ? <>林中的一组<br />静物</> : <>场所、光线<br />与日常</>}</strong><i>{stillLife ? 'A STILL LIFE IN THE WOODS' : 'CONCEPT PRESENTATION'}</i><div className={`mini-slide-image ${stillLife ? 'still-life-image' : ''}`} /></div></div>
  if (artifact.preview === 'sheet') return <div className={`artifact-visual excel-visual ${large ? 'visual-large' : ''}`} data-tone={tone}><FormatLabel type={artifact.type} /><div className="mini-sheet"><div className="sheet-title" /><div className="sheet-meta" /><div className="sheet-grid">{Array.from({ length: 48 }, (_, index) => <i key={index} className={[8, 17, 26, 39].includes(index) ? 'marked' : ''} />)}</div></div></div>
  return <div className={`artifact-visual ${large ? 'visual-large' : ''}`} data-tone={tone}><FormatLabel type={artifact.type} /><File size={large ? 64 : 42} strokeWidth={1.2} /></div>
}
