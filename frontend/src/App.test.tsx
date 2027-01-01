import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './App'
import { FALLBACK_ROUTE, LA_LINEA } from './features/demo/constants'
import { commonDevice, kia, leon } from './features/obd/fakeCar'
import { distanceBetween } from './features/map/route'
import type { Coordinate } from './features/map/types'

vi.mock('./features/map/CockpitMap', () => ({ CockpitMap: ({ inside, onEnter }: { inside: boolean; onEnter: () => void }) => inside ? <p>Vista desde el asiento</p> : <button type="button" onClick={onEnter}>Entrar en el coche</button> }))

let watchers: Map<number, PositionCallback>
let osrmCalls: number
let osrmOnline: boolean
let osrmUrls: string[]
let asking: { ok: PositionCallback; fail: PositionErrorCallback }[]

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
  // Estas pruebas tocan la pantalla con el coche andando: el bloqueo en marcha tiene las suyas.
  localStorage.setItem('cockpit_settings', JSON.stringify({ lockWhileMoving: false }))
  watchers = new Map()
  osrmCalls = 0
  osrmOnline = true
  osrmUrls = []
  asking = []
  let nextId = 0
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), {
    geolocation: {
      watchPosition: (success: PositionCallback) => { nextId += 1; watchers.set(nextId, success); return nextId },
      clearWatch: (id: number) => { watchers.delete(id) },
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => { asking.push({ ok, fail }) },
    },
  }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('router.project-osrm.org')) throw new TypeError('sin red')
    osrmCalls += 1
    osrmUrls.push(String(url))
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

test('al recalcular dice hacia dónde va el coche', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  osrmUrls = []
  await driveOffRoute(0, 20)
  expect(osrmUrls.length).toBeGreaterThan(0)
  // Va hacia el este.
  for (const url of osrmUrls) expect(url).toContain('&bearings=90,60;')
})

test('si se da la vuelta por la misma calle recalcula solo hasta el mismo destino', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  const [from, to] = [FALLBACK_ROUTE[0], [-5.3843, 36.2105]]
  const at = (share: number) => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share] as const
  // La ruta de prueba es la recta entre los dos, de unos 5,6 km: 17 m por segundo.
  for (let step = 0; step < 20; step += 1) { await sendFix(...at(.1 + step * .003)); await wait(1_000) }
  osrmUrls = []
  for (let step = 0; step < 16; step += 1) { await sendFix(...at(.157 - step * .003)); await wait(1_000) }
  expect(osrmUrls).toHaveLength(1)
  expect(osrmUrls[0]).toContain(';-5.3843,36.2105?')
  expect(osrmUrls[0]).toMatch(/&bearings=14\d,60;/)
})

