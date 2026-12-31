import { useEffect, useRef } from 'react'
import { Icon, type IconName } from './Icon'

/** Un aviso sobre el mapa. Se quita solo: conduciendo no hay que andar cerrando cosas. */
export function TripNotice({ icon, title, detail, action, seconds, onDismiss }: {
  icon: IconName
  title: string
  detail?: string
  action?: { label: string; onClick: () => void }
  /** Lo que se queda a la vista. */
  seconds: number
  onDismiss: () => void
}) {
  const dismissRef = useRef(onDismiss)
  useEffect(() => { dismissRef.current = onDismiss })
  useEffect(() => {
    const timer = window.setTimeout(() => dismissRef.current(), seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])
  return (
    <section className="cockpit-notice" role="status" data-on-the-move>
      <Icon name={icon} size={24} />
      <p><strong>{title}</strong>{detail && <small>{detail}</small>}</p>
      {action && <button type="button" className="cockpit-button" onClick={action.onClick}>{action.label}</button>}
      <button type="button" className="cockpit-icon-button" aria-label="Quitar aviso" onClick={onDismiss}><Icon name="close" size={20} /></button>
    </section>
  )
}
