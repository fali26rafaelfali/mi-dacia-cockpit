import { useState } from 'react'
import { formatKm } from '../core/format'
import { cockpitStorage } from '../core/storage'
import type { ArchivedTrip, Refuel } from '../core/types'
import type { TripTotals } from '../features/trip/monthSummary'
import { DialogFrame } from './DialogFrame'
import { Icon } from './Icon'
import { MonthSummary } from './MonthSummary'

const formatDay = (timestamp: number) => new Date(timestamp).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const formatHour = (timestamp: number) => new Date(timestamp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return 'menos de 1 min'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function TripHistoryDialog({ current, currentTrip, refuels, now, onDownloadCurrent, onDownload, onClose }: {
  /** Cómo va la grabación del viaje en curso. */
  current: { state: string; text: string }
  /** Lo que lleva, para el resumen del mes. */
  currentTrip: TripTotals | null
  refuels: Refuel[]
  now: number
  /** Solo si el viaje en curso ya tiene recorrido. */
  onDownloadCurrent?: () => void
  onDownload: (trip: ArchivedTrip) => void
  onClose: () => void
}) {
  const [trips, setTrips] = useState(() => cockpitStorage.loadTripHistory())
  const [deleting, setDeleting] = useState<number | null>(null)
  const totalM = trips.reduce((total, trip) => total + trip.tripM, 0)

  const remove = (startedAt: number) => {
    // Se relee por si se ha archivado un viaje con esta ventana abierta.
    const remaining = cockpitStorage.loadTripHistory().filter((trip) => trip.startedAt !== startedAt)
    if (cockpitStorage.saveTripHistory(remaining)) setTrips(remaining)
    setDeleting(null)
  }

  return (
    <DialogFrame title="Historial de viajes" eyebrow={`${trips.length === 1 ? '1 viaje' : `${trips.length} viajes`} · ${formatKm(totalM)} en total`} icon="history" className="cockpit-dialog--wide" closeLabel="Cerrar historial" onClose={onClose}>
      <MonthSummary trips={currentTrip ? [currentTrip, ...trips] : trips} refuels={refuels} now={now} />
      <div className="cockpit-list"><article>
        <strong>Viaje actual</strong><span className={onDownloadCurrent ? 'cockpit-badge cockpit-badge--warning' : 'cockpit-badge'}>{current.state}</span>
        <small className="cockpit-list__line">{current.text}</small>
        {onDownloadCurrent && <div className="cockpit-list__actions"><button type="button" className="cockpit-chip-button" onClick={onDownloadCurrent}><Icon name="download" size={16} />Descargar viaje actual</button></div>}
      </article></div>
      <p className="cockpit-dialog__note">El viaje actual pasa aquí al pulsar «Reiniciar recorrido», o solo, si vuelves a circular tras más de 4 horas sin moverte.</p>
      {trips.length === 0 && <p>Todavía no hay viajes guardados.</p>}
      <div className="cockpit-list">{trips.map((trip) => <article key={trip.startedAt}>
        <div><strong>{formatDay(trip.startedAt)}</strong><small>De {formatHour(trip.startedAt)} a {formatHour(trip.endedAt)} · {formatDuration(trip.elapsedS)}</small></div>
        <span><b>{formatKm(trip.tripM)}</b><small>Media {trip.elapsedS > 0 ? Math.round(trip.tripM / trip.elapsedS * 3.6) : 0} · máxima {Math.round(trip.maxSpeedKph)} km/h</small></span>
        <div className="cockpit-list__actions">{deleting === trip.startedAt
          ? <><button type="button" className="cockpit-chip-button" onClick={() => setDeleting(null)}>No borrar</button><button type="button" className="cockpit-chip-button cockpit-chip-button--danger" onClick={() => remove(trip.startedAt)}><Icon name="trash" size={16} />Sí, borrar este viaje</button></>
          : <><button type="button" className="cockpit-chip-button" onClick={() => onDownload(trip)}><Icon name="download" size={16} />Descargar GPX</button><button type="button" className="cockpit-chip-button" onClick={() => setDeleting(trip.startedAt)}><Icon name="trash" size={16} />Borrar</button></>}
        </div>
      </article>)}</div>
    </DialogFrame>
  )
}
