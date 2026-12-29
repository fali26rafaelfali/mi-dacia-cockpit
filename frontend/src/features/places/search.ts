import type { Destination } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { Coordinate } from '../map/types'

/*
 * Normas del buscador público de OpenStreetMap (operations.osmfoundation.org/policies/nominatim):
 * prohíbe buscar mientras se escribe, permite una consulta por segundo como mucho y pide no repetirlas.
 * Por eso aquí solo se busca cuando alguien pulsa Buscar.
 */
const MIN_GAP_MS = 1_000
const TIMEOUT_MS = 12_000
/** Unos 50 km a cada lado de un punto redondeado: sale antes lo de la zona sin mandar dónde está el coche. */
const AREA_DEGREES = .5
/** Se piden de más y se enseñan los más cercanos: el buscador no los ordena por distancia. */
const REQUESTED = '20'
const MAX_SHOWN = 8
const TOWNS = ['city', 'town', 'village', 'municipality', 'province', 'state']
const HOUSE_NUMBER = /(?<!\d\.)\b\d{1,4}\b(?!\.\d)/

interface GeocodeResult {
  name?: string
  display_name?: string
  addresstype?: string
  lat?: string
  lon?: string
  address?: Record<string, string | undefined>
}

const cache = new Map<string, Destination[]>()
let lastRequestAt = 0

/** Redondeada al cuarto de grado, unos 25 km. */
export function areaAround([longitude, latitude]: Coordinate): string {
  const [x, y] = [Math.round(longitude * 4) / 4, Math.round(latitude * 4) / 4]
  return [x - AREA_DEGREES, y + AREA_DEGREES, x + AREA_DEGREES, y - AREA_DEGREES].join(',')
}

function describe({ name, display_name, address = {} }: GeocodeResult): Omit<Destination, 'coordinate'> | null {
  const street = [address.road, address.house_number].filter(Boolean).join(' ')
  const towns = [...new Set([address.village ?? address.hamlet, address.town, address.city ?? address.municipality].filter(Boolean))]
  const label = name || street || towns[0] || display_name?.split(',')[0]
  if (!label) return null
  const town = towns.filter((place) => place !== label).join(', ')
  const province = address.province && !towns.includes(address.province) && address.province !== label ? address.province : ''
  const place = town && province ? `${town} (${province})` : town || province
  const detail = [street !== label && address.road !== label ? street : '', place].filter(Boolean).join(' · ')
  return { label, ...(detail && { address: detail }) }
}

export function parseSearch(results: unknown, near: Coordinate): Destination[] {
  if (!Array.isArray(results)) return []
  const found = (results as GeocodeResult[]).flatMap((result) => {
    const coordinate: Coordinate = [Number.parseFloat(result.lon ?? ''), Number.parseFloat(result.lat ?? '')]
    const text = describe(result)
    if (!text || !coordinate.every(Number.isFinite)) return []
    // Los pueblos y ciudades mandan; entre calles y negocios, primero lo más cercano.
    return [{ destination: { ...text, coordinate }, order: TOWNS.includes(result.addresstype ?? '') ? 0 : distanceBetween(near, coordinate) }]
  })
  return found.sort((a, b) => a.order - b.order).slice(0, MAX_SHOWN).map(({ destination }) => destination)
}

/** El número de portal que se ha escrito, si ningún resultado lo lleva. */
export function missingNumber(query: string, results: Destination[]): string | null {
  const number = HOUSE_NUMBER.exec(query)?.[0]
  if (!number || !results.length) return null
  return results.some(({ label, address = '' }) => new RegExp(`(?<!\\d)${number}(?!\\d)`).test(`${label} ${address}`)) ? null : number
}

/** A muchas calles les faltan portales en OpenStreetMap: si con el número no sale nada, se busca la calle. */
export async function searchPlaces(query: string, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  const results = await requestPlaces(query, near, signal)
  const street = query.replace(HOUSE_NUMBER, '').replace(/\s+(?=,|$)/g, '').replace(/\s+/g, ' ').trim()
  return results.length || street === query || street.length < 3 ? results : requestPlaces(street, near, signal)
}

async function requestPlaces(query: string, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  const local = { q: query, viewbox: areaAround(near) }
  const key = JSON.stringify(local).toLocaleLowerCase('es')
  const known = cache.get(key)
  if (known) return known
  // Con tope: si la tablet atrasa su reloj, la espera no puede alargarse.
  const pause = Math.min(MIN_GAP_MS, lastRequestAt + MIN_GAP_MS - Date.now())
  if (pause > 0) await new Promise((resolve) => window.setTimeout(resolve, pause))
  signal.throwIfAborted()
  lastRequestAt = Date.now()
  const hosted = window.location.hostname.endsWith('.github.io')
  const url = hosted
    ? `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ ...local, format: 'jsonv2', limit: REQUESTED, countrycodes: 'es', addressdetails: '1', dedupe: '1', 'accept-language': 'es' })}`
    : `/geocode?${new URLSearchParams(local)}`
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = window.setTimeout(abort, TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`El buscador respondió ${response.status}`)
    const results = parseSearch(await response.json(), near)
    cache.set(key, results)
    return results
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
