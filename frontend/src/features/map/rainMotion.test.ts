import { expect, test } from 'vitest'
import { cubeSize, densityAt, MOST_DROPS, rainAmount, RainMotion, SEAT_CUBE_M, sheetAlpha, sheetRadii, wetter, type Step, type Vec3 } from './rainMotion'

const still: Step = { dt: 1 / 60, sizeM: SEAT_CUBE_M, moved: [0, 0, 0], car: [0, 0, 0], wind: [0, 0], snow: false, timeS: 0 }
const run = (motion: RainMotion, step: Partial<Step>, times = 120) => { for (let index = 0; index < times; index += 1) motion.step({ ...still, ...step }, 34) }
/** Lo que se ha corrido el dibujo, por el lado corto de la vuelta. */
const drift = (from: number, to: number) => ((to - from) % 1 + 1.5) % 1 - .5

test('parado y sin viento las gotas caen a plomo', () => {
  const motion = new RainMotion()
  run(motion, {})
  expect(motion.trail[0]).toBeCloseTo(0)
  expect(motion.trail[1]).toBeCloseTo(0)
  expect(motion.trail[2]).toBeLessThan(-.2)
})

test('cuanto más se corre más de lado se ven, y contra la marcha', () => {
  const tilt = (metres: number) => {
    const motion = new RainMotion()
    // Hacia el norte: el sur es positivo.
    run(motion, { moved: [0, -metres / 60, 0], car: [0, -metres / 60, 0] })
    return motion.trail[1] / -motion.trail[2]
  }
  expect(tilt(10)).toBeGreaterThan(.5)
  expect(tilt(25)).toBeGreaterThan(tilt(10) * 2)
})

test('el viento las empuja y los copos caen despacio', () => {
  const [windy, snowy] = [new RainMotion(), new RainMotion()]
  run(windy, { wind: [10, 0] })
  run(snowy, { snow: true })
  expect(windy.trail[0]).toBeGreaterThan(.05)
  expect(Math.abs(snowy.trail[2])).toBeLessThan(Math.abs(windy.trail[2]) / 3)
})

test('al avanzar las gotas se quedan en su sitio del mundo: no se mueven con el coche', () => {
  const motion = new RainMotion()
  const before = motion.drops[0]
  motion.step({ ...still, moved: [1.5, 0, 0], car: [1.5, 0, 0] }, 34)
  expect(drift(before, motion.drops[0]) * SEAT_CUBE_M).toBeCloseTo(-1.5, 1)
  expect(drift(0, motion.ground[0]) * 34).toBeCloseTo(-1.5, 5)
})

test('un cambio de vista no lanza las gotas por los aires', () => {
  const motion = new RainMotion()
  run(motion, {})
  const [drops, trail] = [[...motion.drops], [...motion.trail]]
  motion.step({ ...still, moved: [4_000, 900, 0], car: [4_000, 900, 0] }, 34)
  expect([...motion.drops]).toEqual(drops)
  motion.trail.forEach((value, axis) => expect(value).toBeCloseTo(trail[axis]))
})

test('desde más lejos el cubo crece con la vista, hasta un tope', () => {
  expect(cubeSize(500, true)).toBe(SEAT_CUBE_M)
  expect(cubeSize(200, false)).toBeGreaterThan(200)
  expect(cubeSize(90_000, false)).toBe(cubeSize(200_000, false))
})

test('llovizna, lluvia y lluvia fuerte se distinguen, y una tablet lenta dibuja menos', () => {
  const drops = [.32, .7, 1].map((strength) => rainAmount(strength, 3).drops)
  expect(drops[1]).toBeGreaterThan(drops[0] * 2)
  expect(drops[2]).toBeGreaterThan(drops[1] * 1.3)
  expect(drops[2]).toBe(MOST_DROPS)
  for (const level of [0, 1, 2] as const) for (const kind of ['drops', 'splashes', 'sheets', 'beads'] as const) expect(rainAmount(1, level)[kind]).toBeLessThan(rainAmount(1, (level + 1) as 1 | 2 | 3)[kind])
  expect(rainAmount(0, 3)).toMatchObject({ drops: 0, splashes: 0, beads: 0 })
})

test('las cortinas van de lejos a cerca y cada una tapa lo que le toca del camino', () => {
  const radii = sheetRadii(500, 15_000, 8)
  expect(radii[0]).toBe(15_000)
  expect(radii.at(-1)).toBeCloseTo(500)
  expect([...radii].sort((a, b) => b - a)).toEqual(radii)
  const covers = sheetAlpha(radii, .75)
  covers.forEach((cover) => { expect(cover).toBeGreaterThan(0); expect(cover).toBeLessThan(1) })
  // Con más cortinas no se tapa más: se reparte.
  const through = (count: number) => sheetAlpha(sheetRadii(500, 15_000, count), .1).reduce((left, cover) => left * (1 - cover), 1)
  expect(through(8)).toBeCloseTo(through(6), 1)
})

test('llueve en los sitios de la ruta en los que toca y no en todo el mapa', () => {
  const spots: Vec3[] = [[0, 0, 0], [6_000, 0, .9]]
  expect(densityAt(spots, 0, 0, 1_500)).toBeLessThan(.01)
  expect(densityAt(spots, 6_000, 0, 1_500)).toBeGreaterThan(.75)
  expect(densityAt(spots, 6_000, 9_000, 1_500)).toBeLessThan(.01)
})

test('se moja en unos segundos y tarda más en secarse', () => {
  expect(wetter(0, 1, 6)).toBeGreaterThan(.6)
  expect(wetter(1, 0, 6)).toBeGreaterThan(.8)
})
