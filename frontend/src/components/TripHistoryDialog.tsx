import { useState } from 'react'
import { formatKm } from '../core/format'
import { cockpitStorage } from '../core/storage'
import type { ArchivedTrip } from '../core/types'

const formatDay = (timestamp: number) => new Date(timestamp).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const formatHour = (timestamp: number) => new Date(timestamp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return 'menos de 1 min'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function TripHistoryDialog({ onDownload, onClose }: { onDownload: (trip: ArchivedTrip) => void; onClose: () => void }) {
  const [trips, setTrips] = useState(() => cockpitStorage.loadTripHistory())
  const [deleting, setDeleting] = useState<number | null>(null)
  const totalM = trips.reduce((total, trip) => total + trip.tripM, 0)

  const remove = (startedAt: number) => {
    // Se relee por si se ha archivado un viaje con esta ventana abierta.
    const remaining = cockpitStorage.loadTripHistory().filter((trip) => trip.startedAt !== startedAt)
    if (cockpitStorage.saveTripHistory(remaining)) setTrips(remaining)
    setDeleting(null)
  }

  return <div className="cockpit-dialog-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="cockpit-dialog cockpit-food-dialog" role="dialog" aria-modal="true" aria-labelledby="trip-history-title">
      <div className="cockpit-food-dialog__head"><div><small>{trips.length === 1 ? '1 viaje' : `${trips.length} viajes`} · {formatKm(totalM)} en total</small><h2 id="trip-history-title">Historial de viajes</h2></div><button className="cockpit-icon-button" type="button" onClick={onClose} aria-label="Cerrar historial">×</button></div>
      <p className="cockpit-food-dialog__intro">El viaje actual pasa aquí al pulsar «Reiniciar recorrido», o solo, si vuelves a circular tras más de 4 horas sin moverte.</p>
      {trips.length === 0 && <p>Todavía no hay viajes guardados.</p>}
      <div className="cockpit-food-list">{trips.map((trip) => <article key={trip.startedAt}>
        <div><strong>{formatDay(trip.startedAt)}</strong><small>De {formatHour(trip.startedAt)} a {formatHour(trip.endedAt)} · {formatDuration(trip.elapsedS)}</small></div>
        <span><b>{formatKm(trip.tripM)}</b><small>Media {trip.elapsedS > 0 ? Math.round(trip.tripM / trip.elapsedS * 3.6) : 0} · máxima {Math.round(trip.maxSpeedKph)} km/h</small></span>
        <div className="cockpit-trip-actions">{deleting === trip.startedAt
          ? <><button type="button" onClick={() => setDeleting(null)}>No borrar</button><button type="button" className="is-danger" onClick={() => remove(trip.startedAt)}>Sí, borrar este viaje</button></>
          : <><button type="button" onClick={() => onDownload(trip)}>Descargar GPX</button><button type="button" onClick={() => setDeleting(trip.startedAt)}>Borrar</button></>}
        </div>
      </article>)}</div>
    </section>
  </div>
}
