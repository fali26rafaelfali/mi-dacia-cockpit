import { useState } from 'react'
import type { KnownPosition } from '../core/emergency'
import { cockpitStorage } from '../core/storage'
import type { Parking } from '../core/types'
import { formatNavigationDistance } from '../features/map/navigation'
import { distanceBetween } from '../features/map/route'
import { useMeasuredPosition } from '../hooks/useMeasuredPosition'

const FRESH_MS = 30_000

function loadParking(): Parking | null {
  const saved = cockpitStorage.loadParking()
  return Number.isFinite(saved?.location?.latitude) && Number.isFinite(saved?.location?.longitude) ? saved : null
}

const formatDate = (timestamp: number) =>
  new Date(timestamp).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

export function ParkingDialog({ lastKnown, onClose }: { lastKnown: KnownPosition | null; onClose: () => void }) {
  const { position, searching, now } = useMeasuredPosition(lastKnown)
  const [parking, setParking] = useState(loadParking)
  const [notice, setNotice] = useState('')
  const current = position && now - position.timestamp <= FRESH_MS ? position : null

  const save = () => {
    if (!current) return
    const next: Parking = {
      id: `parking-${Date.now()}`,
      parkedAt: Date.now(),
      location: { latitude: current.latitude, longitude: current.longitude, accuracy: current.accuracyM ?? undefined, timestamp: current.timestamp },
    }
    cockpitStorage.saveParking(next)
    const stored = loadParking()
    setParking(stored)
    setNotice(stored?.id === next.id ? 'Posición guardada.' : 'No se pudo guardar: el navegador no permite almacenar datos.')
  }

  const gps = current
    ? `GPS listo${current.accuracyM === null ? '' : ` (±${Math.round(current.accuracyM)} m)`}.`
    : searching ? 'Buscando GPS…' : 'Sin señal GPS: ahora no se puede guardar la posición.'

  return (
    <div className="cockpit-dialog-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="cockpit-dialog cockpit-parking-dialog" role="dialog" aria-modal="true" aria-labelledby="parking-title">
        <h2 id="parking-title">¿Dónde aparqué?</h2>
        {parking ? <>
          <p>
            Guardado el {formatDate(parking.parkedAt)}.{' '}
            {parking.location.accuracy === undefined
              ? 'Es de una versión anterior de la app y puede no ser la posición real del coche.'
              : `Precisión: ±${Math.round(parking.location.accuracy)} m.`}
            {current && ` Estás a ${formatNavigationDistance(distanceBetween([current.longitude, current.latitude], [parking.location.longitude, parking.location.latitude]))} en línea recta.`}
          </p>
          <a className="cockpit-button" href={`https://www.google.com/maps/dir/?api=1&destination=${parking.location.latitude},${parking.location.longitude}&travelmode=walking`} target="_blank" rel="noreferrer">Cómo llegar andando</a>
        </> : <p>Todavía no has guardado dónde está el coche.</p>}
        <p className="cockpit-parking-dialog__gps" role="status">{notice || gps}</p>
        <button type="button" className={parking ? 'cockpit-button cockpit-button--secondary' : 'cockpit-button'} disabled={!current} onClick={save}>
          {parking ? 'Guardar aquí y reemplazar la anterior' : 'Guardar aquí'}
        </button>
        <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onClose}>Cerrar</button>
      </section>
    </div>
  )
}
