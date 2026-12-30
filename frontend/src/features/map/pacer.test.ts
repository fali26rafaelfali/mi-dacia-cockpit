import { expect, test } from 'vitest'
import { createPacer } from './pacer'

/** Imágenes dibujadas durante `ms` si la pantalla avisa cada `every` ms. */
function run(isDue: (now: number) => boolean, from: number, ms: number, every: number) {
  let drawn = 0
  for (let now = from; now < from + ms; now += every) if (isDue(now)) drawn += 1
  return drawn / ms * 1000
}

test('va a 60 imágenes por segundo, también en pantallas de 120', () => {
  expect(run(createPacer(), 0, 5_000, 1000 / 60)).toBeCloseTo(60, -1)
  expect(run(createPacer(), 0, 5_000, 1000 / 120)).toBeCloseTo(60, -1)
})

test('si la tablet no llega baja a 30 constantes y al minuto lo vuelve a intentar', () => {
  const isDue = createPacer()
  run(isDue, 0, 6_000, 28)
  // Aunque ahora sobre tiempo, sigue a 30: cambiar cada poco se nota más.
  expect(run(isDue, 6_000, 5_000, 1000 / 60)).toBeCloseTo(30, 0)
  run(isDue, 11_000, 60_000, 1000 / 60)
  expect(run(isDue, 71_000, 5_000, 1000 / 60)).toBeCloseTo(60, -1)
})

test('una pausa o un tirón suelto no la hacen bajar', () => {
  const isDue = createPacer()
  run(isDue, 0, 1_000, 1000 / 60)
  run(isDue, 20_000, 1_000, 1000 / 60)
  run(isDue, 21_300, 1_000, 1000 / 60)
  expect(run(isDue, 22_300, 5_000, 1000 / 60)).toBeCloseTo(60, -1)
})
