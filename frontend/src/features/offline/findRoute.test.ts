import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Coordinate } from '../map/types'
import { findRoute } from './findRoute'
import type { SavedRoute } from './routePack'

const coordinates: Coordinate[] = Array.from({ length: 60 }, (_, index) => [-5 + index * .001, 37])
const to = { label: 'Destino', coordinate: coordinates[59] }
const saved: SavedRoute = {
  destination: to, stops: [], savedAt: 0, bytes: 1, distanceM: 5_000,
  raw: { coordinates, steps: [{ distanceM: 5_000, name: 'Guardada', type: 'depart', modifier: 'straight' }, { distanceM: 0, name: '', type: 'arrive', modifier: 'straight' }] },
}
const answer = () => Response.json({ code: 'Ok', routes: [{ geometry: { coordinates: [coordinates[10], coordinates[59]] }, legs: [{ steps: [
  { distance: 1, duration: 1, name: 'Nueva', maneuver: { type: 'depart' } }, { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive' } },
] }] }] })
const find = (signal = new AbortController().signal, pack: SavedRoute | null = saved) => findRoute({ from: coordinates[10], to, stops: [], avoidTolls: false, saved: pack, signal })
const road = async (route: ReturnType<typeof find>) => (await route).points[0].roadName

let online = true
beforeEach(() => {
  vi.useFakeTimers()
  online = true
  vi.stubGlobal('navigator', { get onLine() { return online } })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

test('con conexión se usa la recién calculada', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer()))
  expect(await road(find())).toBe('Nueva')
})

test('sin conexión, o si falla, se usa la guardada', async () => {
  const request = vi.fn(async () => { throw new TypeError('sin red') })
  vi.stubGlobal('fetch', request)
  expect(await road(find())).toBe('Guardada')
  request.mockClear()
  online = false
  expect(await road(find())).toBe('Guardada')
  expect(request).not.toHaveBeenCalled()
  await expect(find(undefined, null)).rejects.toThrow('sin red')
})

test('si el servidor no contesta no se le espera más de cinco segundos', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
  const found = road(find())
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await found).toBe('Guardada')
})

test('una petición cancelada no devuelve nada', async () => {
  vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) })))
  const controller = new AbortController()
  const found = expect(find(controller.signal)).rejects.toThrow()
  controller.abort()
  await vi.advanceTimersByTimeAsync(10_000)
  await found
})
