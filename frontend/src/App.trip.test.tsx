import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './App'
import { FALLBACK_ROUTE } from './features/demo/constants'
import { distanceBetween } from './features/map/route'
import type { AlertData } from './features/alerts/data'
import { weatherOf } from './features/map/MapEnvironment'
import type { RainAhead } from './features/map/routeWeather'
import type { ShownWeather } from './features/map/weatherDrive'
import type { Coordinate } from './features/map/types'

/** El viaje en curso: paradas, peajes, seguir solo, aparcar solo y hablar con la app. */

let rainAhead: (rain: RainAhead | null) => void
let altitudeIs: (metres: number | null) => void
let weatherIs: (shown: ShownWeather) => void
vi.mock('./features/map/CockpitMap', () => ({ CockpitMap: ({ onRainAhead, onAltitude, onWeather }: { onRainAhead: typeof rainAhead; onAltitude: typeof altitudeIs; onWeather: typeof weatherIs }) => { rainAhead = onRainAhead; altitudeIs = onAltitude; weatherIs = onWeather; return null } }))

/** El navegador no deja sonar nada hasta que se toca la pantalla. */
let voiceBlocked = false
const isBlocked = () => voiceBlocked
vi.mock('./hooks/useSpeech', async (original) => {
  const { useSpeech, ...rest } = await original<typeof import('./hooks/useSpeech')>()
  return { ...rest, useSpeech: (...settings: Parameters<typeof useSpeech>) => ({ ...useSpeech(...settings), isBlocked }) }
})

/** Los radares y las zonas que hay en cada prueba. */
let roadData: AlertData
vi.mock('./features/alerts/data', async (original) => ({ ...await original<typeof import('./features/alerts/data')>(), loadAlertData: async () => roadData }))

const HERE: Coordinate = [-5.40, 36.23]
const TALLER = { label: 'Taller', address: 'Calle Inventada 5', coordinate: [-5.30, 36.23] as Coordinate }
const BAR = { label: 'Bar Inventado', coordinate: [-5.35, 36.23] as Coordinate }

