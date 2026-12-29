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
const tripKm = () => Number(screen.getByText('Viaje', { selector: '.cockpit-status-grid span' }).nextElementSibling!.textContent!.replace(' km', ''))
const arrival = () => screen.getByText('Llegada').nextElementSibling!.textContent
const driveOffRoute = async (from: number, to: number) => {
  for (let second = from; second < to; second += 1) { await sendFix(-5.40 + second * .0002, 36.23); await wait(1_000) }
}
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
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ geometry: { coordinates: [start, end] }, legs: [{ steps: [
      { distance: 1_000, duration: 600, name: 'Calle Real', maneuver: { type: 'depart', location: start } },
      { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive', location: end } },
    ] }] }] }))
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

test('los kilómetros y el tiempo del viaje siguen al recalcular la ruta', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  osrmCalls = 0
  await driveOffRoute(0, 60)
  expect(osrmCalls).toBeGreaterThan(0)
  // 59 pasos de unos 17,9 m
  expect(tripKm()).toBeCloseTo(1.1, 1)
  fireEvent.click(screen.getByRole('tab', { name: 'Viaje' }))
  expect(screen.getByText('0m 59s')).toBeTruthy()
})

test('reiniciar pone el viaje a cero sin parar el GPS', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 30)
  expect(tripKm()).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  expect(tripKm()).toBe(0)
  expect(screen.getByRole('button', { name: 'Pausar GPS' })).toBeTruthy()
})

test('la hora de llegada sale del servicio de rutas y no se inventa sin él', async () => {
  const { unmount } = render(<App />)
  expect(arrival()).toBe('–')
  await wait(100)
  const expected = new Date(Date.now() + 600_000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const previous = new Date(Date.now() + 599_000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  expect([expected, previous]).toContain(arrival())
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  expect(arrival()).toBe('–')
  unmount()
  osrmOnline = false
  render(<App />)
  await wait(100)
  expect(arrival()).toBe('–')
})

test('la cabecera dice lo que hay conectado de verdad', async () => {
  render(<App />)
  await wait(100)
  const status = () => document.querySelector('.cockpit-header__status')!.textContent
  expect(status()).toBe('Modo demo')
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  expect(status()).toBe('Buscando GPS…')
  await sendFix(-5.40, 36.23)
  expect(status()).toBe('GPS activo · sin OBD')
})

test('mirar dónde aparqué no borra lo guardado y solo guarda posiciones de GPS', async () => {
  const saved = JSON.stringify({ id: 'coche', parkedAt: Date.now(), location: { latitude: 36.2, longitude: -5.4, accuracy: 6, timestamp: Date.now() } })
  localStorage.setItem('cockpit_parking', saved)
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  fireEvent.click(screen.getByRole('button', { name: /¿Dónde aparqué\?/ }))
  expect(localStorage.getItem('cockpit_parking')).toBe(saved)
  expect(screen.getByRole('link', { name: 'Cómo llegar andando' }).getAttribute('href')).toContain('destination=36.2,-5.4')
  const replace = () => screen.getByRole('button', { name: /Guardar aquí y reemplazar/ }) as HTMLButtonElement
  expect(replace().disabled).toBe(true)
  await sendFix(-3.7038, 40.4168)
  fireEvent.click(replace())
  expect(JSON.parse(localStorage.getItem('cockpit_parking')!).location).toMatchObject({ latitude: 40.4168, longitude: -3.7038, accuracy: 8 })
  expect(screen.getByRole('status').textContent).toBe('Posición guardada.')
})

test('fuera de ruta ni la pantalla ni la voz dan indicaciones falsas', async () => {
  const spoken: string[] = []
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  vi.stubGlobal('speechSynthesis', { speak: ({ text }: { text: string }) => { spoken.push(text) }, cancel: () => undefined, getVoices: () => [] })
  const heading = () => document.querySelector('.cockpit-drive-hud h2')!.textContent
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await wait(1_000)
  expect(heading()).toBe('Esperando señal GPS')
  expect(spoken).toEqual([])

  await sendFix(...FALLBACK_ROUTE[0] as [number, number])
  expect(heading()).toBe('Continúa recto por Calle Real')
  expect(spoken).toHaveLength(1)

  osrmOnline = false
  await driveOffRoute(0, 30)
  expect(heading()).toBe('Fuera de ruta')
  expect(spoken).toHaveLength(1)

  osrmOnline = true
  for (let second = 0; second < 30; second += 1) { await sendFix(-5.39, 36.23); await wait(1_000) }
  expect(heading()).toBe('Continúa recto por Calle Real')
  expect(spoken).toHaveLength(2)
  expect(spoken.join(' ')).not.toContain('Fuera de la ruta')
})
