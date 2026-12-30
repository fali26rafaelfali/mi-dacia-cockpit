import type { Map as MapLibreMap } from 'maplibre-gl'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { setLandscapeWeather, setRain } from './landscape'
import type { Weather } from './rainLayer'
import type { Coordinate, DriveRoute, DriveTelemetry, RoutePoint } from './types'
import { followWeather, type ShownWeather } from './weatherDrive'

vi.mock('./landscape', () => ({ setLandscapeWeather: vi.fn(), setRain: vi.fn() }))

const HOUR = 3_600
const START = 1_000 * HOUR
const KM_DEG = 1 / 111.195
const placeAt = (km: number): Coordinate => [10.013, 50.013 + km * KM_DEG]

const road = (km: number, east = 0): DriveRoute => ({
  points: Array.from({ length: km * 2 + 1 }, (_, index) => ({ coordinate: [10.013 + east, 50.013 + index * .5 * KM_DEG], distanceM: index * 500, bearingDeg: 0, curvature: 0, roadClass: 'road', speedLimitKph: 90, targetSpeedKph: 90, roadName: '' } satisfies RoutePoint)),
  maneuvers: [], distanceM: km * 1_000, legTimes: [{ startM: 0, endM: km * 1_000, durationS: km * 60 }], source: 'osrm',
})

/** Seco al sur y lluvia fuerte al norte, a partir de unos 10 km. */
const service = vi.fn(async (input: URL | string) => {
  const url = new URL(String(input))
  const latitudes = url.searchParams.get('latitude')!.split(',').map(Number)
  if (url.searchParams.has('current')) return new Response(JSON.stringify({ current: { temperature_2m: 11, weather_code: 3, is_day: 1 } }))
  const start = Math.floor(Date.now() / 1000 / HOUR) * HOUR
  const hours = [0, 1, 2, 3, 4].map((hour) => start + hour * HOUR)
  const all = (value: number) => hours.map(() => value)
  const list = latitudes.map((latitude) => {
    const mm = latitude > 50.11 ? 9 : 0
    return { hourly: { time: hours, temperature_2m: all(15), precipitation: all(mm), weather_code: all(mm ? 65 : 1), cloud_cover: all(50), wind_speed_10m: all(10), wind_direction_10m: all(200) }, daily: { sunrise: [start - 6 * HOUR], sunset: [start + 9 * HOUR] } }
  })
  return new Response(JSON.stringify(list.length === 1 ? list[0] : list))
})
const offline = vi.fn(async () => { throw new TypeError('sin red') })

let away = false
let shown: ShownWeather[] = []
let live: { current: DriveTelemetry }
let following: ReturnType<typeof followWeather> | null = null

const drive = (km: number, isPlaying = true) => { live.current = { ...live.current, coordinate: placeAt(km), distanceM: km * 1_000, isPlaying } }
const follow = () => following = followWeather({ map: {} as MapLibreMap, live, isAway: () => away, onChange: (next) => shown.push(next) })
const rain = () => vi.mocked(setRain).mock.lastCall?.[1] as Weather

beforeEach(() => {
  vi.useFakeTimers({ now: START * 1_000 })
  vi.stubGlobal('fetch', service)
  vi.clearAllMocks()
  away = false
  shown = []
  live = { current: { coordinate: placeAt(0), distanceM: 0, isPlaying: false } as DriveTelemetry }
})
afterEach(() => { following?.stop(); following = null; vi.useRealTimers(); vi.unstubAllGlobals() })

test('sale en seco avisando de la lluvia, y al llegar llueve y el aviso se quita', async () => {
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  expect(shown.at(-1)).toMatchObject({ weather: { label: 'Nubes', wet: false }, failed: false })
  expect(shown.at(-1)!.notice).toMatch(/^Lluvia en unos \d+ km$/)
  expect(rain()).toMatchObject({ strength: 0, wetness: 0 })
  // Desde la salida ya se ve llover a lo lejos.
  expect(rain().spots.some(({ strength }) => strength > .5)).toBe(true)
  drive(19)
  await vi.advanceTimersByTimeAsync(600)
  expect(shown.at(-1)).toMatchObject({ weather: { label: 'Lluvia fuerte', wet: true }, notice: null })
  expect(rain().strength).toBeGreaterThan(.8)
  expect(rain().driving).toBe(true)
})

test('la primera luz se pone de una vez y las siguientes poco a poco', async () => {
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  drive(19)
  await vi.advanceTimersByTimeAsync(600)
  const calls = vi.mocked(setLandscapeWeather).mock.calls
  expect(calls[0][2]).toBe(false)
  expect(calls.at(-1)![2]).toBe(true)
  // Sin cambios no se vuelve a tocar la luz.
  const count = calls.length
  await vi.advanceTimersByTimeAsync(5_000)
  expect(calls).toHaveLength(count)
})

test('se refresca cada cuarto de hora, y solo conduciendo', async () => {
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(40 * 60_000)
  expect(service).toHaveBeenCalledTimes(1)
  drive(2)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(service).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(14 * 60_000)
  expect(service).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(90_000)
  expect(service).toHaveBeenCalledTimes(3)
})

test('al recalcular por el mismo camino no se vuelve a preguntar, y al cambiar de destino sí', async () => {
  const weather = follow()
  weather.setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  drive(3)
  weather.setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  expect(service).toHaveBeenCalledTimes(1)
  weather.setRoute(road(60, .5))
  await vi.advanceTimersByTimeAsync(600)
  expect(service).toHaveBeenCalledTimes(2)
})

test('si falla la previsión se queda el tiempo de la salida, como antes', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => url.searchParams.has('hourly') ? new Response('', { status: 500 }) : service(url)))
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  expect(shown.at(-1)).toMatchObject({ weather: { label: 'Nubes', temperatureC: 11 }, failed: false, notice: null })
  expect(rain().spots).toEqual([])
})

test('sin red lo dice, no inventa lluvia, y lo vuelve a intentar en marcha', async () => {
  vi.stubGlobal('fetch', offline)
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  expect(shown.at(-1)).toEqual({ weather: null, failed: true, notice: null })
  expect(setRain).not.toHaveBeenCalled()
  vi.stubGlobal('fetch', service)
  drive(1)
  await vi.advanceTimersByTimeAsync(125_000)
  expect(shown.at(-1)).toMatchObject({ weather: { label: 'Nubes' }, failed: false })
})

test('sin cobertura a mitad de viaje sigue con la previsión que tenía', async () => {
  follow().setRoute(road(20))
  await vi.advanceTimersByTimeAsync(600)
  vi.stubGlobal('fetch', offline)
  drive(19)
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  expect(offline).toHaveBeenCalled()
  expect(shown.at(-1)).toMatchObject({ weather: { label: 'Lluvia fuerte' }, failed: false })
})

test('mirando otra cosa no se toca el paisaje, y al parar no queda nada en marcha', async () => {
  away = true
  const weather = follow()
  weather.setRoute(road(20))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(setRain).not.toHaveBeenCalled()
  away = false
  await vi.advanceTimersByTimeAsync(600)
  expect(setRain).toHaveBeenCalled()
  weather.stop()
  vi.mocked(setRain).mockClear()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(setRain).not.toHaveBeenCalled()
})
