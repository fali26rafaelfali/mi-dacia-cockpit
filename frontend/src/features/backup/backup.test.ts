import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ArchivedTrip } from '../../core/types'
import { applyRestore, createBackup, overdueBackupDays, parseBackup, planRestore } from './backup'

const trip = (startedAt: number, tripM = 1_000): ArchivedTrip =>
  ({ startedAt, endedAt: startedAt + 60_000, tripM, elapsedS: 60, maxSpeedKph: 50, track: [[3620000, -540000, startedAt / 1000, 10, 10, 60]] })
const activeTrip = (startedAt: number, tripM: number) =>
  ({ tripM, elapsedS: 60, maxSpeedKph: 50, track: [[[36.2, -5.4, startedAt], [36.21, -5.4, startedAt + 60_000]]] })
const parking = (parkedAt: number) => ({ id: `p${parkedAt}`, parkedAt, location: { latitude: 36.2, longitude: -5.4, accuracy: 5, timestamp: parkedAt } })
const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))
const stored = (key: string) => JSON.parse(localStorage.getItem(key)!)
const starts = () => stored('cockpit_trip_history').map(({ startedAt }: ArchivedTrip) => startedAt)

beforeEach(() => localStorage.clear())
afterEach(() => { vi.restoreAllMocks() })

test('una tablet vacía recupera todo lo de la copia', () => {
  store('cockpit_trip_history', [trip(3_000), trip(1_000)])
  store('cockpit_parking', parking(5_000))
  store('cockpit_settings', { weatherKey: 'antigua' })
  localStorage.setItem('cockpit_theme', 'light')
  localStorage.setItem('cockpit_wake', '0')
  localStorage.setItem('otra_app', 'no se copia')
  const backup = parseBackup(JSON.stringify(createBackup()))!
  expect(backup).not.toHaveProperty('otra_app')
  const before = createBackup()
  localStorage.clear()
  expect(applyRestore(planRestore(backup).writes)).toBe(true)
  expect(createBackup()).toEqual(before)
  expect(planRestore(backup).writes).toEqual([])
})

test('suma los viajes que faltan sin repetir ni perder los de la tablet', () => {
  store('cockpit_trip_history', [trip(4_000), trip(2_000, 5_000), trip(1_000, 300)])
  const plan = planRestore({ cockpit_trip_history: JSON.stringify([trip(3_000), trip(2_000, 900), trip(1_000, 800), { startedAt: 'x' }]) })
  expect(plan).toMatchObject({ alreadyHere: 1, damaged: 1 })
  expect(plan.trips.map(({ startedAt }) => startedAt)).toEqual([3_000, 1_000])
  applyRestore(plan.writes)
  expect(starts()).toEqual([4_000, 3_000, 2_000, 1_000])
  // Del mismo viaje se queda el más completo, esté donde esté.
  expect(stored('cockpit_trip_history').map(({ tripM }: ArchivedTrip) => tripM)).toEqual([1_000, 1_000, 5_000, 800])
})

test('el viaje a medias de la copia va al historial y no toca el que está en curso', () => {
  store('cockpit_active_trip', activeTrip(9_000, 700))
  const current = localStorage.getItem('cockpit_active_trip')
  applyRestore(planRestore({ cockpit_active_trip: JSON.stringify(activeTrip(1_000, 400)) }).writes)
  expect(starts()).toEqual([1_000])
  expect(localStorage.getItem('cockpit_active_trip')).toBe(current)
  expect(planRestore({ cockpit_active_trip: current! }).writes).toEqual([])
})

test('no cambia un aparcamiento por otro más antiguo ni acepta ajustes raros', () => {
  store('cockpit_parking', parking(5_000))
  expect(planRestore({ cockpit_parking: JSON.stringify(parking(4_000)), cockpit_theme: 'rosa', cockpit_wake: 'quizá' }).writes).toEqual([])
  expect(planRestore({ cockpit_parking: JSON.stringify(parking(6_000)) }).parking).toMatchObject({ parkedAt: 6_000 })
  expect(planRestore({ cockpit_parking: '{"parkedAt":7000}' }).parking).toBeNull()
})

