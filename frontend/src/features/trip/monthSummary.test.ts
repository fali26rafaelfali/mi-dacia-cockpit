import { expect, test } from 'vitest'
import type { Refuel } from '../../core/types'
import { monthName, monthsWithData, summarizeMonth } from './monthSummary'

const on = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour).getTime()
const trip = (startedAt: number, km: number, minutes: number) => ({ startedAt, tripM: km * 1000, elapsedS: minutes * 60 })
const refuel = (date: number, liters: number, pricePerLiter: number, odometerKm: number, fullTank = true): Refuel =>
  ({ id: `r-${date}`, date, liters, pricePerLiter, totalPrice: liters * pricePerLiter, odometerKm, fullTank })
const now = on(2026, 12, 31)

test('suma los viajes y los repostajes de cada mes por separado', () => {
  const trips = [trip(on(2026, 12, 3), 40, 50), trip(on(2026, 12, 31, 23), 10, 15), trip(on(2026, 11, 30, 23), 500, 300)]
  const refuels = [refuel(on(2026, 11, 2), 30, 1.5, 10_000), refuel(on(2026, 12, 5), 30, 1.6, 10_500)]
  // 30 litros en 500 km son 6 l/100 km; a 1,60 €, 9,6 céntimos por kilómetro.
  const december = summarizeMonth('2026-12', trips, refuels, now)
  expect(december).toMatchObject({ trips: 2, tripM: 50_000, elapsedS: 3_900, refuels: 1, spent: 48, liters: 30 })
  expect(december.costPerKm).toBeCloseTo(.096)
  expect(december.tripCost).toBeCloseTo(4.8)
  expect(summarizeMonth('2026-11', trips, refuels, now)).toMatchObject({ trips: 1, tripM: 500_000, spent: 45 })
})

test('sin dos depósitos llenos no se inventa lo que cuesta el kilómetro', () => {
  const trips = [trip(on(2026, 12, 3), 40, 50)]
  expect(summarizeMonth('2026-12', trips, [], now)).toMatchObject({ costPerKm: null, tripCost: null, spent: 0 })
  expect(summarizeMonth('2026-12', trips, [refuel(on(2026, 12, 5), 30, 1.6, 10_500)], now).costPerKm).toBeNull()
})

test('un mes sin repostar usa el precio de lo último que se echó', () => {
  const refuels = [refuel(on(2026, 9, 2), 30, 1.4, 10_000), refuel(on(2026, 10, 5), 30, 1.5, 10_500)]
  expect(summarizeMonth('2026-12', [], refuels, now).costPerKm).toBeCloseTo(.09)
})

test('ofrece los meses con datos y siempre el de ahora', () => {
  expect(monthsWithData([trip(on(2026, 10, 1), 1, 1)], [refuel(on(2026, 9, 2), 30, 1.4, 10_000)], now)).toEqual(['2026-12', '2026-10', '2026-09'])
  expect(monthsWithData([], [], now)).toEqual(['2026-12'])
  expect(monthName('2026-12')).toBe('Diciembre de 2026')
})
