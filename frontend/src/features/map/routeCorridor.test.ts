import { expect, test, vi } from 'vitest'
import { CELL_ZOOM, cellsAlong, mercator, RouteCorridor } from './routeCorridor'
import type { Coordinate } from './types'

const TILES = 2 ** 14
/** Coordenadas inventadas a partir de una posición dentro de una tesela de zoom 14. */
const at = (x: number, y: number): Coordinate => [(x / TILES - .5) * 360, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / TILES))) * 180 / Math.PI]

function fakeCanvas() {
  const context = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() }
  const canvas = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement
  return { canvas, context }
}

test('coloca las coordenadas en el mapa', () => {
  expect(mercator([0, 0])).toEqual({ x: .5, y: .5 })
  const { x, y } = mercator(at(9000.25, 7000.75))
  expect(x * TILES).toBeCloseTo(9000.25)
  expect(y * TILES).toBeCloseTo(7000.75)
})

test('una recta larga no se salta ningún trozo', () => {
  const line = [mercator(at(9000.05, 7000.05)), mercator(at(9002.05, 7000.05))]
  expect(cellsAlong(line).size).toBe(17)
  expect(2 ** (CELL_ZOOM - 14)).toBe(8)
})

test('dice a cuántos trozos queda la ruta', () => {
  const corridor = new RouteCorridor(null)
  expect([...corridor.distances(9000, 7000)].every((away) => away === 9)).toBe(true)
  corridor.set([at(9000.05, 7000.05), at(9000.95, 7000.05)])
  const near = corridor.distances(9000, 7000)
  expect([0, 8, 16, 24, 32, 63].map((chunk) => near[chunk])).toEqual([0, 1, 2, 3, 9, 9])
  expect(corridor.version).toBe(1)
})

test('solo se vuelve a dibujar al moverse bastante, al acercarse o con otra ruta', () => {
  const { canvas, context } = fakeCanvas()
  const corridor = new RouteCorridor(canvas)
  const route = [at(9000.1, 7000.1), at(9000.9, 7000.9)]
  corridor.set(route)
  const centre = mercator(at(9000.5, 7000.5))
  const metre = 1 / 40_000_000
  expect(corridor.paint(centre, 17, metre, 4)).toBe(canvas)
  expect(context.stroke).toHaveBeenCalledTimes(5)
  expect(corridor.paint({ x: centre.x + corridor.size * .02, y: centre.y }, 17.1, metre, 4)).toBeNull()
  expect(corridor.paint({ x: centre.x + corridor.size * .2, y: centre.y }, 17.1, metre, 4)).toBe(canvas)
  expect(corridor.paint({ x: centre.x + corridor.size * .2, y: centre.y }, 18, metre, 4)).toBe(canvas)
  corridor.set(route)
  expect(corridor.paint(centre, 18, metre, 4)).toBe(canvas)
})

test('desde dentro del coche guarda distancias y no se rehace por acercarse más', () => {
  const { canvas, context } = fakeCanvas()
  const corridor = new RouteCorridor(canvas)
  corridor.set([at(9000.1, 7000.1), at(9000.9, 7000.9)])
  const centre = mercator(at(9000.5, 7000.5))
  const metre = 1 / 40_000_000
  expect(corridor.paint(centre, 20, metre, 4)).toBe(canvas)
  context.stroke.mockClear()
  // Cambiar de vista obliga a dibujarlo de otra forma, aunque el mapa no se mueva.
  expect(corridor.paint(centre, 20, metre, 4, 8)).toBe(canvas)
  expect(context.stroke).toHaveBeenCalledTimes(20)
  expect(corridor.paint(centre, 21.5, metre, 4, 8)).toBeNull()
  expect(corridor.paint(centre, 20, metre, 4)).toBe(canvas)
})
