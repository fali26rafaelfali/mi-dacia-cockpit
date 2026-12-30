import { expect, test } from 'vitest'
import { fixedSeed, floorsFor, lookFor, realColour, SHEET_LAYER, type BuildingFacts } from './buildingLooks'

const house: BuildingFacts = { seed: 1, areaM2: 95, heightM: 7, rectangular: .98, corners: 4, hasYards: false }
const looks = (facts: Partial<BuildingFacts>, count = 400) => Array.from({ length: count }, (_, index) => lookFor({ ...house, ...facts, seed: fixedSeed(index, 7) }))

test('un edificio sale siempre igual y los vecinos no son todos iguales', () => {
  expect(lookFor(house)).toEqual(lookFor({ ...house }))
  expect(new Set(looks({}).map(({ wall }) => wall.join())).size).toBeGreaterThan(8)
  expect(new Set(looks({}).map(({ roof }) => roof)).size).toBe(3)
})

test('distingue casas, bloques, naves y casetas por su tamaño y el uso del suelo', () => {
  expect(lookFor(house).kind).toBe('casa')
  expect(lookFor({ ...house, heightM: 21, areaM2: 400 }).kind).toBe('bloque')
  expect(lookFor({ ...house, heightM: 8, areaM2: 900, landuse: 'industrial' }).kind).toBe('nave')
  expect(lookFor({ ...house, heightM: 25, areaM2: 900, landuse: 'commercial' }).kind).toBe('oficina')
  expect(lookFor({ ...house, heightM: 3, areaM2: 9 })).toMatchObject({ kind: 'caseta', parapet: false, layer: SHEET_LAYER.liso })
})

test('solo hay tejado inclinado sobre plantas sencillas', () => {
  expect(looks({ corners: 9 }).every(({ roof }) => roof === 'plano')).toBe(true)
  expect(looks({ hasYards: true }).every(({ roof }) => roof === 'plano')).toBe(true)
  expect(looks({ heightM: 24, areaM2: 300 }).every(({ roof }) => roof === 'plano')).toBe(true)
})

test('las plantas salen de la altura, y nunca hay menos de una', () => {
  expect([2, 3.5, 7, 21, 60].map(floorsFor)).toEqual([1, 1, 2, 6, 17])
  expect(floorsFor(900)).toBe(63)
})

test('respeta el color real cuando el mapa lo trae', () => {
  const [red, green, blue] = lookFor({ ...house, colour: '#c03020' }).wall
  expect(red).toBeGreaterThan(green + 40)
  expect(green).toBeGreaterThan(blue)
  expect(realColour('#fa0')).toEqual(realColour('#ffaa00'))
  expect(realColour('light yellow')).toEqual(realColour('lightyellow'))
  for (const unknown of ['', 'rojizo', '#12', undefined, 7]) expect(realColour(unknown)).toBeNull()
})
