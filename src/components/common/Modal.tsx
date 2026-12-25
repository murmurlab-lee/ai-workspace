import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

const modalStack: symbol[] = []

export function Modal({ title, eyebrow, children, onClose, wide = false, drawer = false, workspace = false }: {
  title: string
  eyebrow?: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
  drawer?: boolean
  workspace?: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const returnFocusRef = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null)

  useEffect(() => { closeRef.current = onClose }, [onClose])
  useEffect(() => {
    const token = Symbol('modal')
    const previousOverflow = document.body.style.overflow
    const returnFocus = returnFocusRef.current
    modalStack.push(token)
    const onKey = (event: KeyboardEvent) => {
      if (modalStack.at(-1) !== token) return
      if (event.key === 'Escape') closeRef.current()
      if (event.key !== 'Tab' || !panelRef.current) return
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>('button, input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])')).filter((item) => !item.hasAttribute('disabled'))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      const focusIsInside = panelRef.current.contains(active)
      if (event.shiftKey && (active === first || active === panelRef.current || !focusIsInside)) { event.preventDefault(); last.focus() }
      if (!event.shiftKey && (active === last || active === panelRef.current || !focusIsInside)) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      const index = modalStack.indexOf(token)
      if (index >= 0) modalStack.splice(index, 1)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      returnFocus?.focus()
    }
  }, [])

  return <div className={`modal-backdrop ${drawer ? 'drawer-backdrop' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) closeRef.current() }}>
    <div className={`modal-panel ${wide ? 'modal-wide' : ''} ${drawer ? 'modal-drawer' : ''} ${workspace ? 'modal-workspace' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={panelRef} tabIndex={-1}>
      <div className="modal-head"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2></div><button className="icon-button" onClick={() => closeRef.current()} aria-label="关闭"><X size={19} /></button></div>
      <div className="modal-body">{children}</div>
    </div>
  </div>
}
