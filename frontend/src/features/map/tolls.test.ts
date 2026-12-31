import { afterEach, expect, test, vi } from 'vitest'
import { buildDriveRoute } from './route'
import { encodeLine, findTolls, joinStretches, splitRoute, tollLengthM, tollRoads, tollsAhead, tollsOnChunk } from './tolls'
import type { Coordinate } from './types'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

/** Una carretera inventada hacia el este. Un grado son unos 89 km a esta altura. */
const road = (degrees: number, step = .002): Coordinate[] => Array.from({ length: Math.round(degrees / step) + 1 }, (_, index) => [-5 + index * step, 37])

test('codifica la línea como la espera el servicio', () => {
  // El ejemplo del formato de Google, con seis decimales en vez de cinco.
  expect(encodeLine([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]])).toBe('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI')
})

test('manda la ruta en trozos que admite el servicio y se guarda los dos extremos', () => {
  const route = buildDriveRoute(road(4), 'osrm')
  const chunks = splitRoute(route)
  expect(route.distanceM).toBeGreaterThan(350_000)
  expect(chunks).toHaveLength(3)
  for (const [index, { fromM, toM, coordinates }] of chunks.entries()) {
    expect(toM - fromM).toBeLessThan(200_000)
    expect(coordinates.length).toBeLessThan(500)
    if (index) expect(fromM).toBe(chunks[index - 1].toM)
  }
  expect(chunks[0].fromM).toBeGreaterThanOrEqual(500)
  expect(chunks[2].toM).toBeLessThanOrEqual(route.distanceM - 500)
})

test('coloca los tramos de pago en los metros de la ruta y junta los seguidos', () => {
  const edges = [{ length: 10 }, { length: 5, toll: true, names: ['Autopista del Sol', 'AP-7'] }, { length: .5, toll: true }, { length: 4.5 }]
  const [stretch, ...others] = joinStretches(tollsOnChunk(edges, { fromM: 1_000, toM: 21_000 }))
  expect(others).toEqual([])
  expect(stretch).toEqual({ fromM: 11_000, toM: 16_500, road: 'AP-7' })
  expect(tollLengthM([stretch])).toBe(5_500)
  expect(tollRoads([stretch, stretch])).toEqual(['AP-7'])
  // Lo ya pasado no cuenta.
  expect(tollsAhead([stretch], 12_000)).toEqual([{ ...stretch, fromM: 12_000 }])
  expect(tollsAhead([stretch], 17_000)).toEqual([])
  // Unos metros sueltos son un error al colocar la línea.
  expect(joinStretches([{ fromM: 0, toM: 80 }])).toEqual([])
})

test('pregunta por toda la ruta, de una en una, y si algo falla no dice que no haya peajes', async () => {
  vi.useFakeTimers()
  const route = buildDriveRoute(road(4), 'osrm')
  const request = vi.fn(async () => Response.json({ edges: [{ length: 100, toll: true, names: ['AP-7'] }] }))
  vi.stubGlobal('fetch', request)
  const all = findTolls(route, new AbortController().signal)
  await vi.advanceTimersByTimeAsync(500)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(request).toHaveBeenCalledTimes(3)
  expect(await all).toEqual([{ fromM: expect.any(Number), toM: expect.any(Number), road: 'AP-7' }])
  vi.stubGlobal('fetch', async () => new Response('', { status: 429 }))
  await expect(findTolls(route, new AbortController().signal)).rejects.toThrow('429')
  vi.stubGlobal('fetch', async () => Response.json({ edges: [] }))
  await expect(findTolls(route, new AbortController().signal)).rejects.toThrow()
})
