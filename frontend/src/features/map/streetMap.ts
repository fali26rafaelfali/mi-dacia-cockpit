import { roadStretch, streetWidthM } from './scale'
import type { Coordinate } from './types'
import { angleBetween } from './vehicleMotion'

/** Metros hacia el este y hacia el norte desde un punto cercano. */
export type Spot = readonly [x: number, y: number]

const METRES_PER_DEGREE = 111_194.93
const CELL_M = 40

export function flatPlane([longitude, latitude]: Coordinate) {
  const perLongitude = METRES_PER_DEGREE * Math.cos(latitude * Math.PI / 180)
  return {
    toSpot: (coordinate: Coordinate): Spot => [(coordinate[0] - longitude) * perLongitude, (coordinate[1] - latitude) * METRES_PER_DEGREE],
    toCoordinate: ([x, y]: Spot): Coordinate => [longitude + x / perLongitude, latitude + y / METRES_PER_DEGREE],
  }
}

export const bearingOf = (from: Spot, to: Spot) => Math.atan2(to[0] - from[0], to[1] - from[1]) * 180 / Math.PI
export const gap = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Se mueve hacia delante y hacia la derecha según un rumbo. */
export function shift([x, y]: Spot, bearingDeg: number, aheadM: number, rightM: number): Spot {
  const sin = Math.sin(bearingDeg * Math.PI / 180)
  const cos = Math.cos(bearingDeg * Math.PI / 180)
  return [x + sin * aheadM + cos * rightM, y + cos * aheadM - sin * rightM]
}

export interface Nearby<T> {
  item: T
  /** Punto de la línea más cercano y metros recorridos hasta él. */
  spot: Spot
  alongM: number
  bearingDeg: number
  /** Separación de la línea: a su derecha en positivo. */
  sideM: number
}

interface Segment<T> {
  from: Spot
  to: Spot
  startM: number
  item: T
  /** Última búsqueda que lo miró: un tramo largo está en varias casillas. */
  seen: number
}

const cellKey = (x: number, y: number) => x * 1_000_003 + y

/** Líneas repartidas en casillas: buscar la calle más cercana a mil árboles no obliga a mirarlas todas. */
export class LineIndex<T> {
  private readonly cells = new Map<number, Segment<T>[]>()
  private search = 0

  add(points: readonly Spot[], item: T, startM = 0): void {
    let along = startM
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1]
      const to = points[index]
      const segment: Segment<T> = { from, to, startM: along, item, seen: 0 }
      along += gap(from, to)
      for (let x = Math.floor(Math.min(from[0], to[0]) / CELL_M); x <= Math.floor(Math.max(from[0], to[0]) / CELL_M); x += 1) {
        for (let y = Math.floor(Math.min(from[1], to[1]) / CELL_M); y <= Math.floor(Math.max(from[1], to[1]) / CELL_M); y += 1) {
          const key = cellKey(x, y)
          const cell = this.cells.get(key)
          if (cell) cell.push(segment)
          else this.cells.set(key, [segment])
        }
      }
    }
  }

  /** Lo más cercano de cada línea a menos de `radiusM`. Si una pasa varias veces, sale una vez por cada pasada. */
  near(spot: Spot, radiusM: number, passGapM = Number.POSITIVE_INFINITY): Nearby<T>[] {
    const found = new Map<T, Nearby<T>[]>()
    this.search += 1
    for (let x = Math.floor((spot[0] - radiusM) / CELL_M); x <= Math.floor((spot[0] + radiusM) / CELL_M); x += 1) {
      for (let y = Math.floor((spot[1] - radiusM) / CELL_M); y <= Math.floor((spot[1] + radiusM) / CELL_M); y += 1) {
        for (const segment of this.cells.get(cellKey(x, y)) ?? []) {
          if (segment.seen === this.search) continue
          segment.seen = this.search
          const { from, to, startM, item } = segment
          const dx = to[0] - from[0]
          const dy = to[1] - from[1]
          const length = Math.hypot(dx, dy)
          if (length === 0) continue
          const px = spot[0] - from[0]
          const py = spot[1] - from[1]
          const amount = Math.min(1, Math.max(0, (px * dx + py * dy) / (length * length)))
          const distance = Math.hypot(px - dx * amount, py - dy * amount)
          if (distance > radiusM) continue
          const right = px * dy - py * dx >= 0
          const hit: Nearby<T> = {
            item, spot: [from[0] + dx * amount, from[1] + dy * amount], alongM: startM + length * amount,
            bearingDeg: bearingOf(from, to), sideM: right ? distance : -distance,
          }
          const passes = found.get(item) ?? []
          const same = passes.findIndex((pass) => Math.abs(pass.alongM - hit.alongM) < passGapM)
          if (same < 0) passes.push(hit)
          else if (distance < Math.abs(passes[same].sideM)) passes[same] = hit
          found.set(item, passes)
        }
      }
    }
    return [...found.values()].flat()
  }
}

