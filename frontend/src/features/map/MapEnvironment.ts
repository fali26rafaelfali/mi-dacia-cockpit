import type { Map as MapLibreMap } from 'maplibre-gl'
import type { Coordinate } from './types'

export interface MapWeather {
  temperatureC: number
  code: number
  isDay: boolean
  label: string
  wet: boolean
  fog: boolean
}

interface OpenMeteoPayload {
  current?: { temperature_2m?: number; weather_code?: number; is_day?: number }
}

function weatherLabel(code: number): string {
  if (code === 0) return 'Despejado'
  if (code <= 3) return 'Nubes'
  if (code === 45 || code === 48) return 'Niebla'
  if (code <= 57) return 'Llovizna'
  if (code === 65 || code === 82) return 'Lluvia fuerte'
  if (code <= 67) return 'Lluvia'
  if (code <= 77 || code === 85 || code === 86) return 'Nieve'
  if (code <= 82) return 'Chubascos'
  if (code >= 95) return 'Tormenta'
  return 'Variable'
}

export const weatherOf = (code: number, temperatureC: number, isDay: boolean): MapWeather => ({
  temperatureC, code, isDay, label: weatherLabel(code), wet: code >= 51 && code <= 99, fog: code === 45 || code === 48,
})

/** Lo que se manda de la posición: la zona, a unos 5 km. Para el tiempo basta. */
const COARSE_DEG = .05
export const coarse = (coordinate: Coordinate): Coordinate => coordinate.map((value) => Number((Math.round(value / COARSE_DEG) * COARSE_DEG).toFixed(2))) as unknown as Coordinate

/** El tiempo que hace ahora en un sitio: lo que se enseña si no se puede saber el de toda la ruta. */
export async function loadRealWeather(coordinate: Coordinate, signal: AbortSignal): Promise<MapWeather> {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  const [longitude, latitude] = coarse(coordinate)
  url.searchParams.set('latitude', String(latitude))
  url.searchParams.set('longitude', String(longitude))
  url.searchParams.set('current', 'temperature_2m,weather_code,is_day')
  url.searchParams.set('timezone', 'auto')
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Open-Meteo respondió ${response.status}`)
  const current = ((await response.json()) as OpenMeteoPayload).current
  if (!current || current.temperature_2m === undefined || current.weather_code === undefined) {
    throw new Error('Open-Meteo no devolvió las condiciones actuales')
  }
  return weatherOf(current.weather_code, current.temperature_2m, current.is_day === 1)
}

export function installAdaptiveQuality(map: MapLibreMap): () => void {
  let lastZoom = Number.NaN
  const update = () => {
    const zoom = map.getZoom()
    // Siguiendo al coche el zoom cambia en cada imagen: basta con mirarlo cada décima.
    if (Math.abs(zoom - lastZoom) < .1) return
    lastZoom = zoom
    if (map.getLayer('osm-trees')) map.setLayoutProperty('osm-trees', 'visibility', zoom >= 17 ? 'visible' : 'none')
    if (map.getLayer('osm-lamps')) map.setLayoutProperty('osm-lamps', 'visibility', zoom >= 16.5 ? 'visible' : 'none')
    if (map.getLayer('osm-signs')) map.setLayoutProperty('osm-signs', 'visibility', zoom >= 15.5 ? 'visible' : 'none')
    if (map.getLayer('osm-peaks')) map.setLayoutProperty('osm-peaks', 'visibility', zoom < 17.8 ? 'visible' : 'none')
    if (map.getLayer('building-3d')) {
      // Translúcidos: con la vista inclinada tapaban las calles y la ruta.
      map.setPaintProperty('building-3d', 'fill-extrusion-opacity', zoom >= 16.5 ? .5 : .62)
    }
    // Las alturas permanecen a escala real a cualquier nivel de zoom.
  }
  map.on('zoomend', update)
  update()
  return () => map.off('zoomend', update)
}
