import type { EnvironmentalLabel } from '../../core/types'
import type { Coordinate, DriveRoute } from '../map/types'

/** Zonas de bajas emisiones por las que pasa la ruta y si el coche que se lleva puede entrar. */

export interface Zone {
  name: string
  /** Las etiquetas que tienen restricciones. Null si su ayuntamiento no lo ha dejado claro en la lista de la DGT. */
  banned: EnvironmentalLabel[] | null
  /** «laborables de 7:00 a 20:00». Sin esto es a todas horas. */
  hours?: string
  /** Desde cuándo (AAAA-MM-DD). */
  from?: string
  note?: string
  /** Contornos. Uno dentro de otro es un hueco. */
  rings: Coordinate[][]
}

export interface ZoneOnRoute {
  zone: Zone
  /** Metros de la ruta en los que se entra. */
  fromM: number
  access: ZoneAccess
}

/** `no`: sin etiqueta y ahí no se entra. `check`: no está claro, hay que mirarlo. */
export type ZoneAccess = 'no' | 'check' | 'ok'

/** Ir por la calle que hace de límite no es entrar. */
const SHORTEST_M = 40
/** Si la ruta ya empieza dentro, no se va a entrar. */
const ALREADY_INSIDE_M = 20

export function isInside(rings: readonly (readonly Coordinate[])[], [x, y]: Coordinate): boolean {
  let inside = false
  for (const ring of rings) for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [ax, ay] = ring[index]
    const [bx, by] = ring[previous]
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/** Con una etiqueta B o C en la lista no siempre está prohibido (a veces es solo aparcar o parte del día): se avisa para que lo mire. */
export function zoneAccess({ banned, note }: Pick<Zone, 'banned' | 'note'>, label: EnvironmentalLabel | undefined): ZoneAccess {
  if (label === '0' && !note) return 'ok'
  if (note || !banned || !label) return 'check'
  if (!banned.includes(label)) return 'ok'
  return label === 'none' ? 'no' : 'check'
}

export const isInForce = ({ from }: Pick<Zone, 'from'>, now: number) => !from || Date.parse(from) <= now

/** Las zonas en las que se entra, en orden. */
export function zonesOnRoute({ points }: Pick<DriveRoute, 'points'>, zones: readonly Zone[], label: EnvironmentalLabel | undefined, now: number): ZoneOnRoute[] {
  const box = (coordinates: readonly Coordinate[]) => coordinates.reduce(([west, south, east, north], [x, y]) => [Math.min(west, x), Math.min(south, y), Math.max(east, x), Math.max(north, y)], [Infinity, Infinity, -Infinity, -Infinity])
  const [west, south, east, north] = box(points.map(({ coordinate }) => coordinate))
  return zones.flatMap((zone) => {
    if (!isInForce(zone, now)) return []
    const [zoneWest, zoneSouth, zoneEast, zoneNorth] = box(zone.rings.flat())
    if (zoneWest > east || zoneEast < west || zoneSouth > north || zoneNorth < south) return []
    let entered: number | null = null
    for (const { coordinate, distanceM } of points) {
      const [x, y] = coordinate
      const inside = x >= zoneWest && x <= zoneEast && y >= zoneSouth && y <= zoneNorth && isInside(zone.rings, coordinate)
      if (!inside) entered = null
      else if (entered === null) entered = distanceM
      else if (entered > ALREADY_INSIDE_M && distanceM - entered >= SHORTEST_M) return [{ zone, fromM: entered, access: zoneAccess(zone, label) }]
    }
    return []
  }).sort((a, b) => a.fromM - b.fromM)
}

/** Lo que se enseña de una zona en la que puede haber multa. */
export function describeZone({ zone, access }: ZoneOnRoute): string {
  if (zone.note) return zone.note
  const rule = access === 'no' ? 'Sin etiqueta hace falta permiso: multa de 200 €' : 'Mira si tu coche puede entrar: multa de 200 €'
  return zone.hours ? `${rule} (${zone.hours})` : rule
}
