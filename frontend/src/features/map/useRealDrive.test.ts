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

test('volver por la misma calle cuenta como equivocarse, y al dar la vuelta otra vez ya no', () => {
  const { result } = start()
  for (let metres = 300; metres <= 360; metres += 12) fix(moveCoordinate(START, 0, metres), { heading: 0 })
  expect(result.current.courseDeg).toBe(0)
  for (let metres = 348; metres > 310; metres -= 12) fix(moveCoordinate(START, 0, metres), { heading: 180 })
  // Todavía puede ser una maniobra.
  expect(result.current.offRoute).toBe(false)
  for (let metres = 312; metres > 250; metres -= 12) fix(moveCoordinate(START, 0, metres), { heading: 180 })
  expect(result.current.offRoute).toBe(true)
  expect(result.current.offRouteSinceMs).not.toBeNull()
  expect(result.current.courseDeg).toBe(180)
  fix(moveCoordinate(START, 0, 264), { heading: 0 })
  expect(result.current.offRoute).toBe(false)
})

test('parado o dando otra vuelta a una rotonda no se da por equivocado', () => {
  const { result } = start()
  for (let metres = 300; metres <= 360; metres += 12) fix(moveCoordinate(START, 0, metres), { heading: 0 })
  // El GPS baila con el coche parado.
  for (let second = 0; second < 120; second += 1) fix(moveCoordinate(START, 0, 360 - second % 6), { heading: second * 47 % 360, speed: .3 })
  expect(result.current.offRoute).toBe(false)
  for (let degrees = 0; degrees <= 720; degrees += 30) {
    const angle = degrees * Math.PI / 180
    fix(moveCoordinate(moveCoordinate(START, 0, 375 - 15 * Math.cos(angle)), 90, 15 * Math.sin(angle)), { heading: (450 - degrees) % 360, speed: 8 })
    expect(result.current.offRoute).toBe(false)
  }
})

test('sin rumbo del GPS lo saca de los últimos puntos al salirse de la ruta', () => {
  const { result } = start()
  const away = moveCoordinate(START, 90, 200)
  fix(away)
  fix(moveCoordinate(away, 90, 12))
  expect(result.current.telemetry.bearingDeg).toBeCloseTo(90, 0)
})
