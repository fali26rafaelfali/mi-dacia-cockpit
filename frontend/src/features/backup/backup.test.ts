import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ArchivedTrip } from '../../core/types'
import { applyRestore, createBackup, parseBackup, planRestore } from './backup'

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
