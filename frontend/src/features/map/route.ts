import {
  FALLBACK_ROUTE,
  OSRM_BASE_URL,
  VALHALLA_BASE_URL,
} from '../demo/constants'
import type {
  Coordinate,
  DriveRoute,
  RoadClass,
  RoadStep,
  RouteLegTime,
  RouteManeuver,
  RoutePoint,
} from './types'

const EARTH_RADIUS_M = 6_371_000
const MAX_SAMPLE_GAP_M = 18
/** Más lejos que esto del destino, la ruta no llega: suele haber mar por medio. */
const MAX_LAST_GAP_M = 2_000

/** No se puede llegar por carretera. Para Ceuta el servidor daba por buena una ruta que acababa en la costa de Tarifa. */
export class NoRoadError extends Error {
  /** A cuánto del destino se quedaría, si se sabe. */
  readonly gapM: number | null
  constructor(gapM: number | null) {
    super('No hay carretera hasta el destino')
    this.gapM = gapM
  }
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180
const toDegrees = (radians: number) => (radians * 180) / Math.PI
const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value))

export function distanceBetween(a: Coordinate, b: Coordinate): number {
  const lat1 = toRadians(a[1])
  const lat2 = toRadians(b[1])
  const deltaLat = lat2 - lat1
  const deltaLng = toRadians(b[0] - a[0])
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h))
}

export function bearingBetween(a: Coordinate, b: Coordinate): number {
  const lat1 = toRadians(a[1])
  const lat2 = toRadians(b[1])
  const deltaLng = toRadians(b[0] - a[0])
  const y = Math.sin(deltaLng) * Math.cos(lat2)
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng)
  return (toDegrees(Math.atan2(y, x)) + 360) % 360
}

function shortestAngle(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}

function interpolateCoordinate(
  a: Coordinate,
  b: Coordinate,
  amount: number,
): Coordinate {
  return [
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
  ]
}

export function densifyRoute(
  coordinates: readonly Coordinate[],
  maximumGapM = MAX_SAMPLE_GAP_M,
): Coordinate[] {
  if (coordinates.length < 2) return [...coordinates]
  const result: Coordinate[] = [coordinates[0]]
  for (let index = 1; index < coordinates.length; index += 1) {
    const previous = coordinates[index - 1]
    const current = coordinates[index]
    const subdivisions = Math.max(
      1,
      Math.ceil(distanceBetween(previous, current) / maximumGapM),
    )
    for (let step = 1; step <= subdivisions; step += 1) {
      result.push(interpolateCoordinate(previous, current, step / subdivisions))
    }
  }
  return result
}

function roadClassAt(progress: number, curvature: number): RoadClass {
  if (progress < 0.16 || progress > 0.86) return 'urban'
  if (progress > 0.34 && progress < 0.72 && curvature < 0.3) return 'motorway'
  return 'road'
}

// Velocidad supuesta para mover el coche en la demo. No es el límite legal de la vía:
// no debe mostrarse nunca como señal de tráfico.
function speedLimitAt(
  roadClass: RoadClass,
  distanceM: number,
): number {
  const variation = Math.floor(distanceM / 260) % 3
  if (roadClass === 'urban') return 30 + variation * 10
  if (roadClass === 'road') return 70 + variation * 10
  return 100
}

function applyAccelerationEnvelope(points: RoutePoint[]): void {
  const acceleration = 1.8
  const braking = 3.2
  points[0].targetSpeedKph = 0
  points[points.length - 1].targetSpeedKph = 0

  for (let index = 1; index < points.length; index += 1) {
    const gap = points[index].distanceM - points[index - 1].distanceM
    const previousMps = points[index - 1].targetSpeedKph / 3.6
    const attainable = Math.sqrt(previousMps ** 2 + 2 * acceleration * gap)
    points[index].targetSpeedKph = Math.min(
      points[index].targetSpeedKph,
      attainable * 3.6,
    )
  }
  for (let index = points.length - 2; index >= 0; index -= 1) {
    const gap = points[index + 1].distanceM - points[index].distanceM
    const nextMps = points[index + 1].targetSpeedKph / 3.6
    const attainable = Math.sqrt(nextMps ** 2 + 2 * braking * gap)
    points[index].targetSpeedKph = Math.min(
      points[index].targetSpeedKph,
      attainable * 3.6,
    )
  }
}

