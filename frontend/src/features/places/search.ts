import type { Destination } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { Coordinate } from '../map/types'

/*
 * Normas del buscador público de OpenStreetMap (operations.osmfoundation.org/policies/nominatim):
 * prohíbe buscar mientras se escribe, permite una consulta por segundo como mucho y pide no repetirlas.
 * Por eso aquí solo se busca cuando alguien pulsa Buscar. Las sugerencias al escribir van aparte, en suggest.ts.
 */
const MIN_GAP_MS = 1_000
const TIMEOUT_MS = 12_000
/** Con Gibraltar al lado, buscar solo en España lo dejaba fuera; también Portugal, Andorra, Francia y Marruecos. */
const COUNTRIES = 'es,gi,pt,ad,fr,ma'
/** Se piden de más y se enseñan los mejores: el buscador ni ordena por distancia ni quita repetidos. */
const REQUESTED = '40'
const MAX_SHOWN = 8
/** Lo que ya no es «de la zona»: «restaurante estepona» daba primero uno de Salamanca que se llama así. */
const FAR_M = 150_000
/** El casco y el término municipal del mismo pueblo no están más lejos que esto. */
const SAME_TOWN_M = 30_000
export const HOUSE_NUMBER = /(?<!\d\.)\b\d{1,4}\b(?!\.\d)/
/** «36.1408, -5.4530», como los da cualquier mapa; también con coma decimal. */
const COORDINATES = /^\(?(-?\d{1,2}[.,]\d+)\s*[,;\s]\s*(-?\d{1,3}[.,]\d+)\)?$/

const TOWNS = ['city', 'town', 'village', 'municipality', 'administrative', 'county', 'province', 'state', 'country']
const AREAS = ['county', 'province', 'state', 'country']
/** Se llaman como el sitio que tienen al lado: «Mercadona» o «Hospital» eran una parada de autobús. */
const STOPS = ['bus_stop', 'platform', 'stop_position', 'taxi']
const SKIPPED_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'a', 'al', 'c', 'av', 'avd', 'avda', 'ctra', 'pza'])

/** Lo que se busca por lo que es y no por su nombre, con su etiqueta en OpenStreetMap y cómo llamarlo si no tiene nombre. */
const SERVICES: readonly (readonly [string, string, string])[] = [
  ['gasolineras?|estacion(?:es)? de servicio', 'amenity=fuel', 'Gasolinera'],
  ['farmacias?', 'amenity=pharmacy', 'Farmacia'],
  ['supermercados?', 'shop=supermarket', 'Supermercado'],
  ['aparcamientos?|parkings?', 'amenity=parking', 'Aparcamiento'],
  ['cajeros?(?: automaticos?)?', 'amenity=atm', 'Cajero'],
  ['bancos?', 'amenity=bank', 'Banco'],
  ['taller(?:es)?(?: mecanicos?)?', 'shop=car_repair', 'Taller'],
  ['lavaderos?(?: de coches)?', 'amenity=car_wash', 'Lavadero'],
  ['cargador(?:es)?|puntos? de recarga', 'amenity=charging_station', 'Punto de recarga'],
  ['hospital(?:es)?', 'amenity=hospital', 'Hospital'],
  ['restaurantes?', 'amenity=restaurant', 'Restaurante'],
  ['cafeterias?', 'amenity=cafe', 'Cafetería'],
  ['bar(?:es)?', 'amenity=bar', 'Bar'],
  ['hotel(?:es)?', 'tourism=hotel', 'Hotel'],
  ['playas?', 'natural=beach', 'Playa'],
]
export const SERVICE_KINDS = SERVICES.map(([, , kind]) => kind)

export interface GeocodeResult {
  name?: string
  display_name?: string
  category?: string
  type?: string
  addresstype?: string
  lat?: string
  lon?: string
  address?: Record<string, string | undefined>
}

interface Request {
  query: string
  /** Zona que se manda, y si solo vale lo que haya dentro. */
  viewbox: string
  bounded?: boolean
  /** Lo que se compara con los resultados para ordenarlos. */
  words?: string
  /** Cómo llamar a lo que no tiene nombre. */
  kind?: string
}

const cache = new Map<string, Destination[]>()
let lastRequestAt = 0

const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es')

/** Las palabras que cuentan de lo escrito: sin artículos ni números. */
export const searchWords = (query: string) => plain(query).split(/[^\p{L}\p{N}]+/u).filter((word) => word && !SKIPPED_WORDS.has(word) && !/^\d+$/.test(word))
/** Si alguna palabra del texto empieza así; el texto puede llevar tildes, la palabra ya no. */
export const textHas = (text: string, word: string) => ` ${plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ')}`.includes(` ${word}`)