test('sin OBD el cuentavueltas no enseña un cero inventado', async () => {
  render(<App />)
  await wait(100)
  expect(screen.getByLabelText('Motor: 0 rpm')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(...FALLBACK_ROUTE[0] as [number, number])
  expect(screen.getByLabelText('Velocidad: 54 km/h')).toBeTruthy()
  expect(screen.queryByLabelText(/^Motor/)).toBeNull()
})

test('el tema automático sigue al de la tablet', async () => {
  let light = true
  let notify = () => undefined as void
  vi.stubGlobal('matchMedia', (query: string) => query.includes('max-width') ? { matches: false, addEventListener: () => undefined, removeEventListener: () => undefined } : ({ get matches() { return light }, addEventListener: (_: string, listener: () => void) => { notify = listener }, removeEventListener: () => undefined }))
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

test('con adaptador no dice que el coche está conectado hasta que contesta', async () => {
  const car = { ...leon(), ignition: false }
  Object.assign(navigator, { bluetooth: { requestDevice: async () => commonDevice(car) } })
  render(<App />)
  await wait(100)
  const status = () => document.querySelector('.cockpit-header__status')!.textContent
  fireEvent.click(screen.getByRole('tab', { name: /Motor/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Conectar OBD Bluetooth' }))
  await wait(200)
  await sendFix(-5.40, 36.23)
  expect(status()).toBe('Buscando el coche…')
  await wait(13_000)
  expect(status()).toBe('El coche no contesta')
  expect(screen.getByRole('status', { name: '' }).textContent).toContain('Pon el contacto')
  // Mientras el coche no hable, la velocidad sale del GPS.
  await sendFix(-5.40, 36.23)
  expect(screen.getByLabelText('Velocidad: 54 km/h')).toBeTruthy()
  car.ignition = true
  await wait(22_000)
  expect(status()).toBe('Vehículo conectado')
  expect(screen.getByLabelText('Motor: 800 rpm')).toBeTruthy()
  expect(screen.getByLabelText('Velocidad: 50 km/h')).toBeTruthy()
  // El León no da el nivel del depósito: no se inventa la autonomía.
  expect(screen.queryByText('Autonomía')).toBeNull()
})

test('la autonomía por OBD es la del coche que se lleva', async () => {
  localStorage.setItem('cockpit_settings', JSON.stringify({ car: 'kia', fuelType: 'diesel' }))
  Object.assign(navigator, { bluetooth: { requestDevice: async () => commonDevice(kia()) } })
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('tab', { name: /Motor/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Conectar OBD Bluetooth' }))
  await wait(8_000)
  // Medio depósito de 58 litros.
  expect(screen.getByText('Autonomía').nextElementSibling!.textContent).toBe('416 km')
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
  const openHistory = () => openMenuItem(/Historial de viajes/)
  const closeHistory = () => fireEvent.click(screen.getByRole('button', { name: 'Cerrar historial' }))
  const downloadCurrent = () => fireEvent.click(screen.getByRole('button', { name: 'Descargar viaje actual' }))
  const closeTool = () => fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  const latitudes = () => [...files.at(-1)!.matchAll(/lat="([^"]+)"/g)].map(([, latitude]) => Number(latitude))

  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'Probar demo' }))
  await wait(5_000)
  openHistory()
  expect(screen.queryByRole('button', { name: 'Descargar viaje actual' })).toBeNull()
  expect(screen.getByRole('dialog').textContent).toContain('La demo no se graba')
  closeHistory()

  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  osrmCalls = 0
  await driveOffRoute(0, 40)
  expect(osrmCalls).toBeGreaterThan(0)
  openMenuItem(/Historial de viajes.*Grabando/)
  downloadCurrent()
  expect(files).toHaveLength(1)
  expect(latitudes()).toHaveLength(40)
  expect(new Set(latitudes())).toEqual(new Set([36.23]))
  expect(files[0].match(/<trkseg>/g)).toHaveLength(1)
  closeTool()
  closeHistory()

  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  await driveOffRoute(40, 50)
  openHistory()
  downloadCurrent()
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
  openMenuItem(/Historial de viajes.*En pausa/)
  expect(screen.getByRole('dialog').textContent).toContain('Hay 0,7 km guardados en esta tablet desde el')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar historial' }))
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
  openMenuItem(/Historial de viajes/)
  expect(screen.getByRole('dialog').textContent).toContain('Sin empezar')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar historial' }))
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 15)
  openMenuItem(/Historial de viajes.*Sin guardar/)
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
  // Son cinco horas de reloj: con el ordenador ocupado no caben en los 5 segundos de siempre.
}, 20_000)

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
  localStorage.setItem('cockpit_places', JSON.stringify({ home: { label: 'Calle Inventada 5', address: 'Estepona (Málaga)', coordinate: [-5.15, 36.42], at: 1 }, work: null, recent: [{ label: 'Taller', coordinate: [-5.35, 36.25], at: 1 }] }))
  const first = render(<App />)
  await wait(100)
  openMenuItem(/^Tema/)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 41)
  fireEvent.click(screen.getByRole('button', { name: 'Reiniciar recorrido' }))
  openMenuItem(/Copia de seguridad/)
  fireEvent.click(screen.getByRole('button', { name: 'Guardar una copia' }))
  expect(screen.getByRole('status').textContent).toContain('Copia enviada')
  first.unmount()
  localStorage.clear()

  render(<App />)
  await wait(100)
  const theme = () => document.querySelector('main')!.dataset.theme
  expect(theme()).toBe('dark')
  openMenuItem(/Copia de seguridad/)
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar una copia' }))
  await choose('foto.json', '{"a":1}')
  expect(screen.getByRole('alert').textContent).toContain('«foto.json» no es una copia de esta app')
  await choose('cockpit-backup.json', files[0])
  expect(screen.getByRole('dialog').textContent).toContain('Se añade 1 viaje al historial (0,7 km)')
  expect(dialogText()).toContain('Casa: Calle Inventada 5 · Estepona (Málaga).')
  expect(dialogText()).toContain('Se añade 1 destino reciente.')
  expect(localStorage.getItem('cockpit_trip_history')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }))
  expect(screen.getByRole('status').textContent).toContain('Copia restaurada. 1 viaje añadido')
  expect(theme()).toBe('light')
  await choose('cockpit-backup.json', files[0])
  expect(screen.getByRole('dialog').textContent).toContain('ya tiene todo')
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  openMenuItem(/Historial de viajes/)
  expect(screen.getByText('1 viaje · 0,7 km en total')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar historial' }))
  openRoutes()
  expect(screen.getByRole('button', { name: /^Casa/ }).textContent).toContain('Calle Inventada 5')
  expect(screen.getByRole('button', { name: /^Taller/ })).toBeTruthy()
})

const captureSpeech = () => {
  const spoken: string[] = []
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  vi.stubGlobal('speechSynthesis', { speak: ({ text }: { text: string }) => { spoken.push(text) }, cancel: () => undefined, getVoices: () => [] })
  return spoken
}
const write = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const dialogText = () => screen.getByRole('dialog').textContent

test('el menú tiene 15 opciones y ninguna es solo un aviso', async () => {
  render(<App />)
  await wait(100)
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('.cockpit-side-menu__item')]
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  const names = items().map((item) => item.querySelector('strong')!.textContent!)
  expect(names).toHaveLength(15)
  const immediate = ['Tema', 'Pantalla completa', 'Modo HUD']
  for (const [index, name] of names.entries()) {
    if (immediate.includes(name)) continue
    if (!items().length) fireEvent.click(screen.getByLabelText('Abrir menú'))
    fireEvent.click(items()[index])
    // Algo más que el botón de cerrar: un campo, una acción o una lista.
    const controls = [...screen.getByRole('dialog').querySelectorAll('button, input, select, a')].filter((control) => !/^Cerrar/.test(control.getAttribute('aria-label') ?? control.textContent ?? ''))
    // Estos tres muestran datos (paradas, viajes y posición), que ya comprueban otras pruebas.
    if (!['Comer en ruta', 'Historial de viajes', 'Emergencia (SOS)'].includes(name)) expect(controls.length, name).toBeGreaterThan(0)
    fireEvent.mouseDown(document.querySelector('.cockpit-dialog-layer')!)
    expect(screen.queryByRole('dialog'), name).toBeNull()
  }
})

