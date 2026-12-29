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
const tripKm = () => Number(screen.getByText('Viaje', { selector: '.cockpit-status-grid span' }).nextElementSibling!.textContent!.replace(' km', '').replace(',', '.'))
const arrival = () => screen.getByText('Llegada').nextElementSibling!.textContent
const driveOffRoute = async (from: number, to: number) => {
  for (let second = from; second < to; second += 1) { await sendFix(-5.40 + second * .0002, 36.23); await wait(1_000) }
}
const openMenuItem = (name: RegExp) => {
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  fireEvent.click(screen.getByRole('button', { name }))
}
const captureDownloads = () => {
  const files: string[] = []
  vi.stubGlobal('Blob', class { constructor(parts: string[]) { files.push(parts.join('')) } })
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:gpx', revokeObjectURL: () => undefined }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  return files
}
const savedTrip = () => JSON.parse(localStorage.getItem('cockpit_active_trip') ?? 'null')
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
  vi.restoreAllMocks()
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
  expect(screen.getByText('No se pudo recalcular, reintentando')).toBeTruthy()
  osrmOnline = true
  for (let second = 40; second < 60; second += 1) { await sendFix(-5.40 + second * .0002, 36.23); await wait(1_000) }
  expect(osrmCalls).toBeGreaterThan(3)
  expect(screen.getAllByText(/Ubicación actual →/).length).toBeGreaterThan(0)
})

test('sin OBD el cuentavueltas no enseña un cero inventado', async () => {
  render(<App />)
  await wait(100)
  expect(screen.getByLabelText('Motor: 0 rpm')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(...FALLBACK_ROUTE[0] as [number, number])
  expect(screen.getByLabelText('Velocidad: 54 km/h')).toBeTruthy()
  expect(screen.getByLabelText('Motor: sin datos')).toBeTruthy()
})

test('el tema automático sigue al de la tablet', async () => {
  let light = true
  let notify = () => undefined as void
  vi.stubGlobal('matchMedia', () => ({ get matches() { return light }, addEventListener: (_: string, listener: () => void) => { notify = listener }, removeEventListener: () => undefined }))
  localStorage.setItem('cockpit_theme', 'system')
  render(<App />)
  await wait(100)
  const theme = () => document.querySelector('main')!.dataset.theme
  expect(theme()).toBe('light')
  light = false
  act(() => notify())
  expect(theme()).toBe('dark')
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

test('el GPX descarga por dónde se ha ido, no la ruta calculada', async () => {
  const files = captureDownloads()
  const menu = openMenuItem
  const closeTool = () => fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  const latitudes = () => [...files.at(-1)!.matchAll(/lat="([^"]+)"/g)].map(([, latitude]) => Number(latitude))

  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'Probar demo' }))
  await wait(5_000)
  menu(/Descargar recorrido GPX/)
  expect(files).toEqual([])
  expect(screen.getByRole('dialog').textContent).toContain('la demo no se graba')
  closeTool()

  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  osrmCalls = 0
  await driveOffRoute(0, 40)
  expect(osrmCalls).toBeGreaterThan(0)
  menu(/Grabar ruta.*Grabando/)
  closeTool()
  menu(/Descargar recorrido GPX/)
  expect(files).toHaveLength(1)
  expect(latitudes()).toHaveLength(40)
  expect(new Set(latitudes())).toEqual(new Set([36.23]))
  expect(files[0].match(/<trkseg>/g)).toHaveLength(1)
  closeTool()

  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  await driveOffRoute(40, 50)
  menu(/Descargar recorrido GPX/)
  expect(latitudes()).toHaveLength(10)
})

