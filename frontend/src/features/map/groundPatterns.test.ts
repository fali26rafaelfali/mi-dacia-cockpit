import { expect, test } from 'vitest'
import { TILE_UNITS } from './buildingShapes'
import { KIND, type FieldScene, type Kind } from './fieldPlan'
import { paintGround } from './groundPatterns'

const SIZE = 64
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1]
const scene = (kind: Kind, rest: Partial<FieldScene> = {}): FieldScene => ({
  regions: [KIND.nada, KIND.campo, kind].map((each) => ({ kind: each, seed: 40, cos: Math.cos(.7), sin: Math.sin(.7), split: each === KIND.cultivo })),
  shapes: [{ region: 2, rings: [box(-64, -64, TILE_UNITS + 64, TILE_UNITS + 64)] }], water: [], buildings: [], roads: [], streams: [], metre: .48, ...rest,
})
/** Tesela inventada a un zoom, dentro de la tesela de datos 7001/6502. */
const tile = (z: number, dx = 0, dy = 0) => ({ z, x: 7001 * 2 ** (z - 14) + dx, y: 6502 * 2 ** (z - 14) + dy, dataZoom: 14, size: SIZE })
const paint = (from: FieldScene, at: ReturnType<typeof tile>) => paintGround(from, at)!
const greys = (pixels: Uint8ClampedArray) => Array.from({ length: pixels.length / 4 }, (_, index) => (pixels[index * 4] + pixels[index * 4 + 1] + pixels[index * 4 + 2]) / 3)
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const jump = (a: number[], b: number[]) => mean(a.map((value, index) => Math.abs(value - b[index])))

test('todos los terrenos se pintan, opacos y siempre igual', () => {
  for (const kind of Object.values(KIND).filter((each) => each !== KIND.nada)) {
    for (const z of [14, 16, 18]) {
      const pixels = paint(scene(kind), tile(z))
      expect(pixels.length).toBe(SIZE * SIZE * 4)
      expect(pixels.filter((_, index) => index % 4 === 3).every((alpha) => alpha === 255), `${kind} a zoom ${z}`).toBe(true)
      expect(paint(scene(kind), tile(z))).toEqual(pixels)
    }
  }
})

test('entre dos teselas vecinas no hay costura', () => {
  for (const kind of [KIND.campo, KIND.matorral, KIND.bosque, KIND.prado]) {
    const [left, right] = [greys(paint(scene(kind), tile(18))), greys(paint(scene(kind), tile(18, 1)))]
    const column = (pixels: number[], x: number) => Array.from({ length: SIZE }, (_, row) => pixels[row * SIZE + x])
    const inside = Math.max(...[10, 20, 30, 40, 50].map((x) => jump(column(left, x), column(left, x + 1))))
    expect(jump(column(left, SIZE - 1), column(right, 0))).toBeLessThan(inside * 1.6 + 1)
  }
})

test('de lejos queda el mismo tono que de cerca, sin el detalle', () => {
  for (const kind of [KIND.cultivo, KIND.matorral, KIND.frutal]) {
    const near = mean([0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].flatMap((y) => greys(paint(scene(kind), tile(16, x, y))))))
    const far = mean(greys(paint(scene(kind), tile(14))))
    expect(Math.abs(near - far), `${kind}`).toBeLessThan(9)
  }
})

test('el pueblo y lo que no es campo quedan transparentes', () => {
  const urban = scene(KIND.campo, { shapes: [{ region: 0, rings: [box(-64, -64, 2048, TILE_UNITS + 64)] }] })
  const pixels = paint(urban, tile(14))
  expect(pixels[(32 * SIZE + 8) * 4 + 3]).toBe(0)
  expect(pixels[(32 * SIZE + 56) * 4 + 3]).toBe(255)
  expect(paintGround(scene(KIND.campo, { shapes: [{ region: 0, rings: [box(-64, -64, TILE_UNITS + 64, TILE_UNITS + 64)] }] }), tile(14))).toBeNull()
})
