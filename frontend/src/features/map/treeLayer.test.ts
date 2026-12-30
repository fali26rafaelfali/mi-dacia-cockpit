import { expect, it } from 'vitest'
import { landscapeLight } from './landscapeLight'
import { treeTint } from './treeLayer'

const bright = ([red, green, blue]: readonly number[]) => (red + green + blue) / 3

it('los árboles cogen la luz de la hora: a mediodía como se dibujaron, de noche oscuros y apagados', () => {
  const noon = treeTint(landscapeLight({ isDay: true, code: 0, fog: false }, 13))
  const night = treeTint(landscapeLight({ isDay: false, code: 0, fog: false }, 23))
  expect(bright(noon)).toBeCloseTo(1, 1)
  expect(noon[3]).toBe(0)
  expect(bright(night)).toBeLessThan(.7)
  expect(night[2]).toBeGreaterThan(night[0])
  expect(night[3]).toBeGreaterThan(0)
})

it('sin saber la luz se quedan como en la hoja', () => {
  expect(treeTint(null)).toEqual([1, 1, 1, 0])
})