import { cockpitStorage } from '../../core/storage'
import type { ActiveTrip, ArchivedTrip } from '../../core/types'
import { encodeTrack } from './track'

/** Devuelve null si no se llegó a circular. */
export function toArchivedTrip({ tripM, elapsedS, maxSpeedKph, track }: ActiveTrip): ArchivedTrip | null {
  const segments = track.filter((points) => points.length > 1)
  if (!segments.length) return null
  const startedAt = segments[0][0][2]
  const endedAt = segments[segments.length - 1].at(-1)![2]
  // El rato aparcado con el GPS encendido después de llegar no es tiempo de viaje.
  return { startedAt, endedAt, tripM, elapsedS: Math.min(elapsedS, (endedAt - startedAt) / 1000), maxSpeedKph, track: encodeTrack(segments) }
}

/**
 * Pasa un viaje al historial. Devuelve false solo si la tablet no ha podido guardarlo:
 * en ese caso no hay que borrar el viaje en curso.
 */
export function archiveTrip(active: ActiveTrip): boolean {
  const trip = toArchivedTrip(active)
  return !trip || cockpitStorage.saveTripHistory([trip, ...cockpitStorage.loadTripHistory()])
}
