import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { landscapeLight, type LandscapeLight } from './landscapeLight'
import { createLightFade, lightGap, mixLight } from './lightFade'

const clear = landscapeLight({ isDay: true, code: 0, fog: false }, 12)
const raining = landscapeLight({ isDay: true, code: 65, fog: false, rain: 1 }, 12)
const night = landscapeLight({ isDay: false, code: 0, fog: false }, 23)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

test('a medio camino, la luz queda entre las dos', () => {
  const half = mixLight(clear, raining, .5)
  half.sky.forEach((part, index) => expect(part).toBeCloseTo((clear.sky[index] + raining.sky[index]) / 2))
  expect(half.visibilityM).toBeCloseTo(Math.sqrt(clear.visibilityM * raining.visibilityM), 0)
  expect(mixLight(clear, raining, 1)).toBe(raining)
  expect(lightGap(clear, clear)).toBe(0)
  expect(lightGap(clear, night)).toBeGreaterThan(lightGap(clear, half))
})

test('el sol gira por el lado corto', () => {
  const [from, to] = [{ ...clear, azimuthDeg: 350 }, { ...clear, azimuthDeg: 10 }]
  expect(mixLight(from, to, .5).azimuthDeg).toBeCloseTo(0)
})

test('empieza a llover poco a poco: ningún paso se nota y se acaba en unos segundos', () => {
  const shown: LandscapeLight[] = []
  const fade = createLightFade((light) => shown.push(light))
  fade.to(clear, raining)
  vi.advanceTimersByTime(20_000)
  expect(shown.at(-1)).toBe(raining)
  expect(shown.length).toBeGreaterThan(40)
  const steps = [clear, ...shown].slice(1).map((light, index) => lightGap([clear, ...shown][index], light))
  expect(Math.max(...steps)).toBeLessThan(.04)
  // Terminado el cambio no se vuelve a pintar nada.
  const count = shown.length
  vi.advanceTimersByTime(5_000)
  expect(shown).toHaveLength(count)
})

test('si cambia de idea a mitad, sigue desde donde iba', () => {
  const shown: LandscapeLight[] = []
  const fade = createLightFade((light) => shown.push(light))
  fade.to(clear, raining)
  vi.advanceTimersByTime(1_500)
  const middle = shown.at(-1)!
  fade.to(middle, clear)
  vi.advanceTimersByTime(100)
  expect(lightGap(middle, shown.at(-1)!)).toBeLessThan(.04)
  vi.advanceTimersByTime(20_000)
  expect(shown.at(-1)).toBe(clear)
  fade.to(clear, raining)
  fade.stop()
  const count = shown.length
  vi.advanceTimersByTime(2_000)
  expect(shown).toHaveLength(count)
})
