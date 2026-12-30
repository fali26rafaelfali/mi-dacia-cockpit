import { expect, test } from 'vitest'
import { createDrawQuality } from './drawQuality'

function draw(quality: ReturnType<typeof createDrawQuality>, from: number, frames: number, everyMs: number, busy = false) {
  for (let frame = 0; frame < frames; frame += 1) quality.frame(from + frame * everyMs, busy)
  return quality.level()
}

test('si la tablet va bien se queda con todo', () => {
  expect(draw(createDrawQuality(), 0, 2_000, 1000 / 60)).toBe(3)
})

test('lo primero que se quita es el relieve de cerca', () => {
  const quality = createDrawQuality()
  expect(draw(quality, 0, 140, 30)).toBe(2)
  expect(draw(quality, 10_000, 2_000, 1000 / 60)).toBe(2)
})

test('a 30 por segundo quita los adornos, pero no las fachadas', () => {
  const quality = createDrawQuality()
  expect(draw(quality, 0, 2_000, 1000 / 30)).toBe(1)
  expect(draw(quality, 70_000, 2_000, 1000 / 30)).toBe(1)
})

test('si ni así llega, deja los volúmenes sencillos y ya no sube', () => {
  const quality = createDrawQuality()
  expect(draw(quality, 0, 1_000, 60)).toBe(0)
  expect(draw(quality, 100_000, 2_000, 1000 / 60)).toBe(0)
})

test('ni las pausas ni la carga de edificios cuentan como lentitud', () => {
  expect(draw(createDrawQuality(), 0, 1_000, 400)).toBe(3)
  expect(draw(createDrawQuality(), 0, 1_000, 60, true)).toBe(3)
})
