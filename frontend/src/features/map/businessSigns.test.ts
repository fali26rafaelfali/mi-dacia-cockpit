import type { Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { besideRoute, installBusinessSigns, isStraight, routeWindow, SIGNS_LAYER, type Business } from './businessSigns'
import { distanceBetween } from './route'
import type { Coordinate, DriveRoute, DriveTelemetry, RoutePoint } from './types'

const START: Coordinate = [10, 40]
const north = (metres: number, east = 0): Coordinate => [START[0] + east / (111_194.93 * Math.cos(40 * Math.PI / 180)), START[1] + metres / 111_194.93]
const points = Array.from({ length: 101 }, (_, index) => ({ coordinate: north(index * 10), distanceM: index * 10, bearingDeg: 0 }) as RoutePoint)
const route = { points, distanceM: 1_000 } as DriveRoute

test('de una ruta larga solo se mira el trozo que hace falta', () => {
  const part = routeWindow(points, 205, 300)
  expect([part[0].distanceM, part.at(-1)!.distanceM]).toEqual([200, 300])
  expect(routeWindow(points, -50, 15).map(({ distanceM }) => distanceM)).toEqual([0, 10, 20])
  expect(routeWindow(points, 990, 5_000).at(-1)!.distanceM).toBe(1_000)
})

test('un negocio pegado a la calle se aparta hacia su lado, y el que ya está fuera no se mueve', () => {
  for (const east of [4, -4]) {
    const spot = besideRoute(points, north(123, east), 12)
    expect(spot.alongM).toBeCloseTo(123, 0)
    expect(spot.offsetM).toBe(12)
    expect(distanceBetween(spot.coordinate, north(123, Math.sign(east) * 12))).toBeLessThan(.1)
  }
  const far = north(400, 60)
  expect(besideRoute(points, far, 12)).toMatchObject({ coordinate: far, alongM: expect.closeTo(400, 0) })
})

test('sabe si la calle dobla antes de llegar', () => {
  expect(isStraight(points, 100, 180)).toBe(true)
  const corner = [0, 10, 20, 30, 40].map((metres) => ({ coordinate: metres <= 20 ? north(metres) : north(20, metres - 20), distanceM: metres }) as RoutePoint)
  expect(isStraight(corner, 0, 20)).toBe(true)
  expect(isStraight(corner, 0, 40)).toBe(false)
})

/** Lo justo de MapLibre: mira al norte desde 80 metros por encima, sin inclinar. */
function fakeMap(pois: { id: number; name?: string; subclass: string; at: Coordinate }[]) {
  const handlers = new Map<string, ((event: unknown) => void)[]>()
  const sources = new Map<string, { data: { features: { id: number; properties: Record<string, unknown> }[] }; setData(data: unknown): void; updateData(diff: { remove: number[]; add: { id: number; properties: Record<string, unknown> }[] }): void }>()
  const layers = [{ id: 'poi_r1', type: 'symbol', 'source-layer': 'poi' }, { id: 'highway-name', type: 'symbol', 'source-layer': 'transportation_name' }]
  const container = document.createElement('div')
  Object.defineProperties(container, { clientWidth: { value: 500 }, clientHeight: { value: 500 } })
  const state = { zoom: 18.5, moving: false }
  const map = {
    getContainer: () => container, getCanvas: () => container, getStyle: () => ({ layers }), getLayer: () => undefined,
    addLayer: vi.fn(), setLayoutProperty: vi.fn(), setFeatureState: vi.fn(), hasImage: () => true, addImage: vi.fn(), removeImage: vi.fn(),
    addSource: (id: string, { data }: { data: never }) => { const source: { data: { features: { id: number; properties: Record<string, unknown> }[] } } & Pick<NonNullable<ReturnType<typeof sources.get>>, 'setData' | 'updateData'> = {
        data, setData: (next: never) => { source.data = next },
        updateData: ({ remove, add }) => { source.data = { features: [...source.data.features.filter((old) => !remove.includes(old.id) && !add.some((next) => next.id === old.id)), ...add] } },
      }; sources.set(id, source) },
    getSource: (id: string) => sources.get(id),
    querySourceFeatures: vi.fn(() => pois.map(({ id, name, subclass, at }) => ({ id, properties: { class: subclass, subclass, name }, geometry: { type: 'Point', coordinates: at } }))),
    getZoom: () => state.zoom, getCenter: () => ({ lng: START[0], lat: START[1] + 100 / 111_194.93 }), getPadding: () => ({}), getPitch: () => 0, getBearing: () => 0,
    getVerticalFieldOfView: () => 36.87, getCenterElevation: () => 0, queryTerrainElevation: () => 0, isMoving: () => state.moving,
    on: (name: string, handler: (event: unknown) => void) => { handlers.set(name, [...handlers.get(name) ?? [], handler]) },
    off: (name: string, handler: (event: unknown) => void) => { handlers.set(name, (handlers.get(name) ?? []).filter((other) => other !== handler)) },
  }
  const fire = (name: string, event: unknown = {}) => handlers.get(name)?.forEach((handler) => handler(event))
  const shown = () => sources.get('business-signs')!.data.features.map(({ id }) => id)
  return { map: map as unknown as MapLibreMap, calls: map, fire, shown, state, handlers }
}

const setup = (pois: Parameters<typeof fakeMap>[0], following = true) => {
  const fake = fakeMap(pois)
  const picked: (Business | null)[] = []
  const signs = installBusinessSigns(fake.map, { live: () => ({ coordinate: north(100), distanceM: 100, speedKph: 0 }) as DriveTelemetry, following: () => following, onPick: (business) => picked.push(business) })
  signs.setRoute(route)
  return { ...fake, signs, picked }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const FUEL = { id: 11, name: 'Estación Norte', subclass: 'fuel', at: north(120, 20) }
const SHOE_SHOP = { id: 21, name: 'Zapatos Uno', subclass: 'shoes', at: north(100, -35) }

test('esconde los rótulos del estilo base y conduciendo solo enseña lo del conductor', () => {
  const { calls, shown } = setup([FUEL, SHOE_SHOP, { id: 31, subclass: 'parking', at: north(80, -20) }])
  vi.advanceTimersByTime(1_000)
  expect(calls.setLayoutProperty.mock.calls).toEqual([['poi_r1', 'visibility', 'none']])
  expect(shown()).toEqual([11])
})

test('conduciendo, la gasolinera que cae fuera del mapa se anuncia al pie de la carretera; con el dedo, en su sitio', () => {
  const inside = { ...FUEL, at: north(115, 50) }
  const place = (following: boolean) => {
    const { map, state } = setup([inside], following)
    state.zoom = 19.5
    vi.advanceTimersByTime(1_000)
    const [feature] = (map.getSource('business-signs') as unknown as { data: { features: { geometry: { coordinates: Coordinate } }[] } }).data.features
    return feature && distanceBetween(feature.geometry.coordinates, north(115))
  }
  expect(place(true)).toBeCloseTo(16, 0)
  expect(place(false)).toBeUndefined()
})

test('mirando el mapa con el dedo salen también las tiendas', () => {
  const { shown } = setup([FUEL, SHOE_SHOP], false)
  vi.advanceTimersByTime(1_000)
  expect(shown().sort()).toEqual([11, 21])
})

test('se toca la placa y avisa de cuál es; en el mapa vacío avisa de que ninguna', () => {
  const { fire, picked } = setup([FUEL])
  vi.advanceTimersByTime(1_000)
  // A 20 m al este y 20 m al norte del centro, unos 97 píxeles por lado a este zoom.
  const scale = 20 / (78_271.517 * Math.cos(40 * Math.PI / 180) / 2 ** 18.5)
  fire('click', { point: { x: 250 + scale + 30, y: 250 - scale - 30 } })
  fire('click', { point: { x: 60, y: 450 } })
  expect(picked).toEqual([expect.objectContaining({ id: 11, name: 'Estación Norte', coordinate: FUEL.at }), null])
})

test('en la vista global no queda ninguno y al volver salen otra vez', () => {
  const { signs, shown } = setup([FUEL])
  vi.advanceTimersByTime(1_000)
  signs.setHidden(true)
  vi.advanceTimersByTime(1_000)
  expect(shown()).toEqual([])
  signs.setHidden(false)
  vi.advanceTimersByTime(1_000)
  expect(shown()).toEqual([11])
})

test('con el mapa quieto no trabaja, y al parar suelta el mapa', () => {
  const { calls, signs, fire, handlers } = setup([FUEL])
  vi.advanceTimersByTime(3_000)
  const reads = calls.querySourceFeatures.mock.calls.length
  expect(vi.getTimerCount()).toBe(0)
  fire('move')
  vi.advanceTimersByTime(3_000)
  expect(calls.querySourceFeatures.mock.calls.length).toBe(reads)
  signs.stop()
  fire('move')
  expect(vi.getTimerCount()).toBe(0)
  expect([...handlers.values()].flat()).toEqual([])
})

test('las placas van en su propia capa, por debajo de las señales', () => {
  const { calls } = setup([])
  expect(calls.addLayer.mock.calls.map(([layer]) => layer.id)).toContain(SIGNS_LAYER)
})