/** Un punto redondeado al cuarto de grado: para dar preferencia a la zona sin mandar dónde está el coche. */
export const roundedCentre = ([longitude, latitude]: Coordinate, step = .25) => [longitude, latitude].map((value) => Number((Math.round(value / step) * step).toFixed(2)))

/** Unos 50 km a cada lado de ese punto: sale antes lo de la zona. */
export function areaAround(near: Coordinate, step = .25, half = .5): string {
  const [x, y] = roundedCentre(near, step)
  return [x - half, y + half, x + half, y - half].map((value) => Number(value.toFixed(2))).join(',')
}

function describe({ name, display_name, address = {} }: GeocodeResult, kind?: string): Omit<Destination, 'coordinate'> | null {
  const street = [address.road, address.house_number].filter(Boolean).join(' ')
  const towns = [...new Set([address.village ?? address.hamlet, address.town, address.city ?? address.municipality].filter(Boolean))]
  const label = name || kind || street || towns[0] || display_name?.split(',')[0]
  if (!label) return null
  const town = towns.filter((place) => place !== label).join(', ')
  const province = address.province && !towns.includes(address.province) && address.province !== label ? address.province : ''
  const country = address.country && address.country !== 'España' && !towns.includes(address.country) && address.country !== label ? address.country : ''
  const place = [town && province ? `${town} (${province})` : town || province, country].filter(Boolean).join(', ')
  const detail = [street !== label && address.road !== label ? street : '', place].filter(Boolean).join(' · ')
  return { label, ...(detail && { address: detail }) }
}

/** Lo que cumple, o todo si nada cumple. */
function prefer<T>(list: T[], good: (item: T) => boolean): T[] {
  const kept = list.filter(good)
  return kept.length ? kept : list
}

/** Se escribe primero el nombre y luego el pueblo: con «Calle Real San Roque», antes la calle Real que la calle San Roque de otro sitio. */
const startsWithName = (asked: string[], label: string) => {
  const name = searchWords(label)
  return name.length > 0 && name.every((word, index) => word === asked[index])
}

/** `nameFirst`: entre lo que no son pueblos ni ciudades, delante lo que se llama tal como se ha empezado a escribir. */
export function parseSearch(results: unknown, near: Coordinate, query = '', kind?: string, nameFirst = false): Destination[] {
  if (!Array.isArray(results)) return []
  const words = searchWords(query)
  const useful = prefer(prefer(results as GeocodeResult[], ({ type = '' }) => !STOPS.includes(type)), ({ type }) => type !== 'service')
  const found = useful.flatMap((result, index) => {
    const coordinate: Coordinate = [Number.parseFloat(result.lon ?? ''), Number.parseFloat(result.lat ?? '')]
    const text = describe(result, kind)
    if (!text || !coordinate.every(Number.isFinite)) return []
    const label = plain(text.label)
    const inLabel = words.filter((word) => textHas(text.label, word)).length
    const inAll = words.filter((word) => textHas(`${text.label} ${text.address ?? ''}`, word)).length
    const isTown = TOWNS.includes(result.addresstype ?? '') && inLabel === words.length
    const isArea = AREAS.includes(result.addresstype ?? '')
    const distance = distanceBetween(near, coordinate)
    // Los pueblos y ciudades mandan. Entre calles y negocios, los que llevan todo lo escrito y, de esos, el más cercano:
    // solo por distancia, «aeropuerto de Málaga» daba primero el aeródromo de Ronda.
    const order = isTown ? [0, label === plain(query.trim()) ? 0 : 1, isArea ? 1 : 0, index]
      : [1, nameFirst && !startsWithName(words, text.label) ? 1 : 0, -inAll, distance > FAR_M ? 1 : 0, words.length && label.startsWith(words[0]) ? 0 : 1, -inLabel, distance]
    return [{ destination: { ...text, coordinate }, label, order, isStreet: result.category === 'highway', isCentre: isTown && result.category === 'place', isArea, isTown }]
  }).sort((a, b) => { const at = a.order.findIndex((value, index) => value !== b.order[index]); return at < 0 ? 0 : a.order[at] - b.order[at] })
  const kept: typeof found = []
  for (const place of found) {
    // OpenStreetMap parte las calles en trozos, y da la ciudad y su provincia con el mismo nombre.
    const twin = kept.find((other) => {
      if (other.label !== place.label) return false
      const apart = distanceBetween(other.destination.coordinate, place.destination.coordinate)
      const sameAddress = other.destination.address === place.destination.address
      return apart < 250 || (place.isStreet && other.isStreet && sameAddress) || (place.isTown && other.isTown && (place.isArea || (sameAddress && apart < SAME_TOWN_M)))
    })
    if (!twin) kept.push(place)
    // El punto del término municipal de Marbella cae a 7 km del casco: si viene el del casco, vale ese.
    else if (place.isCentre && !twin.isCentre) twin.destination = { ...twin.destination, coordinate: place.destination.coordinate }
  }
  return kept.slice(0, MAX_SHOWN).map(({ destination }) => destination)
}

