import { afterEach, expect, test, vi } from 'vitest'
import { areaAround, missingNumber, parseSearch, searchPlaces } from './search'

const LA_LINEA = [-5.3495, 36.1688] as const
const result = (patch: object) => ({ name: '', addresstype: 'road', lat: '36.2', lon: '-5.3', ...patch })

test('cada resultado lleva un nombre que se entiende, también los portales', () => {
  const [portal, shop, street] = parseSearch([
    // Un portal no tiene nombre propio y su dirección empieza por el número.
    result({ addresstype: 'place', display_name: '5, Calle Inventada, Estepona, Málaga, España', address: { road: 'Calle Inventada', house_number: '5', town: 'Estepona', province: 'Málaga' } }),
    result({ name: 'Mercadona', addresstype: 'shop', lat: '36.3', address: { road: 'Calle Santa Rita', town: 'San Pedro Alcántara', city: 'Marbella', province: 'Málaga' } }),
    result({ name: 'Calle Real', lat: '36.5', address: { road: 'Calle Real', city: 'Cádiz', province: 'Cádiz' } }),
  ], LA_LINEA)
  expect([portal.label, portal.address]).toEqual(['Calle Inventada 5', 'Estepona (Málaga)'])
  expect([shop.label, shop.address]).toEqual(['Mercadona', 'Calle Santa Rita · San Pedro Alcántara, Marbella (Málaga)'])
  expect([street.label, street.address]).toEqual(['Calle Real', 'Cádiz'])
})

test('primero los pueblos y después lo más cercano; lo que no se entiende se descarta', () => {
  const found = parseSearch([
    result({ name: 'Bar Madrid lejos', lat: '40' }), result({ name: 'Bar Madrid cerca', lat: '36.17' }),
    result({ name: 'Madrid', addresstype: 'locality', lat: '36.4' }), result({ name: 'Madrid', addresstype: 'city', lat: '40.4' }), result({ name: 'Sin posición', lat: undefined }), result({}),
  ], LA_LINEA)
  expect(found.map(({ label }) => label)).toEqual(['Madrid', 'Bar Madrid cerca', 'Madrid', 'Bar Madrid lejos'])
  expect(found[0].coordinate[1]).toBe(40.4)
  expect(parseSearch({ error: 'x' }, LA_LINEA)).toEqual([])
})

test('avisa si ningún resultado lleva el número escrito', () => {
  const found = [{ label: 'Calle Real', address: 'Portal 206 · Estepona', coordinate: LA_LINEA }]
  expect(missingNumber('calle real 100, estepona', found)).toBe('100')
  expect(missingNumber('calle real 20', found)).toBe('20')
  expect(missingNumber('calle real 206', found)).toBeNull()
  expect(missingNumber('calle real 29680', found)).toBeNull()
  expect(missingNumber('calle real 29.680', found)).toBeNull()
  expect(missingNumber('calle real', found)).toBeNull()
})

test('la zona que se manda al buscador no dice dónde está el coche', () => {
  expect(areaAround(LA_LINEA)).toBe('-5.75,36.75,-4.75,35.75')
  // A 20 km de distancia sale exactamente la misma zona.
  expect(areaAround([-5.14, 36.30])).toBe(areaAround(LA_LINEA))
})

afterEach(() => { vi.unstubAllGlobals() })

test('si la calle no tiene ese portal busca la calle, y no pregunta dos veces lo mismo', async () => {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const query = new URLSearchParams(url.split('?')[1]).get('q')!
    asked.push(query)
    return new Response(JSON.stringify(query.includes('20') ? [] : [result({ name: 'Avenida Inventada', address: { town: 'Estepona' } })]))
  })
  const { signal } = new AbortController()
  const startedAt = Date.now()
  const found = await searchPlaces('Avenida Inventada 20, Estepona', LA_LINEA, signal)
  expect(asked).toEqual(['Avenida Inventada 20, Estepona', 'Avenida Inventada, Estepona'])
  // Una consulta por segundo como mucho.
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(950)
  expect(missingNumber('Avenida Inventada 20, Estepona', found)).toBe('20')
  await searchPlaces('avenida inventada 20, estepona', LA_LINEA, signal)
  expect(asked).toHaveLength(2)
})
