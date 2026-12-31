import { expect, test } from 'vitest'
import { CAPITALS, capitalOf } from './capitals'
import { fitsQuery } from './suggest'

test('la provincia lleva a su capital, con o sin tildes y con sus artículos', () => {
  expect(['Álava', 'alava', 'la rioja', 'Asturias', 'vizcaya'].map((query) => capitalOf(query)?.label)).toEqual(['Vitoria-Gasteiz', 'Vitoria-Gasteiz', 'Logroño', 'Oviedo', 'Bilbao'])
  // Un negocio o una calle que lleva el nombre de la provincia no es la provincia.
  expect(['calle álava', 'inventado', ''].map(capitalOf)).toEqual([undefined, undefined, undefined])
})

test('son 47, sin repetir y todas en la península', () => {
  expect(new Set(CAPITALS.map(({ label }) => label)).size).toBe(47)
  for (const { coordinate: [longitude, latitude] } of CAPITALS) {
    expect(longitude).toBeGreaterThan(-9.3)
    expect(longitude).toBeLessThan(3.4)
    expect(latitude).toBeGreaterThan(36)
    expect(latitude).toBeLessThan(43.8)
  }
})

test('salen al escribir la ciudad o su provincia', () => {
  const offered = (query: string) => CAPITALS.filter((place) => fitsQuery(query, place)).map(({ label }) => label)
  expect(offered('vitoria')).toEqual(['Vitoria-Gasteiz'])
  expect(offered('álav')).toEqual(['Vitoria-Gasteiz'])
  expect(offered('la coruña')).toEqual(['A Coruña'])
  expect(offered('calle burgos')).toEqual([])
})
