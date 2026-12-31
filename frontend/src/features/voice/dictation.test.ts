import { expect, test } from 'vitest'
import { dictationProblem, spokenDestination } from './dictation'

test.each([
  ['Estepona', 'Estepona'],
  ['llévame a Estepona', 'Estepona'],
  ['Llévame a La Línea', 'La Línea'],
  ['quiero ir a Los Barrios por favor', 'Los Barrios'],
  ['ir a la calle Real de San Roque', 'calle Real de San Roque'],
  ['a la gasolinera más cercana', 'gasolinera más cercana'],
  ['búscame una farmacia', 'farmacia'],
  ['pon la ruta hasta el hospital de Algeciras.', 'hospital de Algeciras'],
  ['¿Cómo se va al aeropuerto de Málaga?', 'aeropuerto de Málaga'],
  ['oye, vamos a Tarifa', 'Tarifa'],
  // «Irún» empieza como «ir», y «Voy» no es un sitio.
  ['Irún', 'Irún'],
  ['Alcalá de los Gazules', 'Alcalá de los Gazules'],
  ['El Bosque', 'El Bosque'],
])('«%s» busca «%s»', (heard, query) => {
  expect(spokenDestination(heard)).toEqual({ query })
})

test.each([
  ['a casa', 'home'], ['Llévame a casa', 'home'], ['a mi casa', 'home'], ['vamos al trabajo', 'work'], ['Trabajo', 'work'],
])('«%s» es un sitio guardado', (heard, fixed) => {
  expect(spokenDestination(heard).fixed).toBe(fixed)
})

test('un restaurante que se llama Casa algo no es la casa', () => {
  expect(spokenDestination('Casa Bernardo')).toEqual({ query: 'Casa Bernardo' })
})

test('explica por qué no se ha oído, y se calla si lo ha cancelado uno mismo', () => {
  expect(dictationProblem('aborted')).toBeNull()
  expect(dictationProblem('not-allowed')).toContain('permisos')
  expect(dictationProblem('network')).toContain('conexión')
  expect(dictationProblem('otra cosa')).toBeTruthy()
})