test('se elige el coche en Ajustes, cambia en toda la app y se recuerda', async () => {
  const shown = () => [...document.querySelectorAll<HTMLImageElement>('.cockpit-car-3d img')].map(({ src }) => src.split('/').pop())
  const header = () => document.querySelector('.cockpit-header__brand')!.textContent
  const first = render(<App />)
  await wait(100)
  expect(header()).toContain('Mi Dacia')
  expect(shown()).toEqual(['dacia-sandero-stepway-render.webp'])
  openMenuItem(/^Ajustes/)
  const car = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name })
  expect(car('Dacia Sandero Stepway').checked).toBe(true)
  fireEvent.click(car('Kia Sportage'))
  expect(car('Kia Sportage').checked).toBe(true)
  expect(header()).toContain('Mi KiaSportage')
  expect(shown()).toEqual(['kia-sportage-render.webp'])
  fireEvent.click(car('SEAT León'))
  expect(header()).toContain('Mi SEATLeón')
  expect(shown()).toEqual(['seat-leon-render.webp'])
  fireEvent.click(car('Kia Sportage'))
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  openMenuItem(/^Códigos de avería/)
  fireEvent.change(screen.getByLabelText('Código o pieza'), { target: { value: 'P1ABC' } })
  expect(screen.getByRole('link', { name: 'Buscar en internet' }).getAttribute('href')).toContain('P1ABC%20Kia%20Sportage')
  first.unmount()
  render(<App />)
  await wait(100)
  expect(header()).toContain('Mi Kia')
})

test('con un coche que no existe guardado, sale el Dacia', async () => {
  localStorage.setItem('cockpit_settings', JSON.stringify({ car: 'tractor' }))
  render(<App />)
  await wait(100)
  expect(document.querySelector('.cockpit-header__brand')!.textContent).toContain('Mi Dacia')
})

test('sin voz no dice nada y el ajuste se recuerda', async () => {
  const spoken = captureSpeech()
  const first = render(<App />)
  await wait(100)
  openMenuItem(/^Ajustes/)
  const voice = () => screen.getByRole('switch', { name: /^Voz/ })
  expect(voice().getAttribute('aria-checked')).toBe('true')
  fireEvent.click(voice())
  first.unmount()
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(...FALLBACK_ROUTE[0] as [number, number])
  await wait(1_000)
  expect(spoken).toEqual([])
  openMenuItem(/^Ajustes.*Sin voz/)
  fireEvent.click(voice())
  expect(spoken).toHaveLength(1)
})

test('el aviso de velocidad viene apagado, avisa una vez y pone el reloj en rojo', async () => {
  const spoken = captureSpeech()
  const warnings = () => spoken.filter((text) => text.startsWith('Has pasado'))
  const red = () => document.querySelector('.cockpit-gauge--speed')!.classList.contains('cockpit-gauge--red')
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(-5.40, 36.23)
  expect(warnings()).toEqual([])
  expect(red()).toBe(false)
  openMenuItem(/^Ajustes/)
  fireEvent.click(screen.getByRole('switch', { name: /Aviso de velocidad/ }))
  expect(warnings()).toEqual([])
  for (let step = 0; step < 14; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Bajar 5 km/h' }))
  // Va a 54 km/h y el aviso está en 50.
  expect(JSON.parse(localStorage.getItem('cockpit_settings')!).speedWarningKph).toBe(50)
  expect(red()).toBe(true)
  await sendFix(-5.3998, 36.23)
  await sendFix(-5.3996, 36.23)
  expect(warnings()).toEqual(['Has pasado de 50 kilómetros por hora'])
})

test('dos llenos dan el consumo real, también en el panel del viaje', async () => {
  render(<App />)
  await wait(100)
  const add = (liters: string, price: string, km: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Añadir repostaje' }))
    write('Litros', liters)
    write('Total pagado (€)', price)
    write('Kilómetros del cuadro', km)
    fireEvent.click(screen.getByRole('button', { name: 'Guardar repostaje' }))
  }
  openMenuItem(/^Repostajes/)
  add('40', '60', '45.000')
  expect(dialogText()).toContain('hacen falta dos repostajes')
  await wait(1_000)
  add('30', '45', '44900')
  expect(screen.getByRole('alert').textContent).toContain('45.000')
  write('Kilómetros del cuadro', '45500')
  fireEvent.click(screen.getByRole('button', { name: 'Guardar repostaje' }))
  expect(dialogText()).toContain('6,0 l/100 km')
  expect(dialogText()).toContain('105,00 €')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Viaje' }))
  expect(screen.getByText('Gasto medio').nextElementSibling!.textContent).toBe('6,0 l/100')

  openMenuItem(/^Repostajes/)
  fireEvent.click(screen.getAllByRole('button', { name: 'Borrar' })[0])
  fireEvent.click(screen.getByRole('button', { name: 'Sí, borrar este repostaje' }))
  expect(JSON.parse(localStorage.getItem('cockpit_refuels')!)).toHaveLength(1)
  expect(screen.getByText('Gasto medio').nextElementSibling!.textContent).toBe('–')
})

test('el mantenimiento pasado se ve en la pantalla principal', async () => {
  render(<App />)
  await wait(100)
  expect(document.querySelector('.cockpit-alert')).toBeNull()
  openMenuItem(/^Mantenimiento/)
  fireEvent.click(screen.getAllByRole('button', { name: 'Apuntar cuándo toca' })[0])
  write('Vence el día', '2020-01-15')
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  expect(dialogText()).toContain('Pasado')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  const alert = document.querySelector('.cockpit-alert')!
  expect(alert.textContent).toMatch(/^ITV Pasó hace/)
  fireEvent.click(alert)
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar' }))
  write('Vence el día', '')
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  expect(document.querySelector('.cockpit-alert')).toBeNull()
})

test('las gasolineras salen por precio desde la posición real y se puede ir a una', async () => {
  const routes = fetch
  let online = false
  const asked: string[] = []
  const station = (id: string, name: string, price: string, latitude: string) => ({ IDEESS: id, Rótulo: name, Dirección: 'CALLE REAL', Municipio: 'San Roque', Latitud: latitude, 'Longitud (WGS84)': '-5,400', Horario: 'L-D: 24H', PrecioProducto: price, 'Tipo Venta': 'P' })
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (!String(url).includes('serviciosmin')) return routes(url, options)
    asked.push(String(url))
    if (!online) throw new TypeError('sin red')
    const list = String(url).includes('/11/') ? [station('1', 'CARA', '1,549', '36,231'), station('2', 'BARATA', '1,327', '36,260'), station('3', 'LEJOS', '1,100', '36,700')] : []
    return new Response(JSON.stringify({ Fecha: '29/12/2026 22:39:42', ResultadoConsulta: 'OK', ListaEESSPrecio: list }))
  }))
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'Combustible' }))
  expect(dialogText()).toContain('Buscando tu posición')
  expect(asked).toEqual([])
  await sendFix(-5.40, 36.23)
  await wait(100)
  expect(screen.getByRole('alert').textContent).toContain('No se han podido consultar')
  online = true
  fireEvent.click(screen.getByRole('button', { name: 'Volver a intentarlo' }))
  await wait(100)
  const names = () => [...document.querySelectorAll('.cockpit-list article strong')].map(({ textContent }) => textContent)
  expect(names()).toEqual(['BARATA', 'CARA'])
  expect(dialogText()).toContain('0,222 € por litro: 8,88 € en 40 litros')
  fireEvent.click(screen.getByRole('button', { name: 'Más cerca' }))
  expect(names()).toEqual(['CARA', 'BARATA'])
  expect(asked.join(' ')).not.toMatch(/36[.,]23|5[.,]4/)
  fireEvent.click(screen.getAllByRole('button', { name: 'Ir aquí' })[1])
  await wait(100)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getAllByText('Ubicación actual → BARATA').length).toBeGreaterThan(0)
})

