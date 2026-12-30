import { expect, test } from 'vitest'
import { metresPerPixel, seeThrough, symbolScale, type Lens } from './mapLens'
import type { Coordinate } from './types'

const CENTER: Coordinate = [10, 36.18]
const lens = (zoom: number, pitchDeg: number, bearingDeg: number, topPx: number, elevationM: number): Lens => ({
  center: CENTER, elevationM, metresPerPixel: metresPerPixel(zoom, CENTER[1]), x: 236, y: (522 + topPx) / 2,
  focalPx: 522 / 2 / Math.tan(36.86989764584402 * Math.PI / 360), pitchDeg, bearingDeg,
})

/** Lo que dio `map.project` de MapLibre 6.9 en un mapa de 472×522 con el relieve puesto. */
const measured: { lens: Lens; points: { offset: [number, number]; heightM: number; x: number; y: number }[] }[] = [
  { lens: lens(19, 58, -56, 146, 8.8386), points: [
    { offset: [.0002, .0001], heightM: 9.2197, x: 409.91, y: 372.54 },
    { offset: [-.0004, .0002], heightM: 8.7591, x: 226.14, y: 199.8 },
    { offset: [.0001, -.0003], heightM: 8.7565, x: -9.62, y: 484.8 },
  ] },
  { lens: lens(15.5, 72, 120, 146, 8.8461), points: [
    { offset: [.0022627417, .0011313708], heightM: 6.7645, x: 95.66, y: 312.04 },
    { offset: [-.0045254834, .0022627417], heightM: 27.0106, x: 216.88, y: 502.22 },
  ] },
  { lens: lens(18.3, 0, 30, 0, 8.8386), points: [
    { offset: [.000324901, .0001624505], heightM: 9.5543, x: 319.35, y: 105.71 },
    { offset: [-.0006498019, .000324901], heightM: 8.8903, x: -114.8, y: 250.12 },
  ] },
]

test('coloca los puntos donde los pone MapLibre, con giro, inclinación, márgenes y relieve', () => {
  for (const { lens: camera, points } of measured) {
    for (const { offset, heightM, x, y } of points) {
      const seen = seeThrough(camera, [CENTER[0] + offset[0], CENTER[1] + offset[1]], heightM)
      expect(Math.abs(seen.x - x)).toBeLessThan(2)
      expect(Math.abs(seen.y - y)).toBeLessThan(2)
    }
  }
})

test('lo de cerca se agranda, lo de lejos se encoge y lo de detrás no se ve', () => {
  const camera = lens(19, 58, 0, 146, 0)
  const [near, far, behind] = [-.0005, .001, -.005].map((north) => seeThrough(camera, [CENTER[0], CENTER[1] + north], 0).ratio)
  expect(near).toBeGreaterThan(1)
  expect(far).toBeLessThan(1)
  expect(behind).toBe(0)
  expect(symbolScale(1)).toBe(1)
  expect(symbolScale(.5)).toBe(.75)
})
