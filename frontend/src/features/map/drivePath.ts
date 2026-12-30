import { bearingBetween, distanceBetween } from './route'
import { LANE_OFFSET_M } from './scale'
import type { Coordinate, DriveRoute, RoutePoint } from './types'
import { angleBetween, moveCoordinate } from './vehicleMotion'

/** Los puntos que se desvían menos que esto no dan forma a la calle, pero dejarían sin sitio a la curva de al lado. */
const FLAT_M = .3
/** Lo que el eje se separa de la esquina al redondearla: decide el radio de la curva. En las suaves basta con menos. */
const CUT_M = 3
const SLIGHT_CUT_M = .5
/** Ninguna curva empieza antes de aquí, por suave que sea. */
const MAX_TANGENT_M = 40
/** Antes de girar a la derecha un coche se abre hacia el centro: si no, la curva saldría demasiado cerrada. */
const SWING_M = .7
const SWING_REACH_M = 12
/** Metros que se promedian a cada lado: el volante se gira poco a poco, no de golpe al empezar el arco. */
const EASE_M = 6
/** Lo que se acorta el camino en una esquina se reparte por esta distancia: el coche no frena ni acelera en ella. */
const EVEN_M = 18
/** Giros menores apenas se notan. */
const SMOOTH_DEG = 1
/** Giros a partir de los que hace falta detallar también las rectas de antes y después. */
const SHARP_DEG = 6
const DEG_PER_STEP = 6
const DETAIL_M = [1, 2, 3.5, 5, 8, 12, 18]

const radians = (degrees: number) => degrees * Math.PI / 180

/** Posición del último valor que no pasa de `value`, dejando siempre uno detrás. */
function indexAt(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length - 2
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (values[middle] <= value) low = middle
    else high = middle - 1
  }
  return low
}

/** Metros que se recorren de verdad hasta cada punto. */
function drivenMetres(points: readonly Coordinate[]): number[] {
  const driven = [0]
  for (let index = 1; index < points.length; index += 1) driven.push(driven[index - 1] + Math.max(.001, distanceBetween(points[index - 1], points[index])))
  return driven
}

/** Solo los puntos en los que la calle cambia de verdad de dirección (Douglas-Peucker). */
function shape(points: readonly RoutePoint[]): RoutePoint[] {
  const perLatitude = 111_195
  const perLongitude = perLatitude * Math.cos(radians(points[0].coordinate[1]))
  const kept = new Set([0, points.length - 1])
  const pending: [number, number][] = [[0, points.length - 1]]
  for (let range = pending.pop(); range; range = pending.pop()) {
    const [from, to] = range
    const [longitude, latitude] = points[from].coordinate
    const dx = (points[to].coordinate[0] - longitude) * perLongitude
    const dy = (points[to].coordinate[1] - latitude) * perLatitude
    const length = dx * dx + dy * dy
    let [farthest, deviation] = [0, FLAT_M]
    for (let index = from + 1; index < to; index += 1) {
      const x = (points[index].coordinate[0] - longitude) * perLongitude
      const y = (points[index].coordinate[1] - latitude) * perLatitude
      const amount = length > 0 ? Math.min(1, Math.max(0, (x * dx + y * dy) / length)) : 0
      const off = Math.hypot(x - dx * amount, y - dy * amount)
      if (off > deviation) [farthest, deviation] = [index, off]
    }
    if (farthest) {
      kept.add(farthest)
      pending.push([from, farthest], [farthest, to])
    }
  }
  return points.filter((_, index) => kept.has(index))
}

interface AxisPoint {
  coordinate: Coordinate
  bearing: number
  /** Distancia a la que está en la ruta original. */
  routeM: number
  sharpRight: boolean
}