export function buildDriveRoute(
  rawCoordinates: readonly Coordinate[],
  source: DriveRoute['source'],
  roadSteps: RoadStep[] = [],
): DriveRoute {
  const coordinates = densifyRoute(rawCoordinates)
  if (coordinates.length < 2) {
    throw new Error('La ruta necesita al menos dos coordenadas')
  }

  const cumulative: number[] = [0]
  const bearings: number[] = []
  for (let index = 0; index < coordinates.length - 1; index += 1) {
    cumulative.push(
      cumulative[index] +
        distanceBetween(coordinates[index], coordinates[index + 1]),
    )
    bearings.push(bearingBetween(coordinates[index], coordinates[index + 1]))
  }
  bearings.push(bearings[bearings.length - 1])
  const totalDistance = cumulative[cumulative.length - 1]
  const stepsDistance = roadSteps.reduce((sum, step) => sum + Math.max(0, step.distanceM), 0)
  const roadNameAt = (distanceM: number) => {
    if (!roadSteps.length || stepsDistance <= 0) return ''
    const routeDistance = distanceM * stepsDistance / Math.max(1, totalDistance)
    let cursor = 0
    let lastNamedRoad = ''
    for (const step of roadSteps) {
      if (step.name.trim()) lastNamedRoad = step.name.trim()
      cursor += Math.max(0, step.distanceM)
      if (routeDistance <= cursor) return lastNamedRoad
    }
    return lastNamedRoad
  }

  const points: RoutePoint[] = coordinates.map((coordinate, index) => {
    const previousBearing = bearings[Math.max(0, index - 1)]
    const nextBearing = bearings[Math.min(bearings.length - 1, index + 1)]
    const localDistance = Math.max(
      1,
      cumulative[Math.min(cumulative.length - 1, index + 1)] -
        cumulative[Math.max(0, index - 1)],
    )
    const curvature = clamp(
      (Math.abs(shortestAngle(previousBearing, nextBearing)) / localDistance) *
        12,
      0,
      1,
    )
    const progress = cumulative[index] / Math.max(1, totalDistance)
    const roadClass = roadClassAt(progress, curvature)
    const speedLimitKph = speedLimitAt(roadClass, cumulative[index])
    const curveFactor = clamp(1 - curvature * 0.68, 0.34, 1)
    return {
      coordinate,
      distanceM: cumulative[index],
      bearingDeg: bearings[index],
      curvature,
      roadClass,
      roadName: roadNameAt(cumulative[index]),
      speedLimitKph,
      targetSpeedKph: Math.max(18, speedLimitKph * 0.94 * curveFactor),
    }
  })

  applyAccelerationEnvelope(points)
  const pointNear = (distanceM: number) => points.reduce((closest, point) => Math.abs(point.distanceM - distanceM) < Math.abs(closest.distanceM - distanceM) ? point : closest, points[0]).coordinate
  const legTimes: RouteLegTime[] = []
  if (stepsDistance > 0 && roadSteps.every((step) => step.durationS !== undefined)) {
    const scale = totalDistance / stepsDistance
    let startM = 0
    for (const step of roadSteps) {
      const endM = startM + Math.max(0, step.distanceM) * scale
      legTimes.push({ startM, endM, durationS: step.durationS ?? 0 })
      startM = endM
    }
  }
  let stepCursor = 0
  const lastArrival = roadSteps.findLastIndex(({ type }) => type === 'arrive')
  const parsedManeuvers: RouteManeuver[] = roadSteps.flatMap((step, index) => {
    const distanceM = stepCursor * totalDistance / Math.max(1, stepsDistance)
    stepCursor += Math.max(0, step.distanceM)
    if (step.type === 'depart') return []
    // Cada parada llega como una llegada más; solo la última es la del destino.
    if (step.type === 'arrive' && index !== lastArrival) {
      return [{ distanceM, coordinate: step.location ?? pointNear(distanceM), type: 'waypoint', modifier: 'straight', roadName: '' }]
    }
    return [{
      distanceM: step.type === 'arrive' ? totalDistance : distanceM,
      coordinate: step.location ?? pointNear(distanceM),
      type: step.type,
      modifier: step.modifier,
      exit: step.exit,
      roadName: step.name.trim(),
      bearingAfter: step.bearingAfter,
      lanes: step.lanes,
    }]
  })
  const inferredManeuvers: RouteManeuver[] = []
  if (!parsedManeuvers.length) {
    for (let index = 2; index < points.length - 2; index += 1) {
      const point = points[index]
      const previous = inferredManeuvers[inferredManeuvers.length - 1]
      if (point.curvature < .055 || (previous && point.distanceM - previous.distanceM < 280)) continue
      const turn = shortestAngle(points[index - 2].bearingDeg, points[index + 2].bearingDeg)
      inferredManeuvers.push({ distanceM: point.distanceM, coordinate: point.coordinate, type: 'turn', modifier: turn < 0 ? 'left' : 'right', roadName: point.roadName, bearingAfter: point.bearingDeg })
    }
    inferredManeuvers.push({ distanceM: totalDistance, coordinate: points[points.length - 1].coordinate, type: 'arrive', modifier: 'straight', roadName: '' })
  }
  const stops = parsedManeuvers.filter(({ type }) => type === 'waypoint').map(({ distanceM }) => distanceM)
  return { points, maneuvers: parsedManeuvers.length ? parsedManeuvers : inferredManeuvers, distanceM: totalDistance, legTimes, source, ...(stops.length > 0 && { stops }) }
}

