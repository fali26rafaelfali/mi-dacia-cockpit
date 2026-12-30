import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildDriveRoute, distanceBetween } from './route'
import type { Coordinate, DriveRoute } from './types'
import { useRealDrive } from './useRealDrive'
import { moveCoordinate } from './vehicleMotion'

const START: Coordinate = [-5.35, 36.17]
const north = buildDriveRoute([START, moveCoordinate(START, 0, 800)], 'osrm')

let send: PositionCallback
let time = 0

beforeEach(() => {
  localStorage.clear()
  time = 1_000_000
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: { watchPosition: (callback: PositionCallback) => { send = callback; return 1 }, clearWatch: () => undefined } }))
})
afterEach(() => vi.unstubAllGlobals())

const fix = ([longitude, latitude]: Coordinate, coords: { heading?: number | null; speed?: number | null } = {}) => act(() => {
  time += 1000
  send({ coords: { longitude, latitude, accuracy: 6, altitude: null, altitudeAccuracy: null, heading: null, speed: 12, ...coords }, timestamp: time } as GeolocationPosition)
})
const start = () => renderHook(({ route }: { route: DriveRoute }) => useRealDrive({ route, enabled: true }), { initialProps: { route: north } })

test('sigue la calle metro a metro y con su rumbo aunque el GPS tiemble', () => {
  const { result } = start()
  fix(moveCoordinate(moveCoordinate(START, 0, 105), 90, 5), { heading: 14 })
  expect(result.current.telemetry.distanceM).toBeCloseTo(105, 0)
  expect(result.current.telemetry.bearingDeg).toBeCloseTo(0, 0)
  fix(moveCoordinate(moveCoordinate(START, 0, 117), 270, 5), { heading: 350 })
  expect(result.current.telemetry.distanceM).toBeCloseTo(117, 0)
  expect(result.current.telemetry.bearingDeg).toBeCloseTo(0, 0)
})

test('al recalcular en marcha sigue desde donde está sin esperar al próximo dato', () => {
  const { result, rerender } = start()
  const here = moveCoordinate(moveCoordinate(START, 0, 200), 90, 150)
  fix(here, { heading: 90 })
  expect(result.current.offRoute).toBe(true)
  expect(result.current.telemetry.bearingDeg).toBe(90)
  rerender({ route: buildDriveRoute([moveCoordinate(here, 270, 30), moveCoordinate(here, 90, 500)], 'osrm') })
  expect(result.current.hasFix).toBe(true)
  expect(result.current.offRoute).toBe(false)
  expect(result.current.telemetry.isPlaying).toBe(true)
  expect(result.current.telemetry.speedKph).toBeCloseTo(43.2, 1)
  expect(distanceBetween(result.current.telemetry.coordinate, here)).toBeLessThan(1)
})

test('sin rumbo del GPS lo saca de los últimos puntos al salirse de la ruta', () => {
  const { result } = start()
  const away = moveCoordinate(START, 90, 200)
  fix(away)
  fix(moveCoordinate(away, 90, 12))
  expect(result.current.telemetry.bearingDeg).toBeCloseTo(90, 0)
})
