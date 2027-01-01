import type { DriveRoute } from './types'

/** Lado en grados de cada casilla que se pide a OSM: algo más de 500 metros. */
const TILE_DEG = .005
/** Lo que se pide a los lados de la ruta. */
const MARGIN_DEG = .0014

export const tileAt = (longitude: number, latitude: number) => `${Math.floor(longitude / TILE_DEG)}:${Math.floor(latitude / TILE_DEG)}`

/** Casillas del mapa por las que pasa un tramo de la ruta. Al recalcular solo se piden las que faltan. */
export function tilesAlong(route: DriveRoute, fromM: number, toM: number): Set<string> {
  const tiles = new Set<string>()
  for (const { distanceM, coordinate: [longitude, latitude] } of route.points) {
    if (distanceM < fromM || distanceM > toM) continue
    for (const dx of [-MARGIN_DEG, MARGIN_DEG]) for (const dy of [-MARGIN_DEG, MARGIN_DEG]) {
      tiles.add(tileAt(longitude + dx, latitude + dy))
    }
  }
  return tiles
}

/** Las casillas seguidas de una misma fila se piden juntas. Cada recuadro: sur, oeste, norte, este. */
export function tileBoxes(tiles: Iterable<string>): string[] {
  const rows = new Map<number, number[]>()
  for (const tile of tiles) {
    const [x, y] = tile.split(':').map(Number)
    rows.set(y, [...rows.get(y) ?? [], x])
  }
  const boxes: string[] = []
  for (const [y, columns] of rows) {
    columns.sort((a, b) => a - b)
    let start = columns[0]
    columns.forEach((x, index) => {
      if (columns[index + 1] === x + 1) return
      boxes.push([y * TILE_DEG, start * TILE_DEG, (y + 1) * TILE_DEG, (x + 1) * TILE_DEG].map((value) => value.toFixed(3)).join(','))
      start = columns[index + 1]
    })
  }
  return boxes
}

export function roadsideQuery(boxes: readonly string[], peaksBox?: string): string {
  const all = (...filters: string[]) => `(${boxes.flatMap((box) => filters.map((filter) => `${filter}(${box});`)).join('')});`
  return [
    '[out:json][timeout:25];',
    all('node["highway"~"^(traffic_signals|stop|give_way|crossing|speed_camera)$"]', 'node["traffic_sign"]'), 'out body 2000;',
    // Las calles dicen a qué lado va cada señal y dónde acaba la acera.
    all('way["highway"~"^((motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street|service)$"]["service"!~"^(parking_aisle|driveway)$"]'), 'out tags geom 3000;',
    all('node["natural"="tree"]', 'node["highway"="street_lamp"]'), 'out body 5000;',
    all('way["natural"="tree_row"]'), 'out tags geom 300;',
    peaksBox ? `node["natural"="peak"]["name"](${peaksBox});out body 80;` : '',
  ].join('')
}
