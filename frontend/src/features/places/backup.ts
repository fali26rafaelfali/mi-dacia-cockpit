import type { Destination } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { Coordinate } from '../map/types'
import { HOUSE_NUMBER, isNearbyService, searchWords, textHas } from './search'

/*
 * Cuando OpenStreetMap no encuentra nada. Allí cada sitio tiene un nombre y hay que acertar con todas las palabras: una
 * basílica que allí lleva el nombre del pueblo no sale buscándola por el del santo. Wikipedia conoce los monumentos por sus otros nombres, y
 * CartoCiudad, del Instituto Geográfico Nacional, los nombres oficiales y los portales. Las dos son abiertas y sin clave.
 */
const WIKIPEDIA_URL = 'https://es.wikipedia.org/w/api.php'
const CARTOCIUDAD_URL = 'https://www.cartociudad.es/geocoder/api/geocoder/candidates'
const TIMEOUT_MS = 6_000
const REQUESTED = '10'
const MAX_SHOWN = 5
const SAME_PLACE_M = 250
/** De Canarias a Francia, como el buscador. Wikipedia es de todo el mundo. */
const AREA = { west: -19, south: 27, east: 8.3, north: 51 }
/** Parte de lo escrito que tiene que estar en el resultado para llamarlo parecido. */
const ENOUGH = .6
/** Una dirección no está en Wikipedia: no hay por qué mandársela. */
const STREET = /^\s*(?:c\/|(?:c|calle|av|avd|avda|avenida|paseo|camino|carretera|ctra|traves[ií]a|urbanizaci[oó]n|urb|pol[ií]gono|barriada)[\s.])/i
/** Lo que llevan mil sitios: acertar solo en esto no es encontrar nada («Basílica de San Pedro» por la de San Andrés). */
const COMMON = new Set(['san', 'santa', 'santo', 'nuestra', 'senora', 'virgen', 'iglesia', 'basilica', 'ermita', 'catedral', 'parroquia', 'santuario', 'monasterio', 'convento', 'castillo', 'torre', 'palacio', 'puente', 'plaza', 'parque', 'playa', 'puerto', 'cueva', 'mirador', 'museo', 'estacion', 'centro', 'comercial', 'hospital', 'hotel', 'restaurante', 'bar', 'cafeteria', 'colegio', 'instituto', 'campo', 'casa', 'real'])
const SMALL_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'a', 'al', 'en'])

interface WikiPage {
  title: string
  description?: string
  coordinates?: { lat: number; lon: number; globe?: string }[]
}
interface Candidate {
  address?: string
  muni?: string
  province?: string
  lat?: number
  lng?: number
}

export const isStreetAddress = (query: string) => STREET.test(query) || HOUSE_NUMBER.test(query)

const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase('es') + text.slice(1)
/** «HOSPITAL DE LA COSTA» → «Hospital de la Costa»; lo que ya lleva minúsculas se deja. */
const readable = (text: string) => text !== text.toLocaleUpperCase('es') ? text
  : text.toLocaleLowerCase('es').split(' ').map((word, index) => index && SMALL_WORDS.has(word) ? word : upperFirst(word)).join(' ')

const countHits = (words: string[], text: string) => words.filter((word) => textHas(text, word)).length
const asText = ({ label, address = '' }: Destination) => `${label} ${address}`

function fromWikipedia({ title, description, coordinates }: WikiPage): Destination[] {
  const point = coordinates?.[0]
  if (!point || (point.globe && point.globe !== 'earth')) return []
  if (point.lon < AREA.west || point.lon > AREA.east || point.lat < AREA.south || point.lat > AREA.north) return []
  // «Castillo de la Duquesa (Manilva)»: entre paréntesis va el pueblo.
  const [, label, where] = /^(.+?)(?:\s+\(([^)]+)\))?$/.exec(title) ?? [null, title]
  const address = [where, description && upperFirst(description)].filter(Boolean).join(' · ')
  return [{ label, ...(address && { address }), coordinate: [point.lon, point.lat] }]
}

