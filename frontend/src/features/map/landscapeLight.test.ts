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

test('los colores salen como los pide el mapa', () => {
  expect(toHex([0, .5, 1])).toBe('#0080ff')
  expect(toHex([-1, 2, 0])).toBe('#00ff00')
  expect(atNight('#ffffff')).toMatch(/^#[0-9a-f]{6}$/)
})
