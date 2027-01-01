import type { Map as MapLibreMap } from 'maplibre-gl'
import { expect, test } from 'vitest'
import { GROUND_TILES } from './groundTiles'
import { installStreetSurface, scaleStreetSurface } from './streetSurface'

function fakeMap() {
  const order = ['road_minor_casing', 'road_minor', GROUND_TILES, 'road_motorway', 'bridge_motorway', 'building-3d']
  const images = new Set<string>()
  const layers = new Map<string, { filter: unknown }>()
  const widths = new Map<string, unknown[]>()
  const map = {
    getLayersOrder: () => [...order], getLayer: (id: string) => layers.get(id),
    hasImage: (id: string) => images.has(id), addImage: (id: string) => images.add(id),
    addLayer: (layer: { id: string; filter: unknown }, before: string) => { order.splice(order.indexOf(before), 0, layer.id); layers.set(layer.id, layer) },
    setPaintProperty: (id: string, _name: string, value: unknown[]) => widths.set(id, value),
  }
  return { map: map as unknown as MapLibreMap, order, widths }
}

test('el suelo del campo tapa las aceras, y las líneas quedan bajo los puentes y los edificios', () => {
  const { map, order } = fakeMap()
  installStreetSurface(map, 'openmaptiles', 'building-3d')
  const at = (id: string) => order.indexOf(id)
  expect(at('acera')).toBeGreaterThanOrEqual(0)
  expect(at('acera')).toBeLessThan(at(GROUND_TILES))
  expect(at('calzada-borde')).toBeGreaterThan(at('road_motorway'))
  expect(at('calzada-borde')).toBeLessThan(at('calzada-firme'))
  expect(at('calzada-grano')).toBeLessThan(at('bridge_motorway'))
  expect(at('calzada-borde-puente')).toBeGreaterThan(at('bridge_motorway'))
  expect(at('calzada-firme-puente')).toBeLessThan(at('building-3d'))
})

test('la acera sobresale de la calle y la línea del borde asoma por fuera del firme', () => {
  const { map, widths } = fakeMap()
  installStreetSurface(map, 'openmaptiles', 'building-3d')
  scaleStreetSurface(map, 36.2)
  const width = (id: string, kind: string) => {
    const match = widths.get(id)!.at(-1) as unknown[]
    return match[match.indexOf(kind) + 1] as number
  }
  expect(width('acera', 'primary')).toBeGreaterThan(width('calzada-grano', 'primary'))
  expect(width('calzada-borde', 'primary')).toBeGreaterThan(width('calzada-firme', 'primary'))
  expect(width('calzada-borde', 'primary')).toBeLessThan(width('calzada-grano', 'primary'))
})