test.each([
  ['el mismo giro', 'left', 1, 0],
  ['otro giro en el mismo cruce', 'right', 1, 1],
])('al cambiar de ruta con %s la voz no repite lo que acaba de decir', async (_, secondTurn, lefts, rights) => {
  const spoken = captureSpeech()
  // Los precios se guardan 10 minutos en memoria: una hora después ya no quedan los de otras pruebas.
  vi.setSystemTime(Date.now() + 3_600_000)
  const corner: Coordinate = [LA_LINEA[0] + .0003, LA_LINEA[1]]
  let turn = 'left'
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('serviciosmin')) {
      return new Response(JSON.stringify({ Fecha: '29/12/2026 22:39:42', ResultadoConsulta: 'OK', ListaEESSPrecio: !String(url).includes('/11/') ? [] : [{ IDEESS: '1', Rótulo: 'BARATA', Dirección: 'CALLE REAL', Municipio: 'San Roque', Latitud: '36,190', 'Longitud (WGS84)': '-5,350', Horario: 'L-D: 24H', PrecioProducto: '1,327', 'Tipo Venta': 'P' }] }))
    }
    if (!String(url).includes('router.project-osrm.org')) throw new TypeError('sin red')
    const [start, end] = String(url).split('/driving/')[1].split('?')[0].split(';').map((pair) => pair.split(',').map(Number)) as unknown as [Coordinate, Coordinate]
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ geometry: { coordinates: [start, corner, end] }, legs: [{ steps: [
      { distance: distanceBetween(start, corner), duration: 5, name: 'Calle Real', maneuver: { type: 'depart', location: start } },
      { distance: distanceBetween(corner, end), duration: 600, name: 'Avenida María', maneuver: { type: 'turn', modifier: turn, location: corner } },
      { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive', location: end } },
    ] }] }] }))
  }))
  const count = (side: string) => spoken.filter((message) => message === `Ahora, gira a la ${side} hacia Avenida María`).length
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(...LA_LINEA)
  expect(count('izquierda')).toBe(1)

  turn = secondTurn
  fireEvent.click(screen.getByRole('button', { name: 'Combustible' }))
  await wait(3_000)
  fireEvent.click(screen.getByRole('button', { name: 'Ir aquí' }))
  await wait(100)
  expect(screen.getAllByText('Ubicación actual → BARATA').length).toBeGreaterThan(0)
  // Parado en el cruce un buen rato: tampoco debe volver a decirlo.
  for (let second = 0; second < 60; second += 1) { await sendFix(...LA_LINEA); await wait(1_000) }
  expect([count('izquierda'), count('derecha')]).toEqual([lefts, rights])
})

