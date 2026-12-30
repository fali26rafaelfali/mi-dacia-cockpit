import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl'
import { expect, test, vi } from 'vitest'
import type { BuildingLayer } from './buildingLayer'
import { installLandscape, putNamesOnGround, setLandscapeWeather, showFromInside, showPhoto } from './landscape'

const STYLE = ['background', 'water', 'landuse_residential', 'demo-route-line', 'building-3d', 'boundary_3', 'highway-name-minor', 'highway-name-major', 'highway-shield-non-us', 'place-city']
const USUAL = ['!', ['has', 'hide_3d']]

/** Un mapa de mentira que solo recuerda el orden de sus capas y sus colores. */
function fakeMap() {
  const order = [...STYLE]
  const own = new Map<string, CustomLayerInterface>()
  const paint = new Map<string, unknown>()
  const visibility = new Map<string, unknown>()
  let filter: unknown = USUAL
  const place = (id: string, before?: string) => order.splice(before ? order.indexOf(before) : order.length, 0, id)
  const map = {
    getLayersOrder: () => [...order],
    getLayer: (id: string) => order.includes(id) ? { id, source: 'mapa' } : undefined,
    addLayer: (layer: CustomLayerInterface, before?: string) => { own.set(layer.id, layer); place(layer.id, before) },
    removeLayer: (id: string) => order.splice(order.indexOf(id), 1),
    moveLayer: (id: string, before?: string) => { order.splice(order.indexOf(id), 1); place(id, before) },
    getFilter: () => filter,
    setFilter: (_: string, value: unknown) => { filter = value },
    setPaintProperty: (layer: string, property: string, value: unknown) => paint.set(`${layer} ${property}`, value),
    setLayoutProperty: (layer: string, _: string, value: unknown) => visibility.set(layer, value), getLayoutProperty: (layer: string) => visibility.get(layer),
    setLight: vi.fn(), setSky: vi.fn(), on: vi.fn(), once: vi.fn(),
  }
  return { map: map as unknown as MapLibreMap, order, own, paint, visibility, filter: () => filter }
}

test('los edificios nuevos van justo encima de los de siempre, que siguen ahí sin dibujar nada', () => {
  const { map, order, filter } = fakeMap()
  installLandscape(map)
  expect(order[0]).toBe('sky-backdrop')
  expect(order.indexOf('building-facades')).toBe(order.indexOf('building-3d') + 1)
  expect(order.indexOf('demo-route-line')).toBeLessThan(order.indexOf('building-3d'))
  expect(filter()).not.toEqual(USUAL)
})

test('si no se pueden dibujar vuelven los de siempre', () => {
  const { map, order, own, filter } = fakeMap()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  installLandscape(map)
  const layer = own.get('building-facades') as BuildingLayer
  layer.onGiveUp('sin WebGL2')
  expect(order).not.toContain('building-facades')
  expect(order).toContain('building-3d')
  expect(filter()).toEqual(USUAL)
  putNamesOnGround(map, true)
  setLandscapeWeather(map, { isDay: true, code: 0, fog: false })
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})

test('con la foto del satélite vuelven los edificios transparentes y no la tapa ningún color del suelo', () => {
  const { map, visibility, filter } = fakeMap()
  installLandscape(map)
  const hidden = filter()
  showPhoto(map, true)
  expect(filter()).toEqual(USUAL)
  expect(visibility.get('landuse_residential')).toBe('none')
  expect(visibility.has('water')).toBe(false)
  showPhoto(map, false)
  expect(filter()).toEqual(hidden)
  expect(visibility.get('landuse_residential')).toBe('visible')
})

test('en Paisaje los nombres de calle quedan detrás de las casas y al salir vuelven a su sitio', () => {
  const { map, order } = fakeMap()
  installLandscape(map)
  const usual = [...order]
  putNamesOnGround(map, true)
  expect(order.indexOf('highway-name-major')).toBeLessThan(order.indexOf('building-facades'))
  expect(order.indexOf('highway-name-minor')).toBeGreaterThan(order.indexOf('demo-route-line'))
  putNamesOnGround(map, false)
  expect(order).toEqual(usual)
})

test('de noche se oscurece el suelo y se aclara la ruta', () => {
  const { map, paint } = fakeMap()
  installLandscape(map)
  setLandscapeWeather(map, { isDay: true, code: 0, fog: false })
  const [ground, route] = [paint.get('background background-color'), paint.get('demo-route-line line-color')]
  expect(route).toBe('#1f86f5')
  setLandscapeWeather(map, { isDay: false, code: 0, fog: false })
  expect(paint.get('background background-color')).not.toBe(ground)
  expect(paint.get('demo-route-line line-color')).not.toBe(route)
})

test('desde dentro del coche los edificios se dibujan enteros, y al salir vuelven a como estaban', () => {
  const { map, own } = fakeMap()
  // Sin edificios instalados no pasa nada.
  expect(() => showFromInside(map, true)).not.toThrow()
  installLandscape(map)
  const layer = own.get('building-facades') as BuildingLayer
  const setInside = vi.spyOn(layer, 'setInside')
  showFromInside(map, true)
  expect(setInside).toHaveBeenLastCalledWith(true)
  showFromInside(map, false)
  expect(setInside).toHaveBeenLastCalledWith(false)
})
