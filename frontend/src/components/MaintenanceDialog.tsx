import { useState, type FormEvent } from 'react'
import { formatOdometer, formatShortDate, parseOdometer } from '../core/format'
import { cockpitStorage } from '../core/storage'
import type { Maintenance, MaintenanceDue, MaintenanceKind, Refuel } from '../core/types'
import { currentOdometer, dueStatus, MAINTENANCE, type DueLevel } from '../features/maintenance/maintenance'
import { DialogFrame } from './DialogFrame'
import { Field } from './Fields'
import { Icon } from './Icon'

const BADGES: Record<DueLevel, { className: string; label: string }> = {
  none: { className: 'cockpit-badge', label: 'Sin aviso' },
  ok: { className: 'cockpit-badge cockpit-badge--ok', label: 'Al día' },
  soon: { className: 'cockpit-badge cockpit-badge--warning', label: 'Pronto' },
  overdue: { className: 'cockpit-badge cockpit-badge--danger', label: 'Pasado' },
}
const BAD_KM = 'Escribe los kilómetros solo con números, por ejemplo 45320.'

function DueForm({ due, usesKm, help, onSave, onCancel }: { due: MaintenanceDue | undefined; usesKm: boolean; help: string; onSave: (due: MaintenanceDue) => string; onCancel: () => void }) {
  const [date, setDate] = useState(due?.date ?? '')
  const [km, setKm] = useState(due?.km ? String(due.km) : '')
  const [error, setError] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const dueKm = km.trim() ? parseOdometer(km) : undefined
    if (dueKm !== undefined && !(dueKm > 0)) { setError(BAD_KM); return }
    setError(onSave({ ...(date && { date }), ...(dueKm && { km: dueKm }) }))
  }
  return (
    <form className="cockpit-list__line" onSubmit={submit}>
      <small>{help}</small>
      <div className="cockpit-fields">
        <Field label={usesKm ? 'Toca el día' : 'Vence el día'} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        {usesKm && <Field label="O al llegar a estos km" inputMode="numeric" placeholder="60000" value={km} onChange={(event) => setKm(event.target.value)} />}
      </div>
      {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
      <div className="cockpit-list__actions">
        <button type="button" className="cockpit-chip-button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="cockpit-chip-button cockpit-chip-button--accent">Guardar</button>
      </div>
    </form>
  )
}

export function MaintenanceDialog({ refuels, onChange, onClose }: { refuels: Refuel[]; onChange: (maintenance: Maintenance) => void; onClose: () => void }) {
  const [maintenance, setMaintenance] = useState(() => cockpitStorage.loadMaintenance())
  const [editing, setEditing] = useState<MaintenanceKind | 'odometer' | null>(null)
  const [km, setKm] = useState('')
  const [error, setError] = useState('')
  const [now] = useState(() => Date.now())
  const odometer = currentOdometer(maintenance, refuels)

  /** Devuelve el texto del error, o vacío si se ha guardado. */
  const save = (change: Partial<Maintenance>): string => {
    const next = { ...maintenance, ...change, updatedAt: Date.now() }
    if (!cockpitStorage.saveMaintenance(next)) return 'No se ha podido guardar: la tablet no tiene sitio o no permite almacenar datos.'
    setMaintenance(next)
    onChange(next)
    setEditing(null)
    return ''
  }
  const saveOdometer = (event: FormEvent) => {
    event.preventDefault()
    const value = parseOdometer(km)
    setError(value > 0 && value < 2_000_000 ? save({ odometer: { km: value, at: Date.now() } }) : BAD_KM)
  }

  return (
    <DialogFrame title="Mantenimiento" eyebrow="La app te avisa 30 días o 1.000 km antes" icon="wrench" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      <div className="cockpit-list">
        <article>
          <div><strong>Kilómetros del coche</strong><small>{odometer ? `Apuntados el ${formatShortDate(odometer.at)}${odometer.fromRefuel ? ', en un repostaje' : ''}` : 'Hacen falta para avisarte por kilómetros'}</small></div>
          <span><b>{odometer ? formatOdometer(odometer.km) : 'Sin apuntar'}</b></span>
          {editing === 'odometer'
            ? <form className="cockpit-list__line" onSubmit={saveOdometer}>
              <Field label="Kilómetros que marca el cuadro" inputMode="numeric" placeholder="45320" value={km} onChange={(event) => setKm(event.target.value)} />
              {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
              <div className="cockpit-list__actions">
                <button type="button" className="cockpit-chip-button" onClick={() => setEditing(null)}>Cancelar</button>
                <button type="submit" className="cockpit-chip-button cockpit-chip-button--accent">Guardar</button>
              </div>
            </form>
            : <div className="cockpit-list__actions"><button type="button" className="cockpit-chip-button" onClick={() => { setKm(''); setError(''); setEditing('odometer') }}>Poner los de hoy</button></div>}
        </article>
        {MAINTENANCE.map(({ kind, label, icon, usesKm, help }) => {
          const due = maintenance.items[kind]
          const status = dueStatus(due, odometer, now)
          const when = [due?.date && formatShortDate(new Date(`${due.date}T12:00:00`).getTime()), due?.km && formatOdometer(due.km)].filter(Boolean).join(' o ')
          return <article key={kind}>
            <div className="cockpit-list__title"><Icon name={icon} /><div><strong>{label}</strong><small>{when ? `${when} · ${status.text}` : status.text}</small></div></div>
            <span className={BADGES[status.level].className}>{BADGES[status.level].label}</span>
            {editing === kind
              ? <DueForm due={due} usesKm={usesKm} help={help} onCancel={() => setEditing(null)} onSave={(next) => save({ items: { ...maintenance.items, [kind]: next } })} />
              : <div className="cockpit-list__actions">
                <button type="button" className="cockpit-chip-button" onClick={() => setEditing(kind)}>{due ? 'Cambiar' : 'Apuntar cuándo toca'}</button>
              </div>}
          </article>
        })}
      </div>
    </DialogFrame>
  )
}
