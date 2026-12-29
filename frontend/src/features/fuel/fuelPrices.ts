import type { FuelStation, FuelType } from '../../core/types'
import { fetchJson } from '../../services/http'
import { distanceBetween } from '../map/route'
import type { Coordinate } from '../map/types'

/** Precios que cada gasolinera declara al Ministerio. No necesita servidor propio ni clave. */
const SOURCE = 'https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/FiltroProvinciaProducto'
const CACHE_MS = 10 * 60_000

/** El número es el del combustible en el registro oficial. */
export const FUELS: Record<FuelType, { label: string; productId: number }> = {
  g95: { label: 'Gasolina 95', productId: 1 },
  g98: { label: 'Gasolina 98', productId: 3 },
  diesel: { label: 'Diésel', productId: 4 },
  dieselPlus: { label: 'Diésel premium', productId: 5 },
  glp: { label: 'GLP (autogás)', productId: 17 },
}

/**
 * Zona que ocupan las gasolineras de cada provincia: código oficial, sur, oeste, norte y este.
 * Calculada con el listado nacional del 29/12/2026 (11.471 gasolineras).
 */
const PROVINCES: [id: string, south: number, west: number, north: number, east: number][] = [
  ['01', 42.49, -3.12, 43.15, -2.31], ['02', 38.15, -2.75, 39.37, -0.94], ['03', 37.86, -1.04, 38.86, 0.18], ['04', 36.71, -3, 37.86, -1.66],
  ['05', 40.14, -5.52, 41.13, -4.33], ['06', 38.03, -7.17, 39.36, -4.95], ['07', 38.71, 1.3, 40.01, 4.27], ['08', 41.21, 1.51, 42.22, 2.76],
  ['09', 41.57, -4.25, 43.17, -2.7], ['10', 39.13, -7.3, 40.33, -5.2], ['11', 36.02, -6.43, 36.93, -5.16], ['12', 39.74, -0.7, 40.66, 0.48],
  ['13', 38.43, -4.97, 39.46, -2.69], ['14', 37.23, -5.44, 38.57, -4.1], ['15', 42.55, -9.27, 43.73, -7.85], ['16', 39.33, -3.08, 40.36, -1.27],
  ['17', 41.68, 1.92, 42.46, 3.28], ['18', 36.7, -4.28, 37.98, -2.33], ['19', 40.3, -3.45, 41.21, -1.68], ['20', 42.95, -2.54, 43.36, -1.75],
  ['21', 37.02, -7.41, 38.14, -6.22], ['22', 41.41, -0.79, 42.77, 0.56], ['23', 37.41, -4.26, 38.41, -2.56], ['24', 42.08, -6.92, 43.01, -4.98],
  ['25', 41.37, 0.39, 42.83, 1.85], ['26', 41.98, -3.01, 42.58, -1.73], ['27', 42.47, -7.93, 43.69, -7.02], ['28', 40.03, -4.39, 41.03, -3.14],
  ['29', 36.33, -5.34, 37.27, -3.88], ['30', 37.4, -1.95, 38.62, -0.71], ['31', 41.93, -2.4, 43.31, -0.94], ['32', 41.83, -8.25, 42.51, -6.98],
  ['33', 43.04, -7.15, 43.61, -4.56], ['34', 41.79, -4.97, 42.89, -4.08], ['35', 27.75, -15.8, 29.15, -13.46], ['36', 41.91, -8.88, 42.79, -7.94],
  ['37', 40.34, -6.82, 41.24, -5.2], ['38', 27.71, -18.01, 28.83, -16.21], ['39', 42.81, -4.61, 43.49, -3.15], ['40', 40.71, -4.7, 41.44, -3.38],
  ['41', 36.86, -6.32, 38.03, -4.77], ['42', 41.17, -3.19, 42.03, -1.93], ['43', 40.53, 0.28, 41.54, 1.62], ['44', 40.06, -1.65, 41.22, 0.21],
  ['45', 39.38, -5.33, 40.24, -2.99], ['46', 38.76, -1.43, 40.06, -0.07], ['47', 41.18, -5.33, 42.16, -4.11], ['48', 42.99, -3.36, 43.42, -2.5],
  ['49', 41.17, -6.84, 42.09, -5.3], ['50', 41.12, -2.12, 42.49, 0.33], ['51', 35.88, -5.34, 35.89, -5.3], ['52', 35.27, -2.95, 35.3, -2.93],
]

/** Provincias que pueden tener gasolineras a esa distancia: cerca de un límite salen dos o más. */
export function provincesNear([longitude, latitude]: Coordinate, radiusKm: number): string[] {
  const latitudeMargin = radiusKm / 111.2
  const longitudeMargin = latitudeMargin / Math.cos(latitude * Math.PI / 180)
  return PROVINCES.filter(([, south, west, north, east]) =>
    latitude >= south - latitudeMargin && latitude <= north + latitudeMargin && longitude >= west - longitudeMargin && longitude <= east + longitudeMargin,
  ).map(([id]) => id)
}

export interface OfficialStation {
  IDEESS?: string
  Rótulo?: string
  Dirección?: string
  Municipio?: string
  Provincia?: string
  Latitud?: string
  'Longitud (WGS84)'?: string
  Horario?: string
  PrecioProducto?: string
  /** «P» es venta al público; el resto son cooperativas y similares, solo para socios. */
  'Tipo Venta'?: string
}

const officialNumber = (text: string | undefined) => text?.trim() ? Number(text.replace(',', '.')) : Number.NaN

