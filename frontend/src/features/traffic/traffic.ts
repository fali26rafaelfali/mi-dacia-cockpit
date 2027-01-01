import { indexRoute, passesNear } from '../alerts/cameras'
import { bearingBetween, distanceBetween } from '../map/route'
import type { Coordinate, DriveRoute } from '../map/types'
import { angleBetween, routeHeading } from '../map/vehicleMotion'

/** Atascos, accidentes y cortes que da TomTom en directo, y cuáles caen en la ruta. */

export type TrafficKind = 'accident' | 'jam' | 'closed' | 'lane' | 'works' | 'breakdown' | 'danger'

/** Las categorías de TomTom que se piden. El viento, la lluvia y la niebla no: el tiempo ya lo da la app. */
const KINDS: Record<number, TrafficKind> = { 1: 'accident', 3: 'danger', 5: 'danger', 6: 'jam', 7: 'lane', 8: 'closed', 9: 'works', 11: 'danger', 14: 'breakdown' }

export interface Incident {
  kind: TrafficKind
  /** En el sentido de la marcha. Un solo punto si no se sabe más. */
  line: Coordinate[]
  /** Lo que se pierde en todo el tramo. */
  delayS: number
  /** Va en rojo y no en naranja. */
  severe: boolean
  road: string
}

export interface RouteIncident extends Omit<Incident, 'line'> {
  fromM: number
  toM: number
  /** Dónde empieza: para no repetirlo aunque cambien la ruta o los datos. */
  at: Coordinate
}

/** Oeste, sur, este y norte. */
export type Box = [west: number, south: number, east: number, north: number]

export type TrafficFailure = 'key' | 'limit' | 'down'

/** Nunca lleva la dirección pedida, que incluye la clave. */
export class TrafficError extends Error {
  readonly reason: TrafficFailure
  constructor(reason: TrafficFailure) {
    super(`Tráfico: ${reason}`)
    this.reason = reason
  }
}

/** Un recorrido así cabe siempre en los 10.000 km² que admite cada consulta. */
const AHEAD_M = 80_000
/** Al cuadro se le quitan decimales: a TomTom no le hace falta saber la calle exacta. */
const BOX_STEP_DEG = .02
const ANSWER_MS = 12_000
const FIELDS = '{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,delay,roadNumbers,probabilityOfOccurrence}}}'

/** Lo que queda de ruta, hasta esos metros. */
export function boxAhead({ points }: Pick<DriveRoute, 'points'>, distanceM: number, aheadM = AHEAD_M): Box {
  let [west, south, east, north] = [180, 90, -180, -90]
  for (const { coordinate: [longitude, latitude], distanceM: atM } of points) {
    if (atM < distanceM - 100 || atM > distanceM + aheadM) continue
    west = Math.min(west, longitude)
    east = Math.max(east, longitude)
    south = Math.min(south, latitude)
    north = Math.max(north, latitude)
  }
  const out = (value: number, side: -1 | 1) => Number(((side < 0 ? Math.floor(value / BOX_STEP_DEG) : Math.ceil(value / BOX_STEP_DEG)) * BOX_STEP_DEG).toFixed(2))
  return [out(west, -1), out(south, -1), out(east, 1), out(north, 1)]
}

export const boxCovers = (box: Box, inner: Box) => box[0] <= inner[0] && box[1] <= inner[1] && box[2] >= inner[2] && box[3] >= inner[3]

const isCoordinate = (value: unknown): value is Coordinate => Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])

/** Lo que no se entienda se salta: un dato raro no puede dejar sin los demás. */
export function readIncidents(payload: unknown): Incident[] {
  const incidents = (payload as { incidents?: unknown } | null)?.incidents
  if (!Array.isArray(incidents)) return []
  return incidents.flatMap((incident: { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> } | null): Incident[] => {
    const { geometry, properties } = incident ?? {}
    const kind = KINDS[properties?.iconCategory as number]
    if (!kind || !geometry || properties!.probabilityOfOccurrence === 'improbable') return []
    const raw = geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates
    if (!Array.isArray(raw) || !raw.length || !raw.every(isCoordinate)) return []
    const line = raw.map(([longitude, latitude]): Coordinate => [longitude, latitude])
    const delayS = Number.isFinite(properties!.delay) ? Math.max(0, properties!.delay as number) : 0
    const magnitude = Number(properties!.magnitudeOfDelay) || 0
    // Unas obras que no retrasan, o una retención de segundos, no merecen un aviso.
    if ((kind === 'works' || kind === 'lane') && delayS < 60) return []
    if (kind === 'jam' && delayS < 60 && magnitude < 2) return []
    const roads = properties!.roadNumbers
    return [{ kind, line, delayS, severe: kind === 'accident' || kind === 'closed' || magnitude === 3, road: Array.isArray(roads) && typeof roads[0] === 'string' ? roads[0] : '' }]
  })
}

