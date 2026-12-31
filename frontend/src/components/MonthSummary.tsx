import { useState } from 'react'
import { decimal, formatKm } from '../core/format'
import type { Refuel } from '../core/types'
import { monthName, monthsWithData, summarizeMonth, type TripTotals } from '../features/trip/monthSummary'
import { Icon } from './Icon'

const hours = (seconds: number) => {
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** Kilómetros, gasto y lo que cuesta cada kilómetro, mes a mes. */
export function MonthSummary({ trips, refuels, now }: { trips: TripTotals[]; refuels: Refuel[]; now: number }) {
  const months = monthsWithData(trips, refuels, now)
  const [chosen, setChosen] = useState(months[0])
  const at = Math.max(0, months.indexOf(chosen))
  const month = summarizeMonth(months[at], trips, refuels, now)
  return (
    <section className="cockpit-month" aria-label="Resumen del mes">
      <header>
        <button type="button" className="cockpit-icon-button cockpit-month__back" aria-label="Mes anterior" disabled={at === months.length - 1} onClick={() => setChosen(months[at + 1])}><Icon name="chevron" size={20} /></button>
        <h3>{monthName(months[at])}</h3>
        <button type="button" className="cockpit-icon-button" aria-label="Mes siguiente" disabled={at === 0} onClick={() => setChosen(months[at - 1])}><Icon name="chevron" size={20} /></button>
      </header>
      <dl>
        <div><dt>Recorrido</dt><dd>{formatKm(month.tripM)}</dd><dd>{month.trips === 1 ? '1 viaje' : `${month.trips} viajes`} · {hours(month.elapsedS)}</dd></div>
        <div><dt>Combustible</dt><dd>{decimal(month.spent, 2)} €</dd><dd>{month.refuels === 1 ? '1 repostaje' : `${month.refuels} repostajes`} · {decimal(month.liters)} l</dd></div>
        <div><dt>Cada kilómetro</dt><dd>{month.costPerKm === null ? '–' : `${decimal(month.costPerKm * 100)} cts`}</dd><dd>{month.tripCost === null ? 'sin medir' : `${decimal(month.tripCost, 2)} € en estos viajes`}</dd></div>
      </dl>
      <p className="cockpit-dialog__note">{month.costPerKm === null
        ? 'Para saber lo que cuesta el kilómetro apunta en Repostajes dos depósitos llenos con los kilómetros del cuadro.'
        : 'Solo combustible, con el consumo medido en tus repostajes.'} Cuenta los viajes grabados con REAL GPS.</p>
    </section>
  )
}
