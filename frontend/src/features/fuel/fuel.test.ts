import { afterEach, expect, test, vi } from 'vitest'
import { parseDecimal, parseOdometer } from '../../core/format'
import type { Refuel } from '../../core/types'
import { isStationOpen, loadFuelPrices, nearbyStations, parseStations, provincesNear, type OfficialStation } from './fuelPrices'
import { refuelProblem, refuelStats } from './refuels'

const official = (id: string, price: string, latitude: string, longitude: string, more: OfficialStation = {}): OfficialStation => ({
  IDEESS: id, Rótulo: `Marca ${id}`, Dirección: 'CARRETERA DE LA ATUNARA, 12', Municipio: 'Línea de la Concepción (La)', Latitud: latitude, 'Longitud (WGS84)': longitude, Horario: 'L-D: 24H', PrecioProducto: price, 'Tipo Venta': 'P', ...more,
})
const DAY = 24 * 3_600_000
const refuel = (id: string, day: number, liters: number, odometerKm?: number, fullTank = true): Refuel =>
  ({ id, date: day * DAY, liters, totalPrice: liters * 1.5, pricePerLiter: 1.5, odometerKm, fullTank })

afterEach(() => { vi.unstubAllGlobals() })

test('lee los precios oficiales y descarta los que no sirven', () => {
  const stations = parseStations([
    official('1', '1,327', '36,189639', '-5,348944'),
    official('2', '', '36,18', '-5,34'),
    official('3', '1,2', '36,18', '-5,34', { 'Tipo Venta': 'R' }),
    official('4', '1,2', '', '-5,34'),
  ], 'g95')
  expect(stations).toHaveLength(1)
  expect(stations[0]).toMatchObject({ name: 'Marca 1', address: 'Carretera de la Atunara, 12', municipality: 'La Línea de la Concepción', latitude: 36.189639, longitude: -5.348944, prices: { g95: 1.327 } })
})

test('ordena por precio o por cercanía y respeta el radio', () => {
  const stations = parseStations([official('lejos', '1,20', '36,50', '-5,35'), official('cerca', '1,45', '36,17', '-5,35'), official('barata', '1,33', '36,20', '-5,35')], 'g95')
  const ids = (radiusKm: number, sort: 'price' | 'distance') => nearbyStations(stations, 'g95', [-5.35, 36.168], radiusKm, sort).map(({ station }) => station.id)
  expect(ids(10, 'price')).toEqual(['barata', 'cerca'])
  expect(ids(10, 'distance')).toEqual(['cerca', 'barata'])
  expect(ids(50, 'price')).toEqual(['lejos', 'barata', 'cerca'])
  expect(nearbyStations(stations, 'diesel', [-5.35, 36.168], 50, 'price')).toEqual([])
})

test('cerca del límite pide las provincias vecinas y fuera de España ninguna', () => {
  expect(provincesNear([-5.349, 36.168], 25)).toEqual(['11', '29'])
  expect(provincesNear([-3.703, 40.417], 25)).toContain('28')
  expect(provincesNear([-15.43, 28.12], 25)).toEqual(['35'])
  expect(provincesNear([2.35, 48.85], 25)).toEqual([])
})

test('solo envía el código de provincia y vuelve a pedir lo que ha fallado', async () => {
  let online = false
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (!online) throw new TypeError('sin red')
    return new Response(JSON.stringify({ Fecha: '29/12/2026 22:39:42', ResultadoConsulta: 'OK', ListaEESSPrecio: [official('1', '1,327', '36,18', '-5,34')] }))
  }))
  await expect(loadFuelPrices(['11'], 'diesel')).rejects.toThrow()
  online = true
  expect(await loadFuelPrices(['11'], 'diesel')).toMatchObject({ publishedAt: '29/12/2026 22:39:42', stations: [{ id: '1' }] })
  await loadFuelPrices(['11'], 'diesel')
  expect(urls).toHaveLength(2)
  expect(urls[0]).toMatch(/FiltroProvinciaProducto\/11\/4$/)
})

