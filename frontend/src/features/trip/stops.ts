import type { Destination } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { Coordinate, DriveRoute } from '../map/types'
import { isSamePlace } from '../places/places'

/** Las paradas antes del destino, en el orden en el que se pasan. */

/** Más que esto no es un viaje con paradas, es un reparto, y la ruta tarda en calcularse. */
export const MAX_STOPS = 5
/** Al llegar a su altura por la ruta ya se está en ella. */
const REACHED_M = 20
/** Fuera de la ruta: despacio y al lado, o parado cerca. Rápido no cuenta: puede ser el otro sentido de la autovía. */
const BESIDE_M = 60
const PARKED_NEAR_M = 120
const SLOW_KPH = 20
const STILL_KPH = 3

/** A qué altura de la ruta queda un sitio, mirando solo lo que falta. */
export function placeOnRoute(route: Pick<DriveRoute, 'points' | 'distanceM'>, coordinate: Coordinate, fromM = 0): { distanceM: number; offsetM: number } {
  let best = { distanceM: route.distanceM, offsetM: Infinity }
  for (const point of route.points) {
    if (point.distanceM < fromM) continue
    const offsetM = distanceBetween(point.coordinate, coordinate)
    if (offsetM < best.offsetM) best = { distanceM: point.distanceM, offsetM }
  }
  return best
}

/** A cuántos metros de la ruta está cada parada que falta. Las ya hechas eran las primeras. */
export const stopDistances = (route: Pick<DriveRoute, 'stops'>, stops: readonly Destination[]): (number | undefined)[] => {
  const all = route.stops ?? []
  return stops.map((_, index) => all[all.length - stops.length + index])
}

/** Pone la parada en su sitio del recorrido, no la última. La misma dos veces no se añade. */
export function addStop(stops: readonly Destination[], stop: Destination, route: DriveRoute, currentM: number): Destination[] {
  if (stops.some((other) => isSamePlace(other, stop))) return [...stops]
  const at = placeOnRoute(route, stop.coordinate, currentM).distanceM
  const next = stopDistances(route, stops).findIndex((place) => place !== undefined && place > at)
  return next < 0 ? [...stops, stop] : stops.toSpliced(next, 0, stop)
}

/** Al elegir destino con las paradas ya puestas: en el orden en el que menos vuelta se da, en línea recta. */
export function orderStops(from: Coordinate, stops: readonly Destination[], to: Coordinate): Destination[] {
  let best = { metres: Infinity, order: [...stops] }
  const visit = (here: Coordinate, order: Destination[], left: readonly Destination[], metres: number) => {
    if (metres >= best.metres) return
    if (left.length) left.forEach((stop, index) => visit(stop.coordinate, [...order, stop], left.toSpliced(index, 1), metres + distanceBetween(here, stop.coordinate)))
    else if (metres + distanceBetween(here, to) < best.metres) best = { metres: metres + distanceBetween(here, to), order }
  }
  visit(from, [], stops, 0)
  return best.order
}

/** Las que faltan. Devuelve la misma lista si no se ha llegado a ninguna. */
export function pendingStops(stops: Destination[], route: Pick<DriveRoute, 'stops'>, now: {
  /** Metros recorridos de la ruta, o null si el coche no va por ella. */
  distanceM: number | null
  here: Coordinate | null
  speedKph: number
}): Destination[] {
  if (!stops.length) return stops
  const places = stopDistances(route, stops)
  let reached = -1
  stops.forEach((stop, index) => {
    const place = places[index]
    const passed = now.distanceM !== null && place !== undefined && now.distanceM >= place - REACHED_M
    const gapM = now.here ? distanceBetween(now.here, stop.coordinate) : Infinity
    const beside = (now.speedKph < SLOW_KPH && gapM < BESIDE_M) || (now.speedKph < STILL_KPH && gapM < PARKED_NEAR_M)
    // Por cercanía solo vale la siguiente: se puede pasar junto a la última camino de la primera.
    if (passed || (beside && index === reached + 1)) reached = index
  })
  return reached < 0 ? stops : stops.slice(reached + 1)
}
