/** Unas 60 imágenes por segundo, también en pantallas de 120. */
const SMOOTH_MS = 14
/** 30 por segundo: menos fluido, pero regular. */
const STEADY_MS = 30
const SAMPLE = 45
/** Si de media tarda más que esto, la tablet no llega a 60. */
const TOO_SLOW_MS = 23
const RETRY_AFTER_MS = 60_000

/**
 * Decide si toca dibujar. Va a 60 imágenes por segundo mientras la tablet pueda; si se queda corta
 * baja a 30 constantes, que se ve mejor que ir a tirones, y al minuto lo vuelve a intentar.
 */
export function createPacer(): (now: number) => boolean {
  let interval = SMOOTH_MS
  let last = Number.NEGATIVE_INFINITY
  let since = 0
  let frames = 0
  let slowSamples = 0
  let retryAt = 0
  return (now) => {
    if (now - last < interval) return false
    // Venía de estar parado u oculto: esa espera no cuenta como lentitud.
    if (now - last > 500) frames = 0
    last = now
    if (frames === 0) since = now
    frames += 1
    if (frames <= SAMPLE) return true
    const average = (now - since) / SAMPLE
    frames = 0
    if (interval === STEADY_MS) {
      if (now >= retryAt) interval = SMOOTH_MS
      return true
    }
    slowSamples = average > TOO_SLOW_MS ? slowSamples + 1 : 0
    // Dos seguidas: un tirón suelto al cargar el mapa no cuenta.
    if (slowSamples >= 2) {
      interval = STEADY_MS
      retryAt = now + RETRY_AFTER_MS
      slowSamples = 0
    }
    return true
  }
}
