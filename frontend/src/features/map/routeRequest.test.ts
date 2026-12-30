import { afterEach, expect, test, vi } from 'vitest'
import { fetchDemoRoute } from './route'
import type { Coordinate } from './types'

const FROM: Coordinate = [10, 50]
const TO: Coordinate = [10.02, 50]
const reply = (startGapM = 5) => new Response(JSON.stringify({ code: 'Ok', waypoints: [{ distance: startGapM }, { distance: 2 }], routes: [{ geometry: { coordinates: [FROM, TO] }, legs: [] }] }))
const service = (answer: (url: string) => Response) => {
  const ask = vi.fn(async (url: string) => answer(url))
  vi.stubGlobal('fetch', ask)
  return () => ask.mock.calls.map(([url]) => url.split('steps=true')[1])
}

afterEach(() => vi.unstubAllGlobals())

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

test('sin red falla enseguida, sin preguntar dos veces', async () => {
  const ask = vi.fn(async () => { throw new TypeError('sin red') })
  vi.stubGlobal('fetch', ask)
  await expect(fetchDemoRoute(FROM, TO, undefined, 90)).rejects.toThrow('sin red')
  expect(ask).toHaveBeenCalledTimes(1)
})
