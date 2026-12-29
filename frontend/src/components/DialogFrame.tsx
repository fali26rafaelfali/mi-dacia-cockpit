import { useId, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** Marco común de todas las ventanas: mismo título, mismo cierre y contenido desplazable. */
export function DialogFrame({ title, eyebrow, icon, danger = false, className = '', closeLabel, onClose, children }: {
  title: string
  eyebrow?: string
  icon: IconName
  danger?: boolean
  className?: string
  /** Si se indica, aparece el botón de cerrar de la cabecera con este nombre. */
  closeLabel?: string
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <div className="cockpit-dialog-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className={`cockpit-dialog ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="cockpit-dialog__head">
          <span className={danger ? 'cockpit-dialog__icon cockpit-dialog__icon--danger' : 'cockpit-dialog__icon'}><Icon name={icon} /></span>
          <div>
            <h2 id={titleId}>{title}</h2>
            {eyebrow && <small>{eyebrow}</small>}
          </div>
          {closeLabel && <button type="button" className="cockpit-icon-button" onClick={onClose} aria-label={closeLabel}><Icon name="close" /></button>}
        </header>
        <div className="cockpit-dialog__body">{children}</div>
      </section>
    </div>
  )
}
