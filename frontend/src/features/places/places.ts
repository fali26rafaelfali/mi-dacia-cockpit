import type { Destination, Places, SavedPlace } from '../../core/types'
import { distanceBetween } from '../map/route'

export type FixedPlace = 'home' | 'work'
export const FIXED_NAMES: Record<FixedPlace, string> = { home: 'Casa', work: 'Trabajo' }
export const MAX_RECENT = 6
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

/** Al restaurar una copia se suman los destinos y en Casa y Trabajo gana el que se guardó más tarde. */
export function mergePlaces(now: Places, saved: Places): Places {
  const fixed = { home: newest(now.home, saved.home), work: newest(now.work, saved.work) }
  return { ...fixed, recent: tidyRecent({ ...fixed, recent: [...now.recent, ...saved.recent].sort((a, b) => b.at - a.at) }) }
}
