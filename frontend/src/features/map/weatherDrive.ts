import type { Map as MapLibreMap } from 'maplibre-gl'
import { setLandscapeWeather, setRain } from './landscape'
import { loadRealWeather, type MapWeather } from './MapEnvironment'
import { distanceBetween } from './route'
import { covers, loadRouteWeather, placesOnRoute, RAIN_MM, rainAhead, rainNotice, rainSpots, rainStrength, weatherAt, type LocalWeather, type RainSpot, type RouteForecast } from './routeWeather'
import type { Coordinate, DriveRoute, DriveTelemetry } from './types'

/** Lleva el tiempo de cada tramo al mapa según avanza el coche: la luz, la lluvia y la etiqueta. */

const TICK_MS = 500
const REFRESH_S = 15 * 60
/** Si no contesta se sigue con lo que se sabía y se prueba otra vez al rato. */
const RETRY_S = 2 * 60
/** Lo que se ve de lejos y el aviso no cambian de un segundo a otro. */
const LOOK_AHEAD_S = 5
/** El tiempo de la salida vale para los alrededores: no se vuelve a pedir por recalcular la ruta. */
const AREA_M = 15_000
/** Agua que corresponde a cada código cuando no se sabe cuánta cae. */
const USUAL_MM: readonly (readonly [code: number, mm: number])[] = [[51, .3], [53, .7], [55, 1.1], [57, .8], [61, 2], [63, 4.5], [65, 9], [67, 4], [71, 1], [73, 2.5], [77, 4], [80, 3], [81, 5.5], [82, 10], [86, 2.5], [99, 7]]

export interface ShownWeather {
  weather: MapWeather | null
  /** No se ha podido saber ni el de la salida; la luz se queda como estaba. */
  failed: boolean
  /** «Lluvia en unos 12 km». */
  notice: string | null
}

const guess = (weather: MapWeather): LocalWeather => {
  const rainMm = weather.wet ? USUAL_MM.find(([code]) => weather.code <= code)?.[1] ?? 0 : 0
  return { ...weather, rainMm, beforeMm: 0, snow: weather.label === 'Nieve', wind: [0, 0] }
}

/** Empieza a mojarse enseguida, y lo que cayó hace un rato aún se nota. */
const wetGround = ({ rainMm, beforeMm, snow }: LocalWeather) => {
  const puddles = (mm: number) => mm >= RAIN_MM ? .35 + .65 * rainStrength(mm) : 0
  return snow ? 0 : Math.max(puddles(rainMm), .6 * puddles(beforeMm))
}

export function followWeather({ map, live, isAway, onChange }: {
  map: MapLibreMap
  live: { current: DriveTelemetry }
  /** Se está mirando otra cosa y no hay paisaje que cambiar. */
  isAway: () => boolean
  onChange: (shown: ShownWeather) => void
}) {
  let route: DriveRoute | null = null
  let forecast: RouteForecast | null = null
  let places: number[] = []
  let start: { coordinate: Coordinate; weather: MapWeather } | null = null
  let failed = false
  let request: AbortController | null = null
  let askAgainS = Number.POSITIVE_INFINITY
  let lookedS = Number.NEGATIVE_INFINITY
  let spots: RainSpot[] = []
  let notice: string | null = null
  let lit = ''
  let told = ''

  const place = () => {
    if (route && forecast) places = placesOnRoute(forecast, route, live.current.distanceM)
    lookedS = Number.NEGATIVE_INFINITY
  }

  const load = async () => {
    if (!route) return
    request?.abort()
    const { signal } = request = new AbortController()
    const { distanceM } = live.current
    const from = route.points[0].coordinate
    askAgainS = Number.POSITIVE_INFINITY
    try {
      forecast = await loadRouteWeather(route, Math.min(distanceM, route.distanceM), signal)
      if (signal.aborted) return
      askAgainS = forecast.askedAtS + REFRESH_S
      start = null
      failed = false
    } catch {
      if (signal.aborted) return
      askAgainS = Date.now() / 1000 + RETRY_S
      if (forecast && !covers(forecast, route, distanceM)) forecast = null
      if (!forecast && (!start || distanceBetween(start.coordinate, from) > AREA_M)) {
        try {
          start = { coordinate: from, weather: await loadRealWeather(from, signal) }
          failed = false
        } catch {
          if (signal.aborted) return
          start = null
          failed = true
        }
        if (signal.aborted) return
      }
    }
    place()
    update()
  }

  const update = () => {
    if (!route || isAway()) return
    const { coordinate, distanceM, isPlaying } = live.current
    const nowS = Date.now() / 1000
    if (isPlaying && nowS >= askAgainS) void load()
    const here = forecast ? weatherAt(forecast, coordinate, nowS) : start && guess(start.weather)
    if (forecast && nowS - lookedS > LOOK_AHEAD_S) {
      lookedS = nowS
      spots = rainSpots(forecast, places, route, distanceM, nowS)
      const ahead = here?.wet ? null : rainAhead(forecast, route, distanceM, nowS)
      notice = ahead && rainNotice(ahead)
    } else if (!forecast) {
      spots = []
      notice = null
    }
    if (here) {
      const strength = rainStrength(here.rainMm)
      // Una tormenta cierra más el cielo que la misma agua sin ella, y nevando hay más claridad.
      const rain = Math.round(Math.min(1, strength * (here.snow ? .4 : 1) + (here.code >= 95 ? .25 : 0)) * 20) / 20
      const light = JSON.stringify([here.isDay, here.code, here.fog, rain, forecast?.askedAtS])
      if (light !== lit) setLandscapeWeather(map, { isDay: here.isDay, code: here.code, fog: here.fog, rain }, lit !== '')
      lit = light
      setRain(map, { strength, snow: here.snow, wind: here.wind, wetness: wetGround(here), spots, reachM: forecast?.reachM ?? 1, driving: isPlaying })
    }
    const shown: ShownWeather = { weather: here, failed: failed && !here, notice: here?.wet ? null : notice }
    const text = JSON.stringify([here && [here.label, Math.round(here.temperatureC), here.isDay, here.fog], shown.failed, shown.notice])
    if (text !== told) onChange(shown)
    told = text
  }

  const timer = window.setInterval(update, TICK_MS)
  return {
    /** Al recalcular conduciendo se pasa por casi los mismos sitios: sirve la previsión que ya se tiene. */
    setRoute(next: DriveRoute) {
      route = next
      if (!forecast || !covers(forecast, next, live.current.distanceM)) return void load()
      place()
      update()
    },
    stop() {
      window.clearInterval(timer)
      request?.abort()
    },
  }
}
