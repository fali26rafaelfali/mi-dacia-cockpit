import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './App'
import { FALLBACK_ROUTE } from './features/demo/constants'

vi.mock('./features/map/CockpitMap', () => ({ CockpitMap: () => null }))

let watchers: Map<number, PositionCallback>
let osrmCalls: number
let osrmOnline: boolean

const sendFix = (longitude: number, latitude: number) => act(async () => {
  const position = { coords: { longitude, latitude, accuracy: 8, speed: 15, heading: null, altitude: 10 }, timestamp: Date.now() }
  watchers.forEach((watcher) => watcher(position as GeolocationPosition))
})
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const openSos = () => {
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  fireEvent.click(screen.getByRole('button', { name: /Emergencia \(SOS\)/ }))
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  watchers = new Map()
  osrmCalls = 0
  osrmOnline = true
  let nextId = 0
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), {
    geolocation: {
      watchPosition: (success: PositionCallback) => { nextId += 1; watchers.set(nextId, success); return nextId },
      clearWatch: (id: number) => { watchers.delete(id) },
    },
  }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('router.project-osrm.org')) throw new TypeError('sin red')
    osrmCalls += 1
    if (!osrmOnline) throw new TypeError('sin red')
    const [start, end] = String(url).split('/driving/')[1].split('?')[0].split(';').map((pair) => pair.split(',').map(Number))
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ geometry: { coordinates: [start, end] }, legs: [] }] }))
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('no muestra ninguna señal de límite de velocidad', async () => {
  render(<App />)
  await wait(100)
  expect(screen.queryByLabelText(/Límite/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(...FALLBACK_ROUTE[0] as [number, number])
  expect(screen.queryByLabelText(/Límite/)).toBeNull()
})

test('el SOS no inventa ubicación sin GPS y da la real cuando llega', async () => {
  render(<App />)
  await wait(100)
  openSos()
  expect(screen.getByRole('dialog').textContent).toContain('Buscando tu ubicación')
  expect(screen.getByRole('dialog').textContent).not.toMatch(/\d+\.\d{5}/)
  await sendFix(-3.7038, 40.4168)
  expect(screen.getByRole('dialog').textContent).toContain('Ubicación actual: 40.41680, -3.70380 (±8 m)')
  await wait(180_000)
  expect(screen.getByRole('dialog').textContent).toContain('Última ubicación conocida, de hace 3 minutos')
})

test('reintenta el recálculo hasta que vuelve la red', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  osrmOnline = false
  osrmCalls = 0
  for (let second = 0; second < 40; second += 1) { await sendFix(-5.40 + second * .0002, 36.23); await wait(1_000) }
  expect(osrmCalls).toBe(3)
  expect(screen.getByText(/no se pudo recalcular, reintentando/)).toBeTruthy()
  osrmOnline = true
  for (let second = 40; second < 60; second += 1) { await sendFix(-5.40 + second * .0002, 36.23); await wait(1_000) }
  expect(osrmCalls).toBeGreaterThan(3)
  expect(screen.getAllByText(/Ubicación actual →/).length).toBeGreaterThan(0)
})
