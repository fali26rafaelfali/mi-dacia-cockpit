import { bearingBetween, distanceBetween } from '../map/route'
import type { Coordinate, DriveRoute, RoutePoint } from '../map/types'
import { angleBetween, routeHeading } from '../map/vehicleMotion'

/** Los radares fijos que publica la DGT y cuáles vigilan a quien va por la ruta. */

export interface Camera {
  /** En los de tramo, donde empieza. */
  at: Coordinate
  /** Hacia dónde van los que vigila. Null si con la lista no se puede saber. */
  headingDeg: number | null
  /** Está en una vía con los dos sentidos separados. */
  dual: boolean
  road: string
  /** Solo en los de tramo. */
  section?: { end: Coordinate; lengthM: number }
}

/** Longitud, latitud, rumbo, si hay calzadas separadas, carretera y, en los de tramo, el final y los metros. */
export type CameraRow = (number | string | null)[]

export const readCamera = ([longitude, latitude, headingDeg, dual, road, endLongitude, endLatitude, lengthM]: CameraRow): Camera => ({
  at: [longitude as number, latitude as number],
  headingDeg: headingDeg as number | null,
  dual: dual === 1,
  road: road as string,
  ...(lengthM !== undefined && { section: { end: [endLongitude as number, endLatitude as number] as Coordinate, lengthM: lengthM as number } }),
})

export interface CameraOnRoute {
  /** El mismo aunque se recalcule la ruta. */
  id: string
  /** Metros de la ruta en los que está, o en los que empieza el tramo. */
  atM: number
  road: string
  /** Falso si puede ser de los que vienen de frente. */
  sure: boolean
  /** Metros del tramo. Sin ellos es un radar normal. */
  lengthM?: number
}

/** Más lejos es de otra carretera. */
const NEAR_M = 45
/** El principio y el final de un tramo se apuntan con menos cuidado. */
const NEAR_SECTION_M = 70
/*
 * Con calzadas separadas, los del propio sentido caen casi encima de la línea y los del contrario al otro lado de la
 * mediana. Medido en diecisiete viajes: los propios, a 0–13 m; los contrarios, casi todos a más de 12.
 */
const OWN_SIDE_M = 12
const MEDIAN_M = 30
/** Dos cabinas tan juntas son la misma. */
const SAME_PLACE_M = 250
/** Al volver a pasar por el mismo sitio más tarde (ida y vuelta) cuenta otra vez. */
const ANOTHER_PASS_M = 500
/** Cuadrícula para no comparar cada radar con toda la ruta. */
const CELL_DEG = .02
const METRES_PER_DEGREE = 111_320

interface Pass { atM: number; offsetM: number }

const cellOf = (value: number, cellDeg: number) => Math.floor(value / cellDeg)
const cellKey = (x: number, y: number) => `${x}|${y}`

/** Los trozos de la ruta que caen en cada cuadro. */
export function indexRoute(points: readonly RoutePoint[], cellDeg = CELL_DEG): Map<string, number[]> {
  const cells = new Map<string, number[]>()
  for (let index = 1; index < points.length; index += 1) {
    const [longitude, latitude] = points[index].coordinate
    const key = cellKey(cellOf(longitude, cellDeg), cellOf(latitude, cellDeg))
    const cell = cells.get(key)
    if (cell) cell.push(index)
    else cells.set(key, [index])
  }
  return cells
}

/** Cada vez que la ruta pasa junto a un sitio, y a cuántos metros. */
export function passesNear(points: readonly RoutePoint[], cells: Map<string, number[]>, [longitude, latitude]: Coordinate, limitM: number, cellDeg = CELL_DEG): Pass[] {
  const x = cellOf(longitude, cellDeg)
  const y = cellOf(latitude, cellDeg)
  const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => cells.get(cellKey(x + dx, y + dy)) ?? [])).sort((a, b) => a - b)
  const metresPerLongitude = METRES_PER_DEGREE * Math.cos(latitude * Math.PI / 180)
  const passes: Pass[] = []
  for (const index of near) {
    const [from, to] = [points[index - 1], points[index]]
    const ax = (from.coordinate[0] - longitude) * metresPerLongitude
    const ay = (from.coordinate[1] - latitude) * METRES_PER_DEGREE
    const dx = (to.coordinate[0] - longitude) * metresPerLongitude - ax
    const dy = (to.coordinate[1] - latitude) * METRES_PER_DEGREE - ay
    const length = dx * dx + dy * dy
    const amount = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0
    const offsetM = Math.hypot(ax + dx * amount, ay + dy * amount)
    if (offsetM > limitM) continue
    const atM = from.distanceM + (to.distanceM - from.distanceM) * amount
    const last = passes.at(-1)
    if (!last || atM - last.atM > ANOTHER_PASS_M) passes.push({ atM, offsetM })
    else if (offsetM < last.offsetM) { last.atM = atM; last.offsetM = offsetM }
  }
  return passes
}

