import { expect, test } from 'vitest'
import { patches } from './surfacePatterns'

test('las manchas casan por los bordes: al repetir el dibujo no se ve la junta', () => {
  const size = 64
  const tone = patches(size, 5, 7)
  let inside = 0
  let seam = 0
  for (let row = 0; row < size; row += 1) {
    for (let column = 1; column < size; column += 1) inside = Math.max(inside, Math.abs(tone[row * size + column] - tone[row * size + column - 1]))
    seam = Math.max(seam, Math.abs(tone[row * size] - tone[row * size + size - 1]))
  }
  expect(seam).toBeLessThanOrEqual(inside * 1.1)
  expect(Math.max(...tone)).toBeLessThanOrEqual(1)
})
