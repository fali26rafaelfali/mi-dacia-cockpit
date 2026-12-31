import type { Parking } from '../../core/types'
import { distanceBetween } from '../map/route'

/** Cuándo ha quedado aparcado el coche al llegar, mirando solo su velocidad. */

/** Andando no se llega: desde aquí es que el coche se mueve. */
const DRIVING_KPH = 10
const STILL_KPH = 3
/** Menos es un semáforo o una maniobra. */
const STILL_MS = 20_000
/** Tras guardarlo se puede encontrar un sitio mejor. Pasado este rato, si el coche se mueve es que se va. */
const MOVING_AGAIN_MS = 10 * 60_000
/** Más lejos del destino ya no se está buscando sitio. */
export const AWAY_M = 1_000
/** Un sitio guardado a mano hace poco y al lado manda sobre el automático. */
const RECENT_MS = 30 * 60_000
const SAME_PLACE_M = 200
/** Con el GPS peor que esto se guardaría otra calle. */
export const MAX_PARKING_ERROR_M = 100

export interface ParkingWatch {
  /** Ya se ha llegado al destino; dar vueltas buscando sitio no lo cambia. */
  arrived: boolean
  /** El coche se ha movido desde la última vez que se guardó. */
  driven: boolean
  stillSinceMs: number | null
  savedAtMs: number | null
}

export const startParkingWatch = (): ParkingWatch => ({ arrived: false, driven: false, stillSinceMs: null, savedAtMs: null })

export function watchParking(watch: ParkingWatch, { nowMs, speedKph, arrived, away = false, leaving = false }: {
  nowMs: number
  speedKph: number
  arrived: boolean
  /** A más de AWAY_M del destino. */
  away?: boolean
  /** Se ha pausado, bloqueado o cerrado la app: no habrá más datos. */
  leaving?: boolean
}): { watch: ParkingWatch; parked: boolean } {
  const driven = watch.driven || speedKph >= DRIVING_KPH
  if (away) return { watch: { ...startParkingWatch(), driven }, parked: false }
  const next: ParkingWatch = {
    arrived: watch.arrived || arrived,
    driven,
    stillSinceMs: speedKph < STILL_KPH ? watch.stillSinceMs ?? nowMs : null,
    savedAtMs: watch.savedAtMs,
  }
  const finished = next.savedAtMs !== null && nowMs - next.savedAtMs > MOVING_AGAIN_MS
  const still = next.stillSinceMs !== null && nowMs - next.stillSinceMs >= STILL_MS
  const parked = next.arrived && next.driven && !finished && (still || (leaving && speedKph < DRIVING_KPH))
  return { watch: parked ? { ...next, driven: false, savedAtMs: nowMs } : next, parked }
}

/** Lo que se guardó a mano hace un momento junto al coche no se toca. */
export function canReplaceParking(saved: Parking | null, next: Parking): boolean {
  if (!saved?.location || saved.automatic || !Number.isFinite(saved.parkedAt) || next.parkedAt - saved.parkedAt > RECENT_MS) return true
  return !(distanceBetween([saved.location.longitude, saved.location.latitude], [next.location.longitude, next.location.latitude]) < SAME_PLACE_M)
}
