import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createBackup } from '../backup/backup'
import { buildDriveRoute } from '../map/route'
import type { Coordinate } from '../map/types'
import { boxAhead, boxCovers, delayAhead, fetchIncidents, incidentsOnRoute, readIncidents, shownIncident, type Incident, type RouteIncident } from './traffic'
import { loadTrafficKey, MONTHLY_LIMIT, saveTrafficKey, spendQuery, usedThisMonth } from './trafficKey'

/** Unos nueve kilómetros rectos hacia el este. */
const EAST = buildDriveRoute([[-5.40, 36.23], [-5.30, 36.23]], 'fallback')
const WEST = buildDriveRoute([[-5.30, 36.23], [-5.40, 36.23]], 'fallback')
const incident = (line: Coordinate[], patch: Partial<Incident> = {}): Incident => ({ kind: 'jam', line, delayS: 240, severe: false, road: 'A-7', ...patch })
const km = (incidents: RouteIncident[]) => incidents.map(({ fromM, toM }) => [Math.round(fromM / 100) / 10, Math.round(toM / 100) / 10])
const answer = (properties: object, geometry: object = { type: 'LineString', coordinates: [[-5.38, 36.23], [-5.36, 36.23]] }) => ({ type: 'Feature', geometry, properties: { iconCategory: 6, magnitudeOfDelay: 2, delay: 240, roadNumbers: ['A-7'], ...properties } })

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

test('cuenta el atasco de este sentido y no el del contrario', () => {
  const jam = incident([[-5.38, 36.23], [-5.36, 36.23]])
  expect(km(incidentsOnRoute(EAST, [jam]))).toEqual([[1.8, 3.6]])
  expect(incidentsOnRoute(WEST, [jam])).toEqual([])
  // La calzada de al lado, a veinte metros, mirando al revés.
  expect(incidentsOnRoute(EAST, [incident([[-5.36, 36.23018], [-5.38, 36.23018]])])).toEqual([])
})

test('lo de otra carretera no cuenta, ni lo de la que solo cruza', () => {
  expect(incidentsOnRoute(EAST, [
    incident([[-5.38, 36.231], [-5.36, 36.231]]),
    incident([[-5.37, 36.22], [-5.37, 36.24]]),
    incident([[-5.37, 36.2299], [-5.37, 36.2301]], { kind: 'accident' }),
  ])).toEqual([])
})

test('el corte de la calle paralela a la autopista no es de la autopista', () => {
  const beside = (metres: number) => incidentsOnRoute(EAST, [incident([[-5.38, 36.23 + metres / 111_195], [-5.378, 36.23 + metres / 111_195]], { kind: 'closed' })]).length
  expect([0, 6, 17, 27].map(beside)).toEqual([1, 1, 0, 0])
})

test('de un atasco que sigue por otra carretera solo se pierde el trozo que se recorre', () => {
  const [found] = incidentsOnRoute(EAST, [incident([[-5.38, 36.23], [-5.36, 36.23], [-5.36, 36.25]], { delayS: 400 })])
  expect(km([found])).toEqual([[1.8, 3.5]])
  expect(found.delayS).toBeGreaterThan(170)
  expect(found.delayS).toBeLessThan(210)
})

test('un accidente puede venir como un solo punto', () => {
  expect(km(incidentsOnRoute(EAST, [incident([[-5.35, 36.23]], { kind: 'accident' })]))).toEqual([[4.5, 4.5]])
  expect(incidentsOnRoute(EAST, [incident([[-5.35, 36.2303]], { kind: 'accident' })])).toEqual([])
})

