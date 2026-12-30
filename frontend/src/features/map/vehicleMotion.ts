import { bearingBetween, distanceBetween } from './route'
import type { Coordinate, RoutePoint } from './types'
import { pointAtDistance } from './useDemoDrive'

const METRES_PER_DEGREE = 111_194.93
/** Lo que tiene que mejorar otro tramo de la ruta para que el coche salte a él. */
const MAX_JUMP_PENALTY_M = 25
/** Más lejos que esto no se desliza: se coloca directamente. */
const SNAP_M = 60
/** Un coche no da marcha atrás porque el GPS se retrase: hasta esta distancia espera a que lo alcance. */
const WAIT_M = 25
/** Diferencia con la ruta a partir de la cual se cree al GPS: va en otra dirección. */
const OTHER_DIRECTION_DEG = 75
/** Tiene que decirlo dos veces seguidas: un dato suelto al arrancar puede ser disparatado. */
const OTHER_DIRECTION_FIXES = 2
/** El GPS da el rumbo con un par de segundos de retraso. */
const HEADING_DELAY_S = 3
/** Por debajo, el rumbo del GPS es ruido y haría girar el coche estando parado. */
const MIN_HEADING_SPEED_KPH = 5

/** Giro más corto de un rumbo a otro, entre -180 y 180. */
export const angleBetween = (from: number, to: number) => ((to - from) % 360 + 540) % 360 - 180

export function smoothAngle(from: number, to: number, dt: number, seconds: number): number {
  return from + angleBetween(from, to) * (1 - Math.exp(-dt / seconds))
}

/** Va hacia el objetivo con inercia: arranca y frena suave en vez de salir de golpe. Más `stiffness`, más rápido. */
export function spring(offset: number, velocity: number, stiffness: number, dt: number): [offset: number, velocity: number] {
  const push = (velocity + stiffness * offset) * dt
  const decay = Math.exp(-stiffness * dt)
  return [(offset + push) * decay, (velocity - stiffness * push) * decay]
}

export function moveCoordinate([longitude, latitude]: Coordinate, bearingDeg: number, metres: number): Coordinate {
  const angle = bearingDeg * Math.PI / 180
  return [
    longitude + metres * Math.sin(angle) / (METRES_PER_DEGREE * Math.cos(latitude * Math.PI / 180)),
    latitude + metres * Math.cos(angle) / METRES_PER_DEGREE,
  ]
}

/**
 * Punto exacto de la ruta por el que va el coche, no el vértice más cercano (están hasta a 18 m).
 * Si la ruta pasa dos veces por el mismo sitio, prefiere el tramo por el que ya iba.
 */
export function projectOnRoute(points: RoutePoint[], [longitude, latitude]: Coordinate, expectedM: number): { distanceM: number; offsetM: number } {
  const metresPerLongitude = METRES_PER_DEGREE * Math.cos(latitude * Math.PI / 180)
  let distanceM = 0
  let offsetM = Number.POSITIVE_INFINITY
  let bestScore = Number.POSITIVE_INFINITY
  let ax = (points[0].coordinate[0] - longitude) * metresPerLongitude
  let ay = (points[0].coordinate[1] - latitude) * METRES_PER_DEGREE
  for (let index = 1; index < points.length; index += 1) {
    const bx = (points[index].coordinate[0] - longitude) * metresPerLongitude
    const by = (points[index].coordinate[1] - latitude) * METRES_PER_DEGREE
    const dx = bx - ax
    const dy = by - ay
    const length = dx * dx + dy * dy
    const amount = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0
    const offset = Math.hypot(ax + dx * amount, ay + dy * amount)
    const along = points[index - 1].distanceM + (points[index].distanceM - points[index - 1].distanceM) * amount
    const score = offset + Math.min(MAX_JUMP_PENALTY_M, Math.max(0, Math.abs(along - expectedM) - SNAP_M) * .1)
    offsetM = Math.min(offsetM, offset)
    if (score < bestScore) {
      bestScore = score
      distanceM = along
    }
    ax = bx
    ay = by
  }
  return { distanceM, offsetM }
}

/** Dirección de la ruta entre un poco antes y un poco después: así el coche traza la curva en vez de girar de golpe. */
export function routeHeading(points: RoutePoint[], distanceM: number, behindM: number, aheadM: number): number {
  const total = points[points.length - 1].distanceM
  const from = pointAtDistance(points, Math.max(0, Math.min(total, distanceM) - behindM))
  const to = pointAtDistance(points, Math.min(total, Math.max(0, distanceM) + aheadM))
  return distanceBetween(from.coordinate, to.coordinate) < .5 ? to.bearingDeg : bearingBetween(from.coordinate, to.coordinate)
}