let watchers: Map<number, PositionCallback>
let asking: PositionCallback[]
let spoken: string[]
/** Los sitios por los que se ha pedido pasar cada vez, y si era evitando peajes. */
let routes: { places: Coordinate[]; free: boolean }[]
/** Lo que contesta el servicio de peajes. */
let tolled: 'yes' | 'no' | 'down'
/** Lo que contesta TomTom, y cuántas veces se le ha preguntado. */
let trafficReply: () => Response
let trafficAsked: string[]

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const sendFix = ([longitude, latitude]: Coordinate, speed = 15) => act(async () => {
  const position = { coords: { longitude, latitude, accuracy: 8, speed, heading: null, altitude: 10 }, timestamp: Date.now() }
  watchers.forEach((watcher) => watcher(position as GeolocationPosition))
})
/** Por la recta que une dos sitios, un segundo por paso. */
const drive = async (from: Coordinate, to: Coordinate, steps: number, speed = 15) => {
  for (let step = 1; step <= steps; step += 1) {
    await sendFix([from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps], speed)
    await wait(1_000)
  }
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const dialogText = () => screen.getByRole('dialog').textContent
const notice = () => document.querySelector('.cockpit-notice')?.textContent ?? null
const saved = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')
const isReal = () => screen.getByRole('button', { name: 'REAL GPS' }).getAttribute('aria-pressed') === 'true'
const eta = () => document.querySelector<HTMLButtonElement>('.cockpit-eta')!
const leaveHalfway = (minutesAgo: number, stops: object[] = []) => localStorage.setItem('cockpit_active_destination', JSON.stringify({ ...TALLER, stops, at: Date.now() - minutesAgo * 60_000 }))
/** Conduciendo hacia el taller, con la ruta puesta. */
const goToTaller = async (home: object | null = null) => {
  localStorage.setItem('cockpit_places', JSON.stringify({ home, work: null, recent: [{ ...TALLER, at: 2 }, { ...BAR, at: 1 }] }))
  render(<App />)
  await wait(100)
  press('Ruta')
  press(/^Taller/)
  await act(async () => { asking.at(-1)!({ coords: { longitude: HERE[0], latitude: HERE[1], accuracy: 8 }, timestamp: Date.now() } as GeolocationPosition) })
  await wait(100)
  await sendFix(HERE)
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  // Estas pruebas tocan la pantalla con el coche andando: el bloqueo en marcha tiene las suyas.
  localStorage.setItem('cockpit_settings', JSON.stringify({ lockWhileMoving: false }))
  voiceBlocked = false
  watchers = new Map()
  roadData = { cameras: [], zones: [] }
  asking = []
  spoken = []
  routes = []
  tolled = 'no'
  trafficAsked = []
  trafficReply = () => Response.json({ incidents: [] })
  let nextId = 0
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator, { onLine: { value: true } }), {
    geolocation: {
      watchPosition: (success: PositionCallback) => { nextId += 1; watchers.set(nextId, success); return nextId },
      clearWatch: (id: number) => { watchers.delete(id) },
      getCurrentPosition: (ok: PositionCallback) => { asking.push(ok) },
    },
  }))
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  vi.stubGlobal('speechSynthesis', { speak: ({ text }: { text: string }) => { spoken.push(text) }, cancel: () => undefined, getVoices: () => [] })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input)
    if (url.includes('trace_attributes')) {
      if (tolled === 'down') return new Response('', { status: 503 })
      return Response.json({ edges: [{ length: 1 }, { length: 6, toll: tolled === 'yes', names: ['AP-7'] }, { length: 1 }] })
    }
    if (url.startsWith('https://api.tomtom.com/')) { trafficAsked.push(url); return trafficReply() }
    const free = url.includes('/route?json=')
    if (!free && !url.includes('router.project-osrm.org')) throw new TypeError('sin red')
    const places: Coordinate[] = free
      ? JSON.parse(new URL(url).searchParams.get('json')!).locations.map(({ lon, lat }: { lon: number; lat: number }) => [lon, lat])
      : url.split('/driving/')[1].split('?')[0].split(';').map((pair) => pair.split(',').map(Number))
    routes.push({ places, free: free && url.includes('use_tolls') })
    return Response.json({ code: 'Ok', routes: [{ geometry: { coordinates: places }, legs: places.slice(1).map((end, index) => ({ steps: [
      { distance: distanceBetween(places[index], end), duration: 600, name: 'Calle Real', maneuver: { type: 'depart', location: places[index] } },
      { distance: 0, duration: 0, name: '', maneuver: { type: 'arrive', location: end } },
    ] })) }] })
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('una parada se añade sin perder el destino, y al pasar por ella se quita sola', async () => {
  await goToTaller()
  expect(routes.at(-1)!.places).toEqual([HERE, TALLER.coordinate])
  fireEvent.click(eta())
  press('Añadir parada')
  fireEvent.change(screen.getByLabelText('Buscar dónde parar'), { target: { value: 'Bar' } })
  press(/^Bar Inventado/)
  await wait(100)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(routes.at(-1)!.places).toEqual([HERE, BAR.coordinate, TALLER.coordinate])
  expect(eta().textContent).toContain('Destino · 1 paradaTaller')
  expect(notice()).toContain('Parada añadida: Bar InventadoPasas por ahí antes de llegar a Taller')
  expect(saved('cockpit_active_destination')).toMatchObject({ label: 'Taller', stops: [BAR] })
  // Ir a una parada no es elegir otro destino.
  expect(saved('cockpit_places').recent.map(({ label }: { label: string }) => label)).toEqual(['Taller', 'Bar Inventado'])

  fireEvent.click(eta())
  expect(dialogText()).toContain('Bar InventadoParada en 4,5 km')
  expect(dialogText()).toContain('TallerFaltan 9,0 km')
  press('Cerrar')

  // A mitad de camino todavía falta; pasada la parada, ya no. No se vuelve a pedir la ruta.
  const asked = routes.length
  await drive(HERE, [-5.36, 36.23], 10)
  expect(eta().textContent).toContain('1 parada')
  await drive([-5.36, 36.23], [-5.34, 36.23], 10)
  expect(eta().textContent).not.toContain('parada')
  expect(saved('cockpit_active_destination').stops).toEqual([])
  expect(routes).toHaveLength(asked)
})

test('en el móvil, al navegar queda solo el mapa, con la velocidad y la pausa, y al parar vuelve todo', async () => {
  localStorage.setItem('cockpit_settings', JSON.stringify({ lockWhileMoving: true }))
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener: () => undefined, removeEventListener: () => undefined }))
  const mapOnly = () => document.querySelector('main')!.classList.contains('cockpit-shell--map-only')
  const onMap = () => [...document.querySelectorAll('.cockpit-phone-actions button')].map((button) => button.getAttribute('aria-label'))
  render(<App />)
  await wait(100)
  expect(mapOnly()).toBe(false)
  press('Probar demo')
  expect(mapOnly()).toBe(true)
  expect(onMap()).toEqual(['Pausar'])
  press('Pausar')
  expect(mapOnly()).toBe(false)

  // Con el GPS y sin destino hace falta el botón de elegirlo: se queda todo hasta arrancar.
  press('REAL GPS')
  await sendFix(HERE, 0)
  expect(mapOnly()).toBe(false)
  await drive(HERE, [-5.39, 36.23], 4)
  expect(mapOnly()).toBe(true)
  expect(onMap()).toEqual(['SOS', 'Decir destino', 'Pausar'])
  expect(document.querySelector('.cockpit-phone-speed')!.textContent).toBe('54km/h')
  // En un semáforo la pantalla no cambia.
  for (let second = 0; second < 20; second += 1) { await sendFix([-5.39, 36.23], 0); await wait(1_000) }
  expect(onMap()).toEqual(['Pausar'])
  expect(mapOnly()).toBe(true)
  press('Pausar')
  expect(mapOnly()).toBe(false)
})

