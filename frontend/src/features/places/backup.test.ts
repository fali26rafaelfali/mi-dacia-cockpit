import { afterEach, expect, test, vi } from 'vitest'
import { isOnlySimilar, isStreetAddress, searchBackup } from './backup'

const LA_LINEA = [-5.3495, 36.1688] as const
const wiki = (title: string, lat: number, lon: number, description?: string) => ({ title, description, coordinates: [{ lat, lon, globe: 'earth' }] })

/** Respuestas inventadas de los dos servicios; devuelve lo que se ha preguntado a cada uno. */
const answer = (pages: object[] | null, candidates: object[] | null) => {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const { hostname } = new URL(url)
    asked.push(hostname)
    const list = hostname === 'es.wikipedia.org' ? pages && { query: { pages } } : candidates
    if (!list) throw new TypeError('sin red')
    return new Response(JSON.stringify(list))
  })
  return asked
}
const search = (query: string) => searchBackup(query, LA_LINEA, new AbortController().signal)

afterEach(() => { vi.unstubAllGlobals() })

test('un monumento sale aunque en el mapa tenga otro nombre, y no se cuelan los que solo comparten «Basílica de San»', async () => {
  answer([
    wiki('Basílica de San Inventado (Pueblo)', 42.3, -3.7, 'iglesia de Burgos'),
    wiki('Basílica de San Pedro', 41.9, 2.4), wiki('Pueblo (Burgos)', 42.3, -3.7), { title: 'Inventado (santo)' },
  ], [])
  const query = 'Basílica de San Otro y San Inventado'
  const found = await search(query)
  expect(found).toEqual([{ label: 'Basílica de San Inventado', address: 'Pueblo · Iglesia de Burgos', coordinate: [-3.7, 42.3] }])
  expect(isOnlySimilar(query, found)).toBe(true)
  expect(isOnlySimilar('basílica san inventado', found)).toBe(false)
  expect(isOnlySimilar(query, [])).toBe(false)
  expect(await search('Basílica de San Nadie')).toEqual([])
})

test('lo de fuera de la zona y lo de otros planetas no sale', async () => {
  answer([wiki('Torre Inventada (Roma)', 41.9, 12.4), { title: 'Torre Inventada (Marte)', coordinates: [{ lat: 40, lon: -3, globe: 'mars' }] }], [])
  expect(await search('Torre Inventada')).toEqual([])
})

test('una dirección no se manda a Wikipedia, y la misma calle de otro pueblo no vale', async () => {
  const asked = answer([], [
    { address: 'AVENIDA DE LA PRUEBA 40, Espiel', muni: 'Espiel', province: 'Córdoba', lat: 38.1, lng: -5 },
    { address: 'AVENIDA DE LA PRUEBA 40, Estepona', muni: 'Estepona', province: 'Málaga', lat: 36.4, lng: -5.1 },
  ])
  expect(await search('Avenida de la Prueba 40, Estepona')).toEqual([{ label: 'Avenida de la Prueba 40', address: 'Estepona (Málaga)', coordinate: [-5.1, 36.4] }])
  expect(asked).toEqual(['www.cartociudad.es'])
  expect(await search('Avenida de la Prueba 40, Marbella')).toEqual([])
  expect(['C/ Prueba', 'calle prueba', 'Los Pinos 12'].every(isStreetAddress)).toBe(true)
  expect(['Castillo de la Prueba', 'Cala Prueba', 'Camping Prueba'].some(isStreetAddress)).toBe(false)
})

test('de CartoCiudad: nombres legibles, el idioma que se ha escrito y sin lo que viene sin punto', async () => {
  answer([], [
    { address: 'CALLE HOSPITAL INVENTADO, Lugo', muni: 'Lugo', province: 'Lugo', lat: 0, lng: 0 },
    { address: 'HOSPITAL INVENTADO DE LA COSTA, Barrio (Pueblo)', muni: 'Pueblo', province: 'Cádiz', lat: 36.18, lng: -5.43 },
  ])
  expect(await search('hospital inventado')).toEqual([{ label: 'Hospital Inventado de la Costa', address: 'Barrio, Pueblo (Cádiz)', coordinate: [-5.43, 36.18] }])
  answer([], [{ address: 'Asmatutako Basilika/Basílica Inventada (Pamplona)', muni: 'Pamplona', province: 'Navarra/Nafarroa', lat: 42.3, lng: -3.7 }])
  expect((await search('Basílica Inventada'))[0]).toMatchObject({ label: 'Basílica Inventada', address: 'Pamplona (Navarra/Nafarroa)' })
})

test('el mismo sitio en los dos sale una vez, y si uno no contesta vale el otro', async () => {
  const castle = { address: 'Castillo Inventado (Manilva)', muni: 'Manilva', province: 'Málaga', lat: 36.351, lng: -5.233 }
  answer([wiki('Castillo Inventado', 36.3512, -5.2331, 'castillo en Manilva')], [castle])
  expect(await search('castillo inventado manilva')).toHaveLength(1)
  answer(null, [castle])
  expect(await search('castillo inventado manilva')).toHaveLength(1)
  answer(null, null)
  expect(await search('castillo inventado manilva')).toEqual([])
  const asked = answer([], [castle])
  expect(await search('farmacia cercana')).toEqual([])
  expect(asked).toEqual([])
})
