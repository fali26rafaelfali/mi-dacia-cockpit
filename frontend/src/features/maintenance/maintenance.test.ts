import { expect, test } from 'vitest'
import type { Maintenance, Refuel } from '../../core/types'
import { describeUnknownCode, FAULT_CODES, searchFaultCodes } from '../faults/faultCodes'
import { currentOdometer, dueStatus, maintenanceAlerts } from './maintenance'

const now = new Date(2026, 11, 29, 23, 30).getTime()
const odometer = { km: 45_000, at: now, fromRefuel: false }
const maintenance = (items: Maintenance['items'], km?: number): Maintenance => ({ updatedAt: now, items, ...(km && { odometer: { km, at: now } }) })

test('cuenta los días de calendario, no las horas', () => {
  expect(dueStatus({ date: '2026-12-29' }, null, now)).toEqual({ level: 'soon', text: 'Es hoy' })
  expect(dueStatus({ date: '2026-12-30' }, null, now)).toEqual({ level: 'soon', text: 'Queda 1 día' })
  expect(dueStatus({ date: '2026-12-28' }, null, now)).toEqual({ level: 'overdue', text: 'Pasó hace 1 día' })
  expect(dueStatus({ date: '2027-01-28' }, null, now).level).toBe('soon')
  expect(dueStatus({ date: '2027-01-29' }, null, now).level).toBe('ok')
  expect(dueStatus({ date: '2027-12-29' }, null, now).text).toBe('Quedan 12 meses')
})

test('entre fecha y kilómetros manda lo que esté peor', () => {
  expect(dueStatus({ date: '2027-12-29', km: 45_800 }, odometer, now)).toEqual({ level: 'soon', text: 'Quedan 800 km · Quedan 12 meses' })
  expect(dueStatus({ date: '2027-12-29', km: 44_000 }, odometer, now).level).toBe('overdue')
  expect(dueStatus({ km: 60_000 }, odometer, now)).toEqual({ level: 'ok', text: 'Quedan 15.000 km' })
  expect(dueStatus({ km: 60_000 }, null, now).text).toContain('Apunta los km')
  expect(dueStatus(undefined, odometer, now)).toEqual({ level: 'none', text: 'Sin apuntar' })
})

test('usa el cuentakilómetros más reciente, también el de un repostaje', () => {
  const refuel: Refuel = { id: 'r', date: now + 1, liters: 30, totalPrice: 45, pricePerLiter: 1.5, odometerKm: 45_600 }
  expect(currentOdometer(maintenance({}, 45_000), [refuel])).toMatchObject({ km: 45_600, fromRefuel: true })
  expect(currentOdometer(maintenance({}, 45_000), [{ ...refuel, date: now - 1 }])).toMatchObject({ km: 45_000, fromRefuel: false })
  expect(currentOdometer(maintenance({}), [])).toBeNull()
})

test('avisa solo de lo que toca, primero lo pasado', () => {
  const alerts = maintenanceAlerts(maintenance({ itv: { date: '2027-01-10' }, insurance: { date: '2027-06-01' }, oil: { km: 44_000, date: '2027-09-01' } }, 45_000), [], now)
  expect(alerts.map(({ kind, level }) => [kind, level])).toEqual([['oil', 'overdue'], ['itv', 'soon']])
  expect(alerts[0].text).toBe('Pasado en 1.000 km')
  expect(maintenanceAlerts(maintenance({}), [], now)).toEqual([])
})

test('busca averías por código o por palabras sin tildes', () => {
  expect(searchFaultCodes('p0420').map(({ code }) => code)).toEqual(['P0420'])
  expect(searchFaultCodes('0420')).toHaveLength(1)
  expect(searchFaultCodes('cigueñal').length).toBeGreaterThan(0)
  expect(searchFaultCodes('inyector 3').map(({ code }) => code)).toContain('P0203')
  expect(searchFaultCodes('')).toHaveLength(Object.keys(FAULT_CODES).length)
  expect(searchFaultCodes('zzz')).toEqual([])
})

test('de un código desconocido solo dice lo seguro', () => {
  expect(describeUnknownCode('P0420')).toBeNull()
  expect(describeUnknownCode('sonda')).toBeNull()
  expect(describeUnknownCode('p1234')?.text).toContain('propio del fabricante')
  expect(describeUnknownCode('C0035')?.text).toContain('frenos')
  expect(describeUnknownCode('C0035')?.text).toContain('No está en esta lista')
})