function isCoordinate(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  )
}

function extractCoordinates(payload: unknown): Coordinate[] | null {
  if (typeof payload !== 'object' || payload === null) return null
  const routes = Reflect.get(payload, 'routes')
  if (!Array.isArray(routes) || routes.length === 0) return null
  const geometry = Reflect.get(routes[0], 'geometry')
  if (typeof geometry !== 'object' || geometry === null) return null
  const coordinates = Reflect.get(geometry, 'coordinates')
  if (!Array.isArray(coordinates) || !coordinates.every(isCoordinate)) return null
  return coordinates.map(([longitude, latitude]) => [longitude, latitude])
}

/** Lo que hay entre lo pedido y la carretera: en la salida (0) o en el destino (-1). */
function extractGap(payload: unknown, end: 0 | -1): number {
  const waypoints: unknown = typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'waypoints') : null
  const waypoint: unknown = Array.isArray(waypoints) ? waypoints.at(end) : null
  const gapM: unknown = typeof waypoint === 'object' && waypoint !== null ? Reflect.get(waypoint, 'distance') : 0
  return typeof gapM === 'number' ? gapM : 0
}

function extractRoadSteps(payload: unknown): RoadStep[] {
  if (typeof payload !== 'object' || payload === null) return []
  const routes = Reflect.get(payload, 'routes')
  if (!Array.isArray(routes) || !routes.length) return []
  const legs = Reflect.get(routes[0], 'legs')
  if (!Array.isArray(legs)) return []
  return legs.flatMap((leg) => {
    if (typeof leg !== 'object' || leg === null) return []
    const steps = Reflect.get(leg, 'steps')
    if (!Array.isArray(steps)) return []
    return steps.flatMap((step) => {
      if (typeof step !== 'object' || step === null) return []
      const distanceM = Reflect.get(step, 'distance')
      const durationS = Reflect.get(step, 'duration')
      const name = Reflect.get(step, 'name')
      const maneuver = Reflect.get(step, 'maneuver')
      if (typeof distanceM !== 'number' || !Number.isFinite(distanceM)) return []
      const type = typeof maneuver === 'object' && maneuver !== null && typeof Reflect.get(maneuver, 'type') === 'string' ? String(Reflect.get(maneuver, 'type')) : 'continue'
      const modifier = typeof maneuver === 'object' && maneuver !== null && typeof Reflect.get(maneuver, 'modifier') === 'string' ? String(Reflect.get(maneuver, 'modifier')) : 'straight'
      const rawExit = typeof maneuver === 'object' && maneuver !== null ? Reflect.get(maneuver, 'exit') : undefined
      const rawLocation = typeof maneuver === 'object' && maneuver !== null ? Reflect.get(maneuver, 'location') : undefined
      const rawBearing = typeof maneuver === 'object' && maneuver !== null ? Reflect.get(maneuver, 'bearing_after') : undefined
      const intersections = Reflect.get(step, 'intersections')
      const laneIntersection = Array.isArray(intersections) ? intersections.find((intersection) => typeof intersection === 'object' && intersection !== null && Array.isArray(Reflect.get(intersection, 'lanes'))) : undefined
      const rawLanes = laneIntersection && typeof laneIntersection === 'object' ? Reflect.get(laneIntersection, 'lanes') : undefined
      const lanes = Array.isArray(rawLanes) ? rawLanes.flatMap((lane) => {
        if (typeof lane !== 'object' || lane === null) return []
        const indications = Reflect.get(lane, 'indications')
        return [{ indications: Array.isArray(indications) ? indications.filter((value): value is string => typeof value === 'string') : [], valid: Reflect.get(lane, 'valid') === true }]
      }) : undefined
      return [{ distanceM, durationS: typeof durationS === 'number' && Number.isFinite(durationS) ? durationS : undefined, name: typeof name === 'string' ? name : '', type, modifier,
        exit: typeof rawExit === 'number' ? rawExit : undefined,
        location: isCoordinate(rawLocation) ? rawLocation : undefined,
        bearingAfter: typeof rawBearing === 'number' ? rawBearing : undefined, lanes }]
    })
  })
}

