import { useRef, useState } from 'react'
import { CARS } from '../core/cars'
import { formatKm, formatShortDate } from '../core/format'
import { applyRestore, parseBackup, planRestore, type Backup, type RestorePlan } from '../features/backup/backup'
import { FUELS } from '../features/fuel/fuelPrices'
import { DialogFrame } from './DialogFrame'
import { Icon } from './Icon'

/** Una copia real ocupa como mucho unos pocos MB: evita cargar un vídeo elegido por error. */
const MAX_FILE_BYTES = 20 * 1024 * 1024

type Step =
  | { name: 'choose'; error?: string }
  | { name: 'confirm'; fileName: string; backup: Backup; plan: RestorePlan }
  | { name: 'done'; trips: number }

const plural = (count: number, one: string, many: string) => count === 1 ? `1 ${one}` : `${count} ${many}`

function describe({ trips, alreadyHere, parking, theme, wake, refuels, maintenance, places, settings, otherKeys }: RestorePlan) {
  const lines: string[] = []
  if (trips.length) {
    const km = formatKm(trips.reduce((total, trip) => total + trip.tripM, 0))
    lines.push(`Se ${trips.length === 1 ? 'añade' : 'añaden'} ${plural(trips.length, 'viaje', 'viajes')} al historial (${km})${alreadyHere ? `; ${plural(alreadyHere, 'ya estaba', 'ya estaban')}` : ''}.`)
  }
  if (refuels.length) lines.push(`Se ${refuels.length === 1 ? 'añade' : 'añaden'} ${plural(refuels.length, 'repostaje', 'repostajes')}.`)
  if (maintenance) lines.push(`Mantenimiento: lo apuntado el ${formatShortDate(maintenance.updatedAt)}.`)
  for (const [name, place] of [['Casa', places.home], ['Trabajo', places.work]] as const) {
    if (place) lines.push(`${name}: ${[place.label, place.address].filter(Boolean).join(' · ')}.`)
  }
  if (places.replaced.length) lines.push(`${places.replaced.length === 1 ? 'Esa dirección sustituye' : 'Esas direcciones sustituyen'} a la que hay en esta tablet, que es más antigua.`)
  if (places.recent.length) lines.push(`Se ${places.recent.length === 1 ? 'añade' : 'añaden'} ${plural(places.recent.length, 'destino reciente', 'destinos recientes')}.`)
  if (places.searches) lines.push(`Botones para buscar cerca: ${places.searches.join(', ') || 'ninguno'}.`)
  if (places.towns) lines.push(`Pueblos con botón propio: ${places.towns.map(({ label }) => label).join(', ') || 'ninguno'}.`)
  if (settings) lines.push(`Ajustes: ${CARS[settings.car].brand} ${CARS[settings.car].model}, voz ${settings.voiceEnabled ? 'activada' : 'desactivada'}, ${FUELS[settings.fuelType].label.replace(/^[DG](?=[a-zé])/, (letter) => letter.toLocaleLowerCase('es'))}, ${settings.speedWarningKph ? `aviso a ${settings.speedWarningKph} km/h` : 'sin aviso de velocidad'}.`)
  if (parking) lines.push(`Dónde aparcaste: la posición del ${new Date(parking.parkedAt).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.`)
  if (theme) lines.push(`Tema: ${theme === 'dark' ? 'oscuro' : theme === 'light' ? 'claro' : 'automático'}.`)
  if (wake !== null) lines.push(`Pantalla siempre encendida: ${wake ? 'activada' : 'desactivada'}.`)
  if (otherKeys.length) lines.push('Datos de la versión antigua de la app. Se guardan, pero esta versión no los muestra.')
  return lines
}

export function RestoreDialog({ onRestored, onClose }: { onRestored: () => void; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>({ name: 'choose' })

  const readFile = async (file: File) => {
    const notABackup = `«${file.name}» no es una copia de esta app. Busca un archivo que empiece por «cockpit-backup».`
    if (file.size > MAX_FILE_BYTES) { setStep({ name: 'choose', error: notABackup }); return }
    try {
      const backup = parseBackup(await file.text())
      setStep(backup ? { name: 'confirm', fileName: file.name, backup, plan: planRestore(backup) } : { name: 'choose', error: notABackup })
    } catch {
      setStep({ name: 'choose', error: `No se ha podido leer «${file.name}».` })
    }
  }

  const restore = (backup: Backup) => {
    // Se recalcula por si se ha archivado un viaje con esta ventana abierta.
    const { trips, writes } = planRestore(backup)
    if (!applyRestore(writes)) {
      setStep({ name: 'choose', error: 'No queda sitio en la tablet para restaurar esta copia. No se ha cambiado nada. Descarga y borra algún viaje en «Historial de viajes» y vuelve a intentarlo.' })
      return
    }
    onRestored()
    setStep({ name: 'done', trips: trips.length })
  }

  const chooseButton = (label: string, secondary: boolean) =>
    <button type="button" className={secondary ? 'cockpit-button cockpit-button--secondary' : 'cockpit-button'} onClick={() => inputRef.current?.click()}><Icon name="file" size={20} />{label}</button>
  const lines = step.name === 'confirm' ? describe(step.plan) : []

  return (
    <DialogFrame title="Restaurar copia" icon="restore" onClose={onClose}>
      {/* Sin filtro de tipo: algunos Android no reconocen los .json y no dejarían elegir la copia. */}
      <input ref={inputRef} type="file" hidden aria-label="Archivo de copia" onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void readFile(file)
      }} />
      {step.name === 'choose' && <>
        <p>Elige el archivo que descargaste con «Copia de seguridad». Verás lo que se va a recuperar antes de cambiar nada.</p>
        {step.error && <p className="cockpit-dialog__error" role="alert">{step.error}</p>}
        {chooseButton('Elegir archivo', false)}
      </>}
      {step.name === 'confirm' && <>
        <p>{step.fileName}</p>
        {lines.length > 0
          ? <><ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul><p>No se borra ningún viaje ni repostaje de esta tablet.</p></>
          : <p>Esta tablet ya tiene todo lo que se puede recuperar de esta copia.</p>}
        {step.plan.damaged > 0 && <p className="cockpit-dialog__error">{plural(step.plan.damaged, 'viaje de la copia está dañado y no se puede', 'viajes de la copia están dañados y no se pueden')} recuperar.</p>}
        {lines.length > 0 && <button type="button" className="cockpit-button" onClick={() => restore(step.backup)}>Restaurar</button>}
        {chooseButton('Elegir otro archivo', true)}
      </>}
      {step.name === 'done' && <p role="status">Copia restaurada.{step.trips > 0 && ` ${plural(step.trips, 'viaje añadido', 'viajes añadidos')} a «Historial de viajes».`}</p>}
      <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onClose}>{step.name === 'done' ? 'Cerrar' : 'Cancelar'}</button>
    </DialogFrame>
  )
}