test('en el móvil, si no se da permiso de ubicación el aviso se ve y los botones siguen ahí', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener: () => undefined, removeEventListener: () => undefined }))
  let refuse: PositionErrorCallback = () => undefined
  const { geolocation } = navigator
  Object.assign(geolocation, { watchPosition: (_: PositionCallback, fail: PositionErrorCallback) => { refuse = fail; return 1 } })
  leaveHalfway(1)
  render(<App />)
  await wait(100)
  act(() => refuse({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' }))
  expect(document.querySelector('main')!.classList.contains('cockpit-shell--map-only')).toBe(false)
  expect(screen.getByText(/Permiso de ubicación denegado/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Ruta' })).toBeTruthy()
})

test('una parada puesta antes que el destino se queda a la vista y entra en la ruta que se elija', async () => {
  localStorage.setItem('cockpit_places', JSON.stringify({ home: null, work: null, recent: [{ ...TALLER, at: 2 }, { ...BAR, at: 1 }] }))
  render(<App />)
  await wait(100)
  const asked = routes.length
  press('Ruta')
  press('Añadir parada')
  fireEvent.change(screen.getByLabelText('Buscar dónde parar'), { target: { value: 'Bar' } })
  press(/^Bar Inventado/)
  await wait(100)
  expect(screen.getByRole('status').textContent).toBe('Parada añadida: Bar Inventado. Ahora elige el destino.')
  // La ruta de prueba no pasa por ahí: ni se recalcula ni se dice que la lleva.
  expect(routes).toHaveLength(asked)
  expect(eta().textContent).not.toContain('parada')

  // Cerrar la ventana no la borra.
  press('Cerrar')
  press('Ruta')
  expect(screen.getByRole('button', { name: 'Quitar la parada Bar Inventado' })).toBeTruthy()
  press(/^Taller/)
  await act(async () => { asking.at(-1)!({ coords: { longitude: HERE[0], latitude: HERE[1], accuracy: 8 }, timestamp: Date.now() } as GeolocationPosition) })
  await wait(100)
  await sendFix(HERE)
  expect(routes.at(-1)!.places).toEqual([HERE, BAR.coordinate, TALLER.coordinate])
  expect(eta().textContent).toContain('Destino · 1 paradaTaller')
  // Lo dice la barra: no hace falta además una tarjeta.
  expect(notice()).toBeNull()
  fireEvent.click(eta())
  expect(dialogText()).toContain('Bar InventadoParada en 4,5 km')
  press('Cerrar')

  // La ventana enseña el viaje puesto, y desde ella también se quita.
  press('Ruta')
  expect(screen.getByRole('button', { name: 'Vas a Taller' })).toBeTruthy()
  press('Quitar la parada Bar Inventado')
  await wait(100)
  expect(routes.at(-1)!.places).toEqual([HERE, TALLER.coordinate])
  expect(screen.queryByRole('button', { name: 'Quitar la parada Bar Inventado' })).toBeNull()
  expect(saved('cockpit_active_destination').stops).toEqual([])
})

test('si se quita una parada, o ya es el destino, se dice y se recalcula', async () => {
  await goToTaller()
  fireEvent.click(eta())
  press('Añadir parada')
  const search = (value: string) => fireEvent.change(screen.getByLabelText('Buscar dónde parar'), { target: { value } })
  search('Taller')
  press(/^Taller/)
  await wait(100)
  expect(screen.getByRole('alert').textContent).toContain('ya es tu destino')
  search('')
  press('Tarifa')
  await wait(100)
  expect(eta().textContent).toContain('1 parada')
  fireEvent.click(eta())
  press('Quitar la parada Tarifa')
  await wait(100)
  expect(dialogText()).not.toContain('Tarifa')
  expect(routes.at(-1)!.places).toEqual([HERE, TALLER.coordinate])
})

test('si la app se cerró hace un momento sigue sola, con sus paradas', async () => {
  leaveHalfway(3, [BAR])
  render(<App />)
  await wait(100)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(isReal()).toBe(true)
  expect(notice()).toContain('Seguimos hacia Taller')
  // La de la demo no hace falta para nada.
  expect(routes).toEqual([])
  await sendFix(HERE)
  await wait(1_500)
  expect(routes).toEqual([{ places: [HERE, BAR.coordinate, TALLER.coordinate], free: false }])
  expect(eta().textContent).toContain('Destino · 1 paradaTaller')
  // El aviso se va solo.
  await wait(20_000)
  expect(notice()).toBeNull()
})

test('conduciendo no sale ninguna tarjeta: queda en la barra, y al parar en un semáforo no aparecen de golpe', async () => {
  localStorage.removeItem('cockpit_settings')
  localStorage.setItem('cockpit_trip_history', JSON.stringify([{ startedAt: Date.now() - 41 * 86_400_000, endedAt: Date.now() - 40 * 86_400_000, tripM: 9_000, elapsedS: 600, maxSpeedKph: 80, track: [[36_230_000, -5_400_000, 0, 100, 100, 1]] }]))
  tolled = 'yes'
  roadData = { cameras: [], zones: [ZONE] }
  leaveHalfway(3, [BAR])
  render(<App />)
  await wait(100)
  const reminder = () => screen.queryByRole('button', { name: /días de datos sin guardar/ })
  expect(notice()).toContain('Seguimos hacia Taller')
  expect(reminder()).toBeTruthy()
  await sendFix(HERE)
  await wait(1_500)
  const seen: (string | null)[] = []
  for (let step = 1; step <= 20; step += 1) {
    await sendFix([HERE[0] + step * .00016, HERE[1]])
    await wait(1_000)
    seen.push(notice())
  }
  expect(seen.filter(Boolean)).toEqual([])
  expect(reminder()).toBeNull()
  expect(eta().textContent).toContain('Destino · 1 parada · peaje · bajas emisionesTaller')
  // La voz sí lo dice.
  expect(spoken).toContain('Esta ruta tiene peajes')
  await sendFix([HERE[0] + 20 * .00016, HERE[1]], 0)
  await wait(5_000)
  expect(screen.getByRole('button', { name: 'Combustible' })).toBeTruthy()
  expect(notice()).toBeNull()
  expect(reminder()).toBeTruthy()
})

test('si la voz no puede sonar es lo único que se dice en marcha, sin pedir que se toque conduciendo', async () => {
  localStorage.removeItem('cockpit_settings')
  voiceBlocked = true
  leaveHalfway(3)
  render(<App />)
  await wait(100)
  await sendFix(HERE)
  await wait(1_500)
  await sendFix([-5.3998, 36.23])
  expect(notice()).toContain('La voz no suenaCuando pares, toca la pantalla una vez')
  voiceBlocked = false
  await sendFix([-5.3996, 36.23])
  expect(notice()).toBeNull()
})

test('dejar el viaje retomado vuelve a la demo y lo olvida', async () => {
  leaveHalfway(3)
  render(<App />)
  await wait(100)
  await sendFix(HERE)
  await wait(1_500)
  press('Dejar el viaje')
  await wait(100)
  expect(isReal()).toBe(false)
  expect(saved('cockpit_active_destination')).toBeNull()
  expect(screen.getAllByText('La Línea → San Roque').length).toBeGreaterThan(0)
  expect(routes.at(-1)!.places[0][0]).toBeCloseTo(FALLBACK_ROUTE[0][0], 1)
})

test('avisa de los peajes una vez, y al evitarlos pide otra ruta y lo recuerda', async () => {
  tolled = 'yes'
  await goToTaller()
  await wait(3_000)
  await sendFix([-5.399, 36.23])
  await wait(1_000)
  expect(notice()).toContain('Esta ruta tiene peaje')
  expect(notice()).toMatch(/\d km de peaje \(AP-7\)/)
  // Se dice cuando hace un rato que no se ha dicho ningún giro, y solo una vez.
  await drive([-5.399, 36.23], [-5.395, 36.23], 20)
  expect(spoken.filter((text) => text === 'Esta ruta tiene peajes')).toHaveLength(1)
  tolled = 'no'
  press('Evitar peajes')
  await wait(100)
  await wait(3_000)
  expect(routes.at(-1)).toMatchObject({ free: true, places: [expect.anything(), TALLER.coordinate] })
  expect(notice()).toBeNull()
  expect(saved('cockpit_settings').avoidTolls).toBe(true)
  fireEvent.click(eta())
  expect(dialogText()).toContain('Lo que queda de ruta no tiene peajes')
  // Al quitarlo vuelve al servicio de siempre.
  fireEvent.click(screen.getByRole('switch', { name: /Evitar peajes/ }))
  await wait(100)
  expect(routes.at(-1)!.free).toBe(false)
})

test('si no se puede saber si hay peajes lo dice, y no que no los haya', async () => {
  tolled = 'down'
  await goToTaller()
  await wait(3_000)
  expect(notice()).toBeNull()
  fireEvent.click(eta())
  expect(dialogText()).toContain('No se ha podido comprobar si esta ruta tiene peajes')
})

test('al llegar y parar se guarda solo dónde queda el coche', async () => {
  await goToTaller()
  await drive(HERE, [-5.3004, 36.23], 20)
  expect(saved('cockpit_parking')).toBeNull()
  // El coche se para y el GPS deja de dar datos.
  await sendFix([-5.3003, 36.23], 0)
  await wait(30_000)
  expect(notice()).toContain('Aparcamiento guardado')
  expect(saved('cockpit_parking')).toMatchObject({ automatic: true, location: { longitude: -5.3003, latitude: 36.23 } })
  press('Aparcar')
  expect(dialogText()).toContain('Guardado solo al llegar')
})

test('con el ajuste quitado no se guarda el aparcamiento', async () => {
  localStorage.setItem('cockpit_settings', JSON.stringify({ autoParking: false, lockWhileMoving: false }))
  await goToTaller()
  await drive(HERE, [-5.3004, 36.23], 20)
  await sendFix([-5.3003, 36.23], 0)
  await wait(60_000)
  expect(saved('cockpit_parking')).toBeNull()
})

test('la hora de llegada se manda por WhatsApp solo con lo que se sabe', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(eta())
  expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull()
  cleanup()
  await goToTaller()
  await wait(100)
  fireEvent.click(eta())
  const link = screen.getByRole('link', { name: 'Mandar por WhatsApp' }) as HTMLAnchorElement
  const text = new URL(link.href).searchParams.get('text')!
  expect(link.href).toMatch(/^https:\/\/wa\.me\/\?text=/)
  expect(text).toMatch(/Taller/)
  expect(text).toMatch(/\d\d:\d\d/)
  expect(dialogText()).toContain(text)
  // Ni la dirección ni dónde está ahora.
  expect(text).not.toMatch(/Inventada|36[.,]2|5[.,]4/)
})

test('dice dónde va a llover una vez, no cada vez que cambia', async () => {
  await goToTaller()
  await wait(13_000)
  const rains = () => spoken.filter((text) => text.startsWith('Puede llover'))
  act(() => rainAhead({ distanceM: 40_000, snow: false }))
  expect(rains()).toEqual([])
  act(() => rainAhead({ distanceM: 5_200, snow: false }))
  expect(rains()).toEqual(['Puede llover en unos 5 kilómetros'])
  act(() => rainAhead({ distanceM: 3_000, snow: false }))
  expect(rains()).toHaveLength(1)
})

test('el tiempo de por donde va el coche sale junto a la hora, en la demo y con el GPS', async () => {
  render(<App />)
  await wait(100)
  const shown = () => screen.queryByLabelText('Tiempo por donde va el coche')
  // Lo que no se sabe no se enseña.
  expect(shown()).toBeNull()
  act(() => weatherIs({ weather: weatherOf(0, 12.4, true), failed: false, notice: null, ahead: null }))
  expect(shown()!.textContent).toBe('12 °CDespejado')
  expect(shown()!.nextElementSibling!.tagName).toBe('TIME')
  act(() => weatherIs({ weather: weatherOf(3, 11, true), failed: false, notice: 'Lluvia en unos 5 km', ahead: { distanceM: 5_000, snow: false } }))
  expect(shown()!.textContent).toBe('11 °CLluvia en unos 5 km')
  act(() => weatherIs({ weather: weatherOf(61, 10, true), failed: false, notice: null, ahead: null }))
  expect(shown()!.textContent).toBe('10 °CLluvia')
  cleanup()
  await goToTaller()
  expect(isReal()).toBe(true)
  act(() => weatherIs({ weather: weatherOf(71, -1.6, true), failed: false, notice: null, ahead: null }))
  expect(shown()!.textContent).toBe('-2 °CNieve')
  // Al retomar un viaje el mapa aún es el de la demo: ese tiempo no es el de aquí.
  cleanup()
  leaveHalfway(3)
  render(<App />)
  await wait(100)
  act(() => weatherIs({ weather: weatherOf(0, 20, true), failed: false, notice: null, ahead: null }))
  expect(shown()).toBeNull()
  await sendFix(HERE)
  await wait(1_500)
  expect(shown()!.textContent).toBe('20 °CDespejado')
})

test('el destino se dice de viva voz', async () => {
  let microphone: { onresult: (event: object) => void; onend: () => void }
  vi.stubGlobal('SpeechRecognition', class { onresult = () => undefined; onend = () => undefined; start() { microphone = this }; stop() { /* nada */ }; abort() { /* nada */ } })
  const say = async (transcript: string) => {
    press('Decirlo de viva voz')
    expect(dialogText()).toContain('Escuchando')
    act(() => microphone.onresult({ results: [Object.assign([{ transcript }], { isFinal: true })] }))
    await act(async () => { microphone.onend() })
  }
  localStorage.setItem('cockpit_places', JSON.stringify({ home: { label: 'Calle Inventada 7', coordinate: [-5.30, 36.30], at: 1 }, work: null, recent: [] }))
  render(<App />)
  await wait(100)
  press('Ruta')
  expect(dialogText()).toContain('suele mandar la voz a Google')
  await say('llévame al trabajo')
  expect(screen.getByRole('alert').textContent).toContain('no has puesto la dirección de Trabajo')
  await say('llévame a casa')
  await act(async () => { asking.at(-1)!({ coords: { longitude: HERE[0], latitude: HERE[1], accuracy: 8 }, timestamp: Date.now() } as GeolocationPosition) })
  await wait(100)
  expect(routes.at(-1)!.places).toEqual([HERE, [-5.30, 36.30]])
  expect(isReal()).toBe(true)
})

test('sin OBD la pantalla enseña lo que sí se sabe', async () => {
  await goToTaller()
  await drive(HERE, [-5.39, 36.23], 60)
  expect(screen.getByLabelText(/^Para llegar: \d+ min$/)).toBeTruthy()
  expect(screen.queryByLabelText(/^Motor/)).toBeNull()
  const tile = (label: string) => screen.getByText(label, { selector: '.cockpit-status-grid span' }).nextElementSibling!.textContent
  // La del GPS se mide desde otro sitio: vale la del terreno, y si no se sabe no se inventa.
  expect(tile('Altitud')).toContain('–')
  act(() => altitudeIs(23))
  expect(tile('Altitud')).toBe('23 m')
  expect(tile('Duración')).toMatch(/^\d+ min$/)
  expect(tile('Media')).toMatch(/^\d+ km\/h$/)
  expect(screen.getByRole('progressbar', { name: 'Recorrido hecho' }).getAttribute('aria-valuenow')).toBe('10')
  expect(screen.queryByText('Autonomía')).toBeNull()
})

test('el historial empieza por el resumen del mes', async () => {
  vi.setSystemTime(new Date(2026, 11, 20, 12))
  const at = (day: number, month = 11) => new Date(2026, month, day, 10).getTime()
  const track = [[36_230_000, -5_400_000, 0, 100, 100, 1]]
  localStorage.setItem('cockpit_trip_history', JSON.stringify([
    { startedAt: at(5), endedAt: at(5) + 3_600_000, tripM: 100_000, elapsedS: 3_600, maxSpeedKph: 100, track },
    { startedAt: at(20, 10), endedAt: at(20, 10) + 3_600_000, tripM: 50_000, elapsedS: 1_800, maxSpeedKph: 100, track },
  ]))
  localStorage.setItem('cockpit_refuels', JSON.stringify([
    { id: 'a', date: at(1), liters: 30, totalPrice: 45, pricePerLiter: 1.5, odometerKm: 45_000, fullTank: true },
    { id: 'b', date: at(10), liters: 30, totalPrice: 45, pricePerLiter: 1.5, odometerKm: 45_500, fullTank: true },
  ]))
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  press(/Historial de viajes/)
  const month = () => screen.getByRole('region', { name: 'Resumen del mes' }).textContent
  expect(month()).toContain('Diciembre de 2026')
  expect(month()).toContain('100 km')
  expect(month()).toContain('90,00 €')
  // 30 litros en 500 km son 6 l/100 km: a 1,50 € el litro, 9 céntimos cada kilómetro.
  expect(month()).toContain('9,0 cts')
  press('Mes anterior')
  expect(month()).toContain('Noviembre de 2026')
  expect(month()).toContain('50')
})

const alertRow = () => document.querySelector('.cockpit-turn__alert')?.textContent ?? null
const alertsSaid = () => spoken.filter((text) => /radar|emisiones/i.test(text))
const camera = (longitude: number, patch = {}) => ({ at: [longitude, 36.23] as Coordinate, headingDeg: 90, dual: true, road: 'A-7', ...patch })
/** Entre medio kilómetro y dos de la salida. */
const ZONE = { name: 'Centro Inventado', banned: ['none' as const], rings: [[[-5.39, 36.22], [-5.375, 36.22], [-5.375, 36.24], [-5.39, 36.24], [-5.39, 36.22]] as Coordinate[]] }
/** Sin quitar el bloqueo, que es como viene la app. */
const lockAsUsual = () => localStorage.removeItem('cockpit_settings')

test('avisa una vez del radar que queda delante, y al pasarlo se quita', async () => {
  roadData = { cameras: [camera(-5.385), camera(-5.37, { headingDeg: 270, at: [-5.37, 36.2302] })], zones: [] }
  await goToTaller()
  expect(alertRow()).toBeNull()
  await drive(HERE, [-5.3914, 36.23], 26, 30)
  expect(alertRow()).toMatch(/^Radar fijo a \d+ mA-7$/)
  expect(alertsSaid()).toEqual(['Radar fijo a un kilómetro'])
  await drive([-5.3914, 36.23], [-5.3846, 36.23], 20, 30)
  expect(alertRow()).toBeNull()
  // El segundo mira a los que vienen de frente.
  await drive([-5.3846, 36.23], [-5.3744, 36.23], 30, 30)
  expect(alertRow()).toBeNull()
  expect(alertsSaid()).toHaveLength(1)
})

test('en un radar de tramo dice la media que se lleva y cuándo termina', async () => {
  roadData = { cameras: [camera(-5.395, { section: { end: [-5.385, 36.23] as Coordinate, lengthM: 900 } })], zones: [] }
  await goToTaller()
  await drive(HERE, [-5.3966, 36.23], 10, 30)
  expect(alertRow()).toContain('Radar de tramo a')
  await drive([-5.3966, 36.23], [-5.388, 36.23], 26, 30)
  expect(alertRow()).toMatch(/^Tu media: 1(0[5-9]|1[01]) km\/hRadar de tramo, quedan \d+ m$/)
  await drive([-5.388, 36.23], [-5.3829, 36.23], 15, 30)
  expect(alertRow()).toBeNull()
  expect(alertsSaid()).toEqual(['Radar de tramo a 500 metros', 'Empieza el radar de tramo', 'Fin del radar de tramo'])
})

test('sin ruta avisa de lo que hay delante, y dice que puede no ser de este sentido', async () => {
  roadData = { cameras: [camera(-5.35, { at: [-5.35, 36.30], headingDeg: null })], zones: [] }
  await goToTaller()
  // Por otra carretera, siete kilómetros al norte.
  await sendFix([-5.362, 36.30], 30)
  await wait(500)
  await drive([-5.3616, 36.30], [-5.3595, 36.30], 6, 30)
  expect(alertRow()).toMatch(/^Radar fijo a \d+ mPuede ser del otro sentido$/)
  expect(alertsSaid()).toEqual(['Radar fijo a un kilómetro'])
})

test('avisa de la zona de bajas emisiones según la etiqueta del coche', async () => {
  roadData = { cameras: [], zones: [ZONE] }
  await goToTaller()
  expect(notice()).toContain('Zona de bajas emisionesCentro Inventado. Mira si tu coche puede entrar: multa de 200 €')
  press('Etiqueta')
  fireEvent.change(screen.getByLabelText('Etiqueta ambiental del Dacia'), { target: { value: 'none' } })
  press('Cerrar')
  expect(saved('cockpit_settings').labels).toEqual({ dacia: 'none' })
  expect(notice()).toBeNull()
  await drive(HERE, [-5.3949, 36.23], 15, 30)
  expect(alertRow()).toMatch(/^Bajas emisiones a \d+ mCentro Inventado$/)
  expect(alertsSaid()).toEqual(['Vas a entrar en una zona de bajas emisiones. Este coche no tiene etiqueta'])
})

test('con etiqueta que puede entrar, o con los avisos quitados, no dice nada', async () => {
  roadData = { cameras: [camera(-5.395)], zones: [ZONE] }
  localStorage.setItem('cockpit_settings', JSON.stringify({ lockWhileMoving: false, labels: { dacia: 'C' } }))
  await goToTaller()
  expect(notice()).toBeNull()
  await drive(HERE, [-5.3983, 36.23], 5, 30)
  expect(alertRow()).toContain('Radar fijo')
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  press(/^Ajustes/)
  fireEvent.click(screen.getByRole('switch', { name: /^Radares y zonas/ }))
  press('Cerrar')
  expect(alertRow()).toBeNull()
})

test('en marcha no se abre nada: lo dice, y el pasajero puede quitarlo', async () => {
  lockAsUsual()
  await goToTaller()
  expect(notice()).toBeNull()
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  expect(screen.queryByRole('navigation', { name: /menú/i })).toBeNull()
  expect(notice()).toContain('En marcha no se toca')
  fireEvent.click(eta())
  press('DEMO')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(isReal()).toBe(true)
  expect(screen.queryByRole('button', { name: 'Combustible' })).toBeNull()
  press('Soy el pasajero')
  expect(notice()).toBeNull()
  fireEvent.click(eta())
  expect(screen.getByRole('dialog')).toBeTruthy()
})

test('el SOS y pausar el GPS funcionan siempre', async () => {
  lockAsUsual()
  await goToTaller()
  press('SOS')
  expect(dialogText()).toContain('112')
  press(/^Cerrar/)
  press('Pausar GPS')
  // Sin viaje en marcha ya no hay nada que bloquear.
  press('Combustible')
  expect(screen.getByRole('dialog')).toBeTruthy()
})

test('al arrancar se cierra lo que hubiera abierto, y al parar se puede volver a tocar', async () => {
  lockAsUsual()
  await goToTaller()
  await sendFix([-5.3998, 36.23], 0)
  await wait(3_500)
  fireEvent.click(eta())
  expect(screen.getByRole('dialog')).toBeTruthy()
  await sendFix([-5.3997, 36.23], 1)
  expect(screen.getByRole('dialog')).toBeTruthy()
  await sendFix([-5.3995, 36.23], 8)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(notice()).toContain('En marcha no se toca')
  // Un semáforo de un segundo no la desbloquea.
  await sendFix([-5.3994, 36.23], 0)
  await wait(1_000)
  expect(screen.queryByRole('button', { name: 'Combustible' })).toBeNull()
  await wait(2_500)
  expect(screen.getByRole('button', { name: 'Combustible' })).toBeTruthy()
})

test('en marcha se cambia de destino hablando', async () => {
  interface Listener { onresult?: (event: object) => void; onend?: () => void }
  let recognition: Listener = {}
  vi.stubGlobal('SpeechRecognition', class implements Listener {
    onresult?: Listener['onresult']
    onend?: Listener['onend']
    start() { recognition = this }
    stop() {}
    abort() {}
  })
  const hear = (text: string) => act(async () => { recognition.onresult?.({ results: [{ 0: { transcript: text }, isFinal: true }] }); recognition.onend?.() })
  const panel = () => document.querySelector('.cockpit-voice')?.textContent ?? null
  lockAsUsual()
  await goToTaller({ ...BAR, at: 3 })
  const asked = routes.length
  press('Decir destino')
  expect(panel()).toContain('Di el destino')
  await hear('llévame al trabajo')
  expect(panel()).toContain('Todavía no has puesto la dirección de Trabajo')
  press('Repetir')
  await hear('llévame a casa')
  expect(panel()).toContain('¿Vamos a Casa?Bar Inventado · a 4,5 km')
  expect(spoken.at(-1)).toBe('¿Vamos a Casa?')
  expect(routes).toHaveLength(asked)
  press('Vamos')
  await wait(100)
  expect(panel()).toBeNull()
  expect(routes.at(-1)!.places).toEqual([HERE, BAR.coordinate])
  expect(eta().textContent).toContain('Casa')
})

const trafficSaid = () => spoken.filter((text) => /atasco|accidente/i.test(text))
const withTraffic = (key = 'clave-inventada') => {
  localStorage.setItem('cockpit_settings', JSON.stringify({ lockWhileMoving: false, trafficEnabled: true }))
  if (key) localStorage.setItem('tomtom_key', key)
}
const jamAnswer = (iconCategory: number, fromLongitude: number, toLongitude: number, delay: number) =>
  ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[fromLongitude, 36.23], [toLongitude, 36.23]] }, properties: { iconCategory, magnitudeOfDelay: 3, delay, roadNumbers: ['A-7'] } })

