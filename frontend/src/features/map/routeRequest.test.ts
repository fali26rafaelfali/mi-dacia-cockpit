import { afterEach, expect, test, vi } from 'vitest'
import { fetchDemoRoute, NoRoadError } from './route'
import type { Coordinate } from './types'

const FROM: Coordinate = [10, 50]
const TO: Coordinate = [10.02, 50]
const reply = (startGapM = 5) => new Response(JSON.stringify({ code: 'Ok', waypoints: [{ distance: startGapM }, { distance: 2 }], routes: [{ geometry: { coordinates: [FROM, TO] }, legs: [] }] }))
const service = (answer: (url: string) => Response) => {
  const ask = vi.fn(async (url: string) => answer(url))
  vi.stubGlobal('fetch', ask)
  return () => ask.mock.calls.map(([url]) => url.split('steps=true')[1])
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

test('con rumbo pide salir hacia donde va el coche, y sin él pregunta como siempre', async () => {
  const asked = service(() => reply())
  await fetchDemoRoute(FROM, TO, undefined, 359.7)
  await fetchDemoRoute(FROM, TO)
  expect(asked()).toEqual(['&bearings=0,60;', ''])
})

test('si en esa dirección no hay calle, o está lejos, vale cualquiera', async () => {
  for (const wrong of [() => new Response(JSON.stringify({ code: 'NoSegment' }), { status: 400 }), () => reply(120)]) {
    const asked = service((url) => url.includes('bearings') ? wrong() : reply())
    await expect(fetchDemoRoute(FROM, TO, undefined, 90)).resolves.toMatchObject({ source: 'osrm' })
    expect(asked()).toEqual(['&bearings=90,60;', ''])
  }
})

test('sin red falla enseguida, preguntando una sola vez a cada servidor', async () => {
  const ask = vi.fn(async () => { throw new TypeError('sin red') })
  vi.stubGlobal('fetch', ask)
  await expect(fetchDemoRoute(FROM, TO, undefined, 90)).rejects.toThrow('sin red')
  expect(ask).toHaveBeenCalledTimes(2)
})

const RESERVE = 'https://valhalla1.openstreetmap.de/'
const hosts = (urls: string[]) => urls.map((url) => url.startsWith(RESERVE) ? 'reserva' : 'principal')

test('si el servidor de rutas se cae contesta el de reserva, y durante un rato se empieza por él', async () => {
  vi.useFakeTimers()
  const urls: string[] = []
  let mainDown = true
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (mainDown && !url.startsWith(RESERVE)) return new Response('', { status: 503 })
    return reply()
  }))
  const asked = async () => { urls.length = 0; await fetchDemoRoute(FROM, TO); return hosts(urls) }
  await expect(fetchDemoRoute(FROM, TO, undefined, 359.7)).resolves.toMatchObject({ source: 'osrm' })
  const { locations, format } = JSON.parse(new URL(urls.at(-1)!).searchParams.get('json')!)
  expect(locations).toEqual([{ lon: 10, lat: 50, heading: 0, heading_tolerance: 60 }, { lon: 10.02, lat: 50 }])
  expect(format).toBe('osrm')

  expect(await asked()).toEqual(['reserva'])
  mainDown = false
  vi.advanceTimersByTime(5 * 60_000)
  expect(await asked()).toEqual(['principal'])
  expect(await asked()).toEqual(['principal'])
})

test('un servidor colgado no deja sin ruta: a los 8 segundos se pregunta al otro', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn((url: string, { signal }: RequestInit) => url.startsWith(RESERVE)
    ? Promise.resolve(reply())
    : new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))) })))
  const route = fetchDemoRoute(FROM, TO)
  await vi.advanceTimersByTimeAsync(8_000)
  await expect(route).resolves.toMatchObject({ source: 'osrm' })
  vi.advanceTimersByTime(5 * 60_000)
})

test('si no hay carretera, o se cancela, no se molesta al de reserva', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.now() + 3_600_000)
  const ask = vi.fn(async () => new Response(JSON.stringify({ code: 'NoRoute' }), { status: 400 }))
  vi.stubGlobal('fetch', ask)
  await expect(fetchDemoRoute(FROM, TO)).rejects.toBeInstanceOf(NoRoadError)
  expect(ask).toHaveBeenCalledTimes(1)

  const cancel = new AbortController()
  const slow = vi.fn((_: string, { signal }: RequestInit) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))) }))
  vi.stubGlobal('fetch', slow)
  const route = fetchDemoRoute(FROM, TO, cancel.signal)
  cancel.abort()
  await expect(route).rejects.toThrow()
  expect(slow).toHaveBeenCalledTimes(1)
})