const refuel = (id: string) => ({ id, date: 1_000, liters: 30, totalPrice: 45, pricePerLiter: 1.5, odometerKm: 45_000, fullTank: true })
const settings = (patch: object) => ({ voiceEnabled: true, fuelType: 'g95', speedWarningKph: null, ...patch })

test('recupera repostajes, mantenimiento y ajustes sin perder los de la tablet', () => {
  store('cockpit_refuels', [refuel('a'), refuel('b')])
  store('cockpit_maintenance', { updatedAt: 5_000, items: { itv: { date: '2027-03-01' } } })
  store('cockpit_settings', settings({ voiceEnabled: false, fuelType: 'diesel' }))
  const backup = createBackup()
  localStorage.clear()
  store('cockpit_refuels', [refuel('b'), refuel('c')])
  store('cockpit_maintenance', { updatedAt: 9_000, items: { itv: { date: '2028-03-01' } } })
  const plan = planRestore(backup)
  expect(plan.refuels.map(({ id }) => id)).toEqual(['a'])
  expect(plan.maintenance).toBeNull()
  expect(plan.settings).toMatchObject({ voiceEnabled: false, fuelType: 'diesel' })
  expect(plan.otherKeys).toEqual([])
  applyRestore(plan.writes)
  expect(stored('cockpit_refuels').map(({ id }: { id: string }) => id)).toEqual(['b', 'c', 'a'])
  expect(stored('cockpit_maintenance').items.itv.date).toBe('2028-03-01')
  expect(planRestore(backup).writes).toEqual([])
  localStorage.removeItem('cockpit_maintenance')
  expect(planRestore(backup).maintenance).toMatchObject({ updatedAt: 5_000 })
})

test('la copia dice qué coche era, y una de antes de poder elegirlo deja el de ahora', () => {
  store('cockpit_settings', settings({ car: 'kia' }))
  const backup = createBackup()
  localStorage.clear()
  expect(planRestore(backup).settings).toMatchObject({ car: 'kia' })
  applyRestore(planRestore(backup).writes)
  expect(stored('cockpit_settings').car).toBe('kia')
  expect(planRestore({ cockpit_settings: JSON.stringify(settings({})) }).writes).toEqual([])
  expect(planRestore({ cockpit_settings: JSON.stringify(settings({ fuelType: 'diesel' })) }).settings).toMatchObject({ car: 'kia', fuelType: 'diesel' })
  expect(planRestore({ cockpit_settings: JSON.stringify(settings({ car: 'tractor' })) }).settings).toMatchObject({ car: 'dacia' })
})

test('descarta datos dañados y convierte los repostajes de la versión antigua', () => {
  const plan = planRestore({
    cockpit_refuels: JSON.stringify([{ id: 'x', liters: 'muchos' }, null, refuel('bueno')]),
    cockpit_maintenance: '{"updatedAt":"ayer","items":{}}',
    cockpit_settings: JSON.stringify({ voiceEnabled: 'sí', fuelType: 'agua', speedWarningKph: 9_000 }),
  })
  expect(plan.refuels.map(({ id }) => id)).toEqual(['bueno'])
  expect(plan.maintenance).toBeNull()
  expect(plan.settings).toBeNull()
  const old = planRestore({ cockpit_fuel: JSON.stringify([{ km: 300, liters: 30, cost: 45, date: '2026-05-01T10:00:00.000Z' }]) })
  expect(old.refuels).toEqual([{ id: 'antiguo-2026-05-01T10:00:00.000Z', date: Date.parse('2026-05-01T10:00:00.000Z'), liters: 30, totalPrice: 45, pricePerLiter: 1.5 }])
})

test('rechaza archivos que no son una copia', () => {
  for (const text of ['', 'hola', '5', 'null', '[]', '{}', '{"nombre":"otra cosa"}', '{"cockpit_theme":5}']) expect(parseBackup(text)).toBeNull()
})