const answerPosition = async (longitude: number, latitude: number, accuracy = 8) => {
  await act(async () => { asking.at(-1)!.ok({ coords: { longitude, latitude, accuracy }, timestamp: Date.now() } as GeolocationPosition) })
  await wait(100)
}
const savedPlaces = () => JSON.parse(localStorage.getItem('cockpit_places') ?? 'null')
const recentLabels = () => savedPlaces().recent.map(({ label }: { label: string }) => label)
const openRoutes = () => fireEvent.click(screen.getByRole('button', { name: 'Ruta' }))
const isReal = () => screen.getByRole('button', { name: 'REAL GPS' }).getAttribute('aria-pressed') === 'true'
/** Buscador con respuestas inventadas; devuelve las consultas que ha recibido. */
const answerSearch = (results: object[], online = () => true) => {
  const asked: string[] = []
  const routes = fetch
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (!String(url).startsWith('/geocode')) return routes(url, options)
    asked.push(new URLSearchParams(String(url).split('?')[1]).get('q')!)
    if (!online()) throw new TypeError('sin red')
    return new Response(JSON.stringify(results))
  }))
  return asked
}
const inventedPlace = (name: string, longitude: number, latitude: number) => ({ name, addresstype: 'shop', lat: String(latitude), lon: String(longitude), address: { shop: name, road: 'Calle Inventada', house_number: '5', town: 'Estepona', province: 'Málaga' } })

test('Casa y los últimos destinos arrancan con un toque desde la posición real', async () => {
  localStorage.setItem('cockpit_places', JSON.stringify({ home: { label: 'Calle Inventada 5', coordinate: [-5.30, 36.30], at: 1 }, work: null, recent: [{ label: 'Taller', coordinate: [-5.35, 36.25], at: 1 }] }))
  render(<App />)
  await wait(100)
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: /^Casa/ }))
  expect(dialogText()).toContain('Buscando tu posición…')
  await answerPosition(-5.41, 36.21)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(osrmUrls.at(-1)).toContain('/driving/-5.41,36.21;-5.3,36.3?')
  expect(screen.getAllByText('Ubicación actual → Casa').length).toBeGreaterThan(0)
  expect(isReal()).toBe(true)
  // Casa ya tiene su botón: no ocupa sitio en los últimos destinos.
  expect(recentLabels()).toEqual(['Taller'])

  // Con el GPS en marcha no hay que esperar a otra lectura.
  await sendFix(-5.40, 36.22)
  asking = []
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: /^Taller/ }))
  await wait(100)
  expect(asking).toEqual([])
  expect(osrmUrls.at(-1)).toContain('/driving/-5.4,36.22;-5.35,36.25?')
  expect(screen.getAllByText('Ubicación actual → Taller').length).toBeGreaterThan(0)
})

test('escribir no consulta nada: solo busca al pulsar, y no repite la misma búsqueda', async () => {
  let online = false
  const asked = answerSearch([inventedPlace('Ferretería lejana', -4.42, 36.72), inventedPlace('Ferretería cercana', -5.15, 36.42)], () => online)
  render(<App />)
  await wait(100)
  openRoutes()
  for (const text of ['fe', 'ferre', 'ferretería']) { write('Buscar destino', text); await wait(2_000) }
  expect(asked).toEqual([])
  const press = async () => { fireEvent.click(screen.getByRole('button', { name: 'Buscar' })); await wait(1_500) }
  await press()
  expect(asked).toEqual(['ferretería'])
  expect(screen.getByRole('alert').textContent).toContain('No se ha podido buscar')
  online = true
  await press()
  expect(asked).toHaveLength(2)
  expect([...document.querySelectorAll('.cockpit-place strong')].map(({ textContent }) => textContent)).toEqual(['Ferretería cercana', 'Ferretería lejana'])
  expect(dialogText()).toContain('Calle Inventada 5 · Estepona (Málaga)')
  await press()
  expect(asked).toHaveLength(2)

  fireEvent.click(screen.getByRole('button', { name: /^Ferretería cercana/ }))
  await answerPosition(-5.41, 36.21)
  expect(recentLabels()).toEqual(['Ferretería cercana'])
})

test('al escribir salen al momento lo guardado y las sugerencias, y la dirección de Casa no se manda a medias', async () => {
  localStorage.setItem('cockpit_places', JSON.stringify({ home: null, work: null, recent: [{ label: 'Taller Inventado', coordinate: [-5.35, 36.25], at: 1 }] }))
  const suggested: string[] = []
  const routes = fetch
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (!String(url).startsWith('https://photon.komoot.io')) return routes(url, options)
    suggested.push(new URLSearchParams(String(url).split('?')[1]).get('q')!)
    return new Response(JSON.stringify({ features: [{ properties: { name: 'Talleres Inventados', street: 'Calle Inventada', city: 'Estepona', countrycode: 'ES', country: 'España', osm_key: 'shop', osm_value: 'car', type: 'house' }, geometry: { coordinates: [-5.15, 36.42] } }] }))
  }))
  render(<App />)
  await wait(100)
  openRoutes()
  // Otra prueba ha podido dejar el servicio descansando, y su reloj iba por delante.
  await wait(90_000)
  const names = () => [...document.querySelectorAll('.cockpit-places--list strong')].map(({ textContent }) => textContent)
  for (const text of ['ta', 'tal', 'tall']) write('Buscar destino', text)
  expect(names()).toEqual(['Taller Inventado'])
  await wait(600)
  // Una sola consulta, al dejar de teclear.
  expect(suggested).toEqual(['tall'])
  expect(names()).toEqual(['Taller Inventado', 'Talleres Inventados'])
  write('Buscar destino', 'talleres')
  expect(names()).toEqual(['Talleres Inventados'])
  await wait(600)

  write('Buscar destino', '')
  fireEvent.click(screen.getByRole('button', { name: /^Casa.*Poner la dirección/ }))
  write('Buscar dirección', 'calle inventada')
  await wait(1_000)
  expect(suggested).toEqual(['tall'])
})

