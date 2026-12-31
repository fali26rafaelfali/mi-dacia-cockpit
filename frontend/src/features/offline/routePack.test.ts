import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Destination } from '../../core/types'
import { buildDriveRoute } from '../map/route'
import type { Coordinate } from '../map/types'
import { corridorTiles, MOST_TILES } from './corridor'
import { loadPack, removePacks, routeFromPack, savedAddress, savePack, styleResources, tilesFor } from './routePack'

const line = (count: number, step = .001): Coordinate[] => Array.from({ length: count }, (_, index) => [-5 + index * step, 37])
const steps = [{ distanceM: 8_880, name: 'Calle Uno', type: 'depart', modifier: 'straight' }, { distanceM: 0, name: '', type: 'arrive', modifier: 'straight' }]
const coordinates = line(101)
const route = { ...buildDriveRoute(coordinates, 'osrm', steps), raw: { coordinates, steps } }
const destination: Destination = { label: 'Destino', coordinate: coordinates[100] }

const STYLE = {
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' }, relieve: { type: 'raster' } },
  sprite: 'https://tiles.openfreemap.org/sprites/ofm/ofm',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [{ layout: { 'text-font': ['Noto Sans Bold'] } }, { layout: { 'text-font': ['Noto Sans Bold'] } }, {}],
}

/** Una memoria del navegador de mentira. */
class FakeCaches {
  stores = new Map<string, Map<string, Response>>()
  async open(name: string) {
    const store = this.stores.get(name) ?? this.stores.set(name, new Map()).get(name)!
    return { put: async (key: string, response: Response) => { store.set(key, response) }, match: async (key: string) => store.get(key)?.clone() }
  }
  async keys() { return [...this.stores.keys()] }
  async delete(name: string) { return this.stores.delete(name) }
}

let memory: FakeCaches
const serve = (fails: (url: string) => boolean = () => false) => vi.fn(async (input: string, _options?: RequestInit) => {
  if (fails(input)) return new Response('', { status: 503 })
  if (input.endsWith('/styles/liberty')) return Response.json(STYLE)
  if (input.endsWith('/planet')) return Response.json({ tiles: ['https://tiles.openfreemap.org/planet/20261227_pt/{z}/{x}/{y}.pbf'] })
  return new Response('1234567890')
})

beforeEach(() => { memory = new FakeCaches(); vi.stubGlobal('caches', memory) })
afterEach(() => { vi.unstubAllGlobals() })

const save = (options: Partial<Parameters<typeof savePack>[0]> = {}) => savePack({ route, destination, stops: [], signal: new AbortController().signal, onProgress: () => undefined, ...options })

test('las teselas cubren toda la ruta y las de al lado, y una ruta enorme no se dispara', () => {
  const tiles = tilesFor(route)
  expect(new Set(tiles.map(({ z }) => z)).size).toBe(15)
  expect(new Set(tiles.map(({ z, x, y }) => `${z}/${x}/${y}`)).size).toBe(tiles.length)
  // En el nivel de más detalle, nueve kilómetros son cinco o seis teselas, con una a cada lado.
  const deep = tiles.filter(({ z }) => z === 14)
  expect(deep.length).toBeGreaterThanOrEqual(18)
  expect(new Set(deep.map(({ y }) => y)).size).toBe(3)
  expect(corridorTiles(line(30_000, .0005)).length).toBeLessThan(MOST_TILES)
})

test('guarda el mapa sin la versión de la semana y la ruta con sus indicaciones', async () => {
  const request = serve()
  vi.stubGlobal('fetch', request)
  const progress: number[] = []
  const saved = await save({ onProgress: (done) => progress.push(done) })
  const [store] = memory.stores.values()
  const tile = tilesFor(route).at(-1)!
  expect([...store.keys()]).toEqual(expect.arrayContaining([
    'https://tiles.openfreemap.org/sin-conexion/styles/liberty', 'https://tiles.openfreemap.org/sin-conexion/planet',
    'https://tiles.openfreemap.org/sin-conexion/sprites/ofm/ofm@2x.png', 'https://tiles.openfreemap.org/sin-conexion/fonts/Noto%20Sans%20Bold/0-255.pbf',
    `https://tiles.openfreemap.org/sin-conexion/planet/${tile.z}/${tile.x}/${tile.y}.pbf`,
  ]))
  expect(progress.at(-1)).toBe(1)
  expect(saved.bytes).toBeGreaterThan(1_000)
  // Que no pase por el service worker, que lo guardaría otra vez.
  expect(request.mock.calls.every(([, options]) => options?.cache === 'no-store')).toBe(true)
  expect(await loadPack()).toMatchObject({ destination: { label: 'Destino' }, distanceM: route.distanceM })
})

test('si no se puede bajar no deja nada a medias y la anterior sigue', async () => {
  vi.stubGlobal('fetch', serve())
  await save()
  vi.stubGlobal('fetch', serve((url) => url.includes('/14/')))
  await expect(save({ destination: { ...destination, label: 'Otro' } })).rejects.toThrow('503')
  expect(memory.stores.size).toBe(1)
  expect((await loadPack())?.destination.label).toBe('Destino')
  const controller = new AbortController()
  controller.abort()
  await expect(save({ signal: controller.signal })).rejects.toThrow()
  expect(memory.stores.size).toBe(1)
  await removePacks()
  expect(await loadPack()).toBeNull()
})

test('quita la caducada y las que quedaron a medias', async () => {
  vi.stubGlobal('fetch', serve())
  await save()
  await memory.open('ruta-1')
  await memory.open('openfreemap-tiles')
  expect(await loadPack(Date.now() + 10 * 24 * 3_600_000)).not.toBeNull()
  expect(await loadPack(Date.now() + 31 * 24 * 3_600_000)).toBeNull()
  // Lo que no es suyo no lo toca.
  expect(await memory.keys()).toEqual(['openfreemap-tiles'])
})

test('la ruta guardada sirve a mitad de camino, pero no para otro destino ni desde otro sitio', async () => {
  vi.stubGlobal('fetch', serve())
  const saved = await save()
  const middle: Coordinate = [coordinates[50][0], 37.0004]
  const found = routeFromPack(saved, middle, destination, [])
  expect(found?.distanceM).toBeCloseTo(route.distanceM)
  expect(found?.maneuvers).toHaveLength(route.maneuvers.length)
  expect(routeFromPack(saved, [-5, 37.1], destination, [])).toBeNull()
  expect(routeFromPack(saved, middle, { label: 'Otro', coordinate: [-4, 37] }, [])).toBeNull()
  // Con una parada que no estaba, tampoco: la dejaría sin hacer.
  expect(routeFromPack(saved, middle, destination, [{ label: 'Nueva', coordinate: [-4.95, 37] }])).toBeNull()
  // Las ya hechas no importan.
  const withStop = { ...saved, stops: [{ label: 'Hecha', coordinate: coordinates[20] }] }
  expect(routeFromPack(withStop, middle, destination, [])).not.toBeNull()
  expect(routeFromPack(null, middle, destination, [])).toBeNull()
})

test('saca del estilo lo que hace falta y normaliza las direcciones', () => {
  expect(styleResources(STYLE)).toHaveLength(1 + 4 + 3)
  expect(savedAddress('https://tiles.openfreemap.org/planet/20270103_080001_pt/14/7946/6406.pbf')).toBe('https://tiles.openfreemap.org/sin-conexion/planet/14/7946/6406.pbf')
})
