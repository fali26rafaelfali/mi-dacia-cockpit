import { describe, expect, test, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { CAR_IDS } from '../../core/cars'
import { buildDriveRoute, distanceBetween } from './route'
import { CABIN, CABIN_PLACES, CABIN_PX, cabinLayout, enterSeat, leaveSeat, placeFlatOn, placeOn, seatCamera, steeringFor } from './seatView'
import type { Coordinate } from './types'
import { moveCoordinate } from './vehicleMotion'

const HERE: Coordinate = [-5.35, 36.17]

test.each([[1004, 524], [1260, 640], [1900, 900], [390, 440], [740, 440]])('en una pantalla de %i×%i el mapa queda detrás de todos los cristales, con el horizonte en su sitio', (width, height) => {
  const { image, map, fovDeg } = cabinLayout(width, height)
  // El interior llena la pantalla sin deformarse.
  expect(image.width / image.height).toBeCloseTo(16 / 9, 5)
  expect(image.left).toBeLessThanOrEqual(.001)
  expect(image.top).toBeLessThanOrEqual(.001)
  expect(image.left + image.width).toBeGreaterThanOrEqual(width - .001)
  expect(image.top + image.height).toBeGreaterThanOrEqual(height - .001)
  // El centro del mapa es el punto de fuga de la imagen.
  expect(map.left + map.width / 2).toBeCloseTo(image.left + image.width / 2, 5)
  expect(map.top + map.height / 2).toBeCloseTo(image.top + image.height * CABIN.horizon, 5)
  expect(map.left).toBeLessThanOrEqual(.001)
  expect(map.top).toBeLessThanOrEqual(.001)
  expect(map.left + map.width).toBeGreaterThanOrEqual(width - .001)
  expect(map.top + map.height).toBeGreaterThanOrEqual(Math.min(height, image.top + image.height * CABIN.glassBottom) - .001)
  // Y los dos se ven con la misma lente.
  expect(map.height / 2 / Math.tan(fovDeg * Math.PI / 360)).toBeCloseTo(CABIN.focal * image.width, 3)
})

test('los relojes y el volante caen en la imagen donde dice Blender', () => {
  const on = (matrix: string, x: number, y: number) => {
    const m = matrix.slice(9, -1).split(',').map(Number)
    const w = m[3] * x + m[7] * y + m[15]
    return [(m[0] * x + m[4] * y + m[12]) / w / CABIN_PX.width, (m[1] * x + m[5] * y + m[13]) / w / CABIN_PX.height]
  }
  const cluster = placeOn(CABIN_PLACES.dacia.cluster, 492, 200)
  expect(on(cluster, 0, 0)[0]).toBeCloseTo(.3446, 3)
  expect(on(cluster, 0, 0)[1]).toBeCloseTo(.6086, 3)
  const [right, bottom] = on(cluster, 492, 200)
  expect(right).toBeCloseTo((.21016 - .012178 + .344579) / (.036339 - .027574 + 1), 4)
  expect(bottom).toBeCloseTo((.013445 + .126654 + .608621) / (.036339 - .027574 + 1), 4)
})

test.each(CAR_IDS.flatMap((car) => [['los relojes', car, CABIN_PLACES[car].cluster, 492, 200], ['la pantalla', car, CABIN_PLACES[car].screen, 400, 240]] as const))('%s del %s van sin perspectiva, que en Chrome afina las líneas, y casi en el mismo sitio', (_, _car, place, width, height) => {
  const flat = placeFlatOn(place, width, height)
  expect(flat).toMatch(/^matrix\(/)
  const m = flat.slice(7, -1).split(',').map(Number)
  const [a, b, c, d, e, f, g, h] = place
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .5]]) {
    const depth = g * u + h * v + 1
    const x = m[0] * u * width + m[2] * v * height + m[4] - (a * u + b * v + c) / depth * CABIN_PX.width
    const y = m[1] * u * width + m[3] * v * height + m[5] - (d * u + e * v + f) / depth * CABIN_PX.height
    expect(Math.hypot(x, y)).toBeLessThan(3)
  }
})

