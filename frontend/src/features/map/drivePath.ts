import { bearingBetween, distanceBetween } from './route'
import { LANE_OFFSET_M } from './scale'
import type { Coordinate, DriveRoute, RoutePoint } from './types'
import { angleBetween, moveCoordinate } from './vehicleMotion'

/** Metros antes y después de cada punto que se promedian: es lo que redondea las esquinas. */
const ROUND_M = 6
/** Lo mismo, pero medido ya sobre el carril: abre la curva por dentro, que es la más cerrada. */
const OPEN_M = 6
/** Lo que se acorta el camino en una esquina se reparte por esta distancia: el coche no frena ni acelera en ella. */
const EVEN_M = 18
/** Giros menores apenas se notan: con unos pocos puntos basta, y las rutas largas siguen siendo ligeras. */
const SHARP_DEG = 6
const SMOOTH_DEG = 1
const SHARP_STEPS = [-26, -20, -14, -10, ...Array.from({ length: 17 }, (_, index) => index - 8), 10, 14, 20, 26]
const SMOOTH_STEPS = [-5, 0, 5]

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

/** Media de los puntos de alrededor, con más peso los más cercanos. */
function average(reachM: number, at: (stepM: number) => Coordinate): Coordinate {
  let [longitude, latitude, weights] = [0, 0, 0]
  for (let step = 1 - reachM; step < reachM; step += 1) {
    const weight = reachM - Math.abs(step)
    const point = at(step)
    longitude += point[0] * weight
    latitude += point[1] * weight
    weights += weight
  }
  return [longitude / weights, latitude / weights]
}

/** Metros que se recorren de verdad hasta cada punto. */
function drivenMetres(points: readonly Coordinate[]): number[] {
  const driven = [0]
  for (let index = 1; index < points.length; index += 1) driven.push(driven[index - 1] + Math.max(.001, distanceBetween(points[index - 1], points[index])))
  return driven
}

/**
 * El camino del coche por el centro de su carril, el derecho. La ruta viene por el eje de la calle y en
 * tramos rectos: seguirla tal cual llevaba el coche por el medio y girando de golpe en cada vértice.
 * Conserva las distancias de la ruta (con unos metros de margen en las esquinas), para que la guía por
 * voz y las maniobras no se enteren.
 */
export function lanePath(points: RoutePoint[]): RoutePoint[] {
  const corners = points.filter((point, index) => index === 0 || distanceBetween(points[index - 1].coordinate, point.coordinate) > .05)
  if (corners.length < 2) return points
  const starts = corners.map(({ distanceM }) => distanceM)
  const total = starts[starts.length - 1]
  const legs = corners.slice(1).map((next, index) => {
    const { coordinate, distanceM } = corners[index]
    const bearing = bearingBetween(coordinate, next.coordinate)
    const side = moveCoordinate(coordinate, bearing + 90, LANE_OFFSET_M)
    const length = Math.max(.01, next.distanceM - distanceM)
    return { bearing, side, perMetre: [(next.coordinate[0] - coordinate[0]) / length, (next.coordinate[1] - coordinate[1]) / length] }
  })
  /** Carril sin redondear; fuera de la ruta sigue recto. */
  const sideAt = (index: number, distanceM: number): Coordinate => {
    const { side, perMetre } = legs[index]
    const along = distanceM - starts[index]
    return [side[0] + perMetre[0] * along, side[1] + perMetre[1] * along]
  }

  const wanted = [0, total]
  for (let index = 1; index < corners.length - 1; index += 1) {
    const turn = Math.abs(angleBetween(legs[index - 1].bearing, legs[index].bearing))
    for (const step of turn > SHARP_DEG ? SHARP_STEPS : turn > SMOOTH_DEG ? SMOOTH_STEPS : [0]) wanted.push(starts[index] + step)
  }
  const samples: number[] = []
  for (const distanceM of wanted.filter((value) => value >= 0 && value <= total).sort((a, b) => a - b)) {
    if (samples.length === 0 || distanceM - samples[samples.length - 1] > .9) samples.push(distanceM)
  }
  if (samples.length < 2) samples.push(total)
  else samples[samples.length - 1] = total

  const rounded = samples.map((distanceM): Coordinate => {
    const first = indexAt(starts, distanceM - ROUND_M)
    if (first === indexAt(starts, distanceM + ROUND_M)) return sideAt(first, distanceM)
    return average(ROUND_M, (step) => sideAt(indexAt(starts, distanceM + step), distanceM + step))
  })
  const along = drivenMetres(rounded)
  const lane = rounded.map((point, index): Coordinate => {
    const first = indexAt(along, along[index] - OPEN_M)
    // Los extremos se quedan donde están.
    if (index === 0 || index === rounded.length - 1) return point
    return average(OPEN_M, (step) => {
      const metres = along[index] + step
      let from = first
      while (from < along.length - 2 && along[from + 1] <= metres) from += 1
      const amount = (metres - along[from]) / (along[from + 1] - along[from])
      return [rounded[from][0] + (rounded[from + 1][0] - rounded[from][0]) * amount, rounded[from][1] + (rounded[from + 1][1] - rounded[from][1]) * amount]
    })
  })

  const driven = drivenMetres(lane)
  const drivenTotal = driven[driven.length - 1]
  const routeDistanceAt = (metres: number) => {
    if (metres <= 0) return metres
    if (metres >= drivenTotal) return total + metres - drivenTotal
    const index = indexAt(driven, metres)
    return samples[index] + (samples[index + 1] - samples[index]) * (metres - driven[index]) / (driven[index + 1] - driven[index])
  }

  const last = lane.length - 1
  return lane.map((coordinate, index) => {
    let distanceM = 0
    for (let step = -EVEN_M; step <= EVEN_M; step += 3) distanceM += routeDistanceAt(driven[index] + step) / (2 * EVEN_M / 3 + 1)
    return {
      ...corners[indexAt(starts, samples[index])],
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
