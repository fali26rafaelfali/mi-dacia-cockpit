import { expect, test } from 'vitest'
import { chance, clearanceOf, CROP, fillRings, KIND, parcelAt, readScene, regionGrid, townMap, WAY_REACH_M, type FieldScene, type Parcel, type Region } from './fieldPlan'

const varint = (value: number): number[] => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))]
const signed = (value: number) => varint(value < 0 ? -value * 2 - 1 : value * 2)
const part = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)]
const text = (value: string) => [...new TextEncoder().encode(value)]

function shape(points: number[], closed: boolean) {
  let [x, y] = [0, 0]
  const steps: number[] = []
  for (let at = 0; at < points.length; at += 2) {
    if (at === 0) steps.push(...varint(9))
    if (at === 2) steps.push(...varint((points.length / 2 - 1) * 8 + 2))
    steps.push(...signed(points[at] - x), ...signed(points[at + 1] - y))
    x = points[at]
    y = points[at + 1]
  }
  return closed ? [...steps, 15] : steps
}
/** Una capa con un solo dato por figura: su clase o su subclase. */
const layer = (name: string, key: string, features: { id: number; value: string; points: number[]; line?: boolean }[]) => part(3, [
  ...part(1, text(name)),
  ...features.flatMap(({ id, points, line }, index) => part(2, [...number(1, id), ...part(2, [0, index]), ...number(3, line ? 2 : 3), ...part(4, shape(points, !line))])),
  ...part(3, text(key)), ...features.flatMap(({ value }) => part(4, part(1, text(value)))), ...number(5, 4096), ...number(15, 2),
])
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1]
const tile = (...layers: number[][]) => new Uint8Array(layers.flat())
const kindAt = (scene: FieldScene, x: number, y: number) => scene.regions[regionGrid(scene, { x, y, step: 1, width: 1, height: 1 })[0]].kind

test('cada punto, con el terreno que dice OSM; donde no dice nada, campo raso', () => {
  const scene = readScene(tile(
    layer('landuse', 'class', [{ id: 3, value: 'residential', points: box(0, 0, 500, 500) }]),
    layer('landcover', 'subclass', [{ id: 1, value: 'orchard', points: box(1000, 1000, 1400, 1300) }, { id: 2, value: 'scrub', points: box(400, 0, 700, 300) }]),
  ), 6502)
  expect(kindAt(scene, 1200, 1100)).toBe(KIND.frutal)
  expect(kindAt(scene, 100, 100)).toBe(KIND.nada)
  // Un solar con matorral dentro del pueblo sí lo dice OSM.
  expect(kindAt(scene, 450, 100)).toBe(KIND.matorral)
  expect(kindAt(scene, 3000, 3000)).toBe(KIND.campo)
  expect(kindAt(readScene(null, 6502), 10, 10)).toBe(KIND.campo)
})

test('lo pequeño queda encima de lo grande aunque venga antes', () => {
  const scene = readScene(tile(layer('landcover', 'subclass', [{ id: 1, value: 'heath', points: box(100, 100, 200, 200) }, { id: 2, value: 'farmland', points: box(0, 0, 900, 900) }])), 6502)
  expect(kindAt(scene, 150, 150)).toBe(KIND.brezal)
  expect(kindAt(scene, 600, 600)).toBe(KIND.cultivo)
})

test('un terreno partido entre dos teselas tiene el mismo número y el mismo rumbo en las dos', () => {
  const half = (x0: number, x1: number) => readScene(tile(layer('landcover', 'subclass', [{ id: 812_345, value: 'farmland', points: box(x0, 500, x1, 900) }])), 6502).regions[2]
  expect(half(3000, 4160)).toEqual(half(-64, 700))
  const whole = half(1000, 2000)
  // Entero, los surcos siguen uno de sus lados.
  expect(Math.min(Math.abs(whole.cos), Math.abs(whole.sin))).toBeLessThan(.06)
})

test('las calles y los arroyos se leen con su ancho', () => {
  const scene = readScene(tile(
    layer('transportation', 'class', [{ id: 1, value: 'primary', points: [0, 100, 4096, 100], line: true }, { id: 2, value: 'path', points: [0, 900, 4096, 900], line: true }, { id: 3, value: 'ferry', points: [0, 2000, 4096, 2000], line: true }]),
    layer('waterway', 'class', [{ id: 4, value: 'stream', points: [0, 3000, 4096, 3000], line: true }]),
  ), 6502)
  expect(scene.roads).toHaveLength(2)
  expect(scene.roads[0].halfM).toBeGreaterThan(scene.roads[1].halfM)
  expect(scene.streams).toEqual([{ points: [0, 3000, 4096, 3000], halfM: 1.5 }])
})

test('la distancia a la calle: negativa encima, y no pasa de lo que se mira', () => {
  const away = clearanceOf([{ points: [0, 1000, 4096, 1000], halfM: 4 }], .5)
  expect(away(2000, 1000)).toBe(-4)
  expect(away(2000, 1020)).toBeCloseTo(6)
  expect(away(2000, 3000)).toBe(WAY_REACH_M)
})

test('rellena un contorno sin tapar su patio', () => {
  const grid = new Uint8Array(100)
  fillRings(grid, { x: 0, y: 0, step: 1, width: 10, height: 10 }, [box(1, 1, 9, 9), box(3, 3, 6, 6)], 7)
  expect(grid[2 * 10 + 2]).toBe(7)
  expect(grid[4 * 10 + 4]).toBe(0)
  expect(grid[0]).toBe(0)
  expect(grid.filter((value) => value === 7)).toHaveLength(64 - 9)
})

test('hay pueblo donde las casas están juntas, no alrededor de un cortijo', () => {
  const scene = readScene(null, 6502)
  const houses = Array.from({ length: 300 }, (_, index) => [box(index % 20 * 40, Math.floor(index / 20) * 40, index % 20 * 40 + 28, Math.floor(index / 20) * 40 + 28)])
  const town = townMap({ ...scene, buildings: [...houses, [box(3000, 3000, 3020, 3020)]] })
  expect(town(300, 300)).toBe(1)
  expect(town(3010, 3010)).toBe(0)
})

test('las parcelas: varias en un cultivo grande, una sola en uno pequeño, y siempre las mismas', () => {
  const region = (split: boolean): Region => ({ kind: KIND.cultivo, seed: 99, cos: Math.cos(.4), sin: Math.sin(.4), split })
  const at = (split: boolean, step: number) => ({ ...parcelAt(region(split), 15_000_000 + step * 21, 12_000_000 + step * 13, { crop: 0, seed: 0, across: 0, along: 0, edgeM: 0 } satisfies Parcel) })
  const seeds = (split: boolean) => new Set(Array.from({ length: 60 }, (_, step) => at(split, step).seed))
  expect(seeds(true).size).toBeGreaterThan(5)
  expect(seeds(false).size).toBe(1)
  expect(at(true, 7)).toEqual(at(true, 7))
  expect(Object.values(CROP)).toContain(at(true, 7).crop)
})

test('el azar no depende del orden y se reparte por igual', () => {
  const values = Array.from({ length: 4000 }, (_, index) => chance(index % 63, Math.floor(index / 63), 4))
  expect(chance(12, 7, 4)).toBe(values[7 * 63 + 12])
  expect(values.reduce((sum, value) => sum + value, 0) / values.length).toBeCloseTo(.5, 1)
  for (let tenth = 0; tenth < 10; tenth += 1) expect(values.filter((value) => Math.floor(value * 10) === tenth).length).toBeGreaterThan(300)
})
