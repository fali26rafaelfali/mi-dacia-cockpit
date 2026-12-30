import { coarse, weatherOf, type MapWeather } from './MapEnvironment'
import { getRemainingSeconds } from './navigation'
import { distanceBetween } from './route'
import type { Coordinate, DriveRoute } from './types'
import { pointAtDistance } from './useDemoDrive'
import { projectOnRoute } from './vehicleMotion'

/**
 * El tiempo a lo largo de la ruta, a la hora en que se va a pasar por cada sitio. Es la previsión horaria de
 * Open-Meteo, no un radar: acierta la zona y la hora por encima, no la calle ni el minuto.
 */

/** El modelo tiene casillas de unos 7 km: preguntar cada menos no diría nada nuevo. */
const STEP_M = 4_500
const MOST_POINTS = 20
/** Lo que alcanza cada punto, en partes de lo que separa a uno del siguiente. Junto a uno manda solo el suyo. */
const REACH = .3
const SHORTEST_M = 1_500
const HOUR_S = 3_600
/** Horas de más, por si se tarda o se para a comer. */
const SPARE_HOURS = 3
const MOST_HOURS = 24
/** Si el servicio de rutas no ha dado tiempos. */
const USUAL_MPS = 60 / 3.6
/** Por debajo es humedad del modelo: no moja ni se ve. */
const DAMP_MM = .05
/** Desde aquí se avisa de que llueve más adelante. */
export const RAIN_MM = .15
/** Milímetros por hora que separan la llovizna de la lluvia y esta de la fuerte: los mismos cortes que usa Open-Meteo. */
const SHOWER_MM = 1.3
const HEAVY_MM = 7.6

/** Lo que dice el servicio de un punto. Las horas, en segundos; el agua, la caída en la hora que acaba en cada una. */
export interface PointForecast {
  coordinate: Coordinate
  hours: number[]
  temperatureC: number[]
  rainMm: number[]
  codes: number[]
  /** De 0 a 1. */
  clouds: number[]
  windKph: number[]
  /** De dónde viene, en grados desde el norte. */
  windFromDeg: number[]
  sunrises: number[]
  sunsets: number[]
}

export interface RouteForecast {
  points: PointForecast[]
  reachM: number
  askedAtS: number
}

export interface LocalWeather extends MapWeather {
  /** Milímetros por hora. */
  rainMm: number
  /** Lo caído en la hora de antes: el suelo sigue mojado. */
  beforeMm: number
  snow: boolean
  /** Hacia dónde sopla, en metros por segundo hacia el este y hacia el norte. */
  wind: readonly [east: number, north: number]
}

/** Metros de la ruta en los que se pregunta, desde donde va el coche hasta el final. */
export function forecastStops(distanceM: number, fromM = 0): number[] {
  const left = Math.max(0, distanceM - fromM)
  const steps = Math.max(1, Math.min(MOST_POINTS - 1, Math.round(left / STEP_M)))
  return Array.from({ length: steps + 1 }, (_, index) => fromM + left * index / steps)
}

/** Segundos que faltan para pasar por un punto de la ruta. Lo que ya ha quedado atrás, ahora. */
export function secondsUntil(route: DriveRoute, carM: number, distanceM: number): number {
  const [here, there] = [getRemainingSeconds(route, carM), getRemainingSeconds(route, distanceM)]
  return Math.max(0, here === null || there === null ? (distanceM - carM) / USUAL_MPS : here - there)
}

interface Payload {
  hourly?: Partial<Record<'time' | 'temperature_2m' | 'precipitation' | 'weather_code' | 'cloud_cover' | 'wind_speed_10m' | 'wind_direction_10m', (number | null)[]>>
  daily?: { sunrise?: number[]; sunset?: number[] }
}

function readPoint(coordinate: Coordinate, { hourly, daily }: Payload): PointForecast {
  const hours = hourly?.time
  if (!hours?.length || !hourly?.precipitation || !hourly.weather_code || !hourly.temperature_2m) throw new Error('Open-Meteo no devolvió la previsión por horas')
  const column = (values: (number | null)[] | undefined, usual: number, scale = 1) => hours.map((_, index) => (values?.[index] ?? usual / scale) * scale)
  return {
    coordinate, hours: hours as number[],
    temperatureC: column(hourly.temperature_2m, 15), rainMm: column(hourly.precipitation, 0), codes: column(hourly.weather_code, 0),
    clouds: column(hourly.cloud_cover, .3, .01), windKph: column(hourly.wind_speed_10m, 0), windFromDeg: column(hourly.wind_direction_10m, 0),
    sunrises: daily?.sunrise ?? [], sunsets: daily?.sunset ?? [],
  }
}