export interface Street {
  points: Spot[]
  /** Identifica cada punto, para saber si lo comparte con otra calle. */
  keys: readonly string[]
  /** Del eje al bordillo, con el ancho al que se dibuja la calle en el mapa. */
  halfM: number
  /** 1 si solo se circula en el sentido en que está dibujada, -1 si solo al revés. */
  oneway: 1 | -1 | 0
}

/** Las capas del mapa no se llaman como en OSM: a cada tipo de vía, la capa que la pinta. */
const LAYER_OF: Record<string, string> = {
  motorway: 'motorway', motorway_link: 'motorway_link', trunk: 'trunk_primary', primary: 'trunk_primary',
  secondary: 'secondary_tertiary', tertiary: 'secondary_tertiary', service: 'service',
}

export function streetHalfWidthM(highway: string): number {
  const layer = LAYER_OF[highway] ?? (highway.endsWith('_link') ? 'link' : 'minor')
  return streetWidthM(layer)! * roadStretch(18) / 2
}

export interface StreetNode {
  street: Street
  index: number
}

/** Las calles de la zona: qué hay en cada punto, dónde se cruzan y qué suelo pisan. */
export class StreetMap {
  readonly lines = new LineIndex<Street>()
  private readonly nodes = new Map<string, StreetNode[]>()

  add(points: Spot[], keys: readonly string[], highway: string, oneway: string | undefined): void {
    if (points.length < 2) return
    const street: Street = {
      points, keys, halfM: streetHalfWidthM(highway),
      oneway: oneway === '-1' ? -1 : oneway === 'yes' || oneway === 'true' || oneway === '1' || highway === 'motorway' ? 1 : 0,
    }
    this.lines.add(points, street)
    keys.forEach((key, index) => {
      const here = this.nodes.get(key)
      if (here) here.push({ street, index })
      else this.nodes.set(key, [{ street, index }])
    })
  }

  at(key: string): readonly StreetNode[] {
    return this.nodes.get(key) ?? []
  }

  /** Salidas que tiene un punto: 2 es seguir por la misma calle, 3 o más es un cruce. */
  exits(key: string): number {
    return this.at(key).reduce((sum, { street, index }) => sum + (index === 0 || index === street.points.length - 1 ? 1 : 2), 0)
  }

  /** Cuánto se mete un punto en la calzada; en negativo, lo que le falta para tocarla. */
  overAsphalt(spot: Spot, reachM = 12): number {
    return this.lines.near(spot, reachM).reduce((worst, { item, sideM }) => Math.max(worst, item.halfM - Math.abs(sideM)), -reachM)
  }
}

/** Rumbo con el que se llega a un punto de la calle, mirando unos metros atrás para no fiarse de un vértice suelto. */
export function arrivalBearing(points: readonly Spot[], index: number, step: 1 | -1): number {
  let from = index
  while (points[from - step] && gap(points[from], points[index]) < 8) from -= step
  return from === index ? bearingOf(points[index], points[index + step]) : bearingOf(points[from], points[index])
}

export const sameWay = (a: number, b: number, withinDeg = 50) => Math.abs(angleBetween(a, b)) < withinDeg