function fromCartociudad({ address = '', muni, province, lat, lng }: Candidate, words: string[]): Destination[] {
  // De las calles enteras no da el punto: vienen con un cero.
  if (!lat || !lng) return []
  // «NOMBRE, Localidad (Municipio)», y en dos idiomas «Uno/Otro»: vale el que se parezca a lo escrito.
  const [name, ...rest] = address.split(/,\s*|\s+\(/)
  const names = name.split('/').sort((one, other) => countHits(words, other) - countHits(words, one))
  const town = rest.map((part) => part.replace(/\)$/, '').trim()).find((part) => part && part !== muni)
  const place = [...new Set([town, muni].filter(Boolean))].join(', ')
  const detail = [place, province && province !== muni ? `(${province})` : ''].filter(Boolean).join(' ')
  const label = readable(names[0].trim())
  return label ? [{ label, ...(detail && { address: detail }), coordinate: [lng, lat] }] : []
}

/** De lo que contestan, lo que de verdad se parece a lo escrito; lo que más acierta primero y, a igualdad, lo más cercano. */
export function pickSimilar(query: string, places: Destination[], near: Coordinate): Destination[] {
  const words = [...new Set(searchWords(query))]
  if (!words.length) return []
  const own = words.filter((word) => !COMMON.has(word))
  // En una dirección, o con solo palabras corrientes, tiene que estar todo: la misma calle en otro pueblo no vale.
  const needsAll = isStreetAddress(query) || !own.length
  const fitting = places.map((place) => ({ place, hits: countHits(words, asText(place)), distance: distanceBetween(near, place.coordinate) }))
    .filter(({ place, hits }) => needsAll ? hits === words.length : hits / words.length >= ENOUGH && countHits(own, asText(place)) > 0)
  const best = Math.max(0, ...fitting.map(({ hits }) => hits))
  const kept: Destination[] = []
  for (const { place } of fitting.filter(({ hits }) => hits === best).sort((a, b) => countHits(words, b.place.label) - countHits(words, a.place.label) || a.distance - b.distance)) {
    if (!kept.some((other) => distanceBetween(other.coordinate, place.coordinate) < SAME_PLACE_M)) kept.push(place)
  }
  return kept.slice(0, MAX_SHOWN)
}

/** Si ningún resultado lleva todo lo escrito, hay que decirlo: puede no ser el sitio. */
export const isOnlySimilar = (query: string, places: Destination[]) => places.length > 0 && !places.some((place) => searchWords(query).every((word) => textHas(asText(place), word)))

/** Lo que sepan Wikipedia y CartoCiudad de lo escrito; nada si no contestan: es solo un refuerzo. */
export async function searchBackup(query: string, near: Coordinate, signal: AbortSignal): Promise<Destination[]> {
  // De «farmacia» o «cajero» darían las calles que se llaman así.
  if (isNearbyService(query)) return []
  const words = searchWords(query)
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = window.setTimeout(abort, TIMEOUT_MS)
  const ask = async (url: string, params: Record<string, string>): Promise<unknown> => {
    const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`Respondió ${response.status}`)
    return response.json()
  }
  const wikipedia = async () => {
    if (isStreetAddress(query)) return []
    const data = await ask(WIKIPEDIA_URL, { action: 'query', format: 'json', formatversion: '2', origin: '*', generator: 'search', gsrsearch: query, gsrlimit: REQUESTED, prop: 'coordinates|description', colimit: '50' }) as { query?: { pages?: WikiPage[] } }
    return (data.query?.pages ?? []).flatMap(fromWikipedia)
  }
  const cartociudad = async () => {
    const data = await ask(CARTOCIUDAD_URL, { q: query, limit: REQUESTED })
    return Array.isArray(data) ? (data as Candidate[]).flatMap((candidate) => fromCartociudad(candidate, words)) : []
  }
  try {
    const answers = await Promise.all([wikipedia, cartociudad].map((source) => source().catch(() => [])))
    signal.throwIfAborted()
    return pickSimilar(query, answers.flat(), near)
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