test('el retraso baja según se pasa, y un accidente con su atasco cuenta una vez', () => {
  const at: Coordinate = [0, 0]
  const on = (fromM: number, toM: number, delayS: number, kind: Incident['kind'] = 'jam'): RouteIncident => ({ kind, fromM, toM, delayS, severe: false, road: '', at })
  const list = [on(1_000, 3_000, 300), on(2_900, 3_000, 200, 'accident'), on(5_000, 6_000, 60)]
  expect(delayAhead(list, 0)).toBe(360)
  expect(delayAhead(list, 2_000)).toBeCloseTo(260)
  expect(delayAhead(list, 4_000)).toBe(60)
  expect(delayAhead(list, 6_000)).toBe(0)
  // Dentro del atasco, lo que se enseña es el accidente de delante.
  expect(shownIncident(list, 1_500, 3_000)).toBe(list[1])
  expect(shownIncident(list, 1_500, 800)).toBe(list[0])
  expect(shownIncident(list, 3_500, 800)).toBeNull()
})

test('de la respuesta quita lo que no retrasa, lo improbable y lo que no se entiende', () => {
  const kinds = (...incidents: unknown[]) => readIncidents({ incidents }).map(({ kind, severe }) => [kind, severe])
  expect(kinds(answer({}), answer({ iconCategory: 1, delay: null }), answer({ iconCategory: 8, magnitudeOfDelay: 4, delay: null }))).toEqual([['jam', false], ['accident', true], ['closed', true]])
  expect(kinds(answer({ delay: 20, magnitudeOfDelay: 1 }), answer({ iconCategory: 9, delay: 0 }), answer({ iconCategory: 4 }), answer({ probabilityOfOccurrence: 'improbable' }), null, answer({}, { type: 'LineString', coordinates: 'x' }), {})).toEqual([])
  expect(readIncidents({ incidents: [answer({ iconCategory: 1 }, { type: 'Point', coordinates: [-5.37, 36.23] })] })[0].line).toEqual([[-5.37, 36.23]])
  expect([null, {}, 'error'].map(readIncidents)).toEqual([[], [], []])
})

test('pregunta por un cuadro con lo que queda, sin la posición exacta', () => {
  const box = boxAhead(EAST, 5_000)
  expect(box).toEqual([-5.36, 36.22, -5.3, 36.24])
  expect(boxCovers(boxAhead(EAST, 0), box)).toBe(true)
  expect(boxCovers(box, boxAhead(EAST, 0))).toBe(false)
  // El viaje más largo cabe en lo que admite TomTom: 10.000 km².
  const [west, south, east, north] = boxAhead(buildDriveRoute([[-5.4, 36.2], [-3.7, 40.4]], 'fallback'), 0)
  expect((east - west) * 111 * Math.cos(south * Math.PI / 180) * (north - south) * 111).toBeLessThan(10_000)
})

test('los fallos se distinguen y nunca llevan la clave', async () => {
  const reply = async (status: number | null) => {
    vi.stubGlobal('fetch', async (url: string) => { if (status === null) throw new TypeError(`fallo en ${url}`); return new Response('{}', { status }) })
    return fetchIncidents('clave-inventada', [0, 0, 1, 1]).then(() => 'bien', (error: Error & { reason: string }) => { expect(String(error)).not.toContain('clave-inventada'); return error.reason })
  }
  expect([await reply(200), await reply(403), await reply(429), await reply(500), await reply(null)]).toEqual(['bien', 'key', 'limit', 'down', 'down'])
})

test('la clave no sale en la copia de seguridad', () => {
  saveTrafficKey('clave-inventada')
  spendQuery(Date.now())
  localStorage.setItem('cockpit_theme', 'light')
  expect(JSON.stringify(createBackup())).toBe('{"cockpit_theme":"light"}')
  saveTrafficKey('')
  expect(loadTrafficKey()).toBe('')
})

test('deja de preguntar al llegar al tope, y el mes siguiente vuelve', () => {
  const january = Date.UTC(2027, 0, 31)
  localStorage.setItem('tomtom_used', JSON.stringify({ month: '2027-01', count: MONTHLY_LIMIT - 1 }))
  expect([spendQuery(january), spendQuery(january), usedThisMonth(january)]).toEqual([true, false, MONTHLY_LIMIT])
  expect([spendQuery(Date.UTC(2027, 1, 1)), usedThisMonth(Date.UTC(2027, 1, 1))]).toEqual([true, 1])
})
