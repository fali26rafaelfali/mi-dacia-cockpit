const GRACE_MS = 4_000
const RETRY_MS = 15_000
const MIN_MOVE_M = 50

interface RerouteState {
  nowMs: number
  offRouteSinceMs: number
  lastAttemptMs: number
  busy: boolean
  /** Metros desde el último recálculo logrado, o null si no hubo ninguno. */
  movedSinceRerouteM: number | null
}

/** Milisegundos que faltan para poder recalcular; 0 significa que ya toca. */
export function rerouteWaitMs({ nowMs, offRouteSinceMs, lastAttemptMs, busy, movedSinceRerouteM }: RerouteState): number {
  if (busy) return 1_000
  const waitMs = Math.max(offRouteSinceMs + GRACE_MS - nowMs, lastAttemptMs + RETRY_MS - nowMs)
  if (waitMs > 0) return waitMs
  // Parado lejos de una calle (un aparcamiento grande) la misma petición daría la misma ruta.
  if (movedSinceRerouteM !== null && movedSinceRerouteM < MIN_MOVE_M) return 2_000
  return 0
}
