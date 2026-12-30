import type { Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { landscapeLight } from './landscapeLight'
import { SlopePainter } from './reliefSlopes'

const clear = landscapeLight({ isDay: true, code: 0, fog: false }, 12)
const cloudy = landscapeLight({ isDay: true, code: 3, fog: false }, 12)
const night = landscapeLight({ isDay: false, code: 0, fog: false }, 23)

/** Un mapa de mentira que recuerda qué laderas hay y cuánto se ve cada una. */
function fakeMap() {
  const order = ['background', 'terrain-slopes', 'water', 'road']
  const sources = new Set<string>()
  const opacity = new Map<string, number>()
  const history: Record<string, number>[] = []
  const setTiles = vi.fn()
  let loaded = false
  const map = {
    getLayersOrder: () => [...order], getLayer: (id: string) => order.includes(id) ? { id } : undefined,
    addLayer: (layer: { id: string; paint: Record<string, number> }, before?: string) => { order.splice(before ? order.indexOf(before) : order.length, 0, layer.id); opacity.set(layer.id, layer.paint['raster-opacity']) },
    removeLayer: (id: string) => { order.splice(order.indexOf(id), 1); opacity.delete(id) },
    addSource: (id: string) => sources.add(id), removeSource: (id: string) => sources.delete(id), getSource: (id: string) => sources.has(id) ? { setTiles } : undefined,
    setPaintProperty: (id: string, _: string, value: number) => { opacity.set(id, value); history.push(Object.fromEntries(opacity)) },
    setLayoutProperty: vi.fn(), setSourceTileLodParams: vi.fn(), isSourceLoaded: () => loaded, once: vi.fn(),
  }
  return { map: map as unknown as MapLibreMap, order, sources, opacity, history, setTiles, load: (value = true) => { loaded = value } }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', class { postMessage = vi.fn(); terminate = vi.fn() })
  vi.stubGlobal('OffscreenCanvas', class {})
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const install = () => {
  const fake = fakeMap()
  const painter = new SlopePainter(fake.map, () => null)
  expect(painter.install(clear)).toBe(true)
  return { ...fake, painter }
}

test('al cambiar la luz las laderas de antes siguen enteras hasta que están las nuevas', () => {
  const { painter, order, opacity, load } = install()
  painter.setLight(cloudy)
  vi.advanceTimersByTime(3_000)
  expect([opacity.get('terrain-slopes'), opacity.get('terrain-slopes-next')]).toEqual([1, 0])
  load()
  vi.advanceTimersByTime(3_000)
  expect(order).toEqual(['background', 'terrain-slopes-next', 'water', 'road'])
  expect(opacity.get('terrain-slopes-next')).toBe(1)
})

test('se funden sin que el monte se aclare ni se oscurezca por el camino', () => {
  const { painter, history, load } = install()
  load()
  painter.setLight(cloudy)
  vi.advanceTimersByTime(3_000)
  expect(history.length).toBeGreaterThan(8)
  // Lo que tapan las dos juntas, con laderas que tapan un 85 %.
  for (const { 'terrain-slopes': before, 'terrain-slopes-next': after } of history.filter((_, index) => index % 2 === 1)) {
    expect(1 - (1 - .85 * before) * (1 - .85 * after)).toBeCloseTo(.85, 2)
  }
})

test('por mucho que cambie la luz mientras tanto, solo se repintan una vez más', () => {
  const { painter, sources, setTiles, load } = install()
  const add = vi.spyOn(sources, 'add')
  painter.setLight(cloudy)
  for (const light of [night, clear, night, clear, night]) { vi.advanceTimersByTime(200); painter.setLight(light) }
  load()
  vi.advanceTimersByTime(10_000)
  expect(add).toHaveBeenCalledTimes(2)
  expect(setTiles).not.toHaveBeenCalled()
  expect(sources.size).toBe(1)
  // Con la misma luz no se hace nada.
  painter.setLight(night)
  vi.advanceTimersByTime(3_000)
  expect(add).toHaveBeenCalledTimes(2)
})

test('en marcha siempre falta alguna: no se espera para siempre', () => {
  const { painter, order } = install()
  painter.setLight(cloudy)
  vi.advanceTimersByTime(12_000)
  expect(order).toContain('terrain-slopes-next')
  expect(order).not.toContain('terrain-slopes')
})

test('con la foto del satélite no se funde nada, y el detalle vale para las dos', () => {
  const { map, painter, order, setTiles, load } = install()
  painter.show(false)
  painter.setLight(cloudy)
  expect(setTiles).toHaveBeenCalledOnce()
  expect(order.filter((id) => id.startsWith('terrain'))).toHaveLength(1)
  painter.show(true)
  painter.setLevels(8)
  painter.setLight(clear)
  expect(vi.mocked(map.setSourceTileLodParams)).toHaveBeenLastCalledWith(8, 3, 'terrain-painted-next')
  load()
  vi.advanceTimersByTime(3_000)
  expect(painter.present).toBe(true)
})
