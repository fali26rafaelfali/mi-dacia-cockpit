import { afterEach, expect, test, vi } from 'vitest'
import { areaAround, isNearbyService, missingNumber, parseSearch, searchPlaces, SERVICE_KINDS } from './search'
import { SEARCHES } from './places'

const LA_LINEA = [-5.3495, 36.1688] as const
const result = (patch: object) => ({ name: '', addresstype: 'road', lat: '36.2', lon: '-5.3', ...patch })

test('todo lo que se ofrece como botón se busca por lo que es', () => {
  expect([...SERVICE_KINDS, ...SEARCHES].filter((kind) => !isNearbyService(kind))).toEqual([])
})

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

test('sale lo que se ha pedido, no lo primero que pille más cerca', () => {
  const airport = { category: 'aeroway', type: 'aerodrome', addresstype: 'aeroway' }
  const found = parseSearch([
    result({ ...airport, name: 'Aeródromo de Ronda', lat: '36.6', address: { town: 'Ronda', province: 'Málaga' } }),
    result({ ...airport, name: 'Aeropuerto de Málaga - Costa del Sol', lat: '36.9', address: { city: 'Málaga', province: 'Málaga' } }),
  ], LA_LINEA, 'aeropuerto de malaga')
  expect(found[0].label).toBe('Aeropuerto de Málaga - Costa del Sol')
})

test('una calle partida en trozos sale una vez, y dos tiendas del mismo nombre salen las dos', () => {
  const street = { category: 'highway', type: 'residential', name: 'Avenida de España', address: { road: 'Avenida de España', town: 'Estepona' } }
  const shop = { category: 'shop', type: 'supermarket', addresstype: 'shop', name: 'Mercadona', address: { town: 'Estepona' } }
  const found = parseSearch([result({ ...street, lat: '36.21' }), result({ ...street, lat: '36.20' }), result({ ...street, lat: '36.22', address: { road: 'Avenida de España', town: 'Casares' } }), result({ ...shop, lat: '36.30' }), result({ ...shop, lat: '36.35' })], LA_LINEA)
  expect(found.map(({ label, address, coordinate }) => `${label} ${address} ${coordinate[1]}`)).toEqual(['Avenida de España Estepona 36.2', 'Avenida de España Casares 36.22', 'Mercadona Estepona 36.3', 'Mercadona Estepona 36.35'])
})

test('ni paradas de autobús ni la provincia repetida, y fuera de España se dice el país', () => {
  const found = parseSearch([
    result({ name: 'Hospital (Calle Inventada)', type: 'bus_stop', lat: '36.17' }),
    result({ name: 'Lisboa', category: 'boundary', addresstype: 'city', lat: '38.7', address: { city: 'Lisboa', country: 'Portugal' } }),
    result({ name: 'Lisboa', category: 'boundary', addresstype: 'county', lat: '39', address: { county: 'Lisboa', country: 'Portugal' } }),
  ], LA_LINEA, 'lisboa')
  expect(found).toEqual([{ label: 'Lisboa', address: 'Portugal', coordinate: [-5.3, 38.7] }])
  // Si solo hay paradas, es que se buscaba una.
  expect(parseSearch([result({ name: 'Parada', type: 'bus_stop' })], LA_LINEA, 'parada')).toHaveLength(1)
})

test('una ciudad que también es país o provincia sale una vez, y lo que se llama igual lejos va detrás', () => {
  const twice = parseSearch([
    result({ name: 'Gibraltar', addresstype: 'country', lat: '36.10', address: { country: 'Gibraltar' } }),
    result({ name: 'Gibraltar', addresstype: 'city', lat: '36.14', address: { city: 'Gibraltar', country: 'Gibraltar' } }),
  ], LA_LINEA, 'gibraltar')
  expect(twice.map(({ coordinate }) => coordinate[1])).toEqual([36.14])
  // El término municipal viene primero, pero hay que ir al casco.
  const town = { name: 'Pueblo', addresstype: 'city', address: { city: 'Pueblo', province: 'Málaga' } }
  const centre = parseSearch([result({ ...town, category: 'boundary', lon: '-4.80' }), result({ ...town, category: 'place', lon: '-4.88' })], LA_LINEA, 'pueblo')
  expect(centre.map(({ coordinate }) => coordinate[0])).toEqual([-4.88])
  // uno de Salamanca se llama «Restaurante Estepona»
  const food = { category: 'amenity', type: 'restaurant', addresstype: 'amenity' }
  const found = parseSearch([
    result({ ...food, name: 'Restaurante Estepona', lat: '40.7', address: { village: 'Vecinos' } }),
    result({ ...food, name: 'Restaurante Inventado', lat: '36.4', address: { town: 'Estepona' } }),
  ], LA_LINEA, 'restaurante estepona')
  expect(found.map(({ label }) => label)).toEqual(['Restaurante Inventado', 'Restaurante Estepona'])
})

test('unas coordenadas pegadas valen como destino sin preguntar a nadie', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const { signal } = new AbortController()
  for (const text of ['36.5123, -5.1234', '(36.5123 -5.1234)', '36,5123; -5,1234']) expect(await searchPlaces(text, LA_LINEA, signal)).toEqual([{ label: 'Punto 36.5123, -5.1234', coordinate: [-5.1234, 36.5123] }])
  expect(request).not.toHaveBeenCalled()
})

test('«farmacia» busca las de alrededor, y «parking en un pueblo» las de ese pueblo', async () => {
  const asked: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URLSearchParams(url.split('?')[1])
    asked.push(params)
    return new Response(JSON.stringify(params.get('q')!.startsWith('[') ? [result({ address: { road: 'Calle Inventada', town: 'Estepona' } })] : []))
  })
  const { signal } = new AbortController()
  const [pharmacy] = await searchPlaces('Farmacia más cercana', LA_LINEA, signal)
  expect(pharmacy).toMatchObject({ label: 'Farmacia', address: 'Calle Inventada · Estepona' })
  expect(asked.map((params) => [params.get('q'), params.get('bounded')])).toEqual([['[amenity=pharmacy]', '1']])
  // Unos 10 km alrededor de un punto redondeado: tampoco aquí se manda la posición del coche.
  expect(asked[0].get('viewbox')).toBe('-5.45,36.25,-5.25,36.05')
  await searchPlaces('parking en Estepona', LA_LINEA, signal)
  expect(asked.slice(1).map((params) => params.get('q'))).toEqual(['parking en Estepona', '[amenity=parking] estepona'])
})
