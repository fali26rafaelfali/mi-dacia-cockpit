import { expect, test } from 'vitest'
import { boxInView, tileMatrix } from './buildingLayer'
import { cameraOf } from './buildingProgram'
import { horizonAt } from './skyLayer'

/** Matriz de una cámara en `eye` que mira hacia el norte (y negativa) bajando `downDeg` grados. Por columnas, como MapLibre. */
function lookingNorth(eye: [number, number, number], downDeg: number): number[] {
  const [cos, sin] = [Math.cos(downDeg * Math.PI / 180), Math.sin(downDeg * Math.PI / 180)]
  const [near, far] = [.1, 1_000]
  const rows = [[1, 0, 0], [0, -sin, cos], [0, -cos, -sin]]
  const [right, up, front] = rows.map((row) => [...row, -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2])])
  const depth = front.map((value, index) => value * (far + near) / (far - near) - (index === 3 ? 2 * far * near / (far - near) : 0))
  return [0, 1, 2, 3].flatMap((column) => [right[column], up[column], depth[column], front[column]])
}

test('encuentra la cámara a partir de la matriz', () => {
  const [x, y, z] = cameraOf(lookingNorth([12, 30, 7], 20))
  expect(x).toBeCloseTo(12)
  expect(y).toBeCloseTo(30)
  expect(z).toBeCloseTo(7)
})

test('solo pide dibujar lo que cae delante de la cámara', () => {
  const matrix = lookingNorth([0, 0, 5], 10)
  expect(boxInView(matrix, -5, -60, 5, -50, 0, 10)).toBe(true)
  expect(boxInView(matrix, -5, 50, 5, 60, 0, 10)).toBe(false)
  expect(boxInView(matrix, 200, -60, 210, -50, 0, 10)).toBe(false)
  // La cámara dentro de la caja también cuenta.
  expect(boxInView(matrix, -50, -50, 50, 50, 0, 10)).toBe(true)
})

test('lleva la matriz del mapa a una tesela, con las alturas en metros', () => {
  const same = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const matrix = tileMatrix(same, 8192, 4096, .5)
  expect([matrix[12], matrix[13]]).toEqual([.5, .25])
  expect(matrix[10]).toBe(.5)
  expect(matrix[0] * 4096 * 6 * 2 ** 14).toBeCloseTo(1)
})

test('el horizonte queda en el centro al mirar de frente y sube al inclinar la vista hacia el suelo', () => {
  expect(horizonAt(lookingNorth([3, 4, 5], 0), 0)[1]).toBeCloseTo(0)
  const [x, y] = horizonAt(lookingNorth([3, 4, 5], 18), 0)
  expect(x).toBeCloseTo(0)
  expect(y).toBeCloseTo(Math.tan(18 * Math.PI / 180))
})
