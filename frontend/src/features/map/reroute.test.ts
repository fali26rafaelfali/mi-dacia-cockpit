import { expect, test } from 'vitest'
import { rerouteWaitMs } from './reroute'

const base = { nowMs: 100_000, offRouteSinceMs: 90_000, lastAttemptMs: 0, busy: false, movedSinceRerouteM: null }

test('recalcula cuando el desvío se confirma', () => {
  expect(rerouteWaitMs(base)).toBe(0)
  expect(rerouteWaitMs({ ...base, offRouteSinceMs: 99_000 })).toBe(3_000)
})

test('aplaza el intento en vez de descartarlo', () => {
  expect(rerouteWaitMs({ ...base, lastAttemptMs: 95_000 })).toBe(10_000)
  expect(rerouteWaitMs({ ...base, busy: true })).toBeGreaterThan(0)
})

test('no repite la petición si el coche no se ha movido', () => {
  expect(rerouteWaitMs({ ...base, movedSinceRerouteM: 10 })).toBeGreaterThan(0)
  expect(rerouteWaitMs({ ...base, movedSinceRerouteM: 80 })).toBe(0)
})