/** «CARRETERA DE CADIZ, 12» → «Carretera de Cadiz, 12» */
const readable = (text: string) => text.trim().toLocaleLowerCase('es').replace(/(^|[\s,.(/-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase('es'))
  .replace(/\s(De|Del|La|Las|El|Los|Y|En)(?=\s)/g, (word) => word.toLocaleLowerCase('es'))

export function parseStations(list: OfficialStation[], fuel: FuelType): FuelStation[] {
  return list.flatMap((station) => {
    const latitude = officialNumber(station.Latitud)
    const longitude = officialNumber(station['Longitud (WGS84)'])
    const price = officialNumber(station.PrecioProducto)
    if (!station.IDEESS || (station['Tipo Venta'] ?? 'P') !== 'P' || !(price > 0) || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return []
    return [{
      id: station.IDEESS,
      name: station.Rótulo?.trim() || 'Gasolinera sin marca',
      address: readable(station.Dirección ?? ''),
      // «Línea de la Concepción (La)» → «La Línea de la Concepción»
      municipality: station.Municipio?.trim().replace(/^(.+) \((.+)\)$/, '$2 $1'),
      province: station.Provincia?.trim(),
      hours: station.Horario?.trim(),
      latitude,
      longitude,
      prices: { [fuel]: price },
    }]
  })
}

interface OfficialResponse {
  Fecha?: string
  ListaEESSPrecio?: OfficialStation[]
  ResultadoConsulta?: string
}

export interface FuelPrices {
  stations: FuelStation[]
  /** Hora del registro oficial: «29/12/2026 22:39:42». */
  publishedAt: string
}

const cache = new Map<string, { at: number; prices: Promise<FuelPrices> }>()

async function fetchProvince(provinceId: string, fuel: FuelType): Promise<FuelPrices> {
  const response = await fetchJson<OfficialResponse>(`${SOURCE}/${provinceId}/${FUELS[fuel].productId}`, { headers: { Accept: 'application/json' }, timeoutMs: 20_000 })
  if (response.ResultadoConsulta !== 'OK' || !Array.isArray(response.ListaEESSPrecio)) throw new Error('El registro oficial no ha dado precios')
  return { stations: parseStations(response.ListaEESSPrecio, fuel), publishedAt: response.Fecha ?? '' }
}

/** Solo sale de la tablet el código de provincia, nunca la posición. */
export async function loadFuelPrices(provinceIds: string[], fuel: FuelType): Promise<FuelPrices> {
  const parts = await Promise.all(provinceIds.map((id) => {
    const key = `${id}-${fuel}`
    const saved = cache.get(key)
    if (saved && Date.now() - saved.at < CACHE_MS) return saved.prices
    const prices = fetchProvince(id, fuel)
    cache.set(key, { at: Date.now(), prices })
    // Un fallo no se guarda: al reintentar se vuelve a pedir.
    prices.catch(() => cache.delete(key))
    return prices
  }))
  return { stations: parts.flatMap(({ stations }) => stations), publishedAt: parts[0]?.publishedAt ?? '' }
}

export interface NearbyStation {
  station: FuelStation
  price: number
  distanceM: number
}

export function nearbyStations(stations: FuelStation[], fuel: FuelType, center: Coordinate, radiusKm: number, sort: 'price' | 'distance'): NearbyStation[] {
  return stations
    .flatMap((station) => {
      const price = station.prices[fuel]
      const distanceM = distanceBetween(center, [station.longitude, station.latitude])
      return price === undefined || distanceM > radiusKm * 1000 ? [] : [{ station, price, distanceM }]
    })
    .sort((a, b) => sort === 'price' ? a.price - b.price || a.distanceM - b.distanceM : a.distanceM - b.distanceM)
}

const DAYS = 'LMXJVSD'
const DAY_MINUTES = 24 * 60

/**
 * Interpreta el horario oficial. Devuelve null cuando no se puede asegurar: hay unas 500 gasolineras
 * apuntadas solo con el lunes («L: 24H»), que casi seguro es un error al rellenar el registro.
 */
export function isStationOpen(hours: string | undefined, now: Date): boolean | null {
  const rules = (hours ?? '').split(';').map((rule) => /^([LMXJVSD])(?:-([LMXJVSD]))?: (.+)$/.exec(rule.trim()))
  if (!rules.every((rule) => rule !== null) || (rules.length === 1 && !rules[0][2])) return null
  const week: [from: number, to: number][] = []
  for (const [, first, last, text] of rules) {
    const from = DAYS.indexOf(first)
    const to = last ? DAYS.indexOf(last) : from
    if (to < from) return null
    for (const part of text.split(' y ')) {
      const times = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(part.trim())
      if (!times && part.trim() !== '24H') return null
      const start = times ? Number(times[1]) * 60 + Number(times[2]) : 0
      const end = times ? Number(times[3]) * 60 + Number(times[4]) : DAY_MINUTES
      // «06:00-00:00» y «22:00-06:00» terminan al día siguiente.
      for (let day = from; day <= to; day += 1) week.push([day * DAY_MINUTES + start, day * DAY_MINUTES + (end > start ? end : end + DAY_MINUTES)])
    }
  }
  const minute = (now.getDay() + 6) % 7 * DAY_MINUTES + now.getHours() * 60 + now.getMinutes()
  return week.some(([from, to]) => (minute >= from && minute < to) || minute + 7 * DAY_MINUTES < to)
}