test('se guardan Casa y Trabajo, se recuerdan al volver y se pueden borrar', async () => {
  answerSearch([inventedPlace('Portal inventado', -5.15, 36.42)])
  const first = render(<App />)
  await wait(100)
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: /^Casa.*Poner la dirección/ }))
  write('Buscar dirección', 'portal inventado')
  fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
  await wait(1_500)
  fireEvent.click(screen.getByRole('button', { name: /^Portal inventado/ }))
  expect(screen.getByRole('status').textContent).toBe('Dirección de Casa guardada: Portal inventado.')
  expect(osrmCalls).toBe(1)

  fireEvent.click(screen.getByRole('button', { name: /^Trabajo.*Poner la dirección/ }))
  const here = () => fireEvent.click(screen.getByRole('button', { name: /Estoy ahí ahora/ }))
  here()
  await answerPosition(-5.40, 36.20, 1_500)
  expect(screen.getByRole('alert').textContent).toContain('margen de 1500 metros')
  expect(savedPlaces().work).toBeNull()
  here()
  await answerPosition(-5.40, 36.20)
  expect(savedPlaces().work).toMatchObject({ coordinate: [-5.40, 36.20] })
  first.unmount()

  render(<App />)
  await wait(100)
  openRoutes()
  expect(screen.getByRole('button', { name: /^Casa/ }).textContent).toContain('Portal inventado')
  fireEvent.click(screen.getByRole('button', { name: 'Editar estos botones' }))
  fireEvent.click(screen.getByRole('button', { name: 'Borrar Casa' }))
  expect(savedPlaces().home).toBeNull()
  expect(savedPlaces().work).not.toBeNull()
})

test('los pueblos con botón se quitan, se añaden y se recuerdan', async () => {
  const first = render(<App />)
  await wait(100)
  const towns = () => [...screen.getByRole('group', { name: 'Pueblos' }).querySelectorAll('button')].map(({ textContent }) => textContent)
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  openRoutes()
  const usual = towns()
  expect(usual).toContain('Estepona')
  click('Editar estos botones')
  click('Quitar el pueblo Estepona')
  expect(screen.getByRole('status').textContent).toBe('Pueblo quitado: Estepona.')
  click('Añadir un pueblo')
  // Quitado de los botones se sigue pudiendo buscar.
  write('Buscar pueblo o sitio', 'algeciras')
  click(/^Algeciras/)
  expect(screen.getByRole('alert').textContent).toBe('Algeciras ya tiene su botón.')
  write('Buscar pueblo o sitio', 'sevilla')
  click(/^Sevilla/)
  expect(screen.getByRole('status').textContent).toBe('Pueblo añadido: Sevilla.')
  const changed = [...usual.filter((name) => name !== 'Estepona'), 'Sevilla']
  first.unmount()

  render(<App />)
  await wait(100)
  openRoutes()
  expect(towns()).toEqual(changed)
  click('Editar estos botones')
  click('Los de siempre')
  click('Volver')
  expect(towns()).toEqual(usual)
  expect(savedPlaces().towns).toBeUndefined()
})

