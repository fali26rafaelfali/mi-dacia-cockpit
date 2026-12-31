import { expect, test } from 'vitest'
import { parsePlaces } from '../../core/storage'
import type { Places, SavedPlace } from '../../core/types'
import { MAX_RECENT, mergePlaces, rememberDestination, setFixedPlace } from './places'

const EMPTY: Places = { home: null, work: null, recent: [] }
const place = (label: string, longitude: number, at = 1): SavedPlace => ({ label, coordinate: [longitude, 36.2], at })
const labels = ({ recent }: Places) => recent.map(({ label }) => label)

test('los últimos destinos no se repiten, van del más nuevo al más antiguo y tienen tope', () => {
  let places = EMPTY
  for (let index = 0; index < 9; index += 1) places = rememberDestination(places, place(`Sitio ${index}`, -5 - index / 10), index)
  expect(labels(places)).toEqual(['Sitio 8', 'Sitio 7', 'Sitio 6', 'Sitio 5', 'Sitio 4', 'Sitio 3'])
  expect(places.recent).toHaveLength(MAX_RECENT)
  // El mismo sitio a unos 9 m: sube al principio con el nombre nuevo.
  places = rememberDestination(places, place('Sitio 5 bis', -5.5001), 20)
  expect(labels(places)).toEqual(['Sitio 5 bis', 'Sitio 8', 'Sitio 7', 'Sitio 6', 'Sitio 4', 'Sitio 3'])
})

test('Casa y Trabajo no salen entre los últimos destinos', () => {
  const visited = rememberDestination(EMPTY, place('Calle Inventada', -5.4), 1)
  const withHome = setFixedPlace(visited, 'home', place('Calle Inventada', -5.4), 2)
  expect(withHome.recent).toEqual([])
  expect(rememberDestination(withHome, place('Casa', -5.4), 3)).toEqual(withHome)
  expect(setFixedPlace(withHome, 'home', null, 4)).toEqual(EMPTY)
})

test('al juntar dos listas gana lo más reciente y no se pierde nada', () => {
  const now: Places = { home: place('Casa nueva', -5.1, 9), work: null, recent: [place('A', -5.2, 8), place('B', -5.3, 5)] }
  const saved: Places = { home: place('Casa vieja', -5.5, 3), work: place('Oficina', -5.6, 3), recent: [place('C', -5.4, 7), place('A de antes', -5.2, 2)] }
  const merged = mergePlaces(now, saved)
  expect([merged.home!.label, merged.work!.label, ...labels(merged)]).toEqual(['Casa nueva', 'Oficina', 'A', 'C', 'B'])
  expect(mergePlaces(merged, saved)).toEqual(merged)
})

test('los pueblos de la copia se suman a los de la tablet; sin cambiarlos no se guarda nada', () => {
  const [north, south, west] = [place('Norte', -5.1), place('Sur', -5.2), place('Oeste', -5.3)].map(({ label, coordinate }) => ({ label, coordinate }))
  const mine: Places = { ...EMPTY, towns: [north, south] }
  expect(mergePlaces(EMPTY, EMPTY)).toEqual(EMPTY)
  expect(mergePlaces(EMPTY, mine).towns).toEqual([north, south])
  expect(mergePlaces(mine, { ...EMPTY, towns: [south, west] }).towns).toEqual([north, south, west])
  // Si no falta ninguno es la misma lista: la copia no cambia nada.
  expect(mergePlaces(mine, { ...EMPTY, towns: [south] }).towns).toBe(mine.towns)
  // Con lo que se busca cerca, igual, sin mirar tildes ni mayúsculas.
  expect(mergePlaces({ ...EMPTY, searches: ['Cafetería'] }, { ...EMPTY, searches: ['cafeteria', 'Mercadona'] }).searches).toEqual(['Cafetería', 'Mercadona'])
  expect(parsePlaces({ searches: ['Farmacia', 5, ' '] }).searches).toEqual(['Farmacia'])
  // Haberlos quitado todos también es una elección.
  expect(parsePlaces({ towns: [] }).towns).toEqual([])
  expect(parsePlaces({ towns: [north, null, { label: 'Sin sitio' }] }).towns).toEqual([north])
  // Ir a un sitio no los borra.
  expect(rememberDestination(mine, west, 1).towns).toBe(mine.towns)
})

test('los datos dañados se descartan sin romper los demás', () => {
  for (const broken of [null, 5, 'x', [], { recent: 'x' }]) expect(parsePlaces(broken)).toEqual(EMPTY)
  expect(parsePlaces({ home: { label: 'Casa', coordinate: ['a', 36], at: 1 }, work: { label: ' ', coordinate: [-5, 36], at: 1 }, recent: [null, { label: 'Fuera', coordinate: [-5, 136], at: 1 }, place('Bien', -5.2)] }))
    .toEqual({ ...EMPTY, recent: [place('Bien', -5.2)] })
})