test('sabe si está abierta y calla cuando el horario no es claro', () => {
  const at = (text: string, day: number, hour: number) => isStationOpen(text, new Date(2026, 11, 27 + day, hour, 30)) // 28/12/2026 es lunes
  expect(at('L-D: 24H', 3, 4)).toBe(true)
  expect(at('L-V: 07:00-19:00; S-D: 08:00-14:00', 1, 18)).toBe(true)
  expect(at('L-V: 07:00-19:00; S-D: 08:00-14:00', 6, 18)).toBe(false)
  expect(at('L-V: 07:00-14:00 y 16:00-21:00', 2, 15)).toBe(false)
  expect(at('L-V: 07:00-14:00 y 16:00-21:00', 7, 10)).toBe(false)
  // Pasan de medianoche, también del domingo al lunes.
  expect(at('L-D: 06:00-00:00', 2, 23)).toBe(true)
  expect(at('L-D: 22:00-06:00', 1, 3)).toBe(true)
  expect(at('L-D: 22:00-06:00', 1, 12)).toBe(false)
  for (const unclear of ['L: 24H', '', 'Consultar', 'L-D: mañanas']) expect(at(unclear, 2, 12)).toBeNull()
  expect(isStationOpen(undefined, new Date())).toBeNull()
})

test('el consumo va de depósito lleno a depósito lleno y suma los repostajes a medias', () => {
  const stats = refuelStats([refuel('d', 40, 30, 2_100), refuel('a', 1, 40, 1_000), refuel('b', 10, 10, 1_300, false), refuel('c', 20, 26, 1_600)], 41 * DAY)
  expect(stats.consumption.has('a')).toBe(false)
  expect(stats.consumption.has('b')).toBe(false)
  expect(stats.consumption.get('c')).toBeCloseTo(6)
  expect(stats.consumption.get('d')).toBeCloseTo(6)
  expect(stats.averageL100Km).toBeCloseTo(66 * 100 / 1_100)
  expect(stats.spentLastMonth).toBeCloseTo((26 + 30) * 1.5)
  expect(stats.averagePrice).toBeCloseTo(1.5)
})

test('sin dos llenos con kilómetros no inventa consumo', () => {
  expect(refuelStats([], 0)).toMatchObject({ averageL100Km: null, averagePrice: null, spentLastMonth: 0 })
  expect(refuelStats([refuel('a', 1, 40, 1_000), refuel('b', 2, 30)], 3 * DAY).averageL100Km).toBeNull()
})

test('no deja guardar un repostaje mal tecleado', () => {
  const saved = [refuel('a', 10, 40, 50_000), refuel('b', 20, 40, 50_600)]
  expect(refuelProblem(refuel('c', 30, 38, 51_200), saved)).toBeNull()
  expect(refuelProblem(refuel('c', 15, 38, 50_300), saved)).toBeNull()
  expect(refuelProblem(refuel('c', 30, 38, 5_120), saved)).toContain('50.600')
  expect(refuelProblem(refuel('c', 15, 38, 50_700), saved)).toContain('50.600')
  expect(refuelProblem(refuel('c', 30, 38), saved)).toContain('kilómetros')
  expect(refuelProblem(refuel('c', 30, Number.NaN, 51_200), saved)).toContain('litros')
  expect(refuelProblem({ ...refuel('c', 30, 38, 51_200), totalPrice: 5.2, pricePerLiter: 5.2 / 38 }, saved)).toContain('0,14 €')
})

test('entiende los números como se escriben en España', () => {
  expect(parseDecimal('38,5')).toBe(38.5)
  expect(parseDecimal(' 38.5 ')).toBe(38.5)
  for (const text of ['', 'abc', '1,2,3', '-4']) expect(parseDecimal(text)).toBeNaN()
  expect(parseOdometer('45320')).toBe(45_320)
  expect(parseOdometer('145.320')).toBe(145_320)
  expect(parseOdometer('45 320')).toBe(45_320)
  for (const text of ['', '45320,5', '45.32', 'km']) expect(parseOdometer(text)).toBeNaN()
})
