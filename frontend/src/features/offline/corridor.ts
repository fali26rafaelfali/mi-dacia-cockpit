import type { Coordinate } from '../map/types'

/** Las teselas del mapa que hacen falta para hacer una ruta sin conexión: las de la ruta y las de al lado. */

export interface Tile { z: number; x: number; y: number }

/** El mapa no tiene más detalle que este: más cerca lo estira. */
const DEEPEST = 14
/** Desde aquí se guardan también las de alrededor. De más lejos, una tesela ya cubre toda la vista. */
const NEIGHBOURS_FROM = 8
/** Una ruta más larga se guarda sin las de al lado en el nivel de más detalle, que son casi todas. */
export const MOST_TILES = 3_000

const tileAt = ([longitude, latitude]: Coordinate, z: number): [x: number, y: number] => {
  const size = 2 ** z
  const angle = latitude * Math.PI / 180
  const clamp = (value: number) => Math.min(size - 1, Math.max(0, Math.floor(value)))
  return [clamp((longitude + 180) / 360 * size), clamp((1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2 * size)]
}

function tilesAlong(points: readonly Coordinate[], z: number, neighbours: number): Tile[] {
  const size = 2 ** z
  const found = new Map<string, Tile>()
  let last = ''
  for (const point of points) {
    const [x, y] = tileAt(point, z)
    if (`${x}/${y}` === last) continue
    last = `${x}/${y}`
    for (let dx = -neighbours; dx <= neighbours; dx += 1) {
      for (let dy = -neighbours; dy <= neighbours; dy += 1) {
        const tile = { z, x: x + dx, y: y + dy }
        if (tile.x >= 0 && tile.y >= 0 && tile.x < size && tile.y < size) found.set(`${tile.x}/${tile.y}`, tile)
      }
    }
  }
  return [...found.values()]
}

/** De lejos a cerca. `points` tiene que llevar un punto al menos cada pocos cientos de metros. */
export function corridorTiles(points: readonly Coordinate[]): Tile[] {
  const levels = (deepNeighbours: number) => Array.from({ length: DEEPEST + 1 }, (_, z) => tilesAlong(points, z, z === DEEPEST ? deepNeighbours : z >= NEIGHBOURS_FROM ? 1 : 0)).flat()
  const all = levels(1)
  return all.length > MOST_TILES ? levels(0) : all
}
