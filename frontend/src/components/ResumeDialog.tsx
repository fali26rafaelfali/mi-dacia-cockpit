import type { Destination } from '../core/types'
import { DialogFrame } from './DialogFrame'
import { Icon } from './Icon'

/** Sale al abrir la app si se cerró a mitad de viaje. Tocar fuera no la cierra: un roce no debe borrar el destino. */
export function ResumeDialog({ destination, onResume, onDiscard }: { destination: Destination; onResume: () => void; onDiscard: () => void }) {
  return (
    <DialogFrame title="¿Seguimos el viaje?" eyebrow="La app se cerró antes de llegar" icon="route" className="cockpit-resume" onClose={() => undefined}>
      <p>Ibas a <strong>{destination.label}</strong>{destination.address && <small>{destination.address}</small>}</p>
      <button type="button" className="cockpit-button" onClick={onResume}><Icon name="play" size={22} />Seguir</button>
      <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onDiscard}>No, gracias</button>
    </DialogFrame>
  )
}