/** El eje de la calle con cada esquina convertida en un arco, tan abierto como quepa. */
function roundedAxis(corners: readonly RoutePoint[]): AxisPoint[] {
  const legs = corners.slice(1).map((next, index) => {
    const { coordinate } = corners[index]
    return { bearing: bearingBetween(coordinate, next.coordinate), length: distanceBetween(coordinate, next.coordinate) }
  })
  /** Lo que gira la ruta en cada esquina, a la derecha en positivo; en los extremos, nada. */
  const turns = corners.map((_, index) => index === 0 || index === corners.length - 1 ? 0 : angleBetween(legs[index - 1].bearing, legs[index].bearing))
  /** Metros de un tramo para una de sus dos esquinas: más para la que más gira. */
  const share = (leg: number, corner: number, other: number) => {
    const all = Math.abs(turns[corner]) + Math.abs(turns[other])
    return all > 0 ? legs[leg].length * Math.min(.95, Math.abs(turns[corner]) / all) : 0
  }
  const axis: AxisPoint[] = []
  const add = (point: AxisPoint) => {
    if (axis.length === 0 || point.routeM > axis[axis.length - 1].routeM + .05) axis.push(point)
  }
  /** Donde acaba el último arco: las rectas se detallan solo hasta ahí. */
  let freeFrom = 0
  const straight = (corner: number, fromM: number, toM: number) => {
    const { coordinate, distanceM } = corners[corner]
    const next = corners[corner + 1]
    for (const routeM of [...DETAIL_M.map((step) => fromM + step), ...DETAIL_M.map((step) => toM - step)].filter((value) => value > fromM && value < toM).sort((a, b) => a - b)) {
      if (routeM - axis[axis.length - 1].routeM <= .9) continue
      const amount = (routeM - distanceM) / (next.distanceM - distanceM)
      add({
        coordinate: [coordinate[0] + (next.coordinate[0] - coordinate[0]) * amount, coordinate[1] + (next.coordinate[1] - coordinate[1]) * amount],
        bearing: legs[corner].bearing, routeM, sharpRight: false,
      })
    }
  }
  add({ coordinate: corners[0].coordinate, bearing: legs[0].bearing, routeM: corners[0].distanceM, sharpRight: false })
  let wasSharp = false
  for (let index = 1; index < corners.length - 1; index += 1) {
    const { coordinate, distanceM } = corners[index]
    const before = legs[index - 1]
    const turn = turns[index]
    const half = radians(Math.abs(turn)) / 2
    const sharp = Math.abs(turn) > SHARP_DEG
    const room = Math.min(share(index - 1, index, index - 1), share(index, index, index + 1))
    const cut = SLIGHT_CUT_M + (CUT_M - SLIGHT_CUT_M) * Math.min(1, Math.abs(turn) / 90) ** 2
    const tangent = Math.abs(turn) < SMOOTH_DEG ? 0 : Math.min(MAX_TANGENT_M, room, cut * Math.sin(half) / (1 - Math.cos(half)))
    if (sharp || wasSharp) straight(index - 1, freeFrom, distanceM - tangent)
    if (tangent === 0) add({ coordinate, bearing: before.bearing + turn / 2, routeM: distanceM, sharpRight: false })
    else {
      const side = Math.sign(turn) * 90
      const radius = tangent * Math.cos(half) / Math.sin(half)
      const centre = moveCoordinate(moveCoordinate(coordinate, before.bearing + 180, tangent), before.bearing + side, radius)
      const steps = Math.max(2, Math.ceil(Math.abs(turn) / DEG_PER_STEP))
      for (let step = 0; step <= steps; step += 1) {
        const bearing = before.bearing + turn * step / steps
        add({ coordinate: moveCoordinate(centre, bearing - side, radius), bearing, routeM: distanceM + tangent * (2 * step / steps - 1), sharpRight: turn > SHARP_DEG && radius < 15 })
      }
    }
    freeFrom = distanceM + tangent
    wasSharp = sharp
  }
  const last = corners.length - 1
  if (wasSharp) straight(last - 1, freeFrom, corners[last].distanceM)
  const end: AxisPoint = { coordinate: corners[last].coordinate, bearing: legs[last - 1].bearing, routeM: corners[last].distanceM, sharpRight: false }
  if (axis.length > 1 && end.routeM - axis[axis.length - 1].routeM < .05) axis.pop()
  axis.push(end)
  return axis
}

