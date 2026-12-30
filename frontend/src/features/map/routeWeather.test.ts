import { afterEach, expect, test, vi } from 'vitest'
import { distanceBetween } from './route'
import { covers, forecastStops, loadRouteWeather, placesOnRoute, rainAhead, rainNotice, rainSpots, rainStrength, secondsUntil, weatherAt, type PointForecast, type RouteForecast } from './routeWeather'
import type { Coordinate, DriveRoute, RoutePoint } from './types'

const HOUR = 3_600
const NOW = 1_000 * HOUR
const KM_DEG = 1 / 111.195

/** Una carretera inventada, recta hacia el norte. */
function road(km: number, durationS?: number): DriveRoute {
  const points: RoutePoint[] = Array.from({ length: km * 2 + 1 }, (_, index) => ({
    coordinate: [10.013, 50.013 + index * .5 * KM_DEG], distanceM: index * 500, bearingDeg: 0, curvature: 0,
    roadClass: 'road', speedLimitKph: 90, targetSpeedKph: 90, roadName: '',
  } satisfies RoutePoint))
  return { points, maneuvers: [], distanceM: km * 1_000, legTimes: durationS ? [{ startM: 0, endM: km * 1_000, durationS }] : [], source: 'osrm' }
}

const placeAt = (km: number): Coordinate => [10.013, 50.013 + km * KM_DEG]

/** Previsión de un punto: lo que cae en cada hora desde la que ya va corriendo. */
const point = (km: number, rainMm: number[], more: Partial<PointForecast> = {}): PointForecast => {
  const all = (value: number) => rainMm.map(() => value)
  return {
    coordinate: placeAt(km), hours: rainMm.map((_, index) => NOW + index * HOUR), temperatureC: all(15), rainMm, codes: rainMm.map((mm) => mm > 0 ? 63 : 2),
    clouds: all(.5), windKph: all(36), windFromDeg: all(270), sunrises: [NOW - 5 * HOUR], sunsets: [NOW + 5 * HOUR], ...more,
  }
}

/** Seco en la salida, llovizna a mitad y lluvia fuerte al final. */
const mixed = (): RouteForecast => ({ points: [point(0, [0, 0, 0, 0]), point(5, [.85, .85, .85, .85]), point(10, [9, 9, 9, 9])], reachM: 1_500, askedAtS: NOW })

afterEach(() => vi.unstubAllGlobals())

test('se pregunta cada cuatro o cinco kilómetros, y en rutas largas más separado', () => {
  expect(forecastStops(18_000)).toEqual([0, 4_500, 9_000, 13_500, 18_000])
  expect(forecastStops(600)).toEqual([0, 600])
  const long = forecastStops(700_000, 100_000)
  expect(long).toHaveLength(20)
  expect([long[0], long.at(-1)]).toEqual([100_000, 700_000])
})

test('a cada sitio se llega a su hora, y lo que ya ha pasado es ahora', () => {
  const route = road(30, 1_800)
  expect(secondsUntil(route, 10_000, 20_000)).toBeCloseTo(600)
  expect(secondsUntil(route, 10_000, 5_000)).toBe(0)
  // Sin tiempos de la ruta, a una velocidad corriente.
  expect(secondsUntil(road(30), 0, 30_000)).toBeCloseTo(1_800)
})

test('una sola petición, con la posición redondeada, sin repetir sitios y sin nombres', async () => {
  const asked: URL[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
    asked.push(url)
    const count = url.searchParams.get('latitude')!.split(',').length
    const one = { hourly: { time: [NOW], temperature_2m: [14], precipitation: [2], weather_code: [61], cloud_cover: [null], wind_speed_10m: [10], wind_direction_10m: [90] }, daily: { sunrise: [NOW - HOUR], sunset: [NOW + HOUR] } }
    return new Response(JSON.stringify(count === 1 ? one : Array.from({ length: count }, () => one)))
  }))
  const forecast = await loadRouteWeather(road(20, 1_200), 0, new AbortController().signal, NOW)
  expect(asked).toHaveLength(1)
  const [latitudes, longitudes] = ['latitude', 'longitude'].map((name) => asked[0].searchParams.get(name)!.split(','))
  expect(latitudes).toHaveLength(longitudes.length)
  expect(new Set(latitudes.map((latitude, index) => `${latitude} ${longitudes[index]}`)).size).toBe(latitudes.length)
  for (const value of [...latitudes, ...longitudes]) expect(Math.abs(Number(value) * 20 - Math.round(Number(value) * 20))).toBeLessThan(1e-6)
  expect(asked[0].host).toBe('api.open-meteo.com')
  expect([...asked[0].searchParams.keys()].sort()).toEqual(['daily', 'forecast_days', 'forecast_hours', 'hourly', 'latitude', 'longitude', 'timeformat', 'timezone'])
  expect(forecast.points).toHaveLength(forecastStops(20_000).length)
  // En el mapa cada punto sigue en su sitio exacto de la ruta.
  expect(distanceBetween(forecast.points[0].coordinate, placeAt(0))).toBeLessThan(1)
  expect(forecast.points[0].clouds[0]).toBeCloseTo(.3)
})

test('si falta algún punto o el servicio falla, no se inventa nada', async () => {
  const ask = () => loadRouteWeather(road(20, 1_200), 0, new AbortController().signal, NOW)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')))
  await expect(ask()).rejects.toThrow()
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
  await expect(ask()).rejects.toThrow('503')
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => new Response(JSON.stringify(url.searchParams.get('latitude')!.split(',').map(() => ({ hourly: {} }))))))
  await expect(ask()).rejects.toThrow()
})