test('si no cabe deja la tablet como estaba', () => {
  store('cockpit_trip_history', [trip(4_000)])
  const before = createBackup()
  const plan = planRestore({ cockpit_trip_history: JSON.stringify([trip(1_000)]), cockpit_theme: 'light', cockpit_totalkm: '9' })
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === 'cockpit_totalkm') throw new Error('QuotaExceededError')
    setItem.call(this, key, value)
  })
  expect(applyRestore(plan.writes)).toBe(false)
  expect(createBackup()).toEqual(before)
})

const place = (label: string, longitude: number, at: number) => ({ label, coordinate: [longitude, 36.2], at })

test('recupera Casa, Trabajo y los últimos destinos sin pisar lo más nuevo', () => {
  store('cockpit_places', { home: place('Casa de la copia', -5.1, 5), work: place('Oficina', -5.2, 5), recent: [place('Taller', -5.3, 5), place('Playa', -5.4, 4)] })
  const backup = parseBackup(JSON.stringify(createBackup()))!
  const before = createBackup()
  localStorage.clear()
  applyRestore(planRestore(backup).writes)
  expect(createBackup()).toEqual(before)
  expect(planRestore(backup).writes).toEqual([])

  store('cockpit_places', { home: place('Casa nueva', -5.6, 9), work: place('Oficina vieja', -5.7, 1), recent: [place('Playa', -5.4, 8)] })
  const plan = planRestore(backup)
  expect(plan.places.home).toBeNull()
  expect(plan.places.work).toMatchObject({ label: 'Oficina' })
  expect(plan.places.replaced).toMatchObject([{ label: 'Oficina vieja' }])
  expect(plan.places.recent.map(({ label }) => label)).toEqual(['Taller'])
  expect(plan.otherKeys).toEqual([])
  applyRestore(plan.writes)
  expect(stored('cockpit_places')).toMatchObject({ home: { label: 'Casa nueva' }, work: { label: 'Oficina' }, recent: [{ label: 'Playa' }, { label: 'Taller' }] })
  expect(planRestore({ cockpit_places: '{"home":{"label":"rota"}}' }).writes).toEqual([])
})

test('recupera los pueblos con botón propio y lo que se busca cerca', () => {
  const towns = [{ label: 'Pueblo Inventado', coordinate: [-5.1, 36.2] }]
  store('cockpit_places', { home: null, work: null, recent: [], towns, searches: ['Mercadona'] })
  const backup = parseBackup(JSON.stringify(createBackup()))!
  expect(planRestore(backup).places.towns).toBeNull()
  localStorage.clear()
  const plan = planRestore(backup)
  expect(plan.places.towns).toEqual(towns)
  expect(plan.places.searches).toEqual(['Mercadona'])
  applyRestore(plan.writes)
  expect(stored('cockpit_places').towns).toEqual(towns)
})

test('una copia no trae a la tablet un viaje a medias de otro día', () => {
  const plan = planRestore({ cockpit_active_destination: JSON.stringify(place('Taller', -5.3, 5)), cockpit_last_backup: '5' })
  expect(plan.otherKeys).toEqual([])
  expect(plan.writes).toEqual([])
})

test('avisa de la copia cuando hay datos de más de un mes sin guardar, y solo entonces', () => {
  const day = 24 * 3_600_000
  const now = 1_000 * day
  const ago = (days: number) => now - days * day
  expect(overdueBackupDays([], 0, now)).toBeNull()
  expect(overdueBackupDays([ago(29), ago(2)], 0, now)).toBeNull()
  expect(overdueBackupDays([ago(34), ago(2)], 0, now)).toBe(34)
  // Con copia, cuenta desde lo primero que se ha añadido después.
  expect(overdueBackupDays([ago(90), ago(10)], ago(40), now)).toBeNull()
  expect(overdueBackupDays([ago(90), ago(31)], ago(40), now)).toBe(31)
  // Una copia muy vieja sirve si no hay nada nuevo.
  expect(overdueBackupDays([ago(300)], ago(200), now)).toBeNull()
})
