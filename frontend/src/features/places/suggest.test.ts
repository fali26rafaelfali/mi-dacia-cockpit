import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const NEAR = [-5.3495, 36.1688] as const
const feature = (properties: object, lon = -5.3, lat = 36.2) => ({ properties: { countrycode: 'ES', country: 'España', osm_key: 'shop', osm_value: 'yes', type: 'house', ...properties }, geometry: { coordinates: [lon, lat] } })
const town = { osm_key: 'boundary', osm_value: 'administrative', type: 'city', state: 'Andalucía' }
let asked: URLSearchParams[] = []
let answer: () => Response
let suggest: typeof import('./suggest')

beforeEach(async () => {
  asked = []
  // Lo recordado y el descanso tras un fallo viven en el módulo.
  vi.resetModules()
  suggest = await import('./suggest')
  vi.stubGlobal('fetch', async (url: string) => { asked.push(new URLSearchParams(url.split('?')[1])); return answer() })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const ask = (query: string) => suggest.suggestPlaces(query, NEAR, new AbortController().signal)

test('salen el pueblo y lo que cumple todo lo escrito, sin otros países ni parecidos', async () => {
  answer = () => new Response(JSON.stringify({ features: [
    feature({ name: 'Calle Puerto Inventado', osm_key: 'highway', city: 'Algeciras' }),
    feature({ name: 'Inventado Club', city: 'Pueblo', street: 'Calle Mayor', housenumber: '3' }),
    feature({ ...town, name: 'Inventado' }, -4.8), feature({ ...town, name: 'Inventado', osm_key: 'place', osm_value: 'city', type: 'district', city: 'Inventado' }, -4.88),
    feature({ name: 'Inventado', countrycode: 'IT' }), feature({ name: 'Otra cosa' }),
  ] }))
  // El punto del pueblo es el del casco, no el del término municipal.
  expect(await ask('invent')).toEqual([
    { label: 'Inventado', address: 'Andalucía', coordinate: [-4.88, 36.2] },
    { label: 'Inventado Club', address: 'Calle Mayor 3 · Pueblo', coordinate: [-5.3, 36.2] },
    { label: 'Calle Puerto Inventado', address: 'Algeciras', coordinate: [-5.3, 36.2] },
  ])
  expect((await ask('inventado algeciras')).map(({ label }) => label)).toEqual(['Calle Puerto Inventado'])
  // Otro portal no vale: para eso está Buscar.
  expect((await ask('calle mayor 3 pueblo')).map(({ label }) => label)).toEqual(['Inventado Club'])
  expect(await ask('calle mayor 30 pueblo')).toEqual([])
})

test('el nombre va antes que el pueblo: primero la calle que se pide y no la que se llama como el pueblo', async () => {
  answer = () => new Response(JSON.stringify({ features: [
    feature({ name: 'Calle Villa Nueva', osm_key: 'highway', city: 'Puerto Largo' }), feature({ name: 'Calle Largo (Barrio)', osm_key: 'highway', city: 'Villa Nueva' }),
    feature({ name: 'Calle Largo', osm_key: 'highway', city: 'Villa Nueva' }),
  ] }))
  const [first] = await ask('calle largo villa nueva')
  expect(first).toMatchObject({ label: 'Calle Largo', address: 'Villa Nueva' })
})

test('la ciudad va antes que un barrio o una tienda con justo ese nombre, y las tiendas antes que las calles que lo llevan', async () => {
  answer = () => new Response(JSON.stringify({ features: [
    feature({ name: 'Inventoria' }), feature({ name: 'Inventoria', osm_key: 'place', osm_value: 'neighbourhood', type: 'locality', city: 'Pueblo' }),
    feature({ name: 'Calle Inventoria', osm_key: 'highway', city: 'Pueblo' }), feature({ ...town, name: 'Inventoria-Gazteiz', osm_key: 'place', osm_value: 'city' }, -2.7, 42.8),
  ] }))
  const labels = (await ask('inventoria')).map(({ label }) => label)
  expect(labels[0]).toBe('Inventoria-Gazteiz')
  expect(labels.at(-1)).toBe('Calle Inventoria')
})

test('no manda dónde está el coche ni repite la misma pregunta', async () => {
  answer = () => new Response('{"features":[]}')
  await ask('inventado')
  await ask('Inventado ')
  expect(asked).toHaveLength(1)
  expect([asked[0].get('lon'), asked[0].get('lat')]).toEqual(['-5.25', '36.25'])
  for (const text of ['in', 'la', 'farmacia', 'gasolinera cercana']) expect(await ask(text)).toEqual([])
  expect(asked).toHaveLength(1)
})

test('si el servicio falla se le deja descansar y no molesta', async () => {
  vi.useFakeTimers()
  answer = () => new Response('<html>', { status: 429 })
  expect(await ask('inventado')).toEqual([])
  expect(await ask('inventados')).toEqual([])
  expect(asked).toHaveLength(1)
  vi.advanceTimersByTime(31_000)
  answer = () => new Response(JSON.stringify({ features: [feature({ name: 'Inventados' })] }))
  expect(await ask('inventados')).toHaveLength(1)
})