/** Una sola petición para toda la ruta, sin nombres y con la posición redondeada. */
export async function loadRouteWeather(route: DriveRoute, carM: number, signal: AbortSignal, nowS = Date.now() / 1000): Promise<RouteForecast> {
  const stops = forecastStops(route.distanceM, carM).map((distanceM) => pointAtDistance(route.points, distanceM).coordinate)
  const places = [...new Set(stops.map((stop) => coarse(stop).join()))]
  const [longitudes, latitudes] = [0, 1].map((axis) => places.map((place) => place.split(',')[axis]).join())
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  const hours = Math.min(MOST_HOURS, Math.ceil(secondsUntil(route, carM, route.distanceM) / HOUR_S) + SPARE_HOURS)
  for (const [name, value] of Object.entries({
    latitude: latitudes, longitude: longitudes,
    hourly: 'temperature_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m',
    daily: 'sunrise,sunset', forecast_hours: String(hours), forecast_days: '2', timeformat: 'unixtime', timezone: 'auto',
  })) url.searchParams.set(name, value)
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Open-Meteo respondió ${response.status}`)
  const data = await response.json() as Payload | Payload[]
  // Con un solo sitio no viene en una lista.
  const list = Array.isArray(data) ? data : [data]
  if (list.length !== places.length) throw new Error('Open-Meteo no devolvió todos los puntos')
  // En línea recta: con curvas, dos puntos seguidos quedan más juntos de lo que se conduce entre ellos.
  const gapsM = stops.slice(1).map((stop, index) => distanceBetween(stops[index], stop))
  return {
    points: stops.map((stop) => readPoint(stop, list[places.indexOf(coarse(stop).join())])),
    reachM: Math.max(SHORTEST_M, gapsM.reduce((sum, gap) => sum + gap, 0) / gapsM.length) * REACH, askedAtS: nowS,
  }
}

/** La previsión que ya se tiene sirve también para esta ruta: pasa por los mismos sitios. */
export function covers({ points, reachM }: RouteForecast, route: DriveRoute, carM: number): boolean {
  return forecastStops(route.distanceM, carM).every((distanceM) => {
    const { coordinate } = pointAtDistance(route.points, distanceM)
    return points.some((point) => distanceBetween(point.coordinate, coordinate) < Math.max(STEP_M, reachM * 3))
  })
}

/** Dónde cae una hora entre las de la lista: entre cuáles y cuánto de la segunda. Fuera de ella, el extremo. */
function between(hours: readonly number[], timeS: number): [from: number, to: number, amount: number] {
  const last = hours.length - 1
  const at = Math.min(last, Math.max(0, (timeS - hours[0]) / HOUR_S))
  const from = Math.min(last, Math.floor(at))
  return [from, Math.min(last, from + 1), at - from]
}

const at = (values: readonly number[], [from, to, amount]: readonly [number, number, number]) => values[from] + (values[to] - values[from]) * amount

/** El agua se da por horas enteras: lo que marca una hora cayó, de media, media hora antes. */
const rainAt = (point: PointForecast, timeS: number) => Math.max(0, at(point.rainMm, between(point.hours, timeS + HOUR_S / 2)) - DAMP_MM)

const cloudCode = (cloud: number) => cloud < .2 ? 0 : cloud < .5 ? 1 : cloud < .8 ? 2 : 3
const isSnow = (code: number) => (code >= 71 && code <= 77) || code === 85 || code === 86
const isStorm = (code: number) => code >= 95
const isShower = (code: number) => code >= 80 && code <= 82
const isFog = (code: number) => code === 45 || code === 48

/** De la noche al día, según la salida y la puesta de sol de ese sitio. */
function dayAt({ sunrises, sunsets }: PointForecast, timeS: number): boolean | null {
  if (!sunrises.length) return null
  return sunrises.some((sunrise, index) => timeS >= sunrise && timeS < (sunsets[index] ?? sunrise))
}

/** Lo que pesa cada punto de la previsión en un sitio, de 0 a 1 entre todos. */
function weights({ points, reachM }: RouteForecast, coordinate: Coordinate): number[] {
  const away = points.map((point) => (distanceBetween(point.coordinate, coordinate) / reachM) ** 2 / 2)
  const nearest = Math.min(...away)
  const raw = away.map((value) => Math.exp(nearest - value))
  const total = raw.reduce((sum, value) => sum + value, 0)
  return raw.map((value) => value / total)
}

/** El tiempo en un sitio a una hora, pasando poco a poco de un punto de la previsión al siguiente. */
export function weatherAt(forecast: RouteForecast, coordinate: Coordinate, timeS: number): LocalWeather {
  const { points } = forecast
  const shares = weights(forecast, coordinate)
  const blend = (value: (point: PointForecast) => number) => points.reduce((sum, point, index) => sum + (shares[index] > .001 ? value(point) * shares[index] : 0), 0) / shares.reduce((sum, share) => sum + (share > .001 ? share : 0), 0)
  const main = points[shares.indexOf(Math.max(...shares))]
  const rainMm = blend((point) => rainAt(point, timeS))
  const beforeMm = blend((point) => rainAt(point, timeS - HOUR_S))
  // El código cuenta, como el agua, lo que pasa en la hora que acaba.
  const given = main.codes[Math.min(main.hours.length - 1, Math.max(0, Math.ceil((timeS - main.hours[0]) / HOUR_S)))]
  const wind = [Math.sin, Math.cos].map((side) => blend((point) => {
    const when = between(point.hours, timeS)
    // Viene de ahí: sopla hacia el lado contrario.
    return -side(point.windFromDeg[when[2] < .5 ? when[0] : when[1]] * Math.PI / 180) * at(point.windKph, when) / 3.6
  })) as [number, number]
  const wet = rainMm >= RAIN_MM - DAMP_MM
  const code = !wet ? isFog(given) ? given : cloudCode(blend((point) => at(point.clouds, between(point.hours, timeS))))
    : isSnow(given) || isStorm(given) || isShower(given) ? given
    : rainMm < SHOWER_MM ? 53 : rainMm < HEAVY_MM ? 63 : 65
  const temperatureC = blend((point) => at(point.temperatureC, between(point.hours, timeS)))
  return { ...weatherOf(code, temperatureC, dayAt(main, timeS) ?? true), rainMm: wet ? rainMm : 0, beforeMm, snow: wet && isSnow(given), wind }
}

/** De 0 a 1, lo que llena la vista. La vista nota más el paso de nada a poco que el de mucho a muchísimo. */
export const rainStrength = (mm: number) => mm <= 0 ? 0 : Math.min(1, (mm / 10) ** .45)

/** Un sitio de la ruta y la fuerza con la que lloverá al pasar. */
export interface RainSpot { coordinate: Coordinate; strength: number }

/** A cuántos metros de la salida queda cada punto de la previsión en esta ruta. */
export const placesOnRoute = ({ points }: RouteForecast, route: DriveRoute, carM: number) => points.map(({ coordinate }) => projectOnRoute(route.points, coordinate, carM).distanceM)

/** Lo que se ve de lejos: cada punto de la previsión con lo que habrá allí cuando se llegue. */
export function rainSpots(forecast: RouteForecast, places: readonly number[], route: DriveRoute, carM: number, nowS: number): RainSpot[] {
  return forecast.points.map((point, index) => ({
    coordinate: point.coordinate, strength: rainStrength(rainAt(point, nowS + secondsUntil(route, carM, places[index]))),
  }))
}

export interface RainAhead { distanceM: number; snow: boolean }

const LOOK_STEP_M = 500
const LOOK_FINE_M = 20

/** El primer sitio por delante en el que lloverá al llegar, si ahora no llueve. */
export function rainAhead(forecast: RouteForecast, route: DriveRoute, carM: number, nowS: number): RainAhead | null {
  const look = (distanceM: number) => weatherAt(forecast, pointAtDistance(route.points, distanceM).coordinate, nowS + secondsUntil(route, carM, distanceM))
  const step = Math.max(LOOK_STEP_M, route.distanceM / 200)
  let dryM = carM
  if (look(carM).wet) return null
  while (dryM < route.distanceM) {
    let wetM = Math.min(route.distanceM, dryM + step)
    if (!look(wetM).wet) { dryM = wetM; continue }
    // Se afina dónde empieza: si no, el aviso iría y vendría entre dos cifras según avanza el coche.
    while (wetM - dryM > LOOK_FINE_M) {
      const middle = (dryM + wetM) / 2
      if (look(middle).wet) wetM = middle
      else dryM = middle
    }
    return { distanceM: wetM - carM, snow: look(wetM).snow }
  }
  return null
}

/** «Lluvia en unos 12 km». Con casillas de 7 km no hay más precisión que dar. */
export function rainNotice({ distanceM, snow }: RainAhead): string {
  const km = distanceM / 1000
  const what = snow ? 'Nieve' : 'Lluvia'
  return km < 1.5 ? `${what} cerca` : `${what} en unos ${km < 10 ? Math.round(km) : Math.round(km / 5) * 5} km`
}
