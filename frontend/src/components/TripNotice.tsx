import { useEffect, useLayoutEffect, useRef } from 'react'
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
  const noticeRef = useRef<HTMLElement>(null)
  const dismissRef = useRef(onDismiss)
  useEffect(() => { dismissRef.current = onDismiss })
  useEffect(() => {
    const timer = window.setTimeout(() => dismissRef.current(), seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])
  // Los botones del mapa se ponen justo encima: tienen que saber lo que mide, que depende del texto.
  const actionLabel = action?.label
  useLayoutEffect(() => {
    const notice = noticeRef.current!
    const stage = notice.parentElement!
    stage.style.setProperty('--notice', `${notice.offsetHeight}px`)
    return () => { stage.style.removeProperty('--notice') }
  }, [title, detail, actionLabel])
  return (
    <section ref={noticeRef} className="cockpit-notice" role="status" data-on-the-move>
      <Icon name={icon} size={24} />
      <p><strong>{title}</strong>{detail && <small>{detail}</small>}</p>
      {action && <button type="button" className="cockpit-button" onClick={action.onClick}>{action.label}</button>}
      <button type="button" className="cockpit-icon-button" aria-label="Quitar aviso" onClick={onDismiss}><Icon name="close" size={20} /></button>
    </section>
  )
}
