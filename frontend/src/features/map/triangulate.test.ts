import { expect, test } from 'vitest'
import { triangulate } from './triangulate'
import { doubleArea, type Ring } from './vectorTile'

/** Superficie que cubren los triángulos y si todos miran hacia el mismo lado. */
function covered(rings: Ring[]) {
  const points = rings.flat()
  const indices = triangulate(rings)
  let sum = 0
  let backwards = 0
  for (let at = 0; at < indices.length; at += 3) {
    const area = doubleArea([0, 1, 2].flatMap((step) => points.slice(indices[at + step] * 2, indices[at + step] * 2 + 2)))
    if (area < 0) backwards += 1
    sum += area
  }
  return { sum, backwards, triangles: indices.length / 3 }
}
const solid = (rings: Ring[]) => rings.reduce((sum, ring) => sum + doubleArea(ring), 0)

const square: Ring = [0, 0, 100, 0, 100, 100, 0, 100]
const corner: Ring = [0, 0, 100, 0, 100, 40, 40, 40, 40, 100, 0, 100]
const yard = (x: number, y: number, side = 20): Ring => [x, y, x, y + side, x + side, y + side, x + side, y]

test('cubre justo la planta: cuadrada, en ele y con uno o varios patios', () => {
  for (const rings of [[square], [corner], [square, yard(40, 40)], [square, yard(10, 10), yard(60, 15), yard(35, 65)], [square, yard(10, 40), yard(40, 40), yard(70, 40)]]) {
    expect(covered(rings)).toMatchObject({ sum: solid(rings), backwards: 0 })
  }
  expect(covered([square]).triangles).toBe(2)
})

test('no importa por qué punto ni hacia qué lado empiece el contorno', () => {
  const backwards: Ring = [0, 100, 100, 100, 100, 0, 0, 0]
  expect(covered([backwards]).sum).toBe(doubleArea(square))
  for (let shift = 0; shift < corner.length; shift += 2) expect(covered([[...corner.slice(shift), ...corner.slice(0, shift)]]).sum).toBe(doubleArea(corner))
})

test('los puntos repetidos o en línea recta no estorban', () => {
  expect(covered([[0, 0, 50, 0, 100, 0, 100, 0, 100, 100, 0, 100, 0, 50]]).sum).toBe(doubleArea(square))
})

test('un contorno imposible termina igualmente', () => {
  expect(triangulate([[0, 0, 100, 100, 100, 0, 0, 100, 50, -20]]).length % 3).toBe(0)
  expect(triangulate([[0, 0, 10, 0, 20, 0]])).toEqual([])
})
