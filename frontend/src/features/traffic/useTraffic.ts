import { useEffect, useMemo, useRef, useState } from 'react'
import { distanceBetween } from '../map/route'
import type { Coordinate, DriveRoute } from '../map/types'
import { trafficPhrase } from '../voice/phrases'
import { boxAhead, boxCovers, delayAhead, fetchIncidents, incidentsOnRoute, shownIncident, TrafficError, trafficWarnM, type Box, type Incident, type RouteIncident, type TrafficFailure, type TrafficKind } from './traffic'
import { spendQuery } from './trafficKey'

const CHECK_EVERY_MS = 5_000
const ASK_EVERY_MS = 3 * 60_000
/** Si la ruta nueva se sale de lo que se preguntó no se espera tanto, pero tampoco se pregunta en cada recálculo. */
const ASK_SOONEST_MS = 30_000
/** Con la clave mala o el cupo gastado no se arregla nada insistiendo. */
const REFUSED_WAIT_MS = 30 * 60_000
/** Más viejo que esto, mejor no decir nada. */
const STALE_MS = 10 * 60_000
/** De la ruta nueva basta con tener cubierto lo primero. */
const MUST_COVER_M = 15_000
/** El mismo atasco empieza cada vez en un sitio distinto. */
const SAME_PLACE_M = 1_500
const AGAIN_MS = 20 * 60_000

export type TrafficStatus = 'waiting' | 'ok' | 'spent' | TrafficFailure

interface TrafficInput {
  /** Vacía si no hay clave o está quitado. */
  apiKey: string
  route: DriveRoute
  distanceM: number
  onRoute: boolean
  /** Solo se pregunta conduciendo de verdad: la demo gastaría consultas para nada. */
  driving: boolean
  speedKph: number
  speak: (text: string, interrupt?: boolean) => boolean
}

interface Answer { incidents: Incident[]; box: Box; at: number }

const NOTHING: RouteIncident[] = []

/** El tráfico de lo que queda de ruta, y la voz que lo dice. */
export function useTraffic({ apiKey, route, distanceM, onRoute, driving, speedKph, speak }: TrafficInput): {
  /** Todo lo que hay en la ruta. */
  incidents: RouteIncident[]
  /** Lo que toca enseñar ahora. */
  shown: RouteIncident | null
  delayS: number
  status: TrafficStatus
} {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [status, setStatus] = useState<TrafficStatus>('waiting')
  const inputRef = useRef({ route, distanceM, ask: driving && onRoute })
  useEffect(() => { inputRef.current = { route, distanceM, ask: driving && onRoute } })

  useEffect(() => {
    if (!apiKey) return
    const controller = new AbortController()
    let busy = false
    let waitUntil = 0
    let last: { at: number; box: Box } | null = null
    const check = async () => {
      const now = Date.now()
      setAnswer((current) => current && now - current.at > STALE_MS ? null : current)
      const { route: wanted, distanceM: atM, ask } = inputRef.current
      if (!ask || busy || now < waitUntil || navigator.onLine === false) return
      const covered = last && boxCovers(last.box, boxAhead(wanted, atM, MUST_COVER_M))
      if (last && now - last.at < (covered ? ASK_EVERY_MS : ASK_SOONEST_MS)) return
      if (!spendQuery(now)) { setStatus('spent'); return }
      const box = boxAhead(wanted, atM)
      last = { at: now, box }
      busy = true
      try {
        const incidents = await fetchIncidents(apiKey, box, controller.signal)
        if (controller.signal.aborted) return
        setAnswer({ incidents, box, at: now })
        setStatus('ok')
      } catch (error) {
        if (controller.signal.aborted) return
        const reason = error instanceof TrafficError ? error.reason : 'down'
        setStatus(reason)
        if (reason !== 'down') waitUntil = Date.now() + REFUSED_WAIT_MS
      } finally {
        busy = false
      }
    }
    void check()
    const timer = window.setInterval(() => { void check() }, CHECK_EVERY_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      setAnswer(null)
      setStatus('waiting')
    }
  }, [apiKey])

  const known = answer?.incidents
  const incidents = useMemo(() => known ? incidentsOnRoute(route, known) : NOTHING, [known, route])
  const withinM = trafficWarnM(speedKph)
  const shown = onRoute ? shownIncident(incidents, distanceM, withinM) : null

  // Cada cosa se dice una vez, y se intenta hasta que se oye: si la voz está con un giro, espera.
  const spokenRef = useRef<{ kind: TrafficKind; at: Coordinate; when: number }[]>([])
  const checkedRouteRef = useRef(route)
  useEffect(() => {
    // Con la ruta recién cambiada los metros todavía son los de la anterior.
    if (checkedRouteRef.current !== route) { checkedRouteRef.current = route; return }
    if (!driving || !onRoute) return
    const now = Date.now()
    const next = incidents.find(({ kind, at, fromM }) => fromM > distanceM && fromM - distanceM <= withinM &&
      !spokenRef.current.some((said) => said.kind === kind && now - said.when < AGAIN_MS && distanceBetween(said.at, at) < SAME_PLACE_M))
    if (next && speak(trafficPhrase(next.kind, next.fromM - distanceM), false)) {
      spokenRef.current = [...spokenRef.current.filter(({ when }) => now - when < AGAIN_MS), { kind: next.kind, at: next.at, when: now }]
    }
  }, [distanceM, driving, incidents, onRoute, route, speak, withinM])

  return { incidents, shown, delayS: onRoute ? delayAhead(incidents, distanceM) : 0, status }
}
