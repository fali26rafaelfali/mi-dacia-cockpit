import { tileAt } from './osmTiles'
import type { OsmElement } from './roadside'

/**
 * Las rotondas del Campo de Gibraltar van dentro de la app: los servidores públicos de OSM fallan a menudo y sin
 * ellos no se sabría dónde están. Cada una lleva su anillo y el trozo de las calles que lo tocan.
 */

/** Id, tipo de vía, sentido (1 como está dibujada, 2 al revés), si es anillo, y los puntos en 1e-7 grados por diferencias. */
type PackedWay = [id: number, kind: number, oneway: number, ring: number, points: number[]]
type PackedRing = [west: number, south: number, east: number, north: number, ways: number[]]
export interface PackedZone { kinds: string[]; ways: PackedWay[]; rings: PackedRing[] }

export interface SavedRoundabout {
  /** Casillas del mapa que pisa. */
  tiles: string[]
  ways: OsmElement[]
}

const UNITS = 1e7

export function unpackZone({ kinds, ways, rings }: PackedZone): SavedRoundabout[] {
  const elements = ways.map(([id, kind, oneway, ring, points]): OsmElement => {
    let [lon, lat] = [0, 0]
    const geometry = Array.from({ length: points.length / 2 }, (_, index) => {
      lon += points[index * 2]
      lat += points[index * 2 + 1]
      return { lon: lon / UNITS, lat: lat / UNITS }
    })
    return {
      type: 'way', id, geometry,
      tags: { highway: kinds[kind], ...(oneway ? { oneway: oneway === 1 ? 'yes' : '-1' } : {}), ...(ring ? { junction: 'roundabout' } : {}) },
    }
  })
  return rings.map(([west, south, east, north, own]) => ({
    tiles: [...new Set([west, east].flatMap((lon) => [south, north].map((lat) => tileAt(lon / UNITS, lat / UNITS))))],
    ways: own.map((index) => elements[index]),
  }))
}

let zone: Promise<SavedRoundabout[]> | null = null

/** Si no se puede leer, la app sigue como si no las llevara. */
export function savedRoundabouts(): Promise<SavedRoundabout[]> {
  zone ??= import('./zoneRoundabouts.json').then((file) => unpackZone(file.default as unknown as PackedZone)).catch(() => {
    zone = null
    return []
  })
  return zone
}

/** Las de este tramo que lo descargado no cubre: lo recién bajado manda, por si han cambiado la rotonda. */
export function roundaboutsMissing(saved: readonly SavedRoundabout[], wanted: ReadonlySet<string>, known: ReadonlySet<string>): OsmElement[] {
  return [...new Set(saved.filter(({ tiles }) => tiles.some((tile) => wanted.has(tile)) && !tiles.every((tile) => known.has(tile))).flatMap(({ ways }) => ways))]
}
