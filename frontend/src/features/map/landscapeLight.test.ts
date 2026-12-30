import { expect, test } from 'vitest'
import { atNight, landscapeLight, toHex, type Rgb } from './landscapeLight'

const day = { isDay: true, code: 0, fog: false }
const bright = (colour: Rgb) => colour[0] + colour[1] + colour[2]

test('el sol va de este a oeste y al mediodía viene del sur', () => {
  expect(landscapeLight(day, 9).sun[0]).toBeGreaterThan(0)
  expect(landscapeLight(day, 12).azimuthDeg).toBe(180)
  expect(landscapeLight(day, 12).sun[1]).toBeGreaterThan(0)
  expect(landscapeLight(day, 17).sun[0]).toBeLessThan(0)
  for (const hour of [7, 12, 20, 23]) expect(Math.hypot(...landscapeLight(day, hour).sun)).toBeCloseTo(1)
})

test('de noche hay ventanas encendidas y de día no', () => {
  const night = landscapeLight({ ...day, isDay: false }, 23)
  expect(night.litWindows).toBeGreaterThan(0)
  expect(night.litWindows).toBeLessThan(.4)
  expect(landscapeLight(day, 12).litWindows).toBe(0)
  expect(bright(night.sky)).toBeLessThan(bright(landscapeLight(day, 12).sky) / 3)
  expect(night.sunColour.every((part) => part < .35)).toBe(true)
})

test('con nubes las sombras se ablandan, y con niebla la bruma empieza antes', () => {
  const shadows = [0, 1, 2, 3].map((code) => landscapeLight({ ...day, code }, 12).shadow)
  expect([...shadows].sort((a, b) => b - a)).toEqual(shadows)
  expect(new Set(shadows).size).toBe(4)
  expect(landscapeLight({ ...day, code: 45, fog: true }, 12).hazeStart).toBeLessThan(landscapeLight(day, 12).hazeStart)
})

test('las montañas se ven peor cuanto peor está el tiempo, y con niebla casi nada', () => {
  const seen = [0, 1, 2, 3, 61, 95].map((code) => landscapeLight({ ...day, code }, 12).visibilityM)
  expect([...seen].sort((a, b) => b - a)).toEqual(seen)
  expect(landscapeLight({ ...day, code: 45, fog: true }, 12).visibilityM).toBeLessThan(1_000)
})

test('cuanta más agua cae, más cerrado el cielo y menos se ve, sin escalones', () => {
  const lights = Array.from({ length: 20 }, (_, step) => landscapeLight({ ...day, code: 61, rain: (step + 1) / 20 }, 12))
  const [seen, sky] = [lights.map(({ visibilityM }) => visibilityM), lights.map((light) => bright(light.sky))]
  expect([...seen].sort((a, b) => b - a)).toEqual(seen)
  expect(seen.at(-1)).toBeLessThan(seen[0] / 2)
  expect(sky.at(-1)).toBeLessThan(sky[0])
  sky.slice(1).forEach((value, index) => expect(Math.abs(value - sky[index])).toBeLessThan(.06))
})

test('los colores salen como los pide el mapa', () => {
  expect(toHex([0, .5, 1])).toBe('#0080ff')
  expect(toHex([-1, 2, 0])).toBe('#00ff00')
  expect(atNight('#ffffff')).toMatch(/^#[0-9a-f]{6}$/)
})
