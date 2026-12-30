import type { CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { landscapeLight } from './landscapeLight'
import { RainLayer, type Weather } from './rainLayer'
import { SWEEP_RAD, watchWipers } from './wipers'

const DRY: Weather = { strength: 0, snow: false, wind: [0, 0], wetness: 0, spots: [], reachM: 1_500, driving: true }
const POURING: Weather = { ...DRY, strength: 1, wetness: 1 }

/** Una tarjeta gráfica de mentira que solo cuenta lo que se le manda dibujar. */
function fakeGl() {
  const drawn: number[] = []
  const known: Record<string, unknown> = {
    canvas: { width: 800, height: 600 }, drawingBufferWidth: 800, drawingBufferHeight: 600,
    getShaderParameter: () => true, getProgramParameter: (_: unknown, name: string) => name === 'ACTIVE_UNIFORMS' ? 0 : true, getUniformLocation: (_: unknown, name: string) => name,
    drawArraysInstanced: (_mode: unknown, _first: number, _count: number, instances: number) => { drawn.push(instances) }, drawArrays: () => { drawn.push(1) },
  }
  const gl = new Proxy(known, { get: (target, name: string) => name in target ? target[name] : name === name.toUpperCase() ? name : () => ({}) })
  return { gl: gl as unknown as WebGL2RenderingContext, drawn }
}

/** Cámara a unos 60 m del suelo mirando hacia abajo, en metros de MapLibre alrededor del centro. */
function setUp() {
  const { gl, drawn } = fakeGl()
  const map = { getZoom: () => 18, getCenter: () => ({ lng: 10, lat: 50 }), getCenterElevation: () => 0, getPitch: () => 40, getBearing: () => 0, queryTerrainElevation: () => 0, triggerRepaint: vi.fn(), on: vi.fn(), once: vi.fn(), getPixelRatio: () => 1 }
  const layer = new RainLayer('rain')
  layer.onAdd(map as unknown as MapLibreMap, gl)
  layer.setLight(landscapeLight({ isDay: true, code: 65, fog: false, rain: 1 }, 12))
  const matrix = [2, 0, 0, 0, 0, 0, -1, -1, 0, 2, 0, 0, 0, 0, 60, 60]
  const render = (projectionTransition = 0) => layer.render(gl, { defaultProjectionData: { mainMatrix: matrix, projectionTransition }, farZ: 1_000, fov: .6 } as unknown as CustomRenderMethodInput)
  /** Tantos segundos de imágenes; devuelve lo que se dibujó en la última. */
  const play = (seconds: number, transition = 0) => {
    for (let frame = 0; frame < seconds * 30; frame += 1) { drawn.length = 0; vi.advanceTimersByTime(1_000 / 30); render(transition) }
    return [...drawn]
  }
  return { layer, map, play }
}

beforeEach(() => { vi.useFakeTimers({ now: 5_000 }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

test('sin lluvia no dibuja ni pide imágenes', () => {
  const { layer, map, play } = setUp()
  layer.setWeather(DRY)
  expect(play(1)).toEqual([])
  vi.advanceTimersByTime(5_000)
  expect(map.triggerRepaint).not.toHaveBeenCalled()
})

test('empieza a llover poco a poco y acaba en toda su fuerza', () => {
  const { layer, play } = setUp()
  layer.setWeather(POURING)
  const [early, later, full] = [Math.max(0, ...play(.5)), Math.max(...play(3)), Math.max(...play(20))]
  expect(early).toBeLessThan(later / 2)
  expect(full).toBeGreaterThan(later)
})

test('al escampar deja de dibujar gotas, y con el suelo ya seco no hace nada', () => {
  const { layer, map, play } = setUp()
  layer.setWeather(POURING)
  play(15)
  layer.setWeather(DRY)
  expect(Math.max(...play(30))).toBeLessThan(600)
  play(300)
  expect(play(1)).toEqual([])
  map.triggerRepaint.mockClear()
  vi.advanceTimersByTime(5_000)
  expect(map.triggerRepaint).not.toHaveBeenCalled()
})

test('con el coche parado pide sus propias imágenes, y en pausa deja de pedirlas al rato', () => {
  const { layer, map, play } = setUp()
  layer.setWeather(POURING)
  play(20)
  map.triggerRepaint.mockClear()
  vi.advanceTimersByTime(60)
  expect(map.triggerRepaint).toHaveBeenCalled()
  layer.setWeather({ ...POURING, driving: false })
  play(10)
  expect(Math.max(...play(1))).toBeGreaterThan(1_000)
  play(20)
  map.triggerRepaint.mockClear()
  vi.advanceTimersByTime(5_000)
  expect(map.triggerRepaint).not.toHaveBeenCalled()
  // Que le repitan el mismo tiempo cada poco no es motivo para dibujar.
  layer.setWeather({ ...POURING, driving: false, spots: [] })
  layer.setWeather({ ...POURING, driving: false, strength: .999 })
  expect(map.triggerRepaint).not.toHaveBeenCalled()
  // Al volver a arrancar vuelve a llover.
  layer.setWeather(POURING)
  expect(Math.max(...play(6))).toBeGreaterThan(1_000)
})

test('con movimiento reducido no hay gotas en el aire ni imágenes de más', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { layer, map, play } = setUp()
  layer.setWeather(POURING)
  play(40)
  expect(Math.max(0, ...play(1))).toBeLessThan(50)
  map.triggerRepaint.mockClear()
  vi.advanceTimersByTime(5_000)
  expect(map.triggerRepaint).not.toHaveBeenCalled()
})

test('en la bola del mundo no llueve', () => {
  const { layer, play } = setUp()
  layer.setWeather(POURING)
  play(5)
  expect(play(1, 1)).toEqual([])
})

test('los limpiaparabrisas solo se mueven dentro del coche y al salir quedan en su sitio', () => {
  const { layer, play } = setUp()
  const angles: number[] = []
  const stop = watchWipers((angle) => angles.push(angle))
  layer.setWeather(POURING)
  play(15)
  expect(Math.max(...angles)).toBe(0)
  layer.setInside(true)
  play(5)
  expect(Math.max(...angles)).toBeGreaterThan(SWEEP_RAD * .9)
  layer.setInside(false)
  expect(angles.at(-1)).toBe(0)
  stop()
})

test('si se pierde la tarjeta gráfica no queda nada en marcha', () => {
  const { layer, map, play } = setUp()
  layer.setWeather(POURING)
  play(10)
  layer.forget()
  map.triggerRepaint.mockClear()
  vi.advanceTimersByTime(5_000)
  expect(map.triggerRepaint).not.toHaveBeenCalled()
  expect(play(1)).toEqual([])
})
