import type { Destination, Places, SavedPlace } from '../../core/types'
import { distanceBetween } from '../map/route'

export type FixedPlace = 'home' | 'work'
export const FIXED_NAMES: Record<FixedPlace, string> = { home: 'Casa', work: 'Trabajo' }
export const MAX_RECENT = 6
export const MAX_TOWNS = 12
/** Los pueblos con botón propio, mientras no se cambien. */
export const TOWNS: Destination[] = [
  { label: 'La Línea', coordinate: [-5.3495, 36.1688] },
  { label: 'San Roque', coordinate: [-5.3843, 36.2105] },
  { label: 'Estepona', coordinate: [-5.1459, 36.4276] },
  { label: 'Algeciras', coordinate: [-5.453, 36.1408] },
  { label: 'Los Barrios', coordinate: [-5.4926, 36.1848] },
  { label: 'Sotogrande', coordinate: [-5.2724, 36.2851] },
  { label: 'Tarifa', coordinate: [-5.6044, 36.013] },
]
export const MAX_SEARCHES = 12
/** Lo que se busca cerca con un toque, mientras no se cambie. */
export const SEARCHES = ['Gasolinera', 'Farmacia', 'Supermercado', 'Aparcamiento', 'Cajero', 'Taller']
/** Sin mirar mayúsculas ni tildes. */
export const isSameSearch = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' }) === 0
/** Más cerca que esto es el mismo sitio aunque el nombre no coincida. */
const SAME_PLACE_M = 40

export const isSamePlace = (a: Pick<Destination, 'coordinate'>, b: Pick<Destination, 'coordinate'>) => distanceBetween(a.coordinate, b.coordinate) < SAME_PLACE_M

/** Sin repetidos y sin Casa ni Trabajo, que ya tienen su botón. */
function tidyRecent({ home, work, recent }: Places): SavedPlace[] {
  const kept: SavedPlace[] = []
  for (const place of recent) {
    if (kept.length < MAX_RECENT && ![home, work, ...kept].some((other) => other && isSamePlace(other, place))) kept.push(place)
  }
  return kept
}

const toSaved = ({ label, address, coordinate }: Destination, at: number): SavedPlace => ({ label, ...(address && { address }), coordinate, at })

export const rememberDestination = (places: Places, destination: Destination, at: number): Places =>
  ({ ...places, recent: tidyRecent({ ...places, recent: [toSaved(destination, at), ...places.recent] }) })

export function setFixedPlace(places: Places, kind: FixedPlace, destination: Destination | null, at: number): Places {
  const next = { ...places, [kind]: destination && toSaved(destination, at) }
  return { ...next, recent: tidyRecent(next) }
}

const newest = (now: SavedPlace | null, saved: SavedPlace | null) => saved && (!now || saved.at > now.at) ? saved : now

/** Lo de la tablet y lo que falte de la copia. Si no falta nada, la misma lista. */
function joined<T>(now: T[] | undefined, saved: T[] | undefined, max: number, isSame: (a: T, b: T) => boolean): T[] | undefined {
  if (!now || !saved) return now ?? saved
  const missing = saved.filter((item) => !now.some((other) => isSame(other, item))).slice(0, Math.max(0, max - now.length))
  return missing.length ? [...now, ...missing] : now
}

/** Al restaurar una copia se suman los destinos y los botones, y en Casa y Trabajo gana el que se guardó más tarde. */
export function mergePlaces(now: Places, saved: Places): Places {
  const towns = joined(now.towns, saved.towns, MAX_TOWNS, isSamePlace)
  const searches = joined(now.searches, saved.searches, MAX_SEARCHES, isSameSearch)
  const fixed = { home: newest(now.home, saved.home), work: newest(now.work, saved.work) }
  return { ...fixed, recent: tidyRecent({ ...fixed, recent: [...now.recent, ...saved.recent].sort((a, b) => b.at - a.at) }), ...(towns && { towns }), ...(searches && { searches }) }
}