test('los botones de buscar cerca se quitan, se añaden y se recuerdan', async () => {
  const first = render(<App />)
  await wait(100)
  const nearby = () => [...screen.queryByRole('group', { name: 'Cerca de aquí' })?.querySelectorAll('button') ?? []].map(({ textContent }) => textContent)
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  const add = (text: string) => { write(/^O escribe otra cosa/, text); click('Añadir') }
  openRoutes()
  const usual = nearby()
  expect(usual).toEqual(['Gasolinera', 'Farmacia', 'Supermercado', 'Aparcamiento', 'Cajero', 'Taller'])
  click('Editar estos botones')
  click('Quitar Cajero')
  expect(screen.getByRole('status').textContent).toBe('Botón quitado: Cajero.')
  click('Añadir otro')
  // Se ofrece lo que la app sabe buscar por lo que es, menos lo que ya está.
  expect(screen.getByRole('button', { name: 'Añadir Cajero' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Añadir Farmacia' })).toBeNull()
  add(' a ')
  expect(screen.getByRole('alert').textContent).toBe('Escribe al menos tres letras.')
  add('farmacia')
  expect(screen.getByRole('alert').textContent).toBe('Farmacia ya tiene su botón.')
  click('Añadir Punto de recarga')
  click('Añadir otro')
  add('  mercadona ')
  expect(screen.getByRole('status').textContent).toBe('Botón añadido: Mercadona.')
  const changed = ['Gasolinera', 'Farmacia', 'Supermercado', 'Aparcamiento', 'Taller', 'Punto de recarga', 'Mercadona']
  first.unmount()

  render(<App />)
  await wait(100)
  openRoutes()
  expect(nearby()).toEqual(changed)
  click('Añadir parada')
  expect(nearby()).toEqual(changed)
  click('Volver')
  click('Editar estos botones')
  changed.forEach((name) => click(`Quitar ${name}`))
  click('Volver')
  expect(nearby()).toEqual([])
  click('Editar estos botones')
  click('Los de siempre')
  click('Volver')
  expect(nearby()).toEqual(usual)
  expect(savedPlaces().searches).toBeUndefined()
})

test('sin GPS lo dice, deja elegir otra salida y no cambia de modo', async () => {
  render(<App />)
  await wait(100)
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
  await act(async () => { asking[0].fail({ code: 1 } as GeolocationPositionError) })
  expect(screen.getByRole('alert').textContent).toContain('no deja usar la ubicación')
  expect(savedPlaces()).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Sales de Donde estoy ahora' }))
  fireEvent.click(screen.getByRole('button', { name: 'Estepona' }))
  expect(screen.getByRole('button', { name: 'Sales de Estepona' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Vas a Elige el destino' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
  await wait(100)
  expect(asking).toHaveLength(1)
  expect(screen.getAllByText('Estepona → Tarifa').length).toBeGreaterThan(0)
  expect(isReal()).toBe(false)
  expect(recentLabels()).toEqual(['Tarifa'])
})

test('con el GPS puesto, la ruta desde otro sitio se queda para verla y se sale de verdad con un toque', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(-5.35, 36.17)
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: 'Sales de Donde estoy ahora' }))
  // Sin conexión también: las capitales van en la app, y una provincia lleva a la suya.
  write('Buscar salida', 'alava')
  fireEvent.click(screen.getByRole('button', { name: /^Vitoria-Gasteiz/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
  await wait(100)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(osrmUrls.at(-1)).toContain('/driving/-2.6731,42.8467;-5.6044,36.013?')
  expect(isReal()).toBe(false)
  expect(screen.getByText('Así es la ruta desde Vitoria-Gasteiz')).toBeTruthy()
  // Antes, al no estar allí, se cambiaba sola por otra desde el coche.
  const asked = osrmUrls.length
  await wait(30_000)
  expect(osrmUrls).toHaveLength(asked)
  expect(screen.getAllByText('Vitoria-Gasteiz → Tarifa').length).toBeGreaterThan(0)

  // El aviso ya se ha ido solo: REAL GPS hace lo mismo que su botón.
  expect(screen.queryByText('Así es la ruta desde Vitoria-Gasteiz')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await sendFix(-5.35, 36.17)
  await wait(2_000)
  expect(osrmUrls.at(-1)).toContain('/driving/-5.35,36.17;-5.6044,36.013?')
  expect(screen.getAllByText('Ubicación actual → Tarifa').length).toBeGreaterThan(0)
})

test('cerrar mientras busca el GPS cancela el viaje', async () => {
  render(<App />)
  await wait(100)
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  await answerPosition(-5.41, 36.21)
  expect(osrmCalls).toBe(1)
  expect(isReal()).toBe(false)
  expect(savedPlaces()).toBeNull()
})

test('si no hay carretera hasta el destino lo dice, y no toca la ruta que había', async () => {
  answerSearch([inventedPlace('Isla inventada', -5.31, 35.89)])
  const answered = fetch
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const response = await answered(url, options)
    if (!String(url).includes('-5.31,35.89')) return response
    // El servidor da la ruta por buena aunque acabe en la costa.
    return new Response(JSON.stringify({ ...await response.json(), waypoints: [{ distance: 3 }, { distance: 22_697 }] }))
  }))
  render(<App />)
  await wait(100)
  openRoutes()
  write('Buscar destino', 'isla inventada')
  fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
  await wait(1_500)
  fireEvent.click(screen.getByRole('button', { name: /^Isla inventada/ }))
  await answerPosition(-5.41, 36.21)
  expect(screen.getByRole('alert').textContent).toMatch(/No hay carretera hasta Isla inventada: la ruta se quedaría a 22,7 km.*elige el puerto/)
  expect(screen.getAllByText('La Línea → San Roque').length).toBeGreaterThan(0)
  expect(savedPlaces()?.recent ?? []).toEqual([])
})

test('se entra en el coche desde el mapa y se sale con un toque, sin perder las indicaciones', () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Entrar en el coche' }))
  expect(screen.getByText('Vista desde el asiento')).toBeTruthy()
  expect(document.querySelector('.cockpit-main--inside .cockpit-turn')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Salir del coche' }))
  expect(screen.getByRole('button', { name: 'Entrar en el coche' })).toBeTruthy()
  expect(document.querySelector('.cockpit-main--inside')).toBeNull()
})

const TALLER = { label: 'Taller', address: 'Calle Inventada 5', coordinate: [-5.35, 36.25] }
const savedDestination = () => JSON.parse(localStorage.getItem('cockpit_active_destination') ?? 'null')
const leaveHalfway = (minutesAgo = 5) => localStorage.setItem('cockpit_active_destination', JSON.stringify({ ...TALLER, at: Date.now() - minutesAgo * 60_000 }))
const offer = () => screen.queryByRole('dialog', { name: '¿Seguimos el viaje?' })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const heading = () => document.querySelector('.cockpit-drive-hud h2')!.textContent
const remaining = () => screen.getByText('Restantes').nextElementSibling!.textContent

test('si la app se cierra a mitad de viaje, al abrirla se sigue hacia el mismo destino con un toque', async () => {
  localStorage.setItem('cockpit_places', JSON.stringify({ home: null, work: null, recent: [{ ...TALLER, at: 1 }] }))
  const first = render(<App />)
  await wait(100)
  expect(offer()).toBeNull()
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: /^Taller/ }))
  await answerPosition(-5.40, 36.23)
  await driveOffRoute(0, 90)
  const km = tripKm()
  expect(km).toBeGreaterThan(1)
  expect(savedDestination()).toMatchObject(TALLER)
  // Se va refrescando: si no, un viaje de más de 4 horas se daría por viejo.
  expect(Date.now() - savedDestination().at).toBeLessThan(61_000)
  // Android la cierra de golpe, sin avisar.
  const kept = Object.entries(localStorage)
  first.unmount()
  localStorage.clear()
  for (const [key, value] of kept) localStorage.setItem(key, value)
  await wait(20 * 60_000)

  const spoken: string[] = []
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  vi.stubGlobal('speechSynthesis', { speak: ({ text }: { text: string }) => { spoken.push(text) }, cancel: () => undefined, getVoices: () => [] })
  render(<App />)
  await wait(100)
  expect(offer()!.textContent).toContain('Ibas a TallerCalle Inventada 5')
  expect(isReal()).toBe(false)
  // Un roce fuera de la ventana no puede borrar el destino.
  fireEvent.mouseDown(document.querySelector('.cockpit-dialog-layer')!)
  expect(offer()).not.toBeNull()

  osrmUrls = []
  press('Seguir')
  expect(offer()).toBeNull()
  expect(isReal()).toBe(true)
  await wait(3_000)
  expect(heading()).toBe('Esperando señal GPS')
  expect(osrmUrls).toEqual([])
  // Mientras no hay ruta nueva no se enseña ni se dice nada de la de la demo.
  expect([remaining(), arrival()]).toEqual(['–', '–'])
  expect(screen.getAllByText('Ubicación actual → Taller').length).toBeGreaterThan(0)
  await sendFix(-5.38, 36.24)
  expect(heading()).toBe('Hacia Taller')
  expect(spoken).toEqual([])
  await wait(1_500)
  expect(osrmUrls).toHaveLength(1)
  expect(osrmUrls[0]).toContain('/driving/-5.38,36.24;-5.35,36.25?')
  expect(heading()).toBe('Continúa recto por Calle Real')
  expect(remaining()).toMatch(/^2,9 km$/)
  expect(tripKm()).toBeCloseTo(km, 1)
  expect(savedDestination()).toMatchObject(TALLER)
})

