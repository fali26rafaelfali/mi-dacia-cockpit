import type { Destination } from '../../core/types'
import type { Coordinate } from '../map/types'
import { HOUSE_NUMBER, isNearbyService, parseSearch, roundedCentre, searchWords, textHas, type GeocodeResult } from './search'

/*
 * Sugerencias mientras se escribe. El buscador de OpenStreetMap lo prohíbe; Photon (photon.komoot.io), que usa los
 * mismos datos, está hecho para eso, pero corta a quien pregunta muy seguido: se espera a que se deje de teclear y,
 * si falla, se le deja tranquilo un rato. Buscar funciona igual sin él.
 */
const PHOTON_URL = 'https://photon.komoot.io/api/'
export const SUGGEST_AFTER_MS = 280
export const SUGGEST_MIN_LETTERS = 3
const TIMEOUT_MS = 4_000
const REST_AFTER_FAILURE_MS = 30_000
const REQUESTED = '20'
const MAX_SUGGESTIONS = 6
const MAX_REMEMBERED = 200
/** De Canarias a Francia; los países se filtran después. */
const AREA = '-19,27,10,51'
const COUNTRIES = new Set(['ES', 'GI', 'PT', 'AD', 'FR', 'MA'])

interface PhotonProperties {
  name?: string
  street?: string
  housenumber?: string
  city?: string
  state?: string
  country?: string
  countrycode?: string
  osm_key?: string
  osm_value?: string
  type?: string
}

const remembered = new Map<string, Destination[]>()
let restingUntil = 0

/** La respuesta de Photon con la forma de la de Nominatim, para ordenarla y describirla igual. */
function toResult({ properties: place, geometry }: { properties?: PhotonProperties; geometry?: { coordinates?: number[] } }): GeocodeResult[] {
  if (!place || !COUNTRIES.has(place.countrycode ?? '')) return []
  const isPlace = place.osm_key === 'place' || place.osm_key === 'boundary'
  const [lon, lat] = geometry?.coordinates ?? []
  return [{
    name: place.name, category: place.osm_key, type: place.osm_value, lat: String(lat), lon: String(lon),
    // «Marbella», el casco, viene como distrito de Marbella: es el pueblo.
    addresstype: !isPlace ? place.osm_key : place.osm_value === 'administrative' ? place.type : place.osm_value,
    address: {
      road: place.street, house_number: place.housenumber, city: place.city === place.name && isPlace ? undefined : place.city,
      // De un pueblo basta con la comunidad; de lo demás ya se dice el pueblo.
      province: isPlace && (!place.city || place.city === place.name) ? place.state : undefined, country: place.country,
    },
  }]
}

/** Cumple todo lo que se ha escrito, aunque la última palabra esté a medias. Sin eso, «calle real» daba «calle Puerto Real» de otro pueblo. */
export function fitsQuery(query: string, { label, address = '' }: Destination): boolean {
  const number = HOUSE_NUMBER.exec(query)?.[0]
  const text = `${label} ${address}`
  const words = searchWords(query)
  return words.length > 0 && words.every((word) => textHas(text, word)) && (!number || new RegExp(`(?<!\\d)${number}(?!\\d)`).test(text))
}

/** Se escribe primero el nombre y luego el pueblo: con «Calle Real San Roque», antes la calle Real que la calle San Roque de otro sitio. */
const startsWithName = (query: string, { label }: Destination) => {
  const [asked, name] = [searchWords(query), searchWords(label)]
  return name.length > 0 && name.every((word, index) => word === asked[index])
}

/** ¿Merece la pena preguntar? Lo que se busca por lo que es («farmacia») lo resuelve mejor Buscar. */
export const canSuggest = (query: string) => query.trim().length >= SUGGEST_MIN_LETTERS && searchWords(query).length > 0 && !isNearbyService(query)

/** Sugerencias para lo escrito; ninguna si no hay conexión o el servicio no responde. */
export async function suggestPlaces(query: string, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  // Con tope: si la tablet atrasa su reloj, el descanso no puede alargarse.
  const rest = restingUntil - Date.now()
  if (!canSuggest(query) || (rest > 0 && rest <= REST_AFTER_FAILURE_MS)) return []
  const [lon, lat] = roundedCentre(near)
  const params = new URLSearchParams({ q: query.trim(), lat: String(lat), lon: String(lon), zoom: '10', bbox: AREA, limit: REQUESTED })
  const key = params.toString().toLocaleLowerCase('es')
  const known = remembered.get(key)
  if (known) return known
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = window.setTimeout(abort, TIMEOUT_MS)
  try {
    const response = await fetch(`${PHOTON_URL}?${params}`, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`Photon respondió ${response.status}`)
    const { features } = await response.json() as { features?: Parameters<typeof toResult>[0][] }
    const places = parseSearch((features ?? []).flatMap(toResult), near, query).filter((place) => fitsQuery(query, place))
      .sort((one, other) => Number(startsWithName(query, other)) - Number(startsWithName(query, one))).slice(0, MAX_SUGGESTIONS)
    if (remembered.size >= MAX_REMEMBERED) remembered.clear()
    remembered.set(key, places)
    return places
  } catch {
    if (!signal.aborted) restingUntil = Date.now() + REST_AFTER_FAILURE_MS
    return []
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
