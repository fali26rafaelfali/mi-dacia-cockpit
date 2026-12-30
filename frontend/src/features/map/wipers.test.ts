import { expect, test, vi } from 'vitest'
import { BLADES, bladePlace, moveWipers, SWEEP_RAD, watchWipers, Wipers } from './wipers'

const run = (wipers: Wipers, strength: number, seconds: number, each = 1 / 60) => {
  const angles: number[] = []
  for (let at = 0; at < seconds; at += each) { wipers.step(each, strength); angles.push(wipers.angle) }
  return angles
}
/** Dónde se ven los dos extremos de la escobilla, en partes de la imagen. */
const ends = (index: number, angle: number) => {
  const [a, , c, d, , f, g] = bladePlace(BLADES[index], angle)
  return { pivot: { x: c, y: f }, tip: { x: (a + c) / (g + 1), y: (d + f) / (g + 1) } }
}

test('sin lluvia no se mueven', () => {
  expect(Math.max(...run(new Wipers(), 0, 20))).toBe(0)
})

test('suben hasta arriba y vuelven, sin saltos', () => {
  const angles = run(new Wipers(), 1, 10)
  expect(Math.max(...angles)).toBeCloseTo(SWEEP_RAD, 1)
  expect(Math.max(...angles.slice(1).map((angle, index) => Math.abs(angle - angles[index])))).toBeLessThan(.12)
})

test('con llovizna esperan entre pasadas y con lluvia fuerte no paran', () => {
  const passes = (strength: number) => { const wipers = new Wipers(); run(wipers, strength, 60); return wipers.count }
  expect(passes(.3)).toBeGreaterThan(8)
  expect(passes(.3)).toBeLessThan(20)
  expect(passes(1)).toBeGreaterThan(55)
})

test('al escampar acaban la pasada y se quedan abajo', () => {
  const wipers = new Wipers()
  run(wipers, 1, 1.3)
  expect(wipers.moving).toBe(true)
  const angles = run(wipers, 0, 5)
  expect(angles.at(-1)).toBe(0)
  expect(Math.max(...angles.slice(1).map((angle, index) => Math.abs(angle - angles[index])))).toBeLessThan(.12)
  expect(wipers.moving).toBe(false)
})

test('van al mismo ritmo a 20 imágenes por segundo que a 60', () => {
  const [slow, fast] = [new Wipers(), new Wipers()]
  run(slow, 1, 60, 1 / 20)
  run(fast, 1, 60, 1 / 60)
  expect(Math.abs(slow.count - fast.count)).toBeLessThan(5)
})

test('en reposo quedan tumbadas sobre el capó, donde estaban en la imagen de Blender', () => {
  const [left, right] = [ends(0, 0), ends(1, 0)]
  // Medido en la imagen de antes, de 2048 × 1152.
  expect(left.pivot.x).toBeCloseTo(693 / 2048, 1)
  expect(left.pivot.y).toBeCloseTo(605 / 1152, 1)
  expect(left.tip.x).toBeCloseTo(1243 / 2048, 1)
  expect(right.tip.x).toBeCloseTo(1690 / 2048, 1)
  expect(right.tip.y).toBeCloseTo(575 / 1152, 1)
})

test('arriba quedan de pie, dentro del parabrisas', () => {
  for (const index of [0, 1]) {
    const { pivot, tip } = ends(index, SWEEP_RAD)
    expect(tip.y).toBeLessThan(pivot.y - .2)
    expect(tip.y).toBeGreaterThan(0)
    expect(Math.abs(tip.x - pivot.x)).toBeLessThan(.15)
  }
})

test('quien dibuja el interior se entera de cada cambio, y solo de los cambios', () => {
  const move = vi.fn()
  const stop = watchWipers(move)
  expect(move).toHaveBeenLastCalledWith(0)
  moveWipers(.5)
  moveWipers(.5)
  expect(move).toHaveBeenCalledTimes(2)
  stop()
  moveWipers(0)
  expect(move).toHaveBeenCalledTimes(2)
})