test('el recorrido sobrevive a cerrar la app y sigue donde estaba', async () => {
  const first = render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  // Guardado sobre la marcha, sin esperar a que la app se cierre bien.
  expect(savedTrip().track.flat().length).toBeGreaterThanOrEqual(30)
  first.unmount()
  await wait(3_600_000)

  render(<App />)
  await wait(100)
  openMenuItem(/Grabar ruta.*En pausa/)
  expect(screen.getByRole('dialog').textContent).toContain('Hay 0,7 km guardados en esta tablet desde el')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  expect(tripKm()).toBeCloseTo(.7, 1)
  await driveOffRoute(100, 131)
  expect(tripKm()).toBeCloseTo(1.3, 1)
  fireEvent.click(screen.getByRole('tab', { name: 'Viaje' }))
  // 40 s + 30 s: la hora con la app cerrada no cuenta.
  expect(screen.getByText('1m 10s')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Pausar GPS' }))
  expect(savedTrip().track.map((points: unknown[]) => points.length)).toEqual([41, 31])

  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  expect(savedTrip()).toBeNull()
})

test('avisa si la tablet no deja guardar y no falla con datos dañados', async () => {
  localStorage.setItem('cockpit_active_trip', '{"tripM":5000,"track":[[["x"]]]}')
  render(<App />)
  await wait(100)
  openMenuItem(/Grabar ruta.*Parada/)
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 15)
  openMenuItem(/Grabar ruta.*Sin guardar/)
  expect(screen.getByRole('dialog').textContent).toContain('no deja guardarlos')
  full.mockRestore()
})

test('reiniciar pasa el viaje al historial, donde se descarga y se borra', async () => {
  const files = captureDownloads()
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  expect(tripKm()).toBe(0)

  openMenuItem(/Historial de viajes/)
  expect(screen.getByText('1 viaje · 0,7 km en total')).toBeTruthy()
  expect(screen.getByText('Media 65 · máxima 54 km/h')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Descargar GPX' }))
  expect(files[0].match(/<trkpt lat="36.230000"/g)).toHaveLength(41)
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))

  fireEvent.click(screen.getByRole('button', { name: 'Borrar' }))
  fireEvent.click(screen.getByRole('button', { name: 'No borrar' }))
  expect(screen.getByText('1 viaje · 0,7 km en total')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Borrar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Sí, borrar este viaje' }))
  expect(screen.getByText('Todavía no hay viajes guardados.')).toBeTruthy()
  expect(JSON.parse(localStorage.getItem('cockpit_trip_history')!)).toEqual([])
})

test('al volver a circular tras horas parado empieza otro viaje y guarda el anterior', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  await wait(5 * 3_600_000)
  await driveOffRoute(41, 72)
  expect(tripKm()).toBeCloseTo(.5, 1)
  fireEvent.click(screen.getByRole('tab', { name: 'Viaje' }))
  expect(screen.getByText('0m 30s')).toBeTruthy()
  const history = JSON.parse(localStorage.getItem('cockpit_trip_history')!)
  expect(history).toHaveLength(1)
  expect(history[0]).toMatchObject({ elapsedS: 40 })
  expect(history[0].tripM).toBeGreaterThan(650)
})

test('si no cabe en el historial no se pierde el viaje', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  expect(screen.getByRole('dialog').textContent).toContain('No se ha reiniciado')
  expect(tripKm()).toBeCloseTo(.7, 1)
})

test('la copia descargada devuelve viajes y ajustes a una tablet vacía', async () => {
  const files = captureDownloads()
  const choose = async (name: string, text: string) => {
    fireEvent.change(screen.getByLabelText('Archivo de copia'), { target: { files: [{ name, size: text.length, text: async () => text }] } })
    await wait(0)
  }
  const first = render(<App />)
  await wait(100)
  openMenuItem(/^Tema/)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  openMenuItem(/Copia de seguridad/)
  first.unmount()
  localStorage.clear()

  render(<App />)
  await wait(100)
  const theme = () => document.querySelector('main')!.dataset.theme
  expect(theme()).toBe('dark')
  openMenuItem(/Restaurar copia/)
  await choose('foto.json', '{"a":1}')
  expect(screen.getByRole('alert').textContent).toContain('«foto.json» no es una copia de esta app')
  await choose('cockpit-backup.json', files[0])
  expect(screen.getByRole('dialog').textContent).toContain('Se añade 1 viaje al historial (0,7 km)')
  expect(localStorage.getItem('cockpit_trip_history')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }))
  expect(screen.getByRole('status').textContent).toContain('Copia restaurada. 1 viaje añadido')
  expect(theme()).toBe('light')
  await choose('cockpit-backup.json', files[0])
  expect(screen.getByRole('dialog').textContent).toContain('ya tiene todo')
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  openMenuItem(/Historial de viajes/)
  expect(screen.getByText('1 viaje · 0,7 km en total')).toBeTruthy()
})