export async function fetchIncidents(key: string, box: Box, signal?: AbortSignal): Promise<Incident[]> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timeout = setTimeout(abort, ANSWER_MS)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const query = new URLSearchParams({ key, bbox: box.join(','), fields: FIELDS, categoryFilter: Object.keys(KINDS).join(','), timeValidityFilter: 'present' })
    const response = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?${query}`, { signal: controller.signal })
    if (!response.ok) throw new TrafficError(response.status === 401 || response.status === 403 ? 'key' : response.status === 429 ? 'limit' : 'down')
    return readIncidents(await response.json())
  } catch (error) {
    throw error instanceof TrafficError ? error : new TrafficError('down')
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}

/**
 * El mapa de TomTom y el de la ruta casi coinciden: medido con incidencias reales, de 1 a 2 m y 6 en el peor punto.
 * Con 28 m, el corte de una calle paralela a la autopista, a 17, salía como si fuera en la autopista.
 */
const NEAR_M = 12
const NEAR_POINT_M = 10
const SAME_WAY_DEG = 45
/** Más pequeño que el de los radares: aquí se mira mucho más a menudo. */
const CELL_DEG = .002
const MOST_SAMPLES = 60
/** Un tramo así por la ruta ya cuenta, aunque lo demás siga por otra carretera. */
const ENOUGH_M = 300

/** Dónde cae en la ruta, si va en el mismo sentido. Una calle que solo la cruza no cuenta. */
function locate(points: DriveRoute['points'], cells: Map<string, number[]>, line: readonly Coordinate[]): { fromM: number; toM: number; part: number } | null {
  if (line.length === 1) {
    const [pass] = passesNear(points, cells, line[0], NEAR_POINT_M, CELL_DEG)
    return pass ? { fromM: pass.atM, toM: pass.atM, part: 1 } : null
  }
  const lengths = line.slice(1).map((end, index) => distanceBetween(line[index], end))
  const totalM = lengths.reduce((sum, length) => sum + length, 0)
  if (totalM < 1) return locate(points, cells, line.slice(0, 1))
  const stepM = Math.max(20, totalM / MOST_SAMPLES)
  let samples = 0
  let best = { fromM: 0, toM: 0, hits: 0 }
  let run = { ...best }
  let nextM = 0
  let startM = 0
  const look = (place: Coordinate, headingDeg: number) => {
    samples += 1
    const passes = passesNear(points, cells, place, NEAR_M, CELL_DEG).filter(({ atM }) => Math.abs(angleBetween(routeHeading(points, atM, 15, 15), headingDeg)) <= SAME_WAY_DEG)
    if (!passes.length) return
    // Se sigue por donde se iba; si la ruta vuelve a pasar por aquí más tarde, es otra vez.
    const follows = run.hits ? passes.find(({ atM }) => atM >= run.toM - NEAR_M && atM - run.toM < stepM * 4 + 200) : undefined
    if (follows) run = { ...run, toM: Math.max(run.toM, follows.atM), hits: run.hits + 1 }
    else run = { fromM: passes[0].atM, toM: passes[0].atM, hits: 1 }
    if (run.hits > best.hits) best = run
  }
  for (const [index, lengthM] of lengths.entries()) {
    if (lengthM <= 0) continue
    const [from, to] = [line[index], line[index + 1]]
    const headingDeg = bearingBetween(from, to)
    for (; nextM < startM + lengthM; nextM += stepM) {
      const amount = (nextM - startM) / lengthM
      look([from[0] + (to[0] - from[0]) * amount, from[1] + (to[1] - from[1]) * amount], headingDeg)
    }
    startM += lengthM
    // El final exacto: si no, un atasco largo acabaría antes de tiempo.
    if (index === lengths.length - 1) look(to, headingDeg)
  }
  const part = best.hits / samples
  return best.hits && (part >= .5 || best.toM - best.fromM >= ENOUGH_M) ? { fromM: best.fromM, toM: best.toM, part: Math.min(1, part) } : null
}

/** Lo que hay en la ruta, en orden. */
export function incidentsOnRoute({ points }: Pick<DriveRoute, 'points'>, incidents: readonly Incident[]): RouteIncident[] {
  if (!incidents.length) return []
  const cells = indexRoute(points, CELL_DEG)
  return incidents.flatMap(({ line, delayS, ...incident }): RouteIncident[] => {
    const found = locate(points, cells, line)
    // Si solo se pasa por un trozo, solo se pierde esa parte.
    return found ? [{ ...incident, fromM: found.fromM, toM: found.toM, delayS: delayS * found.part, at: line[0] }] : []
  }).sort((a, b) => a.fromM - b.fromM)
}

/** Lo que se va a perder de aquí al destino. Un accidente y el atasco que provoca cuentan una vez. */
export function delayAhead(incidents: readonly RouteIncident[], distanceM: number): number {
  let total = 0
  let group = { toM: Number.NEGATIVE_INFINITY, delayS: 0 }
  for (const { fromM, toM, delayS } of incidents) {
    if (toM <= distanceM) continue
    const leftS = fromM >= distanceM ? delayS : delayS * (toM - distanceM) / (toM - fromM)
    if (fromM < group.toM) group = { toM: Math.max(group.toM, toM), delayS: Math.max(group.delayS, leftS) }
    else {
      total += group.delayS
      group = { toM, delayS: leftS }
    }
  }
  return total + group.delayS
}

/** Con cuánto se avisa: un atasco hay que saberlo antes que un radar, para salirse o ir frenando. */
export const trafficWarnM = (speedKph: number) => speedKph >= 85 ? 3_000 : speedKph >= 55 ? 1_500 : 800

/** El que hay que enseñar: el primero que viene. Dentro de un atasco, su causa si está a tiro, y si no lo que queda. */
export function shownIncident(incidents: readonly RouteIncident[], distanceM: number, withinM: number): RouteIncident | null {
  const ahead = incidents.filter(({ fromM }) => fromM > distanceM && fromM - distanceM <= withinM)
  const inside = incidents.find(({ fromM, toM }) => fromM <= distanceM && toM > distanceM)
  return (inside ? ahead.find(({ kind }) => kind !== 'jam' && kind !== 'works') ?? inside : ahead[0]) ?? null
}
