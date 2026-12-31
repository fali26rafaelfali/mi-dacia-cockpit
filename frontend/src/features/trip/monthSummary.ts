import { dayKey } from '../../core/format'
import type { ArchivedTrip, Refuel } from '../../core/types'
import { byDate, refuelStats } from '../fuel/refuels'

/** Lo de un viaje que cuenta para el mes. */
export type TripTotals = Pick<ArchivedTrip, 'startedAt' | 'tripM' | 'elapsedS'>

export interface MonthSummary {
  trips: number
  tripM: number
  elapsedS: number
  refuels: number
  spent: number
  liters: number
  /**
   * Lo que cuesta cada kilómetro en combustible. Sale del consumo medido de lleno a lleno y no de dividir lo gastado
   * entre lo grabado: la app no graba todos los viajes, y el depósito que se llena un mes se gasta en el siguiente.
   */
  costPerKm: number | null
  tripCost: number | null
}

/** «2026-12», en la hora de aquí. */
export const monthKey = (at: number) => dayKey(at).slice(0, 7)

export function monthName(month: string): string {
  const [year, number] = month.split('-').map(Number)
  const name = new Date(year, number - 1, 15).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
  return name.charAt(0).toLocaleUpperCase('es') + name.slice(1)
}

/** Los meses con algo apuntado, del más reciente al más antiguo. El de ahora sale siempre. */
export const monthsWithData = (trips: readonly TripTotals[], refuels: readonly Refuel[], now: number) =>
  [...new Set([now, ...trips.map(({ startedAt }) => startedAt), ...refuels.map(({ date }) => date)].map(monthKey))].sort().reverse()

export function summarizeMonth(month: string, trips: readonly TripTotals[], refuels: Refuel[], now: number): MonthSummary {
  const done = trips.filter(({ startedAt }) => monthKey(startedAt) === month)
  const bought = refuels.filter(({ date }) => monthKey(date) === month)
  const sum = <Item>(list: readonly Item[], value: (item: Item) => number) => list.reduce((total, item) => total + value(item), 0)
  const tripM = sum(done, (trip) => trip.tripM)
  const spent = sum(bought, ({ totalPrice }) => totalPrice)
  const liters = sum(bought, (refuel) => refuel.liters)
  const { averageL100Km } = refuelStats(refuels, now)
  // Sin repostar ese mes se circuló con lo último que se había echado.
  const price = liters > 0 ? spent / liters : byDate(refuels).filter(({ date }) => monthKey(date) < month).at(-1)?.pricePerLiter ?? byDate(refuels)[0]?.pricePerLiter
  const costPerKm = averageL100Km === null || price === undefined ? null : averageL100Km / 100 * price
  return {
    trips: done.length, tripM, elapsedS: sum(done, ({ elapsedS }) => elapsedS), refuels: bought.length, spent, liters,
    costPerKm, tripCost: costPerKm === null ? null : tripM / 1000 * costPerKm,
  }
}
