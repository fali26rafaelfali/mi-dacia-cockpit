import { expect, test } from 'vitest'
import type { FuelStation } from '../../core/types'
import { buildDriveRoute } from '../map/route'
import { provincesAhead, stationsAhead } from './stationsAhead'

// Unos 89 km hacia el este por el paralelo 36,5.
const route = buildDriveRoute([[-5.4, 36.5], [-4.4, 36.5]], 'osrm')
const station = (id: string, longitude: number, latitude: number, price?: number): FuelStation =>
  ({ id, name: id, address: '', longitude, latitude, prices: price === undefined ? {} : { g95: price } })

test('ofrece las que quedan por delante y al lado, las más baratas primero', () => {
  const stations = [
    station('pasada', -5.35, 36.5, 1.2), station('cara', -5.1, 36.501, 1.7), station('barata', -4.6, 36.505, 1.4),
    station('lejos', -4.8, 36.6, 1.1), station('sin precio', -4.9, 36.5), station('igual de barata y antes', -4.9, 36.495, 1.4),
  ]
  const found = stationsAhead(stations, 'g95', route, 10_000, 'price')
  expect(found.map(({ station: { id } }) => id)).toEqual(['igual de barata y antes', 'barata', 'cara'])
  expect(found[2].distanceM / 1000).toBeCloseTo(26.8 - 10, 0)
  expect(found[2].offsetM).toBeLessThan(200)
  expect(stationsAhead(stations, 'g95', route, 10_000, 'distance').map(({ station: { id } }) => id)).toEqual(['cara', 'igual de barata y antes', 'barata'])
  expect(stationsAhead(stations, 'g95', route, route.distanceM + 1, 'price')).toEqual([])
})

test('pregunta por las provincias que atraviesa lo que falta', () => {
  expect(provincesAhead(route, 0)).toEqual(['11', '29'])
  expect(provincesAhead(route, 60_000)).toEqual(['29'])
})