describe('la cámara', () => {
  const view = { fovDeg: 40, heightPx: 400 }

  test('se pone en los ojos del conductor, a la izquierda del coche', () => {
    const camera = seatCamera(HERE, 0, 12, 0, view)
    expect(camera.pitch).toBeCloseTo(90, 0)
    expect(camera.bearing).toBe(CABIN.yawDeg)
    const eye = moveCoordinate(camera.center, camera.bearing + 180, 60)
    expect(distanceBetween(eye, HERE)).toBeCloseTo(.4, 1)
    expect(eye[0]).toBeLessThan(HERE[0])
    expect(camera.elevation).toBeCloseTo(13.45, 2)
  })

  test('nunca queda a 90 grados justos, que cuelga el mapa', () => {
    for (const slope of [0, .01, -.01, .049, -.049]) expect(Math.abs(seatCamera(HERE, 0, 12, slope, view).pitch - 90)).toBeGreaterThan(.049)
  })

  test('cuesta arriba mira más alto y sigue a la misma altura sobre el suelo', () => {
    const camera = seatCamera(HERE, 90, 12, 6, view)
    expect(camera.pitch).toBe(96)
    expect(camera.elevation - 60 * Math.sin(6 * Math.PI / 180)).toBeCloseTo(13.4, 5)
  })
})

test('el volante gira lo que giraría de verdad', () => {
  expect(steeringFor(0)).toBe(0)
  // Una rotonda de 15 m de radio pide media vuelta larga; una curva de 200 m, casi nada.
  const roundabout = steeringFor(180 / Math.PI / 15)
  expect(roundabout).toBeGreaterThan(130)
  expect(roundabout).toBeLessThan(180)
  expect(steeringFor(180 / Math.PI / 200)).toBeLessThan(15)
  expect(steeringFor(-180 / Math.PI / 15)).toBeCloseTo(-roundabout, 5)
  expect(steeringFor(60)).toBeLessThanOrEqual(430)
})

test('al salir el mapa queda como estaba', () => {
  const layers = [
    { id: 'road_minor_casing', type: 'line', 'source-layer': 'transportation' }, { id: 'road_minor', type: 'line', 'source-layer': 'transportation' },
    { id: 'road_major_rail', type: 'line', 'source-layer': 'transportation' }, { id: 'label_town', type: 'symbol', 'source-layer': 'place' },
    { id: 'poi_r1', type: 'symbol', 'source-layer': 'poi', layout: { visibility: 'none' } }, { id: 'signs', type: 'symbol' },
  ]
  const paint: Record<string, unknown> = { road_minor_casing: '#aaa49c', road_minor: '#fff', road_major_rail: '#bbb' }
  const shown: Record<string, string> = {}
  const limits = { pitch: 75, fov: 36.87, clamped: true }
  const map = {
    getStyle: () => ({ layers }), getLayer: () => undefined,
    getPaintProperty: (id: string) => paint[id], setPaintProperty: (id: string, _: string, value: unknown) => { paint[id] = value },
    setLayoutProperty: (id: string, _: string, value: string) => { shown[id] = value },
    getMaxPitch: () => limits.pitch, setMaxPitch: (value: number) => { limits.pitch = value },
    getVerticalFieldOfView: () => limits.fov, setVerticalFieldOfView: (value: number) => { limits.fov = value },
    setCenterClampedToGround: (value: boolean) => { limits.clamped = value }, dragPan: { enable: vi.fn(), disable: vi.fn() },
  } as unknown as MapLibreMap
  const route = buildDriveRoute([HERE, moveCoordinate(HERE, 0, 500)], 'osrm')
  enterSeat(map, route)
  // Entrar dos veces no puede tomar por normal lo que ya estaba cambiado.
  enterSeat(map, route)
  expect(limits.pitch).toBeGreaterThan(99)
  expect(limits.clamped).toBe(false)
  // El asfalto ya es el mismo dentro y fuera.
  expect(paint.road_minor).toBe('#fff')
  expect(paint.road_major_rail).toBe('#bbb')
  expect(shown).toEqual({ label_town: 'none' })
  leaveSeat(map, route)
  expect(limits).toEqual({ pitch: 75, fov: 36.87, clamped: true })
  expect(paint).toEqual({ road_minor_casing: '#aaa49c', road_minor: '#fff', road_major_rail: '#bbb' })
  expect(shown).toEqual({ label_town: 'visible' })
})