test('el tiempo es el de donde va el coche: seco, llovizna y lluvia fuerte, sin escalones', () => {
  const forecast = mixed()
  const at = (km: number) => weatherAt(forecast, placeAt(km), NOW)
  expect([at(0).label, at(5).label, at(10).label]).toEqual(['Nubes', 'Llovizna', 'Lluvia fuerte'])
  expect(at(0).rainMm).toBe(0)
  expect(at(5).rainMm).toBeCloseTo(.8, 1)
  expect(at(10).rainMm).toBeCloseTo(8.95, 1)
  let before = 0
  for (let km = 0; km <= 10; km += .05) {
    const strength = rainStrength(at(km).rainMm)
    expect(strength - before).toBeGreaterThan(-.001)
    // Lo que falta por suavizar aquí lo hace la capa, que tarda unos segundos.
    expect(strength - before).toBeLessThan(.17)
    before = strength
  }
})

test('la lluvia de una hora se reparte: no empieza de golpe al dar la hora', () => {
  const forecast: RouteForecast = { points: [point(0, [0, 0, 6, 6, 0])], reachM: 1_500, askedAtS: NOW }
  const mm = (hours: number) => weatherAt(forecast, placeAt(0), NOW + hours * HOUR).rainMm
  // Lo que marca la hora 2 ha caído entre la 1 y la 2.
  expect(mm(.4)).toBe(0)
  expect(mm(1)).toBeGreaterThan(1)
  expect(mm(1.5)).toBeCloseTo(5.95)
  expect(mm(3.6)).toBe(0)
  expect(weatherAt(forecast, placeAt(0), NOW + 3.6 * HOUR).beforeMm).toBeGreaterThan(3)
})

test('nieve, tormenta y niebla salen del código, y el viento sopla hacia el lado contrario del que viene', () => {
  const one = (codes: number, mm: number) => weatherAt({ points: [point(0, [mm, mm], { codes: [codes, codes] })], reachM: 1_500, askedAtS: NOW }, placeAt(0), NOW)
  expect(one(73, 1)).toMatchObject({ snow: true, label: 'Nieve' })
  expect(one(95, 5)).toMatchObject({ snow: false, label: 'Tormenta' })
  expect(one(45, 0)).toMatchObject({ fog: true, wet: false })
  // Dice lluvia, pero no cae nada que se note.
  expect(one(61, .05)).toMatchObject({ wet: false, rainMm: 0 })
  expect(one(2, 0).wind[0]).toBeCloseTo(10)
  expect(one(2, 0).wind[1]).toBeCloseTo(0)
})

test('se hace de noche al ponerse el sol en ese sitio', () => {
  const forecast: RouteForecast = { points: [point(0, [0, 0, 0, 0, 0, 0, 0, 0])], reachM: 1_500, askedAtS: NOW }
  expect(weatherAt(forecast, placeAt(0), NOW + 4.9 * HOUR).isDay).toBe(true)
  expect(weatherAt(forecast, placeAt(0), NOW + 5.1 * HOUR).isDay).toBe(false)
})

test('avisa de la lluvia que habrá al llegar, no de la que hay ahora', () => {
  const route = road(60, 7_200)
  const dry = [0, 0, 0, 0]
  // A mitad de camino llueve ahora, pero al pasar, dentro de una hora, ya no; al final será al revés.
  const forecast: RouteForecast = { points: [point(0, dry), point(20, dry), point(30, [5, 0, 0, 0]), point(40, dry), point(60, [0, 0, 5, 5])], reachM: 3_000, askedAtS: NOW }
  const ahead = rainAhead(forecast, route, 0, NOW)!
  expect(ahead.distanceM).toBeGreaterThan(48_000)
  expect(ahead.distanceM).toBeLessThan(60_000)
  const spots = rainSpots(forecast, placesOnRoute(forecast, route, 0), route, 0, NOW)
  expect(spots.map(({ strength }) => strength > 0)).toEqual([false, false, false, false, true])
  expect(rainAhead({ ...forecast, points: [point(0, dry), point(60, dry)] }, route, 0, NOW)).toBeNull()
})

test('al acercarse, los kilómetros que faltan solo bajan', () => {
  const [forecast, route] = [mixed(), road(10, 600)]
  const start = rainAhead(forecast, route, 0, NOW)!.distanceM
  for (let car = 37; car < start - 100; car += 37) expect(Math.abs(rainAhead(forecast, route, car, NOW)!.distanceM - (start - car))).toBeLessThan(45)
})

test('el aviso es corto y no promete más precisión de la que hay', () => {
  expect(rainNotice({ distanceM: 900, snow: false })).toBe('Lluvia cerca')
  expect(rainNotice({ distanceM: 6_300, snow: false })).toBe('Lluvia en unos 6 km')
  expect(rainNotice({ distanceM: 43_100, snow: true })).toBe('Nieve en unos 45 km')
})

test('la previsión sirve mientras se pase por los mismos sitios', () => {
  const route = road(20, 1_200)
  const forecast: RouteForecast = { points: forecastStops(20_000).map((metres) => point(metres / 1_000, [0, 0])), reachM: 1_350, askedAtS: NOW }
  expect(covers(forecast, route, 0)).toBe(true)
  expect(covers(forecast, route, 7_000)).toBe(true)
  expect(covers(forecast, road(60, 3_600), 0)).toBe(false)
})

test('más agua, más fuerza, y la llovizna ya se nota', () => {
  expect(rainStrength(0)).toBe(0)
  expect(rainStrength(.5)).toBeGreaterThan(.2)
  expect(rainStrength(4)).toBeGreaterThan(rainStrength(.8) + .25)
  expect(rainStrength(9)).toBeGreaterThan(rainStrength(4) + .25)
  expect(rainStrength(60)).toBe(1)
})