/** El rumbo del GPS llega tarde y las calles se curvan. */
const HEADING_RANGE_DEG = 60
/** Si en esa dirección la calle más cercana está más lejos, el rumbo era el de antes de girar. */
const MAX_START_GAP_M = 40

/** Un servidor colgado no puede dejar esperando más que esto. */
const ANSWER_MS = 8_000
/** Si el de siempre se cae, este rato se empieza por el de reserva: esperar en cada recálculo son cientos de metros sin guía. */
const MAIN_REST_MS = 5 * 60_000

/** `places`: la salida, las paradas y el destino. */
type RouteService = (places: readonly Coordinate[], headingDeg: number | null) => string

const mainService: RouteService = (places, headingDeg) =>
  `${OSRM_BASE_URL}/route/v1/driving/${places.map(([longitude, latitude]) => `${longitude},${latitude}`).join(';')}?overview=full&geometries=geojson&steps=true${headingDeg === null ? '' : `&bearings=${headingDeg},${HEADING_RANGE_DEG}${';'.repeat(places.length - 1)}`}`

const valhalla = (places: readonly Coordinate[], headingDeg: number | null, costing: object) => {
  const heading = headingDeg === null ? {} : { heading: headingDeg, heading_tolerance: HEADING_RANGE_DEG }
  const request = {
    locations: places.map(([lon, lat], index) => ({ lon, lat, ...(index === 0 && heading) })),
    costing: 'auto', format: 'osrm', shape_format: 'geojson', units: 'kilometers', ...costing,
  }
  return `${VALHALLA_BASE_URL}/route?json=${encodeURIComponent(JSON.stringify(request))}`
}

/** Otro programa en otra máquina, que sabe contestar con el mismo formato. */
const reserveService: RouteService = (places, headingDeg) => valhalla(places, headingDeg, {})

/** El de siempre no sabe qué carreteras son de pago; este sí. Si no hay otra forma de llegar, las usa. */
const freeRoadsService: RouteService = (places, headingDeg) => valhalla(places, headingDeg, { costing_options: { auto: { use_tolls: 0 } } })

