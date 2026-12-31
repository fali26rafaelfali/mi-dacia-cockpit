import { useEffect, useRef, useState } from 'react'
import { decimal, formatKm, formatShortDate } from '../core/format'
import type { Destination } from '../core/types'
import { describeTolls, type TollStretch } from '../features/map/tolls'
import { sameStops } from '../features/offline/routePack'
import type { RoutePackControl } from '../features/offline/useRoutePack'
import { routeProblem } from '../features/places/goThere'
import { isSamePlace } from '../features/places/places'
import { whatsappLink } from '../features/trip/shareArrival'
import { DialogFrame } from './DialogFrame'
import { Switch } from './Fields'
import { Icon } from './Icon'

const megabytes = (bytes: number) => `${decimal(bytes / 1e6, bytes < 1e7 ? 1 : 0)} MB`

/** Los de lo que queda de ruta, no los que ya se han pasado. */
export type TollsAhead = 'off' | 'checking' | 'unknown' | TollStretch[]

function tollText(tolls: TollsAhead, avoiding: boolean): string {
  if (tolls === 'checking') return 'Mirando si esta ruta tiene peajes…'
  if (tolls === 'unknown') return 'No se ha podido comprobar si esta ruta tiene peajes'
  if (tolls === 'off') return 'Al elegir destino se busca el camino sin pagar'
  if (!tolls.length) return 'Lo que queda de ruta no tiene peajes'
  return `${avoiding ? 'Aun así quedan' : 'Quedan'} ${describeTolls(tolls).replace(/^M/, 'm')}`
}

