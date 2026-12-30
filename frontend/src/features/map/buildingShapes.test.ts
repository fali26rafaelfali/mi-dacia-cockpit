import { expect, test } from 'vitest'
import {
  buildDetail, buildingSeed, buildTile, CHUNK_FIELDS, chunkOf, clipToTile, eavesOf, FACE, HEIGHT_STEPS, insetRing, insideRing, measure,
  metresPerUnit, PLACE_STEPS, readBuildings, reliefSampler, TILE_UNITS, VERTEX_BYTES, type Mesh,
} from './buildingShapes'
import { doubleArea, type Ring, type TilePolygon } from './vectorTile'

const place = { x: 9000, y: 7000 }
const metre = metresPerUnit(place.y)
const flat = () => 0
const box = (x: number, y: number, wide: number, deep: number): Ring => [x, y, x + wide, y, x + wide, y + deep, x, y + deep]
const feature = (ring: Ring, height: number, more: TilePolygon['properties'] = {}): TilePolygon => ({ properties: { render_height: height, ...more }, polygons: [[ring]] })
const read = (...features: TilePolygon[]) => readBuildings(features, [], place, flat)
const vertices = ({ vertices: bytes }: Mesh) => {
  const [shorts, octets] = [new Int16Array(bytes), new Uint8Array(bytes)]
  return Array.from({ length: bytes.byteLength / VERTEX_BYTES }, (_, index) => ({
    x: shorts[index * 10] / PLACE_STEPS, y: shorts[index * 10 + 1] / PLACE_STEPS, zM: shorts[index * 10 + 2] / HEIGHT_STEPS, face: octets[index * 20 + 17] & 3,
  }))
}
const wallCount = (mesh: Mesh) => vertices(mesh).filter(({ face }) => face === FACE.wall).length / 4

test('usa la altura del mapa y descarta lo que no se dibuja', () => {
  const buildings = read(
    feature(box(1000, 1000, 30, 20), 21), feature(box(1100, 1000, 30, 20), 21, { hide_3d: true }), feature(box(1200, 1000, 30, 20), 0),
    { properties: {}, polygons: [[box(1300, 1000, 30, 20)]] },
  )
  expect(buildings).toHaveLength(1)
  expect(buildings[0]).toMatchObject({ topM: 21, baseM: 0, kind: 'bloque' })
  const heights = vertices(buildTile(buildings, place.y)).map(({ zM }) => zM)
  expect(Math.max(...heights)).toBe(21)
})

test('las partes elevadas empiezan donde dice el mapa y no llegan al suelo', () => {
  const mesh = buildTile(read(feature(box(1000, 1000, 40, 40), 30, { render_min_height: 12 })), place.y)
  expect(Math.min(...vertices(mesh).map(({ zM }) => zM))).toBe(12)
})

test('entre dos casas pegadas no se dibuja la pared que no se ve', () => {
  const alone = buildTile(read(feature(box(1000, 1000, 40, 41), 21)), place.y)
  const together = buildTile(read(feature(box(1000, 1000, 40, 41), 21), feature(box(1040, 1000, 40, 41), 21)), place.y)
  expect(wallCount(alone)).toBe(4)
  expect(wallCount(together)).toBe(6)
  // Si uno es más alto, solo asoma lo que sobresale.
  const uneven = buildTile(read(feature(box(1000, 1000, 40, 41), 30), feature(box(1040, 1000, 40, 41), 21)), place.y)
  expect(wallCount(uneven)).toBe(7)
})

test('un edificio partido entre dos teselas tiene el mismo aspecto en las dos, sin pared en el corte', () => {
  const [west] = read(feature(box(TILE_UNITS - 20, 500, 50, 40), 21))
  const [east] = readBuildings([feature(box(-20, 500, 50, 40), 21)], [], { ...place, x: place.x + 1 }, flat)
  expect(west.seed).toBe(east.seed)
  expect(west.wall).toEqual(east.wall)
  expect(Math.max(...west.rings[0].filter((_, index) => index % 2 === 0))).toBe(TILE_UNITS)
  expect(wallCount(buildTile([west], place.y))).toBe(3)
  // Si se mueve de sitio ya es otro edificio.
  expect(buildingSeed(box(10, 10, 50, 40), place)).not.toBe(buildingSeed(box(90, 10, 50, 40), place))
})

