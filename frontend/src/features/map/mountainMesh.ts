import { DEM_PX, heightIn, tileKey, tilesUnder, type HeightWindow } from './reliefHeights'
import { mercator, type Spot } from './routeCorridor'
import type { Coordinate } from './types'

/**
 * Las montañas del fondo: una malla del relieve de verdad alrededor del coche, hasta unos 60 km. Solo gasta
 * triángulos donde se notan: cuanto más lejos, más error se admite, siempre por debajo de un píxel.
 */

export const EARTH_M = 6_371_008.8
/** La Tierra se curva y el aire dobla un poco la mirada hacia abajo: a 30 km, lo de detrás se hunde 61 metros. */
const REFRACTION = .13
export const BEND = (1 - REFRACTION) / (2 * EARTH_M)

/** Lo que se hunde lo que está a esa distancia. */
export const dropAt = (metres: number) => metres * metres * BEND

/** Ángulo sobre la horizontal, en grados, con el que se ve algo a esa distancia. */
export const elevationAngle = (heightM: number, eyeM: number, metres: number) => Math.atan2(heightM - dropAt(metres) - eyeM, metres) * 180 / Math.PI

/** Dos cuadrículas, la de cerca dentro de la otra. El paso de cada una es un punto de las teselas de ese zoom. */
export const WIDE = { zoom: 10, cells: 1_024 } as const
export const CLOSE = { zoom: 12, cells: 512 } as const
/** Casillas de la cuadrícula grande, desde el centro, que quedan debajo de la fina, menos unas pocas para que se solapen. */
export const UNDER_CLOSE = CLOSE.cells / 2 ** (CLOSE.zoom - WIDE.zoom) / 2 - 6
/** Relieve de lejos, que llega a todas partes, y el fino, que solo se pide donde se va a ver. */
export const COARSE_ZOOM = 8
export const FINE_ZOOM = 10
export const NEAR_ZOOM = 12
export const REACH_M = 60_000
export const NEAR_M = 6_000
const FINE_TILES = 5
/** Se vuelve a hacer al alejarse esto del centro. */
export const RENEW_M = 3_000

export interface Zone {
  /** Centro redondeado a un punto de la cuadrícula grande, en partes del mundo. */
  centre: Spot
  /** Metros que mide el mundo entero a esta latitud. */
  worldM: number
}

export interface Grid {
  /** Esquina en partes del mundo, y lado de cada casilla. */
  left: number
  top: number
  step: number
  cells: number
}

export function zoneAt(coordinate: Coordinate): Zone {
  const world = 2 ** WIDE.zoom * DEM_PX
  const { x, y } = mercator(coordinate)
  return { centre: { x: Math.round(x * world) / world, y: Math.round(y * world) / world }, worldM: 2 * Math.PI * 6_378_137 * Math.cos(coordinate[1] * Math.PI / 180) }
}

export function gridOf({ centre }: Zone, { zoom, cells }: { zoom: number; cells: number }): Grid {
  const step = 1 / (2 ** zoom * DEM_PX)
  return { left: centre.x - cells / 2 * step, top: centre.y - cells / 2 * step, step, cells }
}

/** Teselas que hacen falta siempre: las de lejos en todo el alcance y las finas alrededor del coche. */
export function baseTiles({ centre, worldM }: Zone): { coarse: [number, number][]; near: [number, number][] } {
  const around = (zoom: number, metres: number) => tilesUnder(zoom, centre.x - metres / worldM, centre.y - metres / worldM, centre.x + metres / worldM, centre.y + metres / worldM)
  return { coarse: around(COARSE_ZOOM, REACH_M), near: around(NEAR_ZOOM, NEAR_M) }
}

/**
 * Teselas de zoom medio que merecen la pena: las que más se levantan vistas desde aquí. El mar y lo llano se quedan
 * con el relieve de lejos, y así no se descarga lo que no se va a notar.
 */