/** Todo lo del viaje en curso: paradas, peajes, avisar de la llegada y guardarlo para ir sin cobertura. */
export function TripDialog({ chosen, destination, arrivalTime, remainingKm, stops, onAddStop, onRemoveStop, tolls, avoidTolls, onAvoidTolls, message, pack, packBytes, onDownload, onChooseRoute, onLeave, onClose }: {
  /** Hay un destino elegido; si no, es la ruta de prueba. */
  chosen: boolean
  destination: Destination
  arrivalTime: string
  /** null mientras no se sabe. */
  remainingKm: number | null
  /** En orden, con los metros que faltan para cada una. */
  stops: { place: Destination; distanceM: number | null }[]
  onAddStop: () => void
  onRemoveStop: (index: number) => Promise<void>
  tolls: TollsAhead
  avoidTolls: boolean
  onAvoidTolls: (avoid: boolean) => Promise<void>
  /** Lo que se mandaría ahora; null si aún no se sabe la hora de llegada. */
  message: string | null
  pack: RoutePackControl
  packBytes: number
  /** Solo si la ruta que hay se puede guardar. */
  onDownload?: () => void
  onChooseRoute: () => void
  /** Solo conduciendo de verdad. */
  onLeave?: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const openRef = useRef(true)
  useEffect(() => {
    openRef.current = true
    return () => { openRef.current = false }
  }, [])
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key)
    setError('')
    try {
      await action()
    } catch (reason) {
      if (openRef.current) setError(routeProblem(reason, destination))
    }
    if (openRef.current) setBusy('')
  }
  /** La guardada, si sirve para este viaje: con una parada que no estaba, sin cobertura no se podría usar. */
  const kept = pack.saved && isSamePlace(pack.saved.destination, destination) && sameStops(pack.saved.stops, stops.map(({ place }) => place)) ? pack.saved : null

  return (
    <DialogFrame title="Este viaje" eyebrow={chosen ? `Hacia ${destination.label}` : 'Ruta de prueba'} icon="flag" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
      <div className="cockpit-list">
        {stops.map(({ place, distanceM }, index) => <article key={`${place.label}-${place.coordinate.join()}`}>
          <div className="cockpit-list__title"><Icon name="pin" size={22} /><div><strong>{place.label}</strong><small>{distanceM === null ? 'Parada' : `Parada en ${formatKm(distanceM)}`}{place.address && ` · ${place.address}`}</small></div></div>
          <button type="button" className="cockpit-chip-button" aria-label={`Quitar la parada ${place.label}`} disabled={busy !== ''} onClick={() => { void run(`stop-${index}`, () => onRemoveStop(index)) }}><Icon name="trash" size={16} />{busy === `stop-${index}` ? 'Quitando…' : 'Quitar'}</button>
        </article>)}
        <article>
          <div className="cockpit-list__title"><Icon name="flag" size={22} /><div><strong>{destination.label}</strong><small>{remainingKm === null ? 'Calculando la ruta…' : `Faltan ${decimal(remainingKm)} km`}{destination.address && ` · ${destination.address}`}</small></div></div>
          <span><b>{arrivalTime}</b><small>{stops.length ? 'sin contar las paradas' : 'llegada, sin tráfico'}</small></span>
        </article>
      </div>
      <div className="cockpit-form-actions">
        <button type="button" className="cockpit-button cockpit-button--secondary" disabled={busy !== ''} onClick={onAddStop}><Icon name="plus" size={20} />Añadir parada</button>
        {onLeave
          ? <button type="button" className="cockpit-button cockpit-button--secondary" disabled={busy !== ''} onClick={onLeave}><Icon name="close" size={20} />Dejar el viaje</button>
          : <button type="button" className="cockpit-button cockpit-button--secondary" disabled={busy !== ''} onClick={onChooseRoute}><Icon name="route" size={20} />Elegir destino</button>}
      </div>
      <Switch label="Evitar peajes" detail={busy === 'tolls' ? 'Buscando otro camino…' : tollText(tolls, avoidTolls)} checked={avoidTolls} onChange={(checked) => { if (!busy) void run('tolls', () => onAvoidTolls(checked)) }} />
      {chosen && <>
        <h3 className="cockpit-dialog__section">Avisar de a qué hora llegas</h3>
        {message ? <>
          <p className="cockpit-quote">{message}</p>
          <a className="cockpit-button" href={whatsappLink(message)} target="_blank" rel="noreferrer"><Icon name="send" size={20} />Mandar por WhatsApp</a>
          <p className="cockpit-dialog__note">Se abre WhatsApp con el mensaje escrito: allí eliges a quién y lo envías. Hazlo parado; mientras tanto la guía espera.</p>
        </> : <p className="cockpit-dialog__note">Conduciendo con REAL GPS, cuando se sepa la hora de llegada podrás mandarla por WhatsApp.</p>}
      </>}
      {chosen && pack.supported && <>
        <h3 className="cockpit-dialog__section">Para ir sin cobertura</h3>
        {pack.error && <p className="cockpit-dialog__error" role="alert">{pack.error}</p>}
        {pack.progress !== null ? <>
          <div className="cockpit-bar" role="progressbar" aria-label="Descarga del mapa" aria-valuenow={Math.round(pack.progress * 100)} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${pack.progress * 100}%` }} /></div>
          <button type="button" className="cockpit-button cockpit-button--secondary" onClick={pack.cancel}>Descargando… {Math.round(pack.progress * 100)} % · Cancelar</button>
        </> : kept ? <>
          <p className="cockpit-dialog__ok">Guardada en la tablet el {formatShortDate(kept.savedAt)}: {formatKm(kept.distanceM)}{kept.stops.length > 0 && `, ${kept.stops.length === 1 ? 'una parada' : `${kept.stops.length} paradas`}`}. Ocupa {megabytes(kept.bytes)}.</p>
          <div className="cockpit-form-actions">
            {onDownload && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onDownload}><Icon name="download" size={20} />Guardar la de ahora</button>}
            <button type="button" className="cockpit-button cockpit-button--secondary" onClick={pack.remove}><Icon name="trash" size={20} />Borrar</button>
          </div>
        </> : onDownload && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onDownload}><Icon name="download" size={20} />Guardar ruta y mapa (gasta unos {megabytes(packBytes)})</button>}
        <p className="cockpit-dialog__note">Guarda las indicaciones y el mapa de alrededor. Sin cobertura no hay montañas en relieve, tiempo ni gasolineras, y si te sales de la ruta no se puede calcular otra. Se borra sola a los 30 días{pack.saved && !kept && pack.progress === null ? `. Sustituye a la que tienes guardada (${pack.saved.destination.label})` : ''}.</p>
      </>}
    </DialogFrame>
  )
}
