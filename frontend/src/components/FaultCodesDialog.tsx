import { useState } from 'react'
import { CARS, type CarId } from '../core/cars'
import { describeUnknownCode, searchFaultCodes } from '../features/faults/faultCodes'
import { DialogFrame } from './DialogFrame'
import { Field } from './Fields'
import { Icon } from './Icon'

const MAX_SHOWN = 40

export function FaultCodesDialog({ car, onClose }: { car: CarId; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const found = searchFaultCodes(query)
  const unknown = describeUnknownCode(query)
  const shown = unknown ? [unknown] : found.slice(0, MAX_SHOWN)
  return (
    <DialogFrame title="Códigos de avería" eyebrow="Qué significa el código que te da el taller o un lector OBD" icon="alert" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      <p className="cockpit-dialog__note">Si la luz del motor parpadea, levanta el pie y para en cuanto puedas hacerlo con seguridad. Si se queda fija, llévalo pronto al taller. La app todavía no lee los códigos del coche.</p>
      <Field label="Código o pieza" placeholder="P0420 o sonda lambda" autoCapitalize="characters" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
      {shown.length === 0 && <p>No hay ningún código con «{query.trim()}» en la lista.</p>}
      <div className="cockpit-list cockpit-list--codes">{shown.map(({ code, text }) => <article key={code}>
        <strong>{code}</strong>
        <p>{text}</p>
        {unknown && <div className="cockpit-list__actions"><a className="cockpit-chip-button" href={`https://www.google.com/search?q=${encodeURIComponent(`${code} ${CARS[car].searchName}`)}`} target="_blank" rel="noreferrer"><Icon name="search" size={16} />Buscar en internet</a></div>}
      </article>)}</div>
      {!unknown && found.length > MAX_SHOWN && <p className="cockpit-dialog__note">Se muestran {MAX_SHOWN} de {found.length}. Escribe el código para encontrar el tuyo.</p>}
    </DialogFrame>
  )
}