test('avisa del accidente y del atasco de la ruta, y suma el retraso a la llegada', async () => {
  vi.setSystemTime(new Date(2027, 0, 1, 12, 0))
  withTraffic()
  trafficReply = () => Response.json({ incidents: [jamAnswer(6, -5.38, -5.36, 480), jamAnswer(1, -5.361, -5.36, 0), jamAnswer(6, -5.34, -5.35, 900)] })
  await goToTaller()
  const before = eta().textContent
  await wait(5_000)
  expect(trafficAsked).toHaveLength(1)
  // Diez minutos de ruta, y ocho más.
  expect(before).toContain('12:10')
  expect(eta().textContent).toContain('12:18')
  expect(eta().textContent).toContain('tráfico +8 min')
  expect(notice()).toBeNull()
  await drive(HERE, [-5.392, 36.23], 24, 30)
  expect(alertRow()).toMatch(/^Atasco a 1,1 kmA-7 · \+8 min$/)
  expect(trafficSaid()[0]).toBe('Atasco a dos kilómetros')
  // Ya dentro: cuánto queda, y luego el accidente.
  await drive([-5.392, 36.23], [-5.375, 36.23], 50, 30)
  expect(alertRow()).toMatch(/^Accidente a 1,3 kmA-7$/)
  await drive([-5.375, 36.23], [-5.358, 36.23], 50, 30)
  expect(alertRow()).toBeNull()
  expect(trafficSaid()).toHaveLength(2)
  expect(eta().textContent).not.toContain('tráfico')
  // Un viaje de dos minutos: una sola pregunta.
  expect(trafficAsked).toHaveLength(1)
  await wait(120_000)
  expect(trafficAsked).toHaveLength(2)
})

