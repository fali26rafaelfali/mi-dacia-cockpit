import type { Refuel } from '../../core/types'

const MONTH_MS = 30 * 24 * 3_600_000

export interface RefuelStats {
  /** Consumo de cada repostaje, por identificador. Falta en los que no se puede calcular. */
  consumption: Map<string, number>
  averageL100Km: number | null
  spentLastMonth: number
  averagePrice: number | null
}

/** Del más antiguo al más reciente. */
export const byDate = (refuels: Refuel[]) => [...refuels].sort((a, b) => a.date - b.date)

/**
 * Consumo de depósito lleno a depósito lleno: los litros echados desde el último lleno entre los
 * kilómetros hechos. Es el único cálculo exacto; con un repostaje a medias no se sabe cuánto quedaba.
 */
export function refuelStats(refuels: Refuel[], now: number): RefuelStats {
  const consumption = new Map<string, number>()
  let lastFullKm: number | null = null
  let liters = 0
  let totalLiters = 0
  let totalKm = 0
  for (const refuel of byDate(refuels)) {
    liters += refuel.liters
    if (!refuel.fullTank || refuel.odometerKm === undefined) continue
    const km = lastFullKm === null ? 0 : refuel.odometerKm - lastFullKm
    if (km > 0) {
      consumption.set(refuel.id, liters * 100 / km)
      totalLiters += liters
      totalKm += km
    }
    lastFullKm = refuel.odometerKm
    liters = 0
  }
  const paid = refuels.reduce((total, { totalPrice }) => total + totalPrice, 0)
  const bought = refuels.reduce((total, refuel) => total + refuel.liters, 0)
  return {
    consumption,
    averageL100Km: totalKm > 0 ? totalLiters * 100 / totalKm : null,
    spentLastMonth: refuels.reduce((total, { date, totalPrice }) => total + (now - date < MONTH_MS ? totalPrice : 0), 0),
    averagePrice: bought > 0 ? paid / bought : null,
  }
}

/** Devuelve qué está mal, o null si se puede guardar. Los errores al teclear falsean todo el consumo. */
export function refuelProblem(next: Refuel, refuels: Refuel[]): string | null {
  if (!(next.liters > 0 && next.liters <= 150)) return 'Escribe los litros, por ejemplo 38,5.'
  if (!(next.totalPrice > 0 && next.totalPrice <= 500)) return 'Escribe lo que has pagado, por ejemplo 52,40.'
  if (next.pricePerLiter < .4 || next.pricePerLiter > 4) return `Con esos datos el litro sale a ${next.pricePerLiter.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €. Revisa los litros y el importe.`
  const km = next.odometerKm
  if (km === undefined || !(km > 0 && km < 2_000_000)) return 'Escribe los kilómetros que marca el cuadro, por ejemplo 45320.'
  const before = refuels.filter(({ date, odometerKm }) => odometerKm !== undefined && date <= next.date).map(({ odometerKm }) => odometerKm!)
  const after = refuels.filter(({ date, odometerKm }) => odometerKm !== undefined && date > next.date).map(({ odometerKm }) => odometerKm!)
  if (before.some((other) => other >= km)) return `Los kilómetros tienen que ser más que los ${Math.max(...before).toLocaleString('es-ES')} del repostaje anterior.`
  if (after.some((other) => other <= km)) return `Los kilómetros tienen que ser menos que los ${Math.min(...after).toLocaleString('es-ES')} del repostaje siguiente.`
  return null
}
