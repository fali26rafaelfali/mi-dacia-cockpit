import { expect, test } from 'vitest'
import { arrivalMessage, whatsappLink } from './shareArrival'

test('dice a dónde se va, a qué hora se llega y que no cuenta el tráfico ni las paradas', () => {
  const trip = { destination: 'Estepona', arrivalTime: '18:45', remainingKm: 23.42, stops: 0 }
  expect(arrivalMessage(trip)).toBe('Voy hacia Estepona. Llego sobre las 18:45: me quedan 23,4 km. La hora la calcula el navegador, sin contar el tráfico.')
  expect(arrivalMessage({ ...trip, stops: 1 })).toContain('Antes hago una parada, que no está contada.')
  expect(arrivalMessage({ ...trip, stops: 2 })).toContain('Antes hago 2 paradas, que no están contadas.')
})

test('el enlace de WhatsApp lleva el mensaje entero y ningún número', () => {
  const link = new URL(whatsappLink('Llego a las 18:45 & 5 min'))
  expect(link.origin + link.pathname).toBe('https://wa.me/')
  expect(link.searchParams.get('text')).toBe('Llego a las 18:45 & 5 min')
})
