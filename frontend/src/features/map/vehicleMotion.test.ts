import { expect, test } from 'vitest'
import { buildDriveRoute, distanceBetween } from './route'
import type { Coordinate } from './types'
import { chooseHeading, moveCoordinate, projectOnRoute, routeHeading, sliceRoute, smoothAngle } from './vehicleMotion'

const START: Coordinate = [-5.35, 36.17]
const CORNER = moveCoordinate(START, 0, 300)
const { points } = buildDriveRoute([START, CORNER, moveCoordinate(CORNER, 90, 300)], 'osrm')

test('coloca el coche en el punto exacto de la calle, no en el vértice más cercano', () => {
  for (const metres of [101, 107, 113]) {
    const place = projectOnRoute(points, moveCoordinate(moveCoordinate(START, 0, metres), 90, 6), metres)
    expect(place.distanceM).toBeCloseTo(metres, 0)
    expect(place.offsetM).toBeCloseTo(6, 0)
  }
})

test('si la ruta pasa dos veces por la misma calle sigue en el tramo por el que iba', () => {
  const there = moveCoordinate(START, 0, 500)
  const back = buildDriveRoute([START, there, moveCoordinate(START, 90, 8)], 'osrm').points
  // Justo entre la ida y la vuelta, algo más cerca de la vuelta.
  const between = moveCoordinate(moveCoordinate(START, 0, 100), 90, 5)
  expect(projectOnRoute(back, between, 95).distanceM).toBeCloseTo(100, -1)
  expect(projectOnRoute(back, between, 890).distanceM).toBeCloseTo(900, -1)
})

test('un coche que vuelve a la ruta lejos de donde salió se coloca allí', () => {
  expect(projectOnRoute(points, moveCoordinate(CORNER, 90, 200), 20).distanceM).toBeCloseTo(500, 0)
})

test('el rumbo se reparte por la esquina en vez de girar de golpe', () => {
  expect(routeHeading(points, 200, 3, 4)).toBeCloseTo(0, 0)
  const corner = routeHeading(points, 300, 3, 4)
  expect(corner).toBeGreaterThan(30)
  expect(corner).toBeLessThan(70)
  expect(routeHeading(points, 350, 3, 4)).toBeCloseTo(90, 0)
  // Al final de la ruta sigue mirando hacia delante.
  expect(routeHeading(points, 600, 3, 4)).toBeCloseTo(90, 0)
  expect(routeHeading(points, 600, 0, 40)).toBeCloseTo(90, 0)
})

test('elige el rumbo de la calle salvo que el coche vaya de verdad en otra dirección', () => {
  const base = { gpsDeg: 12, routeDeg: 0, offRoute: false, speedKph: 40, previousDeg: 5 }
  expect(chooseHeading(base)).toBe(0)
  expect(chooseHeading({ ...base, gpsDeg: null })).toBe(0)
  expect(chooseHeading({ ...base, gpsDeg: 180 })).toBe(180)
  expect(chooseHeading({ ...base, offRoute: true })).toBe(12)
  // Parado, el rumbo del GPS es ruido.
  expect(chooseHeading({ ...base, gpsDeg: 250, offRoute: true, speedKph: 1 })).toBe(5)
  expect(chooseHeading({ ...base, gpsDeg: 250, speedKph: 0, previousDeg: null })).toBe(0)
})

test('giro corto al cruzar el norte y suavizado independiente de los fps', () => {
  expect(smoothAngle(359, 1, 1 / 60, .2)).toBeGreaterThan(359)
  let at60 = 0
  let at30 = 0
  for (let i = 0; i < 60; i += 1) at60 = smoothAngle(at60, 90, 1 / 60, .2)
  for (let i = 0; i < 30; i += 1) at30 = smoothAngle(at30, 90, 1 / 30, .2)
  expect(at60).toBeCloseTo(at30, 8)
})

test('recorta la ruta con los extremos exactos y sin salirse', () => {
  const slice = sliceRoute(points, 290, 310)
  expect(distanceBetween(slice[0], moveCoordinate(START, 0, 290))).toBeLessThan(.5)
  expect(distanceBetween(slice[slice.length - 1], moveCoordinate(CORNER, 90, 10))).toBeLessThan(.5)
  expect(slice.some((point) => distanceBetween(point, CORNER) < .5)).toBe(true)
  expect(sliceRoute(points, -50, 0).every((point) => distanceBetween(point, START) < .5)).toBe(true)
})