/** Cuánto se abre el coche en cada punto: todo en la curva, y cada vez menos al alejarse de ella. */
function swing(axis: readonly AxisPoint[]): number[] {
  const open: number[] = axis.map(({ sharpRight }) => sharpRight ? 1 : 0)
  const fade = (from: number, to: number) => { open[to] = Math.max(open[to], open[from] - Math.abs(axis[to].routeM - axis[from].routeM) / SWING_REACH_M) }
  for (let index = 1; index < axis.length; index += 1) fade(index - 1, index)
  for (let index = axis.length - 2; index >= 0; index -= 1) fade(index + 1, index)
  return open.map((amount) => SWING_M * amount * amount * (3 - 2 * amount))
}

/** Media de los puntos de alrededor, con más peso los más cercanos. */
function ease(points: readonly Coordinate[]): Coordinate[] {
  const along = drivenMetres(points)
  const total = along[along.length - 1]
  return points.map((point, index) => {
    // Cerca de los extremos se promedia menos, y ellos se quedan donde están.
    const reach = Math.min(EASE_M, along[index], total - along[index])
    if (reach < .5) return point
    let from = indexAt(along, along[index] - reach)
    let [longitude, latitude, weights] = [0, 0, 0]
    for (let step = -7; step <= 7; step += 1) {
      const metres = along[index] + step * reach / 8
      while (from < along.length - 2 && along[from + 1] <= metres) from += 1
      const amount = (metres - along[from]) / (along[from + 1] - along[from])
      const weight = 8 - Math.abs(step)
      longitude += (points[from][0] + (points[from + 1][0] - points[from][0]) * amount) * weight
      latitude += (points[from][1] + (points[from + 1][1] - points[from][1]) * amount) * weight
      weights += weight
    }
    return [longitude / weights, latitude / weights]
  })
}

/**
 * El camino del coche por el centro de su carril, el derecho. La ruta viene por el eje de la calle y en
 * tramos rectos: seguirla tal cual llevaba el coche por el medio y girando de golpe en cada vértice.
 * Conserva las distancias de la ruta (con unos metros de margen en las esquinas), para que la guía por
 * voz y las maniobras no se enteren.
 */
export function lanePath(points: RoutePoint[]): RoutePoint[] {
  const spots = points.filter((point, index) => index === 0 || distanceBetween(points[index - 1].coordinate, point.coordinate) > .05)
  if (spots.length < 2) return points
  const starts = spots.map(({ distanceM }) => distanceM)
  const axis = roundedAxis(shape(spots))
  const open = swing(axis)
  const lane = ease(axis.map(({ coordinate, bearing }, index) => moveCoordinate(coordinate, bearing + 90, LANE_OFFSET_M - open[index])))

  const total = starts[starts.length - 1]
  const driven = drivenMetres(lane)
  const drivenTotal = driven[driven.length - 1]
  const routeDistanceAt = (metres: number) => {
    if (metres <= 0) return metres
    if (metres >= drivenTotal) return total + metres - drivenTotal
    const index = indexAt(driven, metres)
    return axis[index].routeM + (axis[index + 1].routeM - axis[index].routeM) * (metres - driven[index]) / (driven[index + 1] - driven[index])
  }

  const last = lane.length - 1
  return lane.map((coordinate, index) => {
    let distanceM = 0
    for (let step = -EVEN_M; step <= EVEN_M; step += 3) distanceM += routeDistanceAt(driven[index] + step) / (2 * EVEN_M / 3 + 1)
    return {
      ...spots[indexAt(starts, axis[index].routeM)],
      coordinate,
      distanceM: index === 0 ? 0 : index === last ? total : Math.min(total, Math.max(0, distanceM)),
      bearingDeg: bearingBetween(lane[Math.max(0, index - 1)], lane[Math.min(last, index + 1)]),
    }
  })
}

const paths = new WeakMap<DriveRoute, RoutePoint[]>()

export function drivePath(route: DriveRoute): RoutePoint[] {
  const known = paths.get(route)
  if (known) return known
  const path = lanePath(route.points)
  paths.set(route, path)
  return path
}
