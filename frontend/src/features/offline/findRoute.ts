import type { Destination } from '../../core/types'
import { fetchDemoRoute } from '../map/route'
import type { Coordinate, DriveRoute } from '../map/types'
import { routeFromPack, type SavedRoute } from './routePack'

/** Con poca cobertura el servidor puede tardar mucho en no contestar: si la ruta está guardada no se le espera más. */
const PATIENCE_MS = 5_000

/** Pide la ruta y, si no llega y está guardada en la tablet, usa la guardada. */
export async function findRoute({ from, to, stops, headingDeg = null, avoidTolls, saved, signal }: {
  from: Coordinate
  to: Destination
  stops: readonly Destination[]
  headingDeg?: number | null
  avoidTolls: boolean
  saved: SavedRoute | null
  signal: AbortSignal
}): Promise<DriveRoute> {
  const ask = () => fetchDemoRoute(from, to.coordinate, signal, headingDeg, { via: stops, avoidTolls })
  const packed = routeFromPack(saved, from, to, stops)
  if (!packed) return ask()
  if (navigator.onLine === false) return packed
  let timer = 0
  try {
    return await Promise.race([
      ask().catch((reason: unknown) => {
        if (signal.aborted) throw reason
        return packed
      }),
      new Promise<DriveRoute>((resolve, reject) => {
        timer = window.setTimeout(() => { if (signal.aborted) reject(signal.reason); else resolve(packed) }, PATIENCE_MS)
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
}