/** Si vigila a quien pasa por ahí en ese sentido. Null: al otro. */
function watches({ headingDeg, dual }: Camera, { offsetM }: Pass, travelDeg: number): { sure: boolean } | null {
  const turn = headingDeg === null ? null : Math.abs(angleBetween(headingDeg, travelDeg))
  if (turn !== null && turn <= 45) return { sure: !dual || offsetM <= MEDIAN_M }
  // La lista dice que es del otro sentido, pero está justo encima de esta calzada: mejor decirlo.
  if (turn !== null && turn >= 135) return dual && offsetM <= 8 ? { sure: false } : null
  if (!dual) return { sure: false }
  return offsetM <= OWN_SIDE_M ? { sure: true } : offsetM <= MEDIAN_M ? { sure: false } : null
}

/** Los radares que quedan en la ruta, en orden. */
export function camerasOnRoute({ points, distanceM }: Pick<DriveRoute, 'points' | 'distanceM'>, cameras: readonly Camera[]): CameraOnRoute[] {
  const cells = indexRoute(points)
  const found = cameras.flatMap((camera): CameraOnRoute[] => {
    const { at, road, section } = camera
    const id = `${road}|${at.join(',')}`
    if (section) {
      const starts = passesNear(points, cells, at, NEAR_SECTION_M)
      const ends = starts.length ? passesNear(points, cells, section.end, NEAR_SECTION_M) : []
      // Es de este sentido si se pasa antes por el principio que por el final, y sin haber salido de la carretera.
      return starts.flatMap(({ atM }) => {
        const end = ends.find((candidate) => candidate.atM > atM && Math.abs(candidate.atM - atM - section.lengthM) < section.lengthM * .3 + 300)
        return end ? [{ id, atM, road, sure: true, lengthM: end.atM - atM }] : []
      })
    }
    return passesNear(points, cells, at, NEAR_M).flatMap((pass) => {
      const around = Math.min(800, distanceM / 4)
      const watched = watches(camera, pass, routeHeading(points as RoutePoint[], pass.atM, around, around))
      return watched ? [{ id, atM: pass.atM, road, ...watched }] : []
    })
  }).sort((a, b) => a.atM - b.atM)
  const kept: CameraOnRoute[] = []
  for (const camera of found) {
    const last = kept.at(-1)
    if (!last || camera.lengthM !== undefined || last.lengthM !== undefined || camera.atM - last.atM > SAME_PLACE_M) kept.push(camera)
    else if (camera.sure && !last.sure) kept[kept.length - 1] = camera
  }
  return kept
}

/** Con cuántos metros se avisa: yendo deprisa hace falta más sitio. */
export const warnAheadM = (speedKph: number) => speedKph >= 85 ? 1_000 : speedKph >= 55 ? 500 : 300

/** El siguiente de la ruta, si ya está a tiro. */
export const nextCamera = (cameras: readonly CameraOnRoute[], distanceM: number, withinM: number) =>
  cameras.find(({ atM }) => atM > distanceM && atM - distanceM <= withinM)

/**
 * El que queda delante cuando el coche no va por la ruta: se mira en línea recta hacia donde va. Aquí no se sabe si la
 * carretera pasa por él, así que nunca es seguro.
 */
export function cameraAhead(cameras: readonly Camera[], here: Coordinate, courseDeg: number, withinM: number): { id: string; road: string; distanceM: number; section: boolean } | null {
  let best: { id: string; road: string; distanceM: number; section: boolean } | null = null
  for (const { at, headingDeg, road, section } of cameras) {
    // Descartar por latitud es mucho más barato que medir.
    if (Math.abs(at[1] - here[1]) * METRES_PER_DEGREE > withinM) continue
    const distanceM = distanceBetween(here, at)
    if (distanceM > (best?.distanceM ?? withinM)) continue
    if (Math.abs(angleBetween(courseDeg, bearingBetween(here, at))) > (distanceM > 300 ? 20 : 40)) continue
    if (headingDeg !== null && Math.abs(angleBetween(headingDeg, courseDeg)) >= 135) continue
    best = { id: `${road}|${at.join(',')}`, road, distanceM, section: section !== undefined }
  }
  return best
}
