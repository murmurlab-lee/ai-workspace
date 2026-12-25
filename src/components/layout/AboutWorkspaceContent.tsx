import { Check, Info } from 'lucide-react'
import { getAboutWorkspaceContent } from '../../app/about-workspace'

export function AboutWorkspaceContent({ teamMode, onClose }: { teamMode: boolean; onClose: () => void }) {
  const content = getAboutWorkspaceContent(teamMode)
  return <div className="about-content">
    {content.demoNotice && <div className="form-note about-demo-note" role="note"><Info size={17} /><div><strong>Demo 版虚拟运行机制</strong><p>{content.demoNotice}</p></div></div>}
    <p>{content.intro}</p>
    <ol className="about-principles">
      {content.sections.map((section) => <li key={section.title}><h3>{section.title}</h3><p>{section.description}</p></li>)}
    </ol>
    <p className="about-version">当前版本 {content.version} · 开源许可 {content.license}</p>
    <button className="button primary" onClick={onClose}>知道了<Check size={16} /></button>
  </div>
}
