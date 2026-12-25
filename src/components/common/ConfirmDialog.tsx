import { AlertTriangle } from 'lucide-react'
import { Modal } from './Modal'

export function ConfirmDialog({ title, description, confirmLabel = '确认', danger = false, onConfirm, onCancel }: {
  title: string
  description: string
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}) {
  return <Modal title={title} eyebrow="操作确认" onClose={onCancel}>
    <div className="confirm-dialog">
      <div className={`confirm-dialog-message ${danger ? 'danger' : ''}`}>
        <AlertTriangle size={20} />
        <p>{description}</p>
      </div>
      <div className="modal-actions">
        <button type="button" className="button secondary" autoFocus onClick={onCancel}>取消</button>
        <button type="button" className={`button ${danger ? 'secondary danger' : 'primary'}`} onClick={() => { void onConfirm() }}>{confirmLabel}</button>
      </div>
    </div>
  </Modal>
}
