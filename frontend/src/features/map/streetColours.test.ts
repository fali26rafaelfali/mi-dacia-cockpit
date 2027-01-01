import type { Map as MapLibreMap } from 'maplibre-gl'
import { expect, test } from 'vitest'
import { dressStreets, streetAtNight } from './streetColours'

const brightness = (hex: string) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0)

function fakeMap() {
  const layers: { id: string; type: string; 'source-layer'?: string }[] = [
    { id: 'road_motorway', type: 'line', 'source-layer': 'transportation' }, { id: 'road_minor', type: 'line', 'source-layer': 'transportation' },
    { id: 'road_minor_casing', type: 'line', 'source-layer': 'transportation' }, { id: 'road_major_rail', type: 'line', 'source-layer': 'transportation' },
    { id: 'demo-route-line', type: 'line' }, { id: 'boundary_3', type: 'line', 'source-layer': 'boundary' },
  ]
  const paint: Record<string, unknown> = {
    road_motorway: ['interpolate', ['linear'], ['zoom'], 5, 'hsl(26, 87%, 62%)', 6, '#fc8'], road_minor: '#fff', road_minor_casing: '#cfcdca', road_major_rail: '#bbb', 'demo-route-line': '#1f86f5', boundary_3: '#9e9cab',
  }
  let changes = 0
  const map = { getStyle: () => ({ layers }), getPaintProperty: (id: string) => paint[id], setPaintProperty: (id: string, _: string, value: unknown) => { paint[id] = value; changes += 1 } }
  return { map: map as unknown as MapLibreMap, layers, paint, changes: () => changes }
}

test('de noche se oscurecen los colores de dentro de una expresión sin tocar lo demás', () => {
  const [name, curve, zoom, low, , high, last] = streetAtNight(['interpolate', ['linear'], ['zoom'], 5, 'hsl(26, 87%, 62%)', 6, '#fc8']) as [string, string[], string[], number, string, number, string]
  expect([name, curve, zoom, low, high]).toEqual(['interpolate', ['linear'], ['zoom'], 5, 6])
  expect(brightness(last)).toBeLessThan(brightness('#ffcc88') * .75)
  expect(streetAtNight({ base: 1.2, stops: [[5, '#ffffff']] })).toEqual({ base: 1.2, stops: [[5, streetAtNight('#ffffff')]] })
  expect(streetAtNight('hsl(0, 0%, 100%)')).toBe(streetAtNight('#fff'))
  expect(streetAtNight('rgba(255, 255, 255, .5)')).toBe(`${streetAtNight('#fff') as string}80`)
  expect(streetAtNight(['match', ['get', 'class'], 'minor', '#c2bbaf', '#ffffff'])).toEqual(['match', ['get', 'class'], 'minor', streetAtNight('#c2bbaf'), streetAtNight('#ffffff')])
})

test('las calles se apagan de noche y por la mañana vuelven, sin tocar la ruta ni los límites', () => {
  const { map, paint, changes } = fakeMap()
  dressStreets(map, { night: false })
  expect(paint.road_minor_casing).toEqual(['interpolate', ['linear'], ['zoom'], 14.6, '#cfcdca', 15.6, '#8d877d'])
  // El que ya cambiaba con el zoom sigue siendo un solo cambio, con las paradas en orden.
  expect((paint.road_motorway as unknown[]).slice(0, 9)).toEqual(['interpolate', ['linear'], ['zoom'], 5, 'hsl(26, 87%, 62%)', 6, '#fc8', 14.6, '#fc8'])
  const day = { ...paint }
  dressStreets(map, { night: true })
  expect(brightness((paint.road_minor as string[])[4])).toBeLessThan(brightness('#ffffff') * .75)
  expect(paint.road_motorway).not.toEqual(day.road_motorway)
  expect([paint['demo-route-line'], paint.boundary_3]).toEqual([day['demo-route-line'], day.boundary_3])
  // Con cada cambio de luz se vuelve a llamar: si sigue siendo de noche no se repinta nada.
  const before = changes()
  dressStreets(map, { night: true })
  expect(changes()).toBe(before)
  dressStreets(map, { night: false })
  expect(paint).toEqual(day)
})

test('de cerca las calles son de asfalto, más oscuro en las principales; las vías del tren no cambian', () => {
  const { map, paint } = fakeMap()
  dressStreets(map, { night: false })
  const near = (id: string) => ((paint[id] as unknown[]).at(-1) as string[]).at(-1)!
  expect(brightness(near('road_motorway'))).toBeLessThan(brightness(near('road_minor')))
  expect(brightness(near('road_minor'))).toBeLessThan(brightness('#808080'))
  expect(paint.road_major_rail).toBe('#bbb')
})

test('las capas que se añaden después también se oscurecen', () => {
  const { map, layers, paint } = fakeMap()
  dressStreets(map, { night: true })
  layers.push({ id: 'lane-centre', type: 'line', 'source-layer': 'transportation' })
  paint['lane-centre'] = '#ffffff'
  dressStreets(map)
  expect(paint['lane-centre']).toBe(streetAtNight('#ffffff'))
})
