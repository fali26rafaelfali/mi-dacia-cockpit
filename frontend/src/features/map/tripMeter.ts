import { distanceBetween } from './route'
import type { Coordinate } from './types'

export interface TripFix {
  coordinate: Coordinate
  timestamp: number
  accuracyM: number
  /** Velocidad que da el GPS en m/s, o null si no la ofrece. */
  speedMps: number | null
}

const MAX_ACCURACY_M = 50
const MIN_STEP_M = 8
const STOPPED_MPS = 0.5
const IMPOSSIBLE_MPS = 70

/**
 * Suma los metros recorridos de verdad, sin depender de la ruta calculada.
 * Descarta el baile del GPS con el coche parado y los saltos imposibles.
 */
export function advanceTrip(anchor: TripFix | null, fix: TripFix): { anchor: TripFix | null; addedM: number } {
  if (fix.accuracyM > MAX_ACCURACY_M) return { anchor, addedM: 0 }
  if (!anchor) return { anchor: fix, addedM: 0 }
  if (fix.speedMps !== null && fix.speedMps < STOPPED_MPS) return { anchor, addedM: 0 }
  const movedM = distanceBetween(anchor.coordinate, fix.coordinate)
  if (movedM < Math.max(MIN_STEP_M, fix.accuracyM)) return { anchor, addedM: 0 }
  const seconds = Math.max(0.1, (fix.timestamp - anchor.timestamp) / 1000)
  return { anchor: fix, addedM: movedM / seconds > IMPOSSIBLE_MPS ? 0 : movedM }
}
