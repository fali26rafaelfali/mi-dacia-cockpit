import { expect, test } from 'vitest'
import type { Destination } from '../../core/types'
import { buildDriveRoute, nameStops } from '../map/route'
import type { Coordinate } from '../map/types'
import { addStop, orderStops, pendingStops, placeOnRoute, stopDistances } from './stops'

/** Diez kilómetros hacia el este, con dos paradas. */
const line: Coordinate[] = Array.from({ length: 113 }, (_, index) => [-5 + index * .001, 37])
const at = (step: number, label: string, off = 0): Destination => ({ label, coordinate: [-5 + step * .001, 37 + off] })
const [fuel, food] = [at(30, 'Gasolinera'), at(70, 'Venta')]
const step = (distanceM: number, type: string) => ({ distanceM, name: '', type, modifier: 'straight' })
const plain = buildDriveRoute(line, 'osrm', [step(9_950, 'depart'), step(0, 'arrive')])
const withStops = nameStops(buildDriveRoute(line, 'osrm', [step(2_665, 'depart'), step(0, 'arrive'), step(3_553, 'depart'), step(0, 'arrive'), step(3_731, 'depart'), step(0, 'arrive')]), ['Gasolinera', 'Venta'])
const [fuelM, foodM] = withStops.stops!

test('la ruta sabe dónde está cada parada y cómo se llama', () => {
  expect(withStops.stops).toHaveLength(2)
  expect(Math.abs(fuelM - placeOnRoute(withStops, fuel.coordinate).distanceM)).toBeLessThan(100)
  expect(withStops.maneuvers.map(({ type, stopName }) => [type, stopName])).toEqual([['waypoint', 'Gasolinera'], ['waypoint', 'Venta'], ['arrive', undefined]])
  expect(withStops.maneuvers[2].distanceM).toBe(withStops.distanceM)
  expect(plain.stops).toBeUndefined()
})

test('una parada nueva entra en su orden, no la última, y no se repite', () => {
  expect(addStop([], fuel, plain, 0)).toEqual([fuel])
  const between = at(50, 'Mirador', .002)
  expect(addStop([fuel, food], between, withStops, 0)).toEqual([fuel, between, food])
  expect(addStop([fuel, food], at(100, 'Playa'), withStops, 0).map(({ label }) => label)).toEqual(['Gasolinera', 'Venta', 'Playa'])
  expect(addStop([fuel, food], { ...fuel, label: 'La misma' }, withStops, 0)).toEqual([fuel, food])
})

test('puestas antes que el destino, se ordenan para no dar vueltas', () => {
  const far = at(100, 'Playa')
  expect(orderStops(line[0], [far, food, fuel], line[112])).toEqual([fuel, food, far])
  expect(orderStops(line[112], [fuel, far, food], line[0])).toEqual([far, food, fuel])
  expect(orderStops(line[0], [], line[112])).toEqual([])
})

test('hechas unas paradas, las que faltan siguen en sus metros', () => {
  expect(stopDistances(withStops, [food])).toEqual([foodM])
  expect(stopDistances(plain, [food])).toEqual([undefined])
})

test('una parada se da por hecha al llegar a su altura por la ruta', () => {
  const stops = [fuel, food]
  const passing = (distanceM: number) => pendingStops(stops, withStops, { here: null, speedKph: 80, distanceM })
  expect(passing(fuelM - 300)).toBe(stops)
  expect(passing(fuelM)).toEqual([food])
  expect(passing(foodM)).toEqual([])
})

test('fuera de la ruta hace falta ir despacio y estar al lado', () => {
  const stops = [fuel, food]
  const near = (off: number): Coordinate => [fuel.coordinate[0], fuel.coordinate[1] + off]
  const off = (here: Coordinate, speedKph: number) => pendingStops(stops, withStops, { distanceM: null, here, speedKph })
  // Por el otro sentido de la autovía se pasa cerca y rápido: aún no se ha parado.
  expect(off(near(.0004), 110)).toBe(stops)
  expect(off(near(.0004), 10)).toEqual([food])
  expect(off(near(.0009), 0)).toEqual([food])
  // Junto a la segunda sin haber hecho la primera, no se salta ninguna.
  expect(off(food.coordinate, 0)).toBe(stops)
})
