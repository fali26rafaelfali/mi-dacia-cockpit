import type { Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { installOsmFurniture, loadRealOsmFurniture, plateSize } from './OsmFurniture'
import { roadsideQuery, tileBoxes, tilesAlong } from './osmTiles'
import { buildDriveRoute } from './route'
import { flatPlane } from './streetMap'
import { localMatrix, treeLook } from './treeLayer'

const { toCoordinate } = flatPlane([-3.5, 37.5])
const north = (metres: number) => buildDriveRoute([toCoordinate([0, 0]), toCoordinate([0, metres])], 'osrm')

/** Lo justo del mapa para instalar las capas y recibir los datos. */
function fakeMap() {
  const layers: string[] = ['building-3d']
  const setData = vi.fn()
  const map = {
    hasImage: () => true, addSource: vi.fn(), on: vi.fn(), once: vi.fn(), triggerRepaint: vi.fn(), setLayoutProperty: vi.fn(),
    addLayer: ({ id }: { id: string }) => layers.push(id),
    getLayer: (id: string) => layers.includes(id) ? {} : undefined,
    getSource: (id: string) => ({ setData: id === 'osm-road-furniture' ? setData : vi.fn() }),
    getCenter: () => { const [lng, lat] = toCoordinate([0, 0]); return { lng, lat } },
    moveLayer: (id: string, before: string) => { layers.splice(layers.indexOf(id), 1); layers.splice(layers.indexOf(before), 0, id) },
  }
  return { map: map as unknown as MapLibreMap, layers, setData }
}

const request = vi.fn()
beforeEach(() => {
  request.mockReset().mockImplementation(async () => new Response(JSON.stringify({ elements: [] })))
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('window', { location: { hostname: 'localhost' }, setInterval: () => 0, clearInterval: () => undefined })
})
afterEach(() => vi.unstubAllGlobals())

test('al recalcular por la misma zona no se vuelve a descargar nada, pero las señales se recolocan', async () => {
  const { map, setData } = fakeMap()
  installOsmFurniture(map)
  await loadRealOsmFurniture(map, north(600), new AbortController().signal)
  await loadRealOsmFurniture(map, north(500), new AbortController().signal)
  expect(request).toHaveBeenCalledTimes(1)
  expect(setData).toHaveBeenCalledTimes(2)
})

test('de un viaje largo solo se piden los próximos kilómetros', async () => {
  const { map } = fakeMap()
  installOsmFurniture(map)
  await loadRealOsmFurniture(map, north(60_000), new AbortController().signal)
  const query = decodeURIComponent(String(request.mock.calls[0][1].body))
  const norths = [...query.matchAll(/\((3[\d.]+),(-[\d.]+),(3[\d.]+),(-[\d.]+)\)/g)].map((box) => Number(box[3]))
  // El recuadro de las montañas sí abarca toda la ruta: es uno solo.
  expect(norths.filter((value) => value > 37.59)).toHaveLength(1)
})

test('si Overpass corta la respuesta, esa zona se vuelve a pedir', async () => {
  const { map } = fakeMap()
  installOsmFurniture(map)
  request.mockImplementationOnce(async () => new Response(JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 37.5, lon: -3.5, tags: { natural: 'tree' } }], remark: 'runtime error' })))
  await loadRealOsmFurniture(map, north(600), new AbortController().signal)
  await loadRealOsmFurniture(map, north(600), new AbortController().signal)
  expect(request).toHaveBeenCalledTimes(2)
})

test('los árboles quedan justo debajo de los edificios y las señales por encima', async () => {
  const { map, layers } = fakeMap()
  installOsmFurniture(map)
  await loadRealOsmFurniture(map, north(600), new AbortController().signal)
  expect(layers).toEqual(['osm-zebras', 'rotondas-suelo', 'rotondas-sombra', 'rotondas', 'osm-trees', 'building-3d', 'osm-side-signs', 'osm-signs', 'osm-peaks'])
})

test('las casillas seguidas se piden en un solo recuadro', () => {
  expect(tileBoxes(['-700:7500', '-699:7500', '-697:7500'])).toEqual(['37.500,-3.500,37.505,-3.490', '37.500,-3.485,37.505,-3.480'])
  const tiles = tilesAlong(north(2_000), 0, 2_000)
  expect(tiles.size).toBeGreaterThanOrEqual(8)
  expect(tiles.size).toBeLessThan(16)
  expect(roadsideQuery(['37.5,-3.5,37.51,-3.49'])).not.toContain('peak')
})

test('de cerca la señal crece como la calle; de lejos se queda en un mínimo pequeño', () => {
  const stops = plateSize(3, 37.5, () => 20) as unknown as number[]
  const at = (zoom: number) => stops[stops.indexOf(zoom, 3) + 1]
  expect(at(14)).toBe(at(16))
  expect(at(21) / at(20)).toBeCloseTo(2, 1)
})

test('el tamaño del árbol se mantiene entre lo que mide uno de verdad', () => {
  for (const variety of [0, .2, .4, .6, .8, .99]) {
    const [cell, frameM] = treeLook({ coordinate: [0, 0], kind: 'naranjo', variety })
    expect(cell).toBe(variety < .5 ? 4 : 5)
    expect(frameM).toBeGreaterThan(3.5)
    expect(frameM).toBeLessThan(6.5)
  }
  expect(treeLook({ coordinate: [0, 0], kind: 'palmera', variety: 0, heightM: 9 })[1]).toBeCloseTo(9.6)
})

test('la matriz en metros coloca un punto donde la de MapLibre', () => {
  const matrix = Array.from({ length: 16 }, (_, index) => Math.sin(index * 7 + 1))
  const [x, y, metre] = [.49, .38, 3e-8]
  const local = localMatrix(matrix, x, y, metre, metre)
  const apply = (m: ArrayLike<number>, p: number[]) => [0, 1, 2, 3].map((row) => m[row] * p[0] + m[4 + row] * p[1] + m[8 + row] * p[2] + m[12 + row])
  const direct = apply(matrix, [x + 250 * metre, y - 400 * metre, 12 * metre])
  apply(local, [250, 400, 12]).forEach((value, index) => expect(value).toBeCloseTo(direct[index], 5))
})
