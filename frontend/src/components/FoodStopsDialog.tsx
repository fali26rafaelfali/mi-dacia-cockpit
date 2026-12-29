import { formatNavigationDistance } from '../features/map/navigation'
import type { FoodStop } from '../features/map/routePlaces'
import { DialogFrame } from './DialogFrame'
import { Icon } from './Icon'

const kindLabel: Record<FoodStop['kind'], string> = {
  restaurant: 'Restaurante',
  cafe: 'Cafetería',
  fast_food: 'Comida rápida',
}

export function FoodStopsDialog({ stops, currentDistanceM, loading, error, onClose }: {
  stops: FoodStop[]
  currentDistanceM: number
  loading: boolean
  error: string
  onClose: () => void
}) {
  return (
    <DialogFrame title="Comer en ruta" eyebrow="Paradas próximas al recorrido" icon="food" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      <p className="cockpit-dialog__note">Restaurantes y cafeterías a ambos lados del recorrido pendiente, hasta tu destino, a un máximo de 1,2 kilómetros en línea recta de la ruta.</p>
      {loading && <p>Buscando restaurantes cercanos al trayecto…</p>}
      {!loading && error && <p className="cockpit-gps-error">{error}</p>}
      {!loading && !error && stops.length === 0 && <p>No hay restaurantes con nombre registrados cerca del tramo que queda.</p>}
      <div className="cockpit-list">{stops.map((stop) => {
        const aheadM = Math.max(0, stop.routeDistanceM - currentDistanceM)
        const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${stop.coordinate[1]},${stop.coordinate[0]}`
        return <article key={stop.id}>
          <div><strong>{stop.name}</strong><small>{kindLabel[stop.kind]}{stop.cuisine ? ` · ${stop.cuisine.replaceAll(';', ', ').replaceAll('_', ' ')}` : ''}</small></div>
          <span><b>{aheadM < 100 ? 'Ahora' : `En ${formatNavigationDistance(aheadM)}`}</b><small>A {formatNavigationDistance(stop.detourM)} en línea recta de la ruta</small></span>
          {stop.openingHours && <small className="cockpit-list__line">Horario OSM: {stop.openingHours}</small>}
          <div className="cockpit-list__actions"><a className="cockpit-chip-button" href={mapsUrl} target="_blank" rel="noreferrer"><Icon name="pin" size={16} />Ver ubicación</a></div>
        </article>
      })}</div>
    </DialogFrame>
  )
}