/**
 * Si ese rumbo es el de la ruta aquí o el que tenía hace un momento. Al salir de una curva el GPS sigue dando
 * el de la calle anterior: tomarlo por otra dirección hacía que el coche diera un salto y se pusiera de lado.
 */
export function followsRoute(points: RoutePoint[], distanceM: number, headingDeg: number, speedMps: number): boolean {
  const from = distanceM + 8
  const to = distanceM - 8 - speedMps * HEADING_DELAY_S
  for (let metres = from; metres >= to; metres -= 4) {
    if (Math.abs(angleBetween(routeHeading(points, metres, 3, 4), headingDeg)) <= OTHER_DIRECTION_DEG) return true
  }
  return false
}

export interface CarHeading {
  bearingDeg: number | null
  /** Datos seguidos del GPS que dicen que va en otra dirección que la ruta. */
  againstRoute: number
}

/** Dentro de la ruta su dirección es más fiable que el GPS, salvo que se circule al revés o cruzándola. */
export function chooseHeading({ points, distanceM, gpsDeg, offRoute, speedKph, previous }: {
  points: RoutePoint[]
  distanceM: number
  gpsDeg: number | null
  offRoute: boolean
  speedKph: number
  previous: CarHeading
}): CarHeading & { bearingDeg: number } {
  const routeDeg = routeHeading(points, distanceM, 3, 4)
  const headingDeg = speedKph < MIN_HEADING_SPEED_KPH ? previous.bearingDeg : gpsDeg ?? previous.bearingDeg
  if (headingDeg === null) return { bearingDeg: routeDeg, againstRoute: 0 }
  if (offRoute) return { bearingDeg: headingDeg, againstRoute: OTHER_DIRECTION_FIXES }
  const againstRoute = followsRoute(points, distanceM, headingDeg, speedKph / 3.6) ? 0 : previous.againstRoute + 1
  return { bearingDeg: againstRoute < OTHER_DIRECTION_FIXES ? routeDeg : headingDeg, againstRoute }
}

/**
 * Metros que se corrigen en este instante. El GPS baila unos metros en cada dato: corregirlos de golpe
 * hacía que el coche pareciera acelerar y frenar. Cuanto más lejos está, más deprisa, pero sin escalones.
 */
function correction(errorM: number, speedMps: number, dt: number): number {
  const fastest = Math.max(1.5, speedMps * .25) + Math.max(0, errorM - 6) * .6
  return Math.min(errorM * (1 - Math.exp(-dt / 1.2)), fastest * dt)
}

export interface AlongRoute {
  distanceM: number
  speedMps: number
}

/**
 * El coche sobre la ruta, con su inercia. El GPS da un dato por segundo, con la velocidad a escalones y
 * bailando unos metros: aquí todo eso se convierte en acelerar o frenar un poco, nunca en un tirón.
 */
export function chaseDistance(car: AlongRoute | null, targetM: number, speedMps: number, dt: number): AlongRoute {
  if (!car || Math.abs(targetM - car.distanceM) > SNAP_M) return { distanceM: targetM, speedMps }
  const errorM = targetM - car.distanceM
  // Cuanto más lejos está del dato, con más ganas lo alcanza.
  const pull = .4 + Math.max(0, Math.abs(errorM) - 12) * .05
  // Frena antes de lo que acelera, para no pasarse de la línea en un semáforo.
  const grip = Math.max(speedMps < car.speedMps ? 2.6 : 1.6, 2 * Math.sqrt(pull))
  const speed = car.speedMps + (pull * errorM + grip * (speedMps - car.speedMps)) * dt
  const next = Math.max(Math.min(0, (errorM + WAIT_M) * .5), speed)
  return { distanceM: car.distanceM + next * dt, speedMps: next }
}

export function chaseCoordinate(shown: Coordinate | null, target: Coordinate, headingDeg: number, speedMps: number, dt: number): Coordinate {
  if (!shown || distanceBetween(shown, target) > SNAP_M) return target
  const predicted = moveCoordinate(shown, headingDeg, speedMps * dt)
  const errorM = distanceBetween(predicted, target)
  const amount = errorM > .01 ? correction(errorM, speedMps, dt) / errorM : 1
  return [predicted[0] + (target[0] - predicted[0]) * amount, predicted[1] + (target[1] - predicted[1]) * amount]
}

/** Trozo de la ruta entre dos distancias, con los extremos exactos. */
export function sliceRoute(points: RoutePoint[], fromM: number, toM: number): Coordinate[] {
  const total = points[points.length - 1].distanceM
  const start = Math.max(0, Math.min(total, fromM))
  const end = Math.max(start, Math.min(total, toM))
  return [
    pointAtDistance(points, start).coordinate,
    ...points.filter(({ distanceM }) => distanceM > start && distanceM < end).map(({ coordinate }) => coordinate),
    pointAtDistance(points, end).coordinate,
  ]
}
