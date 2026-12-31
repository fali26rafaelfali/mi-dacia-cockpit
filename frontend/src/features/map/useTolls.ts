import { useEffect, useState } from 'react'
import { findTolls, type TollStretch } from './tolls'
import type { DriveRoute } from './types'

/** Al recalcular dos veces seguidas solo se pregunta por la última. */
const WAIT_MS = 1_500

export type Tolls = { state: 'off' | 'checking' | 'unknown' } | { state: 'known'; stretches: TollStretch[] }

/** Los peajes de la ruta. «unknown»: no se ha podido saber, que no es lo mismo que no haberlos. */
export function useTolls(route: DriveRoute, enabled: boolean): Tolls {
  const [answer, setAnswer] = useState<{ route: DriveRoute; stretches: TollStretch[] | null } | null>(null)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const done = (stretches: TollStretch[] | null) => { if (!controller.signal.aborted) setAnswer({ route, stretches }) }
    const timer = window.setTimeout(() => { findTolls(route, controller.signal).then(done, () => done(null)) }, WAIT_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [route, enabled])
  if (!enabled) return { state: 'off' }
  if (answer?.route !== route) return { state: 'checking' }
  return answer.stretches ? { state: 'known', stretches: answer.stretches } : { state: 'unknown' }
}