test('al retomar sin cobertura sigue pidiendo la ruta sola hasta que vuelve', async () => {
  leaveHalfway()
  render(<App />)
  await wait(100)
  osrmOnline = false
  press('Seguir')
  await sendFix(-5.38, 36.24)
  await wait(2_000)
  expect(heading()).toBe('Hacia Taller')
  expect(screen.getByText('No se pudo calcular la ruta, reintentando')).toBeTruthy()
  // Elegir otro sitio tampoco sale sin red, y no deja parado el viaje que se estaba retomando.
  openRoutes()
  fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
  await wait(1_000)
  expect(screen.getByRole('alert')).toBeTruthy()
  press('Cerrar')
  osrmOnline = true
  await wait(20_000)
  expect(osrmUrls.at(-1)).toContain('/driving/-5.38,36.24;-5.35,36.25?')
  expect(heading()).toBe('Continúa recto por Calle Real')
})

test('al llegar se olvida el destino, y ni la demo ni un viaje viejo se ofrecen', async () => {
  leaveHalfway()
  const arriving = render(<App />)
  await wait(100)
  press('Seguir')
  await sendFix(-5.38, 36.24)
  await wait(1_500)
  expect(savedDestination()).not.toBeNull()
  // A unos 110 metros: aparcado en la calle de al lado.
  await sendFix(-5.3512, 36.2503)
  expect(savedDestination()).toBeNull()
  arriving.unmount()

  // Conducir sin haber elegido destino no apunta el de la demo.
  const demo = render(<App />)
  await wait(100)
  expect(offer()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'REAL GPS' }))
  await driveOffRoute(0, 5)
  expect(savedDestination()).toBeNull()
  demo.unmount()

  leaveHalfway(5 * 60)
  const old = render(<App />)
  await wait(100)
  expect(offer()).toBeNull()
  old.unmount()

  localStorage.setItem('cockpit_active_destination', '{"label":"roto","at":' + Date.now() + '}')
  const broken = render(<App />)
  await wait(100)
  expect(offer()).toBeNull()
  broken.unmount()

  leaveHalfway()
  const refused = render(<App />)
  await wait(100)
  press('No, gracias')
  expect(offer()).toBeNull()
  expect(isReal()).toBe(false)
  expect(screen.getAllByText('La Línea → San Roque').length).toBeGreaterThan(0)
  refused.unmount()
  render(<App />)
  await wait(100)
  expect(offer()).toBeNull()
})

test('recuerda la copia de seguridad al mes de tener datos sin guardar, y se calla al hacerla', async () => {
  const files = captureDownloads()
  const old = Date.now() - 34 * 24 * 3_600_000
  localStorage.setItem('cockpit_refuels', JSON.stringify([{ id: 'a', date: old, liters: 30, totalPrice: 45, pricePerLiter: 1.5, odometerKm: 45_000, fullTank: true }]))
  const first = render(<App />)
  await wait(100)
  const reminder = () => screen.queryByRole('button', { name: /Copia de seguridad.*días de datos sin guardar/ })
  expect(reminder()!.textContent).toMatch(/3[34] días/)
  // No es un problema del coche.
  expect(screen.getByText('Todo correcto')).toBeTruthy()
  fireEvent.click(reminder()!)
  expect(dialogText()).toContain('No consta ninguna copia')
  press('Guardar una copia')
  expect(files).toHaveLength(1)
  expect(screen.getByRole('status').textContent).toContain('Copia enviada a las descargas')
  press('Cerrar')
  expect(reminder()).toBeNull()
  first.unmount()

  render(<App />)
  await wait(100)
  expect(reminder()).toBeNull()
  openMenuItem(/Copia de seguridad/)
  expect(dialogText()).toContain('Última copia: ')
})