export function fineTiles({ centre, worldM }: Zone, coarse: (x: number, y: number) => Float32Array | undefined, most = FINE_TILES): [x: number, y: number][] {
  const down = 2 ** (FINE_ZOOM - COARSE_ZOOM)
  const part = DEM_PX / down
  const pixelM = worldM / (2 ** COARSE_ZOOM * DEM_PX)
  const scored = tilesUnder(FINE_ZOOM, centre.x - REACH_M / worldM, centre.y - REACH_M / worldM, centre.x + REACH_M / worldM, centre.y + REACH_M / worldM).flatMap(([x, y]) => {
    const heights = coarse(Math.floor(x / down), Math.floor(y / down))
    if (!heights) return []
    let best = 0
    const [left, top] = [x % down * part, y % down * part]
    for (let row = 0; row < part; row += 2) {
      for (let column = 0; column < part; column += 2) {
        const height = heights[(top + row) * DEM_PX + left + column]
        if (height < 25) continue
        const awayM = Math.max(2_500, Math.hypot(Math.floor(x / down) * DEM_PX + left + column - centre.x * 2 ** COARSE_ZOOM * DEM_PX, Math.floor(y / down) * DEM_PX + top + row - centre.y * 2 ** COARSE_ZOOM * DEM_PX) * pixelM)
        // Lo que se nota: cuánto se levanta y lo cerca que está, que es cuando se le ven los escalones.
        best = Math.max(best, Math.max(0, height - dropAt(awayM)) / awayM / Math.sqrt(awayM))
      }
    }
    return best > 0 ? [{ tile: [x, y] as [number, number], best }] : []
  })
  return scored.sort((a, b) => b.best - a.best).slice(0, most).map(({ tile }) => tile)
}

/** Relieves por capas, del más basto al más fino. Donde acaba uno fino se funde con el de debajo. */
export interface Layered {
  window: HeightWindow
  /** Teselas que tiene de verdad. */
  has: ReadonlySet<string>
}

/** De 0 a 1, cuánto manda una capa en un punto: baja hacia los bordes tras los que ya no hay tesela. */
export function sway({ window: { zoom }, has }: Layered, x: number, y: number): number {
  const count = 2 ** zoom
  const [u, v] = [x * count, y * count]
  const [column, row] = [Math.floor(u), Math.floor(v)]
  if (!has.has(tileKey(zoom, column, row))) return 0
  const [across, down] = [u - column, v - row]
  let nearest = 1
  const side = (dx: number, dy: number, away: number) => { if (away < nearest && !has.has(tileKey(zoom, column + dx, row + dy))) nearest = away }
  side(-1, 0, across); side(1, 0, 1 - across); side(0, -1, down); side(0, 1, 1 - down)
  side(-1, -1, Math.max(across, down)); side(1, -1, Math.max(1 - across, down)); side(-1, 1, Math.max(across, 1 - down)); side(1, 1, Math.max(1 - across, 1 - down))
  const ramp = Math.min(1, nearest / .14)
  return ramp * ramp * (3 - 2 * ramp)
}

/** Alturas en cada esquina de una cuadrícula. */
export function gridHeights({ left, top, step, cells }: Grid, layers: readonly Layered[]): Float32Array {
  const side = cells + 1
  const heights = new Float32Array(side * side)
  for (let row = 0, at = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1, at += 1) {
      const [x, y] = [left + column * step, top + row * step]
      let height = 0
      for (let index = layers.length - 1, rest = 1; index >= 0 && rest > 0; index -= 1) {
        const share = index === 0 ? 1 : sway(layers[index], x, y)
        if (share === 0) continue
        height += heightIn(layers[index].window, x, y) * share * rest
        rest *= 1 - share
      }
      heights[at] = height
    }
  }
  return heights
}

/** Trozos por lado en los que se parte cada cuadrícula, para no dibujar los que quedan fuera de la vista. */
export const PIECES = 16
/** Primer índice, cuántos, y la caja que ocupa en casillas y metros. */
export const PIECE_FIELDS = 8
/** Dos enteros para el sitio y uno para la altura, en pasos de diez centímetros. */
export const PLACE_BYTES = 8
export const HEIGHT_STEPS = 10

export interface Mesh {
  places: Uint16Array<ArrayBuffer>
  indices: Uint32Array<ArrayBuffer>
  pieces: Float32Array<ArrayBuffer>
}

/**
 * Triángulos rectángulos que se parten por la mitad mientras el error se note. Como cada error incluye los de sus
 * mitades, dos vecinos nunca se parten de forma distinta y no quedan rendijas.
 * `tolerance`: metros de error que se admiten en una esquina. `skip`: triángulos que no hacen falta.
 */
