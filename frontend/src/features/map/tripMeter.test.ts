import { expect, test } from 'vitest'
import { advanceTrip, type TripFix } from './tripMeter'

// 0,0001° de latitud son unos 11,1 m.
const fix = (steps: number, seconds: number, extra: Partial<TripFix> = {}): TripFix =>
  ({ coordinate: [-5.4, 36.2 + steps * .0001], timestamp: seconds * 1000, accuracyM: 5, speedMps: 11, ...extra })

const travel = (fixes: TripFix[]) => fixes.reduce<{ anchor: TripFix | null; total: number }>((state, next) => {
  const { anchor, addedM } = advanceTrip(state.anchor, next)
  return { anchor, total: state.total + addedM }
}, { anchor: null, total: 0 }).total

test('suma lo recorrido, también a paso lento', () => {
  expect(travel(Array.from({ length: 101 }, (_, index) => fix(index, index)))).toBeCloseTo(1112, -1)
  expect(travel(Array.from({ length: 101 }, (_, index) => fix(index * .2, index, { speedMps: 2.2 })))).toBeGreaterThan(205)
})

test('no suma el baile del GPS con el coche parado', () => {
  expect(travel(Array.from({ length: 200 }, (_, index) => fix(index % 2 ? 1.2 : 0, index, { speedMps: 0 })))).toBe(0)
  expect(travel(Array.from({ length: 200 }, (_, index) => fix(index % 2 ? .4 : 0, index, { speedMps: null })))).toBe(0)
})

test('descarta saltos imposibles y posiciones muy imprecisas', () => {
  expect(travel([fix(0, 0), fix(500, 1), fix(501, 2)])).toBeCloseTo(11, 0)
  expect(travel([fix(0, 0), fix(30, 5, { accuracyM: 400 }), fix(2, 6)])).toBeCloseTo(22, 0)
})

test('cuenta el tramo de un túnel al recuperar la señal', () => {
  expect(travel([fix(0, 0), fix(100, 60)])).toBeCloseTo(1112, -1)
})
