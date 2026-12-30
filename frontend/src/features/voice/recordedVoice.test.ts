import { afterEach, expect, test, vi } from 'vitest'
import { recordedGuidance } from '../map/navigation'
import type { RouteManeuver } from '../map/types'
import { phrasesToRecord } from './phrases'
import { loadRecordedVoice, readVoice } from './recordedVoice'

afterEach(() => vi.unstubAllGlobals())

test('cada frase sale de su trozo de la grabación', async () => {
  const voice = readVoice({ type: 'audio/ogg', credit: 'Voz de prueba', phrases: { 'Ahora, gira a la derecha': [3, 4], 'Tu destino está justo delante': [7, 2] } }, new Blob(['abcDEFGhi']))
  const clip = voice.clip('Ahora, gira a la derecha')!
  expect([clip.size, clip.type]).toEqual([4, 'audio/ogg'])
  expect(voice.clip('Tu destino está justo delante')?.size).toBe(2)
  expect(voice.clip('Circulas por Cuenca')).toBeNull()
  expect(voice.clip('toString')).toBeNull()
  expect(voice.credit).toBe('Voz de prueba')
})

test('sin grabación o sin red no hay voz grabada, y no falla', async () => {
  const { signal } = new AbortController()
  vi.stubGlobal('fetch', async () => new Response('No está', { status: 404 }))
  expect(await loadRecordedVoice(signal)).toBeNull()
  vi.stubGlobal('fetch', async () => { throw new TypeError('sin red') })
  expect(await loadRecordedVoice(signal)).toBeNull()
  // Algunos servidores contestan con la página de la app a lo que no encuentran.
  vi.stubGlobal('fetch', async () => new Response('<!doctype html>'))
  expect(await loadRecordedVoice(signal)).toBeNull()
})

// Sin grabación en `public` la app funciona igual, con la voz de la tablet.
const [pack] = Object.values(import.meta.glob<string>('/public/voz.json', { query: '?raw', import: 'default', eager: true }))
test.skipIf(!pack)('la grabación trae todas las frases de la lista, una detrás de otra', () => {
  const { phrases } = JSON.parse(pack) as { phrases: Record<string, [number, number]> }
  expect(phrasesToRecord().filter((phrase) => !Object.hasOwn(phrases, phrase))).toEqual([])
  let end = 0
  for (const [start, length] of Object.values(phrases)) {
    expect(start).toBe(end)
    expect(length).toBeGreaterThan(2000)
    end += length
  }
})

test('la lista para grabar incluye cualquier giro a cualquier distancia', () => {
  const phrases = new Set(phrasesToRecord())
  const types = ['turn', 'new name', 'continue', 'end of road', 'fork', 'merge', 'on ramp', 'off ramp', 'roundabout', 'rotary', 'arrive']
  const modifiers = ['left', 'right', 'sharp left', 'sharp right', 'slight left', 'slight right', 'straight', 'uturn']
  for (const type of types) for (const modifier of modifiers) for (const exit of type === 'roundabout' ? [undefined, 1, 2, 3, 4, 5, 6] : [undefined]) {
    const maneuver: RouteManeuver = { type, modifier, exit, roadName: 'Calle Sol', distanceM: 0, coordinate: [0, 0] }
    const said = [recordedGuidance('now', maneuver, 10)]
    for (let distanceM = 20; distanceM <= 500; distanceM += 15) said.push(recordedGuidance('near', maneuver, distanceM))
    for (let distanceM = 120; distanceM < 300_000; distanceM *= 1.1) said.push(recordedGuidance('far', maneuver, distanceM))
    expect(said.filter((phrase) => !phrases.has(phrase))).toEqual([])
  }
  expect([...phrases].some((phrase) => /undefined|NaN|Calle/.test(phrase))).toBe(false)
})
