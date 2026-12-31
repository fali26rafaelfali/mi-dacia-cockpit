import { expect, test } from 'vitest'
import { buildDriveRoute } from '../map/route'
import type { Coordinate } from '../map/types'
import { cameraAhead, camerasOnRoute, nextCamera, readCamera, warnAheadM, type Camera } from './cameras'

/** Unos nueve kilómetros rectos hacia el este. */
const EAST = buildDriveRoute([[-5.40, 36.23], [-5.30, 36.23]], 'fallback')
const WEST = buildDriveRoute([[-5.30, 36.23], [-5.40, 36.23]], 'fallback')
/** Un radar a la altura de esa longitud, los metros que se digan al norte de la ruta. */
const camera = (longitude: number, northM: number, patch: Partial<Camera> = {}): Camera => ({ at: [longitude, 36.23 + northM / 111_195], headingDeg: 90, dual: true, road: 'A-7', ...patch })
const found = (route: typeof EAST, ...cameras: Camera[]) => camerasOnRoute(route, cameras).map(({ atM, sure }) => [Math.round(atM / 100) / 10, sure])

test('avisa del radar que vigila este sentido y no del que mira a los que vienen de frente', () => {
  expect(found(EAST, camera(-5.35, 8))).toEqual([[4.5, true]])
  expect(found(WEST, camera(-5.35, 20))).toEqual([])
  // La lista dice que es del otro lado, pero está encima de esta calzada.
  expect(found(WEST, camera(-5.35, 3))).toEqual([[4.5, false]])
  // En una carretera de un carril por sentido no hay duda: manda la lista.
  expect(found(WEST, camera(-5.35, 3, { dual: false }))).toEqual([])
})

test('sin saber el sentido decide por la calzada en la que está', () => {
  const unknown = { headingDeg: null }
  expect(found(EAST, camera(-5.35, 8, unknown))).toEqual([[4.5, true]])
  expect(found(EAST, camera(-5.35, 20, unknown))).toEqual([[4.5, false]])
  expect(found(EAST, camera(-5.35, 38, unknown))).toEqual([])
  expect(found(EAST, camera(-5.35, 8, { ...unknown, dual: false }))).toEqual([[4.5, false]])
})

test('el de otra carretera no cuenta, y varios en el mismo sitio son uno', () => {
  expect(found(EAST, camera(-5.35, 70))).toEqual([])
  expect(found(EAST, camera(-5.35, 20, { headingDeg: null }), camera(-5.3495, 8), camera(-5.33, 8))).toEqual([[4.5, true], [6.3, true]])
})

test('el de tramo solo vale si se entra por el principio', () => {
  const section = camera(-5.38, 6, { headingDeg: null, section: { end: [-5.36, 36.23] as Coordinate, lengthM: 1_800 } })
  const [ours] = camerasOnRoute(EAST, [section])
  expect(ours.sure).toBe(true)
  expect(ours.atM / 1000).toBeCloseTo(1.79, 1)
  expect(ours.lengthM! / 1000).toBeCloseTo(1.79, 1)
  expect(camerasOnRoute(WEST, [section])).toEqual([])
  // Si se sale antes del final, no se llega a medir nada.
  expect(camerasOnRoute(buildDriveRoute([[-5.40, 36.23], [-5.37, 36.23], [-5.37, 36.30]], 'fallback'), [section])).toEqual([])
})

test('yendo y volviendo por la misma carretera solo cuenta a la ida', () => {
  const thereAndBack = buildDriveRoute([[-5.40, 36.23], [-5.30, 36.23], [-5.40, 36.23]], 'fallback')
  expect(found(thereAndBack, camera(-5.35, 12, { dual: false }))).toEqual([[4.5, true]])
})

test('avisa con más sitio cuanto más deprisa se va', () => {
  expect([120, 90, 70, 50].map(warnAheadM)).toEqual([1_000, 1_000, 500, 300])
  const cameras = camerasOnRoute(EAST, [camera(-5.38, 5), camera(-5.35, 5)])
  expect(nextCamera(cameras, 700, 1_000)).toBeUndefined()
  expect(nextCamera(cameras, 900, 1_000)).toBe(cameras[0])
  expect(nextCamera(cameras, cameras[0].atM + 1, 1_000)).toBeUndefined()
})

test('fuera de la ruta mira lo que queda delante, nunca detrás ni a un lado', () => {
  const here: Coordinate = [-5.36, 36.23]
  const cameras = [camera(-5.35, 0)]
  expect(cameraAhead(cameras, here, 90, 1_000)).toMatchObject({ road: 'A-7', section: false })
  expect(cameraAhead(cameras, here, 90, 500)).toBeNull()
  expect(cameraAhead(cameras, here, 270, 1_000)).toBeNull()
  expect(cameraAhead(cameras, here, 0, 1_000)).toBeNull()
  // Vigila a los que vienen de frente.
  expect(cameraAhead([camera(-5.35, 0, { headingDeg: 270 })], here, 90, 1_000)).toBeNull()
})

test('lee las filas del archivo', () => {
  expect(readCamera([-5.35, 36.23, null, 1, 'A-7'])).toEqual({ at: [-5.35, 36.23], headingDeg: null, dual: true, road: 'A-7' })
  expect(readCamera([-5.35, 36.23, 90, 0, 'N-340', -5.30, 36.24, 4_500]).section).toEqual({ end: [-5.30, 36.24], lengthM: 4_500 })
})
