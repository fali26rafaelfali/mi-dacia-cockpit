import { overpassEndpoints } from '../map/routePlaces'
import type { Coordinate } from '../map/types'

/** Horario y teléfono de un negocio, si alguien los ha puesto en OpenStreetMap. */
export interface BusinessDetails {
  /** Una línea por tramo. Vacío: no hay horario. */
  hours: string[]
  /** El horario no se ha entendido del todo y va como está escrito en OpenStreetMap. */
  rawHours: boolean
  phones: string[]
}

interface Place {
  /** El de las teselas: el número de OpenStreetMap con el tipo de elemento en la última cifra. */
  id: number
  name: string
  coordinate: Coordinate
}

const ELEMENTS: Record<number, 'node' | 'way' | 'rel'> = { 1: 'node', 2: 'way', 3: 'rel' }
/** Si en OpenStreetMap lo han vuelto a dibujar, el número cambia, pero sigue ahí con su nombre. */
const SAME_NAME_M = 60
const TIMEOUT_MS = 8_000

const osmElement = (id: number) => ELEMENTS[id % 10] && { type: ELEMENTS[id % 10], id: Math.floor(id / 10) }

export function detailsQuery({ id, name, coordinate: [longitude, latitude] }: Place): string {
  const element = osmElement(id)
  const quoted = name.replace(/[\\"]/g, '\\$&')
  return `[out:json][timeout:8];(${element ? `${element.type}(${element.id});` : ''}nwr(around:${SAME_NAME_M},${latitude.toFixed(6)},${longitude.toFixed(6)})["name"="${quoted}"];);out tags 6;`
}

const DAYS: Record<string, string> = { Mo: 'lun', Tu: 'mar', We: 'mié', Th: 'jue', Fr: 'vie', Sa: 'sáb', Su: 'dom', PH: 'festivos' }
const MONTHS: Record<string, string> = { Jan: 'ene', Feb: 'feb', Mar: 'mar', Apr: 'abr', May: 'may', Jun: 'jun', Jul: 'jul', Aug: 'ago', Sep: 'sep', Oct: 'oct', Nov: 'nov', Dec: 'dic' }
const span = (names: Record<string, string>) => { const name = Object.keys(names).join('|'); return `(?:${name})(?:-(?:${name}))?` }
const RULE = new RegExp(`^(?:(${span(MONTHS)}(?:,\\s?${span(MONTHS)})*):?\\s+)?(?:(${span(DAYS)}(?:,\\s?${span(DAYS)})*):?\\s+)?(off|closed|\\d{1,2}:\\d{2}-\\d{1,2}:\\d{2}(?:,\\s?\\d{1,2}:\\d{2}-\\d{1,2}:\\d{2})*)$`)

const list = (parts: string[]) => parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}` : parts[0]
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
const spans = (text: string, names: Record<string, string>) => list(text.split(/,\s?/).map((part) => part.split('-').map((name) => names[name]).join(' a ')))

/**
 * Solo lo que se entiende seguro: días, meses y horas. Con una sola parte que no, se enseña todo tal cual, que
 * medio traducido engañaría. Nunca se dice si está abierto ahora.
 */
export function readHours(text: string): { lines: string[]; raw: boolean } {
  const clean = text.trim()
  if (!clean) return { lines: [], raw: false }
  if (clean === '24/7') return { lines: ['Todos los días, las 24 horas'], raw: false }
  const rules = clean.replace(/(\d|off|closed)\s*,\s*(?=[A-Z])/g, '$1;').split(';').map((rule) => rule.trim().replace(/\s*-\s*/g, '-')).filter(Boolean)
  const lines: string[] = []
  for (const rule of rules) {
    const [, months, days, times] = RULE.exec(rule) ?? []
    if (!times) return { lines: [clean], raw: true }
    const when = [months && spans(months, MONTHS), !days ? !months && rules.length === 1 && 'todos los días' : days === 'Mo-Su' ? 'todos los días' : spans(days, DAYS)].filter(Boolean).join(', ')
    const open = times === 'off' || times === 'closed' ? 'cerrado' : list(times.split(/,\s?/).map((time) => time.replace(/\b0(\d:)/g, '$1').replace('-', '–')))
    lines.push(when ? `${capital(when)}: ${open}` : capital(open))
  }
  return { lines, raw: false }
}

/** Los tres sitios donde se apunta un teléfono, sin repetir y sin lo que no lo parezca. */
export function readPhones(tags: Record<string, string>): string[] {
  const found = new Map<string, string>()
  for (const phone of ['phone', 'contact:phone', 'contact:mobile', 'mobile'].flatMap((tag) => (tags[tag] ?? '').split(/[;,/]/)).map((text) => text.trim())) {
    const digits = phone.replace(/\D/g, '')
    if (/^\+?[\d\s().-]+$/.test(phone) && digits.length >= 6) found.set(digits.slice(-9), found.get(digits.slice(-9)) ?? phone)
  }
  return [...found.values()]
}

export function readDetails(elements: { type?: string; id?: number; tags?: Record<string, string> }[], place: Place): BusinessDetails {
  const exact = osmElement(place.id)
  const isExact = ({ type, id }: { type?: string; id?: number }) => id === exact?.id && type?.slice(0, 3) === exact?.type.slice(0, 3)
  // Un número reutilizado para otra cosa no vale: el nombre tiene que ser el mismo si lo tiene.
  const own = elements.find((element) => isExact(element) && (!element.tags?.name || element.tags.name === place.name)) ?? elements.find(({ tags }) => tags?.name === place.name)
  const tags = own?.tags ?? {}
  const { lines, raw } = readHours(tags.opening_hours ?? '')
  return { hours: lines, rawHours: raw, phones: readPhones(tags).slice(0, 2) }
}

const known = new Map<number, BusinessDetails>()

/** Solo se pregunta por el negocio tocado; la posición del coche no se manda. */
export async function loadDetails(place: Place, signal: AbortSignal): Promise<BusinessDetails> {
  const saved = known.get(place.id)
  if (saved) return saved
  let failure: unknown = new Error('Sin respuesta')
  for (const endpoint of overpassEndpoints()) {
    const attempt = new AbortController()
    const stop = () => attempt.abort()
    const timer = window.setTimeout(stop, TIMEOUT_MS)
    signal.addEventListener('abort', stop)
    try {
      const response = await fetch(endpoint, {
        method: 'POST', signal: attempt.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(detailsQuery(place))}`,
      })
      if (!response.ok) throw new Error(`Overpass respondió ${response.status}`)
      const { elements = [], remark } = await response.json() as { elements?: Parameters<typeof readDetails>[0]; remark?: string }
      // Al cortar por tiempo contesta bien pero vacío: no es que no haya datos.
      if (!elements.length && remark) throw new Error(remark)
      const details = readDetails(elements, place)
      known.set(place.id, details)
      return details
    } catch (error) {
      if (signal.aborted) throw error
      failure = error
    } finally {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }
  throw failure
}