async function askService(service: RouteService, places: readonly Coordinate[], headingDeg: number | null, signal?: AbortSignal): Promise<DriveRoute> {
  const requestController = new AbortController()
  const timeout = window.setTimeout(() => requestController.abort(), ANSWER_MS)
  const forwardAbort = () => requestController.abort()
  signal?.addEventListener('abort', forwardAbort, { once: true })
  const ask = (heading: number | null) => fetch(service(places, heading), { signal: requestController.signal })
  const askWithHeading = async (heading: number): Promise<unknown> => {
    const response = await ask((Math.round(heading) + 360) % 360)
    if (!response.ok) return null
    const payload: unknown = await response.json()
    return extractGap(payload, 0) > MAX_START_GAP_M ? null : payload
  }
  const askAnyWay = async (): Promise<unknown> => {
    const response = await ask(null)
    if (response.status === 400 && (await response.clone().json().catch(() => null) as { code?: string } | null)?.code === 'NoRoute') throw new NoRoadError(null)
    if (!response.ok) throw new Error(`El servidor de rutas respondió ${response.status}`)
    return response.json()
  }
  try {
    const payload = (headingDeg === null ? null : await askWithHeading(headingDeg)) ?? await askAnyWay()
    const gapM = extractGap(payload, -1)
    if (gapM > MAX_LAST_GAP_M) throw new NoRoadError(gapM)
    const routeCoordinates = extractCoordinates(payload)
    if (!routeCoordinates || routeCoordinates.length < 2) {
      throw new Error('El servidor de rutas devolvió una geometría vacía')
    }
    const steps = extractRoadSteps(payload)
    return { ...buildDriveRoute(routeCoordinates, 'osrm', steps), raw: { coordinates: routeCoordinates, steps } }
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort', forwardAbort)
  }
}

let mainRestsUntilMs = 0

export interface RouteOptions {
  /** Sitios por los que pasar antes de llegar, en orden. */
  via?: readonly { coordinate: Coordinate; label: string }[]
  avoidTolls?: boolean
}

/** Pone a cada parada de la ruta el nombre con el que se pidió. */
export function nameStops(route: DriveRoute, names: readonly string[]): DriveRoute {
  if (!names.length) return route
  let next = 0
  return { ...route, maneuvers: route.maneuvers.map((maneuver) => maneuver.type === 'waypoint' ? { ...maneuver, stopName: names[next++] } : maneuver) }
}

/** `headingDeg`: hacia dónde va el coche, para que la ruta no empiece mandándolo en dirección contraria. */
export async function fetchDemoRoute(
  start: Coordinate,
  end: Coordinate,
  signal?: AbortSignal,
  headingDeg: number | null = null,
  { via = [], avoidTolls = false }: RouteOptions = {},
): Promise<DriveRoute> {
  const places = [start, ...via.map(({ coordinate }) => coordinate), end]
  const usual = Date.now() < mainRestsUntilMs ? [reserveService, mainService] : [mainService, reserveService]
  // Sin quien sepa evitar los peajes, mejor una ruta con ellos que ninguna.
  const services = avoidTolls ? [freeRoadsService, mainService] : usual
  let failure: unknown
  for (const service of services) {
    try {
      const route = await askService(service, places, headingDeg, signal)
      if (service === mainService) mainRestsUntilMs = 0
      else if (failure) mainRestsUntilMs = Date.now() + MAIN_REST_MS
      return nameStops(route, via.map(({ label }) => label))
    } catch (error: unknown) {
      if (signal?.aborted) throw error
      failure ??= error
      // Ha contestado: no hay carretera. Preguntar al otro no la va a poner.
      if (error instanceof NoRoadError) { failure = error; break }
    }
  }
  const isOriginalDemo = !via.length && distanceBetween(start, FALLBACK_ROUTE[0]) < 20 && distanceBetween(end, FALLBACK_ROUTE[FALLBACK_ROUTE.length - 1]) < 20
  if (isOriginalDemo) return buildDriveRoute(FALLBACK_ROUTE, 'fallback')
  throw failure
}

export function createFallbackRoute(): DriveRoute {
  return buildDriveRoute(FALLBACK_ROUTE, 'fallback')
}
