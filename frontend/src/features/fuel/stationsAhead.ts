import type { Destination, FuelStation, FuelType } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { DriveRoute, RoutePoint } from '../map/types'
import { provincesNear } from './fuelPrices'

/** Las gasolineras que quedan al lado de lo que falta de ruta. */

/** Más lejos en línea recta ya no es «de camino». */
const BESIDE_M = 1_500
/** Hasta dónde se mira: con un depósito se llega de sobra, y cada provincia es otra consulta. */
export const LOOK_AHEAD_M = 200_000
/** Los puntos de la ruta están cada 18 m; para esto sobra con uno cada tanto. */
const STEP_M = 200
const PROVINCE_STEP_M = 4_000

export interface StationAhead {
  station: FuelStation
  price: number
  /** Metros de ruta hasta su altura. */
  distanceM: number
  /** Lo que se aparta de la ruta, en línea recta. */
  offsetM: number
}

export const stationPlace = (station: FuelStation): Destination =>
  ({ label: station.name, address: [station.address, station.municipality].filter(Boolean).join(' · '), coordinate: [station.longitude, station.latitude] })

function pointsAhead({ points }: Pick<DriveRoute, 'points'>, fromM: number, stepM: number): RoutePoint[] {
  let nextM = fromM
  return points.filter((point) => {
    if (point.distanceM < nextM || point.distanceM > fromM + LOOK_AHEAD_M) return false
    nextM = point.distanceM + stepM
    return true
  })
}

export const provincesAhead = (route: Pick<DriveRoute, 'points'>, fromM: number): string[] =>
  [...new Set(pointsAhead(route, fromM, PROVINCE_STEP_M).flatMap(({ coordinate }) => provincesNear(coordinate, BESIDE_M / 1000)))].sort()

export function stationsAhead(stations: readonly FuelStation[], fuel: FuelType, route: Pick<DriveRoute, 'points'>, fromM: number, sort: 'price' | 'distance'): StationAhead[] {
  const way = pointsAhead(route, fromM, STEP_M)
  if (!way.length) return []
  const margin = .03
  const [west, east] = [Math.min, Math.max].map((edge, side) => way.reduce((value, { coordinate }) => edge(value, coordinate[0]), side ? -Infinity : Infinity))
  const [south, north] = [Math.min, Math.max].map((edge, side) => way.reduce((value, { coordinate }) => edge(value, coordinate[1]), side ? -Infinity : Infinity))
  return stations.flatMap((station) => {
    const price = station.prices[fuel]
    const { longitude, latitude } = station
    if (price === undefined || longitude < west - margin || longitude > east + margin || latitude < south - margin || latitude > north + margin) return []
    let best = { distanceM: 0, offsetM: Infinity }
    for (const point of way) {
      // Lo que está lejos en grados no hace falta medirlo.
      if (Math.abs(point.coordinate[1] - latitude) > margin || Math.abs(point.coordinate[0] - longitude) > margin) continue
      const offsetM = distanceBetween(point.coordinate, [longitude, latitude])
      if (offsetM < best.offsetM) best = { distanceM: point.distanceM - fromM, offsetM }
    }
    return best.offsetM > BESIDE_M ? [] : [{ station, price, ...best }]
  }).sort((a, b) => sort === 'price' ? a.price - b.price || a.distanceM - b.distanceM : a.distanceM - b.distanceM)
}
