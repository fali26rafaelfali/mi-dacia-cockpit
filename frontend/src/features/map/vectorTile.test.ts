import { expect, test } from 'vitest'
import { doubleArea, readTileLines, readTilePolygons } from './vectorTile'

const varint = (value: number): number[] => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))]
const signed = (value: number) => varint(value < 0 ? -value * 2 - 1 : value * 2)
const part = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)]
const text = (value: string) => [...new TextEncoder().encode(value)]

/** Contornos escritos como en una tesela de verdad: saltos desde el punto anterior. */
function shape(rings: number[][]) {
  let [x, y] = [0, 0]
  return rings.flatMap((ring) => {
    const steps: number[] = []
    for (let at = 0; at < ring.length; at += 2) {
      if (at === 2) steps.push(...varint((ring.length / 2 - 1) * 8 + 2))
      if (at === 0) steps.push(...varint(9))
      steps.push(...signed(ring[at] - x), ...signed(ring[at + 1] - y))
      x = ring[at]
      y = ring[at + 1]
    }
    return [...steps, 15]
  })
}

const outline = [0, 0, 300, 0, 300, 200, 0, 200]
const yard = [100, 50, 100, 150, 200, 150, 200, 50]
const height = new Uint8Array(new Float64Array([12.5]).buffer)

const layer = (name: string, features: number[][]) => part(3, [
  ...part(1, text(name)), ...features.flatMap((feature) => part(2, feature)),
  ...part(3, text('render_height')), ...part(3, text('colour')), ...part(3, text('hide_3d')),
  ...part(4, [3 * 8 + 1, ...height]), ...part(4, part(1, text('#ffeedd'))), ...part(4, number(7, 1)),
  ...number(5, 4096), ...number(15, 2),
])
const polygon = [...part(2, [0, 0, 1, 1, 2, 2]), ...number(3, 3), ...part(4, shape([outline, yard]))]
const line = [...number(3, 2), ...part(4, shape([[0, 0, 50, 50]]))]

test('lee los polígonos con sus patios y sus datos, y se salta lo demás', () => {
  const tile = new Uint8Array([...layer('water', [polygon]), ...layer('building', [line, polygon])])
  const found = readTilePolygons(tile, ['building', 'landuse'])
  expect(Object.keys(found)).toEqual(['building'])
  expect(found.building.extent).toBe(4096)
  expect(found.building.features).toEqual([{ properties: { render_height: 12.5, colour: '#ffeedd', hide_3d: true }, polygons: [[outline, yard]] }])
})

test('una superficie es positiva por fuera y negativa en los patios', () => {
  expect(doubleArea(outline)).toBe(2 * 300 * 200)
  expect(doubleArea(yard)).toBe(-2 * 100 * 100)
})

test('una tesela a medio descargar da error en vez de quedarse colgada', () => {
  const tile = layer('building', [polygon])
  expect(() => readTilePolygons(new Uint8Array(tile.slice(0, -20)), ['building'])).toThrow('Tesela cortada')
  expect(readTilePolygons(new Uint8Array(), ['building'])).toEqual({})
})

test('lee las líneas, también las que van a trozos, y deja los polígonos', () => {
  const twoParts = [...number(1, 77), ...part(2, [1, 1]), ...number(3, 2), ...part(4, [9, 0, 0, 10, 20, 0, 9, 10, 10, 10, 0, 6])]
  const found = readTileLines(new Uint8Array(layer('transportation', [polygon, twoParts])), ['transportation'])
  expect(found.transportation.features).toEqual([{ id: 77, properties: { colour: '#ffeedd' }, lines: [[0, 0, 10, 0], [15, 5, 15, 8]] }])
})