test('sin clave, sin conducir o en la demo no se pregunta nada', async () => {
  withTraffic('')
  await goToTaller()
  await wait(20_000)
  expect(trafficAsked).toEqual([])
  cleanup()
  withTraffic()
  localStorage.removeItem('cockpit_active_destination')
  render(<App />)
  await wait(100)
  press('Probar demo')
  await wait(20_000)
  expect(trafficAsked).toEqual([])
})

test('la clave se prueba antes de guardarla, y si es mala lo dice', async () => {
  render(<App />)
  await wait(100)
  fireEvent.click(screen.getByLabelText('Abrir menú'))
  press(/^Ajustes/)
  fireEvent.click(screen.getByRole('switch', { name: /^Tráfico y accidentes/ }))
  trafficReply = () => new Response('{}', { status: 403 })
  fireEvent.change(screen.getByLabelText('Clave de TomTom'), { target: { value: ' clave-mala ' } })
  press('Comprobar y guardar')
  await wait(100)
  expect(screen.getByRole('alert').textContent).toContain('TomTom no acepta la clave')
  expect(localStorage.getItem('tomtom_key')).toBeNull()
  trafficReply = () => Response.json({ incidents: [] })
  fireEvent.change(screen.getByLabelText('Clave de TomTom'), { target: { value: 'clave-inventada' } })
  press('Comprobar y guardar')
  await wait(100)
  expect(dialogText()).toContain('La clave funciona y está guardada')
  expect(dialogText()).not.toContain('clave-inventada')
  expect(localStorage.getItem('tomtom_key')).toBe('clave-inventada')
  expect(localStorage.getItem('cockpit_settings')).not.toContain('clave-inventada')
  press('Quitar la clave de TomTom')
  expect(localStorage.getItem('tomtom_key')).toBeNull()
})
