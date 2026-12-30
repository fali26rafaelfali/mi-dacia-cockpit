import { expect, test, vi } from 'vitest'
import type { Map } from 'maplibre-gl'
import { LANE_OFFSET_M, laneMeasures, metresToPixels, readZoomWidth, roadStretch, scaleStreets, streetWidthM } from './scale'

const LATITUDE = 36.17
const original = ['interpolate', ['exponential', 1.2], ['zoom'], 13.5, 0, 14, 2.5, 20, 18]

function setup() {
  const layers = [
    { id: 'road_minor', type: 'line', 'source-layer': 'transportation', paint: { 'line-width': original } },
    { id: 'road_major_rail', type: 'line', 'source-layer': 'transportation', paint: { 'line-width': original } },
    { id: 'waterway_river', type: 'line', 'source-layer': 'waterway', paint: { 'line-width': original } },
  ]
  const setPaintProperty = vi.fn((id: string, _name: string, value: unknown[]) => { layers.find((layer) => layer.id === id)!.paint['line-width'] = value as typeof original })
  return { map: { getStyle: () => ({ layers }), setPaintProperty } as unknown as Map, setPaintProperty }
}

test('las calles crecen con el mapa de cerca y siguen viéndose de lejos', () => {
  const { map, setPaintProperty } = setup()
  scaleStreets(map, LATITUDE)
  // Ni el tren ni los ríos.
  expect(setPaintProperty.mock.calls.map(([id]) => id)).toEqual(['road_minor'])
  const width = readZoomWidth(setPaintProperty.mock.calls[0][2])!
  expect(width(20)).toBeCloseTo(metresToPixels(6 * roadStretch(20), 20, LATITUDE), 1)
  expect(width(20)).toBeGreaterThan(90)
  // Siempre crece al acercarse: la calle no late al hacer zoom.
  for (let zoom = 14; zoom < 22; zoom += .1) expect(width(zoom + .1)).toBeGreaterThanOrEqual(width(zoom))
  // De lejos, el grosor del mapa original.
  expect(width(13.5)).toBeLessThan(3)
  expect(width(14)).toBeGreaterThanOrEqual(2.5)
})

test('cambiar de ruta no ensancha las calles cada vez más', () => {
  const { map, setPaintProperty } = setup()
  scaleStreets(map, LATITUDE)
  scaleStreets(map, LATITUDE)
  expect(setPaintProperty.mock.calls[1][2]).toEqual(setPaintProperty.mock.calls[0][2])
})

test('no toca los anchos que no entiende', () => {
  expect(readZoomWidth(['case', ['has', 'x'], 1, 2])).toBeNull()
  expect(readZoomWidth(['interpolate', ['linear'], ['get', 'ancho'], 1, 2, 3, 4])).toBeNull()
  expect(readZoomWidth(undefined)).toBeNull()
  expect(readZoomWidth(original)!(14)).toBe(2.5)
  expect(readZoomWidth(['interpolate', ['linear'], ['zoom'], 10, 1, 12, 3])!(11)).toBe(2)
})

test('cada tipo de vía tiene su ancho', () => {
  expect(streetWidthM('road_motorway')!).toBeGreaterThan(streetWidthM('road_minor')!)
  expect(streetWidthM('road_motorway_link')!).toBeLessThan(streetWidthM('road_motorway')!)
  expect(streetWidthM('bridge_street_casing')!).toBeGreaterThan(streetWidthM('bridge_street')!)
  expect(streetWidthM('road_transit_rail')).toBeNull()
})

test('el coche cabe en su carril a cualquier zoom de conducción y va por la derecha de la calle', () => {
  const lane = laneMeasures(LATITUDE)
  const { map, setPaintProperty } = setup()
  scaleStreets(map, LATITUDE)
  const street = readZoomWidth(setPaintProperty.mock.calls[0][2])!
  for (let zoom = 17; zoom <= 21; zoom += .1) {
    const car = lane.carWidthPx(zoom)
    expect(car).toBeLessThanOrEqual(lane.widthPx(zoom) * .82)
    expect(car).toBeGreaterThanOrEqual(21)
    const shift = metresToPixels(LANE_OFFSET_M, zoom, LATITUDE)
    // Ni se come la acera ni pisa el otro sentido más de lo justo, tampoco en la calle más estrecha.
    if (zoom >= 18) {
      expect(shift + car / 2).toBeLessThan(street(zoom) / 2)
      expect(shift - car / 2).toBeGreaterThan(-street(zoom) * .05)
    }
  }
  // De lejos se mantiene en un tamaño que se distingue.
  expect(lane.carWidthPx(12)).toBe(21)
})
