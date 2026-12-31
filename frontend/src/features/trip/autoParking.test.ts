import { expect, test } from 'vitest'
import type { Parking } from '../../core/types'
import { canReplaceParking, startParkingWatch, watchParking } from './autoParking'

/** Pasa una lista de datos [segundo, km/h, ha llegado] y devuelve en qué segundos se ha guardado. */
function drive(readings: [atS: number, speedKph: number, arrived?: boolean, leaving?: boolean, away?: boolean][]) {
  let watch = startParkingWatch()
  return readings.flatMap(([atS, speedKph, arrived = false, leaving = false, away = false]) => {
    const result = watchParking(watch, { nowMs: atS * 1000, speedKph, arrived, leaving, away })
    watch = result.watch
    return result.parked ? [atS] : []
  })
}

test('guarda el sitio al quedarse parado después de llegar, una sola vez', () => {
  expect(drive([[0, 50], [10, 30, true], [20, 0, true], [30, 0, true], [40, 0, true], [60, 0, true]])).toEqual([40])
})

test('un semáforo antes de llegar no es aparcar', () => {
  expect(drive([[0, 50], [10, 0], [60, 0], [70, 40]])).toEqual([])
})

test('dando vueltas para aparcar vale el último sitio, aunque quede lejos de la puerta', () => {
  expect(drive([[0, 50, true], [10, 0, true], [35, 0, true], [50, 25], [60, 0], [85, 0]])).toEqual([35, 85])
})

test('al irse andando con la tablet no se guarda otro sitio', () => {
  expect(drive([[0, 50, true], [10, 0], [35, 0], [60, 5], [90, 0], [120, 0], [150, 4, false, true]])).toEqual([35])
})

test('al marcharse, los semáforos no cuentan como aparcar', () => {
  const parked: Parameters<typeof drive>[0] = [[0, 50, true], [10, 0, true], [35, 0, true]]
  // Dos horas después se va: se para cerca y luego lejos.
  expect(drive([...parked, [7_200, 40, true], [7_230, 0], [7_260, 0], [7_300, 60, false, false, true], [7_330, 0, false, false, true], [7_390, 0, false, false, true]])).toEqual([35])
  // Y si vuelve al mismo sitio, se guarda otra vez.
  expect(drive([...parked, [7_300, 60, false, false, true], [9_000, 40, true], [9_010, 0, true], [9_040, 0, true]])).toEqual([35, 9_040])
})

test('al bloquear la tablet nada más parar no espera', () => {
  expect(drive([[0, 50, true], [10, 0], [12, 0, false, true]])).toEqual([12])
  // Cambiar de aplicación en marcha no es aparcar.
  expect(drive([[0, 50, true], [10, 45, false, true]])).toEqual([])
  // Si no se ha llegado, tampoco.
  expect(drive([[0, 50], [10, 0, false, true]])).toEqual([])
})

test('no pisa lo guardado a mano hace un momento en el mismo sitio', () => {
  const at = (parkedAt: number, longitude: number, automatic = false): Parking => ({ id: `p-${parkedAt}`, parkedAt, automatic, location: { latitude: 37, longitude, accuracy: 5, timestamp: parkedAt } })
  const now = at(3_600_000, -5, true)
  expect(canReplaceParking(null, now)).toBe(true)
  expect(canReplaceParking(at(3_500_000, -5.0005), now)).toBe(false)
  expect(canReplaceParking(at(3_500_000, -5.0005, true), now)).toBe(true)
  expect(canReplaceParking(at(3_500_000, -5.05), now)).toBe(true)
  expect(canReplaceParking(at(0, -5.0005), now)).toBe(true)
})