export function buildMesh(heights: Float32Array, cells: number, tolerance: (column: number, row: number) => number, skip?: (column: number, row: number) => boolean): Mesh {
  const side = cells + 1
  const errors = new Float32Array(side * side)
  const smallest = cells * cells
  for (let index = smallest * 2 - 3; index >= 0; index -= 1) {
    let id = index + 2
    let [ax, ay, bx, by, cx, cy] = id & 1 ? [0, 0, cells, cells, cells, 0] : [cells, cells, 0, 0, 0, cells]
    for (id >>= 1; id > 1; id >>= 1) {
      const [mx, my] = [ax + bx >> 1, ay + by >> 1]
      if (id & 1) { bx = ax; by = ay; ax = cx; ay = cy } else { ax = bx; ay = by; bx = cx; by = cy }
      cx = mx
      cy = my
    }
    const [mx, my] = [ax + bx >> 1, ay + by >> 1]
    const middle = my * side + mx
    let error = Math.max(errors[middle], Math.abs((heights[ay * side + ax] + heights[by * side + bx]) / 2 - heights[middle]) / tolerance(mx, my))
    if (index < smallest - 2) error = Math.max(error, errors[(ay + cy >> 1) * side + (ax + cx >> 1)], errors[(by + cy >> 1) * side + (bx + cx >> 1)])
    errors[middle] = error
  }

  const pieceCells = cells / PIECES
  const buckets: number[][] = Array.from({ length: PIECES * PIECES }, () => [])
  const split = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void => {
    const [mx, my] = [ax + bx >> 1, ay + by >> 1]
    const legs = Math.abs(ax - cx) + Math.abs(ay - cy)
    if (legs > 1 && (legs > pieceCells || errors[my * side + mx] > 1)) {
      split(cx, cy, ax, ay, mx, my)
      split(bx, by, cx, cy, mx, my)
      return
    }
    const [midX, midY] = [(ax + bx + cx) / 3, (ay + by + cy) / 3]
    if (skip?.(midX, midY)) return
    buckets[Math.min(PIECES - 1, Math.floor(midY / pieceCells)) * PIECES + Math.min(PIECES - 1, Math.floor(midX / pieceCells))].push(ay * side + ax, by * side + bx, cy * side + cx)
  }
  split(0, 0, cells, cells, cells, 0)
  split(cells, cells, 0, 0, 0, cells)

  const numbers = new Int32Array(side * side)
  const places: number[] = []
  const indices = new Uint32Array(buckets.reduce((sum, { length }) => sum + length, 0))
  const pieces = new Float32Array(PIECES * PIECES * PIECE_FIELDS)
  let count = 0
  buckets.forEach((bucket, piece) => {
    const at = piece * PIECE_FIELDS
    let [minX, minY, maxX, maxY, minZ, maxZ] = [cells, cells, 0, 0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]
    pieces.set([count, bucket.length], at)
    for (const corner of bucket) {
      if (!numbers[corner]) {
        places.push(corner % side, Math.floor(corner / side), Math.min(65_535, Math.round(heights[corner] * HEIGHT_STEPS)), 0)
        numbers[corner] = places.length / 4
      }
      indices[count++] = numbers[corner] - 1
      const [x, y, z] = [corner % side, Math.floor(corner / side), heights[corner]]
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
    if (bucket.length) pieces.set([minX, minY, maxX, maxY, minZ, maxZ], at + 2)
  })
  return { places: Uint16Array.from(places), indices, pieces }
}

/** Error que no se nota: menos de un píxel desde cualquier sitio al que se llegue antes de rehacer la malla. */
const UNSEEN = .0008
export function toleranceFrom(cells: number, stepM: number, slackM = RENEW_M): (column: number, row: number) => number {
  return (column, row) => Math.max(1, UNSEEN * (Math.hypot(column - cells / 2, row - cells / 2) * stepM - slackM))
}

/** Lo más alto que se ve hacia un rumbo, según la malla: para comprobarla contra la realidad. */
export function skylineAt(heights: Float32Array, { left, top, step, cells }: Grid, worldM: number, from: Spot, eyeM: number, bearingDeg: number, reachM = REACH_M): { angleDeg: number; metres: number; heightM: number } {
  const side = cells + 1
  const [east, south] = [Math.sin(bearingDeg * Math.PI / 180), -Math.cos(bearingDeg * Math.PI / 180)]
  let best = { angleDeg: -90, metres: 0, heightM: 0 }
  for (let metres = 50; metres < reachM; metres += Math.max(15, metres * .004)) {
    const [u, v] = [(from.x + east * metres / worldM - left) / step, (from.y + south * metres / worldM - top) / step]
    const [column, row] = [Math.floor(u), Math.floor(v)]
    if (column < 0 || row < 0 || column >= cells || row >= cells) break
    const [across, down] = [u - column, v - row]
    const at = row * side + column
    const heightM = (heights[at] * (1 - across) + heights[at + 1] * across) * (1 - down) + (heights[at + side] * (1 - across) + heights[at + side + 1] * across) * down
    const angleDeg = elevationAngle(heightM, eyeM, metres)
    if (angleDeg > best.angleDeg) best = { angleDeg, metres, heightM }
  }
  return best
}
