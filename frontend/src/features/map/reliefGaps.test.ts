import { expect, test, vi } from 'vitest'
import { countGaps, fillGaps, plainAddress, RELIEF_TILES } from './reliefGaps'
import { DEM_PX } from './reliefHeights'

const POINTS = DEM_PX * DEM_PX

/** Una ladera que sube hacia el este, con la altura escrita en los colores. Los puntos van en partes del mundo. */
const slope = (zoom: number, x: number, y: number, height: (u: number, v: number) => number) => {
  const data = new Uint8ClampedArray(POINTS * 4)
  for (let index = 0; index < POINTS; index += 1) {
    const value = height((x + (index % DEM_PX + .5) / DEM_PX) / 2 ** zoom, (y + (Math.floor(index / DEM_PX) + .5) / DEM_PX) / 2 ** zoom) + 32_768
    data.set([Math.floor(value / 256), Math.floor(value % 256), Math.floor(value % 1 * 256), 255], index * 4)
  }
  return data
}
const heightAt = (data: ArrayLike<number>, column: number, row: number) => {
  const at = (row * DEM_PX + column) * 4
  return data[at] * 256 + data[at + 1] + data[at + 2] / 256 - 32_768
}
const empty = () => new Uint8ClampedArray(POINTS * 4)

// En Greenwich: 8191 es la última tesela al oeste del meridiano en el nivel 14.
const [ZOOM, X, Y] = [14, 8191, 6196]
const hill = (u: number, v: number) => 300 + (u - .5) * 2_000_000 + (v - 6196 / 2 ** 14) * 500_000

test('una tesela vacía sale con las alturas del nivel de encima', async () => {
  const data = empty()
  expect(countGaps(data)).toBe(POINTS)
  const read = vi.fn(async (zoom: number, x: number, y: number) => slope(zoom, x, y, hill))
  expect(await fillGaps(data, ZOOM, X, Y, read)).toBe(true)
  expect(countGaps(data)).toBe(0)
  const real = slope(ZOOM, X, Y, hill)
  for (const [column, row] of [[0, 0], [128, 128], [255, 0], [0, 255], [255, 255]]) expect(heightAt(data, column, row)).toBeCloseTo(heightAt(real, column, row), 0)
  // En el borde este necesita la de al otro lado del meridiano.
  expect(read.mock.calls.map(([zoom, x]) => `${zoom}/${x}`)).toContain('13/4096')
})

test('si la de encima también está vacía se sube otro nivel', async () => {
  const data = empty()
  expect(await fillGaps(data, 15, X * 2, Y * 2, async (zoom, x, y) => zoom === 14 ? empty() : slope(zoom, x, y, hill))).toBe(true)
  expect(heightAt(data, 100, 100)).toBeCloseTo(heightAt(slope(15, X * 2, Y * 2, hill), 100, 100), 0)
})

test('solo se tocan los puntos que faltan', async () => {
  const data = slope(ZOOM, X, Y, () => 77)
  for (let row = 0; row < DEM_PX; row += 1) data.fill(0, (row * DEM_PX + 252) * 4, (row + 1) * DEM_PX * 4)
  expect(countGaps(data)).toBe(4 * DEM_PX)
  await fillGaps(data, ZOOM, X, Y, async (zoom, x, y) => slope(zoom, x, y, () => 90))
  expect(heightAt(data, 251, 40)).toBe(77)
  expect(heightAt(data, 252, 40)).toBeCloseTo(90, 1)
})

test('sin ningún nivel del que sacarlas se dice, y no se inventa', async () => {
  const data = empty()
  expect(await fillGaps(data, ZOOM, X, Y, async () => { throw new Error('sin red') })).toBe(false)
  expect(countGaps(data)).toBe(POINTS)
})

test('el fondo del mar no es un hueco', () => {
  expect(countGaps(slope(5, 1, 1, () => -10_900))).toBe(0)
})

test('los procesos aparte reciben la dirección de siempre', () => {
  expect(plainAddress(RELIEF_TILES)).toBe('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png')
})
