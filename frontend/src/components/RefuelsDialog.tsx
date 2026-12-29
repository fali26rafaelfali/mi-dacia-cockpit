import { useState, type FormEvent } from 'react'
import { dayKey, decimal, formatOdometer, formatShortDate, parseDecimal, parseOdometer } from '../core/format'
import { cockpitStorage } from '../core/storage'
import type { FuelType, Refuel } from '../core/types'
import { byDate, refuelProblem, refuelStats } from '../features/fuel/refuels'
import { DialogFrame } from './DialogFrame'
import { Field, Switch } from './Fields'
import { Icon } from './Icon'

const NOT_SAVED = 'No se ha podido guardar: la tablet no tiene sitio o no permite almacenar datos.'

function RefuelForm({ refuels, fuel, onAdd, onCancel }: { refuels: Refuel[]; fuel: FuelType; onAdd: (refuel: Refuel) => boolean; onCancel: () => void }) {
  const [today] = useState(() => dayKey(Date.now()))
  const [liters, setLiters] = useState('')
  const [price, setPrice] = useState('')
  const [km, setKm] = useState('')
  const [day, setDay] = useState(today)
  const [fullTank, setFullTank] = useState(true)
  const [error, setError] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const paid = parseDecimal(price)
    const poured = parseDecimal(liters)
    const odometer = parseOdometer(km)
    // El día de hoy lleva la hora real; un día pasado, el mediodía.
    const date = day === today ? Date.now() : new Date(`${day}T12:00:00`).getTime()
    if (!Number.isFinite(date) || date > Date.now()) { setError('Elige el día del repostaje, hoy o antes.'); return }
    const next: Refuel = {
      id: `repostaje-${Date.now()}`,
      date,
      liters: poured,
      totalPrice: paid,
      pricePerLiter: paid / poured,
      odometerKm: Number.isNaN(odometer) ? undefined : odometer,
      fuelType: fuel,
      fullTank,
    }
    const problem = refuelProblem(next, refuels)
    if (problem) { setError(problem); return }
    if (!onAdd(next)) setError(NOT_SAVED)
  }

  return (
    <form onSubmit={submit}>
      <div className="cockpit-fields">
        <Field label="Litros" inputMode="decimal" placeholder="38,5" value={liters} onChange={(event) => setLiters(event.target.value)} />
        <Field label="Total pagado (€)" inputMode="decimal" placeholder="52,40" value={price} onChange={(event) => setPrice(event.target.value)} />
        <Field label="Kilómetros del cuadro" inputMode="numeric" placeholder="45320" value={km} onChange={(event) => setKm(event.target.value)} />
        <Field label="Día" type="date" max={today} value={day} onChange={(event) => setDay(event.target.value)} />
      </div>
      <Switch label="He llenado el depósito" detail="El consumo se calcula entre dos llenos" checked={fullTank} onChange={setFullTank} />
      {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
      <div className="cockpit-form-actions">
        <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="cockpit-button">Guardar repostaje</button>
      </div>
    </form>
  )
}

export function RefuelsDialog({ fuel, onChange, onClose }: { fuel: FuelType; onChange: (refuels: Refuel[]) => void; onClose: () => void }) {
  const [refuels, setRefuels] = useState(() => cockpitStorage.loadRefuels())
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [openedAt] = useState(() => Date.now())
  const stats = refuelStats(refuels, openedAt)

  const save = (next: Refuel[]) => {
    if (!cockpitStorage.saveRefuels(next)) return false
    setRefuels(next)
    onChange(next)
    return true
  }
  const remove = (id: string) => {
    setError(save(refuels.filter((refuel) => refuel.id !== id)) ? '' : NOT_SAVED)
    setDeleting(null)
  }

  return (
    <DialogFrame title="Repostajes" eyebrow={refuels.length === 1 ? '1 repostaje' : `${refuels.length} repostajes`} icon="receipt" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      {!adding && refuels.length > 0 && <div className="cockpit-tiles cockpit-tiles--three">
        <div className="cockpit-tile"><span>Consumo medio</span><strong>{stats.averageL100Km === null ? '–' : <>{decimal(stats.averageL100Km)}<em> l/100 km</em></>}</strong></div>
        <div className="cockpit-tile"><span>Últimos 30 días</span><strong>{decimal(stats.spentLastMonth, 2)}<em> €</em></strong></div>
        <div className="cockpit-tile"><span>Precio medio</span><strong>{stats.averagePrice === null ? '–' : <>{decimal(stats.averagePrice, 3)}<em> €/l</em></>}</strong></div>
      </div>}
      {adding
        ? <RefuelForm refuels={refuels} fuel={fuel} onCancel={() => setAdding(false)} onAdd={(refuel) => { const saved = save([...refuels, refuel]); if (saved) setAdding(false); return saved }} />
        : <button type="button" className="cockpit-button" onClick={() => setAdding(true)}><Icon name="plus" size={20} />Añadir repostaje</button>}
      {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
      {!adding && stats.averageL100Km === null && <p className="cockpit-dialog__note">Para saber el consumo real hacen falta dos repostajes con el depósito lleno y los kilómetros del cuadro.</p>}
      {!adding && <div className="cockpit-list">{byDate(refuels).reverse().map((refuel) => {
        const consumption = stats.consumption.get(refuel.id)
        return <article key={refuel.id}>
          <div><strong>{formatShortDate(refuel.date)}</strong><small>{decimal(refuel.liters, 2)} l a {decimal(refuel.pricePerLiter, 3)} €{refuel.odometerKm !== undefined && ` · ${formatOdometer(refuel.odometerKm)}`}{refuel.fullTank === false && ' · sin llenar'}</small></div>
          <span><b>{decimal(refuel.totalPrice, 2)} €</b><small>{consumption === undefined ? 'Sin consumo' : `${decimal(consumption)} l/100 km`}</small></span>
          <div className="cockpit-list__actions">{deleting === refuel.id
            ? <><button type="button" className="cockpit-chip-button" onClick={() => setDeleting(null)}>No borrar</button><button type="button" className="cockpit-chip-button cockpit-chip-button--danger" onClick={() => remove(refuel.id)}><Icon name="trash" size={16} />Sí, borrar este repostaje</button></>
            : <button type="button" className="cockpit-chip-button" onClick={() => setDeleting(refuel.id)}><Icon name="trash" size={16} />Borrar</button>}
          </div>
        </article>
      })}</div>}
    </DialogFrame>
  )
}
