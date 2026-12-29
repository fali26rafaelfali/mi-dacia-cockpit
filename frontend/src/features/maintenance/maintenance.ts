import type { IconName } from '../../components/Icon'
import { formatOdometer } from '../../core/format'
import type { Maintenance, MaintenanceDue, MaintenanceKind, Refuel } from '../../core/types'

const DAY_MS = 24 * 3_600_000
const SOON_DAYS = 30
const SOON_KM = 1_000

export const MAINTENANCE: { kind: MaintenanceKind; label: string; icon: IconName; usesKm: boolean; help: string }[] = [
  { kind: 'itv', label: 'ITV', icon: 'checklist', usesKm: false, help: 'La fecha exacta está en la ficha técnica; la pegatina del parabrisas solo marca el mes.' },
  { kind: 'insurance', label: 'Seguro', icon: 'shield', usesKm: false, help: 'La fecha de vencimiento está en el recibo o en la póliza.' },
  { kind: 'oil', label: 'Cambio de aceite', icon: 'oil', usesKm: true, help: 'Copia lo que puso el taller en la pegatina o la factura del último cambio.' },
  { kind: 'tires', label: 'Neumáticos', icon: 'tire', usesKm: true, help: 'Cuándo quieres revisarlos o cambiarlos.' },
]

export type DueLevel = 'none' | 'ok' | 'soon' | 'overdue'

export interface DueStatus {
  level: DueLevel
  text: string
}

export interface Odometer {
  km: number
  at: number
  fromRefuel: boolean
}

/** El dato más reciente entre el apuntado a mano y el del último repostaje. */
export function currentOdometer(maintenance: Maintenance, refuels: Refuel[]): Odometer | null {
  const known: Odometer[] = refuels.flatMap(({ odometerKm, date }) => odometerKm === undefined ? [] : [{ km: odometerKm, at: date, fromRefuel: true }])
  if (maintenance.odometer) known.push({ ...maintenance.odometer, fromRefuel: false })
  return known.reduce<Odometer | null>((latest, next) => !latest || next.at > latest.at ? next : latest, null)
}

const plural = (days: number) => days === 1 ? '1 día' : `${days} días`

function dateStatus(date: string, now: number): DueStatus {
  // A mediodía para que un cambio de hora no sume ni quite un día.
  const today = new Date(now).setHours(12, 0, 0, 0)
  const days = Math.round((new Date(`${date}T12:00:00`).getTime() - today) / DAY_MS)
  if (days < 0) return { level: 'overdue', text: `Pasó hace ${plural(-days)}` }
  return { level: days <= SOON_DAYS ? 'soon' : 'ok', text: days === 0 ? 'Es hoy' : days <= 90 ? `${days === 1 ? 'Queda' : 'Quedan'} ${plural(days)}` : `Quedan ${Math.floor(days / 30.4)} meses` }
}

function kmStatus(km: number, odometer: Odometer | null): DueStatus {
  if (!odometer) return { level: 'none', text: 'Apunta los km del coche para avisarte' }
  const left = km - odometer.km
  if (left < 0) return { level: 'overdue', text: `Pasado en ${formatOdometer(-left)}` }
  return { level: left <= SOON_KM ? 'soon' : 'ok', text: `Quedan ${formatOdometer(left)}` }
}

const LEVELS: DueLevel[] = ['none', 'ok', 'soon', 'overdue']

/** La fecha y los kilómetros por separado, primero lo que esté peor. */
const dueParts = (due: MaintenanceDue | undefined, odometer: Odometer | null, now: number): DueStatus[] => [
  ...(due?.date ? [dateStatus(due.date, now)] : []),
  ...(due?.km ? [kmStatus(due.km, odometer)] : []),
].sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))

export function dueStatus(due: MaintenanceDue | undefined, odometer: Odometer | null, now: number): DueStatus {
  const parts = dueParts(due, odometer, now)
  return parts.length ? { level: parts[0].level, text: parts.map(({ text }) => text).join(' · ') } : { level: 'none', text: 'Sin apuntar' }
}

export interface MaintenanceAlert extends DueStatus {
  kind: MaintenanceKind
  label: string
}

/** Lo que ya ha pasado o está cerca, primero lo más urgente y solo con el dato que hace saltar el aviso. */
export function maintenanceAlerts(maintenance: Maintenance, refuels: Refuel[], now: number): MaintenanceAlert[] {
  const odometer = currentOdometer(maintenance, refuels)
  return MAINTENANCE
    .flatMap(({ kind, label }) => dueParts(maintenance.items[kind], odometer, now).slice(0, 1).map((part) => ({ kind, label, ...part })))
    .filter(({ level }) => level === 'soon' || level === 'overdue')
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))
}