/** El número de portal que se ha escrito, si ningún resultado lo lleva. */
export function missingNumber(query: string, results: Destination[]): string | null {
  const number = HOUSE_NUMBER.exec(query)?.[0]
  if (!number || !results.length) return null
  return results.some(({ label, address = '' }) => new RegExp(`(?<!\\d)${number}(?!\\d)`).test(`${label} ${address}`)) ? null : number
}

function typedPoint(query: string): Destination | null {
  const [latitude, longitude] = (COORDINATES.exec(query.trim()) ?? []).slice(1).map((value) => Number(value.replace(',', '.')))
  if (latitude === undefined || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return { label: `Punto ${latitude}, ${longitude}`, coordinate: [longitude, latitude] }
}

/** «farmacia», «gasolinera más cercana» o «parking en Algeciras»: qué se busca y dónde. */
function typedService(query: string): { tag: string; kind: string; where: string } | null {
  const text = plain(query).trim()
  for (const [pattern, tag, kind] of SERVICES) {
    const match = new RegExp(`^(?:${pattern})(?=\\s|$)`).exec(text)
    if (match) return { tag, kind, where: text.slice(match[0].length).replace(/^\s*(?:mas )?(?:cercan[oa]s?|proxim[oa]s?|cerca)(?: de (?:mi|aqui))?/, '').replace(/^\s*(?:en|de)(?=\s)/, '').trim() }
  }
  return null
}

/** Solo «farmacia» o «gasolinera cercana», sin decir cuál ni dónde. */
export const isNearbyService = (query: string) => typedService(query)?.where === ''

export async function searchPlaces(query: string, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  const point = typedPoint(query)
  if (point) return [point]
  const service = typedService(query)
  const around = areaAround(near)
  if (service && !service.where) {
    // Para dar lo más cercano hace falta afinar más: unos 10 km alrededor de un punto redondeado a 5 km.
    // En OpenStreetMap hay centros de salud puestos como hospital: primero, los que se llaman hospital.
    const nearby = { query: `[${service.tag}]`, bounded: true, kind: service.kind, ...(service.kind === 'Hospital' && { words: 'hospital' }) }
    const close = await requestPlaces({ ...nearby, viewbox: areaAround(near, .05, .1) }, near, signal)
    return close.length ? close : requestPlaces({ ...nearby, viewbox: around }, near, signal)
  }
  const results = await requestPlaces({ query, viewbox: around, words: query }, near, signal)
  if (results.length) return results
  if (service) return requestPlaces({ query: `[${service.tag}] ${service.where}`, viewbox: around, kind: service.kind }, near, signal)
  // A muchas calles les faltan portales en OpenStreetMap, y «de tren» no va en el nombre de las estaciones.
  const simpler = query.replace(HOUSE_NUMBER, '').replace(/\s+de (?:tren(?:es)?|autob[uú]s(?:es)?)\b/i, '').replace(/\s+(?=,|$)/g, '').replace(/\s+/g, ' ').trim()
  return simpler === query || simpler.length < 3 ? results : requestPlaces({ query: simpler, viewbox: around, words: simpler }, near, signal)
}

async function requestPlaces({ query, viewbox, bounded, words, kind }: Request, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  const local = { q: query, viewbox, ...(bounded && { bounded: '1' }) }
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
    ? `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ ...local, format: 'jsonv2', limit: REQUESTED, countrycodes: COUNTRIES, addressdetails: '1', dedupe: '1', 'accept-language': 'es' })}`
    : `/geocode?${new URLSearchParams(local)}`
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = window.setTimeout(abort, TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`El buscador respondió ${response.status}`)
    const results = parseSearch(await response.json(), near, words, kind)
    cache.set(key, results)
    return results
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
