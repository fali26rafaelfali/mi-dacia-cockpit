export interface KnownPosition {
  latitude: number
  longitude: number
  accuracyM: number | null
  timestamp: number
}

const FRESH_MS = 30_000

const formatAge = (ageMs: number) =>
  ageMs < 90_000 ? `${Math.round(ageMs / 1000)} segundos` : `${Math.round(ageMs / 60_000)} minutos`

export function newestPosition(...positions: (KnownPosition | null)[]): KnownPosition | null {
  return positions.reduce((best, position) => (position && (!best || position.timestamp > best.timestamp) ? position : best), null)
}

// Solo se da una ubicación medida por GPS; nunca la de la ruta ni la de la demo.
export function describeEmergencyLocation(position: KnownPosition | null, searching: boolean, nowMs: number): string {
  if (!position) {
    return searching
      ? 'Buscando tu ubicación por GPS… No esperes a tenerla para llamar al 112.'
      : 'No hay ubicación GPS disponible. Llama al 112 e indica la carretera, el sentido y el punto kilométrico.'
  }
  const accuracy = position.accuracyM === null ? '' : ` (±${Math.round(position.accuracyM)} m)`
  const place = `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}${accuracy}`
  const ageMs = nowMs - position.timestamp
  return ageMs <= FRESH_MS
    ? `Ubicación actual: ${place}. En una emergencia real llama al 112.`
    : `Última ubicación conocida, de hace ${formatAge(ageMs)}: ${place}. Puede que ya no estés ahí. En una emergencia real llama al 112.`
}