test('cada triángulo queda en su trozo y todos los índices existen', () => {
  const buildings = read(feature(box(100, 100, 30, 20), 7), feature(box(2700, 2600, 30, 20), 21), feature(box(2800, 2600, 60, 50), 40))
  const mesh = buildTile(buildings, place.y)
  const counts = buildings.map(({ centre }) => mesh.chunks[chunkOf(centre) * CHUNK_FIELDS + 1])
  expect(counts.every((count) => count > 0)).toBe(true)
  expect(new Set(buildings.map(({ centre }) => chunkOf(centre))).size).toBe(2)
  expect(Array.from({ length: 64 }, (_, chunk) => mesh.chunks[chunk * CHUNK_FIELDS + 1]).reduce((sum, count) => sum + count)).toBe(mesh.indices.length)
  expect(Math.max(...mesh.indices)).toBeLessThan(mesh.vertices.byteLength / VERTEX_BYTES)
})

test('el tejado inclinado no pasa de la altura real y su alero queda por debajo', () => {
  const pitched = Array.from({ length: 60 }, (_, index) => feature(box(100 + index * 60, 900, 14, 10), 7))
  const buildings = read(...pitched).filter(({ roof }) => roof !== 'plano')
  expect(buildings.length).toBeGreaterThan(5)
  for (const building of buildings) {
    expect(eavesOf(building, metre)).toBeLessThan(7)
    expect(eavesOf(building, metre)).toBeGreaterThan(4)
  }
  expect(Math.max(...vertices(buildTile(buildings, place.y)).map(({ zM }) => zM))).toBe(7)
})

test('los pretiles se piden aparte y solo para su trozo', () => {
  const buildings = read(feature(box(1000, 1000, 60, 60), 21))
  const chunk = chunkOf(buildings[0].centre)
  expect(buildDetail(buildings, chunk, place.y).indices.length).toBeGreaterThan(0)
  expect(buildDetail(buildings, chunk + 1, place.y).indices).toHaveLength(0)
})

test('recorta por el borde de la tesela', () => {
  const cut = clipToTile(box(-50, 100, 100, 40))
  expect(doubleArea(cut)).toBe(2 * 50 * 40)
  expect(clipToTile(box(-90, 100, 40, 40))).toHaveLength(0)
})

test('mide la planta y mete el contorno hacia dentro', () => {
  const { areaM2, rectangular, centre } = measure([box(1000, 2000, 60, 30)], 2)
  expect(areaM2).toBeCloseTo(60 * 30 * 4)
  expect(rectangular).toBeCloseTo(1)
  expect(centre).toEqual([1030, 2015])
  expect(insetRing(box(0, 0, 60, 30), 5)).toEqual([5, 5, 55, 5, 55, 25, 5, 25])
  expect(insideRing([30, 15], box(0, 0, 60, 30))).toBe(true)
  expect(insideRing([70, 15], box(0, 0, 60, 30))).toBe(false)
})

test('la altura del terreno se reparte entre los puntos de la cuadrícula', () => {
  const relief = reliefSampler([0, 10, 20, 30], 2)
  expect(relief(TILE_UNITS / 2, TILE_UNITS / 2)).toBeCloseTo(15)
  expect(relief(0, 0)).toBe(0)
  expect(relief(TILE_UNITS, TILE_UNITS)).toBe(30)
  // En el ecuador una tesela de zoom 14 mide 2.446 metros.
  expect(metresPerUnit(8191.5) * TILE_UNITS).toBeCloseTo(2446, 0)
})
