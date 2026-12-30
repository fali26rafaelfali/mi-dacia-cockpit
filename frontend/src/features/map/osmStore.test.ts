import type { Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { installOsmFurniture, loadRealOsmFurniture } from './OsmFurniture'
import { readSaved, saveBatch } from './osmStore'
import { buildDriveRoute } from './route'
import { flatPlane } from './streetMap'

const { toCoordinate } = flatPlane([-3.5, 37.5])
const north = (metres: number) => buildDriveRoute([toCoordinate([0, 0]), toCoordinate([0, metres])], 'osrm')
const DAY = 24 * 3_600_000
const tree = (id: number) => ({ type: 'node' as const, id, lat: 37.501, lon: -3.5, tags: { natural: 'tree' } })

/** El almacén del navegador, en memoria. */
function fakeCaches() {
  const saved = new Map<string, string>()
  const store = {
    keys: async () => [...saved.keys()].map((url) => ({ url })),
    match: async ({ url }: { url: string }) => saved.has(url) ? new Response(saved.get(url)) : undefined,
    put: async (url: string, response: Response) => { saved.set(url, await response.text()) },
    delete: async ({ url }: { url: string }) => saved.delete(url),
  }
  return { saved, caches: { open: async () => store } }
}

/** Un mapa recién abierto: sin nada en memoria. */
function newMap() {
  const setData = vi.fn()
  const map = {
    hasImage: () => true, addSource: vi.fn(), on: vi.fn(), once: vi.fn(), triggerRepaint: vi.fn(), setLayoutProperty: vi.fn(),
    addLayer: vi.fn(), getLayer: () => undefined, getSource: () => ({ setData }), getCenter: () => ({ lng: -3.5, lat: 37.5 }), moveLayer: vi.fn(),
  } as unknown as MapLibreMap
  installOsmFurniture(map)
  return map
}

const request = vi.fn()
let browser: ReturnType<typeof fakeCaches>
const open = (hostname: string) => vi.stubGlobal('window', { location: { hostname, origin: `https://${hostname}` }, setInterval: () => 0, clearInterval: () => undefined })
beforeEach(() => {
  browser = fakeCaches()
  request.mockReset().mockImplementation(async () => new Response(JSON.stringify({ elements: [tree(1), tree(2)] })))
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('caches', browser.caches)
  open('localhost')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

test('al volver a abrir la app por una calle conocida no se descarga nada', async () => {
  const signal = new AbortController().signal
  const first = await loadRealOsmFurniture(newMap(), north(600), signal)
  await vi.waitFor(() => expect(browser.saved.size).toBe(1))
  request.mockRejectedValue(new Error('sin cobertura'))
  expect(await loadRealOsmFurniture(newMap(), north(600), signal)).toBe(first)
  expect(first).toBeGreaterThan(0)
  expect(request).toHaveBeenCalledTimes(1)
})

test('lo guardado hace más de un mes se renueva, y si el servidor falla se usa igual', async () => {
  const signal = new AbortController().signal
  const first = await loadRealOsmFurniture(newMap(), north(600), signal)
  await vi.waitFor(() => expect(browser.saved.size).toBe(1))
  const later = Date.now() + 40 * DAY
  vi.spyOn(Date, 'now').mockReturnValue(later)
  request.mockRejectedValueOnce(new Error('saturado'))
  expect(await loadRealOsmFurniture(newMap(), north(600), signal)).toBe(first)
  await loadRealOsmFurniture(newMap(), north(600), signal)
  expect(request).toHaveBeenCalledTimes(3)
  // La copia nueva sustituye a la vieja.
  await vi.waitFor(async () => expect([...browser.saved.keys()]).toEqual([expect.stringContaining(`guardado=${later}`)]))
  vi.restoreAllMocks()
})

test('una zona sin guardar y sin servidor da error, para que se reintente', async () => {
  const signal = new AbortController().signal
  await loadRealOsmFurniture(newMap(), north(600), signal)
  await vi.waitFor(() => expect(browser.saved.size).toBe(1))
  request.mockRejectedValue(new Error('sin cobertura'))
  await expect(loadRealOsmFurniture(newMap(), north(4_000), signal)).rejects.toThrow('sin cobertura')
})

test('si el primer servidor está saturado se prueba con el segundo', async () => {
  open('alguien.github.io')
  request.mockResolvedValueOnce(new Response('', { status: 504 }))
  expect(await loadRealOsmFurniture(newMap(), north(600), new AbortController().signal)).toBeGreaterThan(0)
  expect(request.mock.calls.map(([url]) => new URL(url).host)).toEqual(['overpass-api.de', 'overpass.private.coffee'])
})

test('una respuesta a medias no se guarda', async () => {
  request.mockImplementation(async () => new Response(JSON.stringify({ elements: [tree(1)], remark: 'runtime error' })))
  await loadRealOsmFurniture(newMap(), north(600), new AbortController().signal)
  expect(browser.saved.size).toBe(0)
})

test('solo se quedan los trozos más recientes, y sin almacén no falla nada', async () => {
  for (let index = 0; index < 45; index += 1) await saveBatch(new Set([`${index}:1`]), [tree(index)], index + 1)
  expect(browser.saved.size).toBe(40)
  expect(await readSaved(new Set(['0:1']))).toEqual([])
  expect((await readSaved(new Set(['44:1']), 45))[0]).toMatchObject({ fresh: true, elements: [{ id: 44 }] })
  vi.stubGlobal('caches', undefined)
  await saveBatch(new Set(['1:1']), [])
  expect(await readSaved(new Set(['1:1']))).toEqual([])
})
