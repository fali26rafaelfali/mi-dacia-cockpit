import { expect, test } from 'vitest'
import { buildDriveRoute } from '../map/route'
import type { Coordinate } from '../map/types'
import camerasFile from './cameras.json'
import { CAMERAS_DATE, loadAlertData } from './data'
import { describeZone, isInside, zoneAccess, zonesOnRoute, type Zone } from './zones'

const NOW = Date.parse('2026-12-31')
const ROUTE = buildDriveRoute([[-5.40, 36.23], [-5.30, 36.23]], 'fallback')
const square = (west: number, east: number, south = 36.22, north = 36.24): Coordinate[] => [[west, south], [east, south], [east, north], [west, north], [west, south]]
const zone = (patch: Partial<Zone> = {}): Zone => ({ name: 'Centro Inventado', banned: ['none'], rings: [square(-5.36, -5.34)], ...patch })
const crossed = (...zones: Zone[]) => zonesOnRoute(ROUTE, zones, 'none', NOW).map(({ zone: { name }, fromM }) => [name, Math.round(fromM / 100) / 10])

test('dice dónde se entra, en el orden en que se pasa', () => {
  expect(crossed(zone({ name: 'Segunda', rings: [square(-5.33, -5.32)] }), zone({ name: 'Primera' }))).toEqual([['Primera', 3.6], ['Segunda', 6.3]])
  expect(crossed(zone({ rings: [square(-5.36, -5.34, 36.24, 36.26)] }))).toEqual([])
})

test('no avisa por rozar el borde, por salir de dentro ni antes de que empiece', () => {
  expect(crossed(zone({ rings: [square(-5.36, -5.3598)] }))).toEqual([])
  expect(crossed(zone({ rings: [square(-5.41, -5.38)] }))).toEqual([])
  expect(crossed(zone({ from: '2029-01-01' }))).toEqual([])
  expect(crossed(zone({ from: '2026-02-01' }))).toHaveLength(1)
})

test('un contorno dentro de otro es un hueco', () => {
  const rings = [square(-5.40, -5.30), square(-5.36, -5.34)]
  expect(isInside(rings, [-5.38, 36.23])).toBe(true)
  expect(isInside(rings, [-5.35, 36.23])).toBe(false)
})

test('según la etiqueta puede entrar, no puede o hay que mirarlo', () => {
  expect(zoneAccess({ banned: ['none'] }, 'none')).toBe('no')
  expect(zoneAccess({ banned: ['none'] }, 'B')).toBe('ok')
  expect(zoneAccess({ banned: ['none'] }, undefined)).toBe('check')
  // Con B o C a veces solo es aparcar, o parte del día.
  expect(zoneAccess({ banned: ['C', 'B', 'none'] }, 'B')).toBe('check')
  // Ayuntamientos que no lo han dejado claro.
  expect(zoneAccess({ banned: null }, 'C')).toBe('check')
  expect(zoneAccess({ banned: null }, '0')).toBe('ok')
  expect(zoneAccess({ banned: null, note: 'Suspendida' }, 'none')).toBe('check')
})

test('explica la multa, el horario y lo que haya cambiado', () => {
  const describe = (patch: Partial<Zone>, access: 'no' | 'check') => describeZone({ zone: zone(patch), fromM: 0, access })
  expect(describe({}, 'no')).toBe('Sin etiqueta hace falta permiso: multa de 200 €')
  expect(describe({ hours: 'laborables de 7:00 a 20:00' }, 'check')).toBe('Mira si tu coche puede entrar: multa de 200 € (laborables de 7:00 a 20:00)')
  expect(describe({ note: 'Suspendida' }, 'check')).toBe('Suspendida')
})

test('los datos que van en la app están completos y en España', async () => {
  const { cameras, zones } = await loadAlertData()
  expect(camerasFile.date).toBe(CAMERAS_DATE)
  expect(cameras.length).toBeGreaterThan(600)
  expect(cameras.filter(({ section }) => section).length).toBeGreaterThan(30)
  for (const [longitude, latitude] of [...cameras.map(({ at }) => at), ...zones.flatMap(({ rings }) => rings.flat())]) {
    expect(longitude > -18.5 && longitude < 4.5 && latitude > 27.5 && latitude < 44).toBe(true)
  }
  expect(cameras.every(({ headingDeg }) => headingDeg === null || (headingDeg >= 0 && headingDeg < 360))).toBe(true)
  expect(zones.length).toBeGreaterThan(40)
  for (const { rings } of zones) for (const ring of rings) expect(ring.length).toBeGreaterThan(3)
})

test('en La Línea avisa dentro del centro, pero no por las calles que lo rodean', async () => {
  const laLinea = (await loadAlertData()).zones.find(({ name }) => name.startsWith('La Línea'))!
  expect(isInside(laLinea.rings, [-5.3500, 36.1625])).toBe(true)
  // Las calles que cierran la zona son de paso libre: Clavel, avenida de España, Granada y Salvador Dalí.
  for (const street of [[-5.3483, 36.16211], [-5.35009, 36.16056], [-5.34998, 36.16447], [-5.35236, 36.16301]] as Coordinate[]) expect(isInside(laLinea.rings, street)).toBe(false)
  expect([zoneAccess(laLinea, 'none'), zoneAccess(laLinea, 'B')]).toEqual(['no', 'ok'])
})
