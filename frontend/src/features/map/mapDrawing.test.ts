import { expect, test, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { createDrawing, type Drawn } from './mapDrawing'
import { buildDriveRoute, distanceBetween } from './route'
import { createTrail } from './routeLayers'
import type { Coordinate } from './types'
import { moveCoordinate } from './vehicleMotion'

function fakeMap() {
  const create = () => {
    let features: Drawn[] = []
    return {
      all: () => features,
      setData: vi.fn((data: { features: Drawn[] }) => { features = data.features }),
      updateData: vi.fn(({ remove, add }: { remove: number[]; add: Drawn[] }) => {
        features = [...features.filter(({ id }) => !remove.includes(id) && !add.some((next) => next.id === id)), ...add]
      }),
    }
  }
  const state = { source: create() }
  return { state, create, map: { getSource: () => state.source } as unknown as MapLibreMap }
}

const dot = (id: number): Drawn => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates: [0, id] } })

test('solo se manda lo que cambia, y todo si el mapa estrena la fuente', () => {
  const { state, create, map } = fakeMap()
  const draw = createDrawing(map, 'x')
  const [one, two] = [dot(1), dot(2)]
  draw([one, two])
  expect(state.source.setData).toHaveBeenCalledOnce()
  draw([one, two])
  expect(state.source.updateData).not.toHaveBeenCalled()
  const moved = dot(2)
  draw([moved, dot(3), dot(3)])
  expect(state.source.updateData).toHaveBeenCalledOnce()
  expect(state.source.updateData).toHaveBeenCalledWith({ remove: [1], add: [moved, dot(3)] })
  state.source = create()
  draw([moved])
  expect(state.source.setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [moved] })
  // En un viaje largo se empieza de cero de vez en cuando.
  for (let change = 0; change < 3_000; change += 1) draw([dot(1)])
  expect(state.source.setData).toHaveBeenCalledTimes(2)
})

test('lo recorrido va a trozos sin huecos y solo cambia el del coche', () => {
  const START: Coordinate = [10, 40]
  const { points } = buildDriveRoute([START, moveCoordinate(START, 0, 8_000)], 'osrm')
  const { state, map } = fakeMap()
  const show = createTrail(map, points)
  const pieces = () => state.source.all().map(({ geometry }) => (geometry as unknown as { coordinates: [number, number][] }).coordinates).sort((a, b) => a[0][1] - b[0][1])
  const ends = () => [pieces()[0][0], pieces().at(-1)!.at(-1)!].map((point) => distanceBetween(START, point))
  show(0, true)
  expect(state.source.all()).toEqual([])
  show(400, true)
  expect(pieces()).toHaveLength(3)
  expect(ends()).toEqual([expect.closeTo(0, 0), expect.closeTo(400, 0)])
  show(410, true)
  expect(state.source.updateData.mock.lastCall![0]).toMatchObject({ remove: [], add: [{ id: 4 }] })
  // Al pasar de trozo se cierra uno y empieza otro.
  show(455, true)
  expect(state.source.updateData.mock.lastCall![0].add.map(({ id }) => id)).toEqual([4, 5])
  pieces().slice(1).forEach(([first], index) => expect(distanceBetween(first, pieces()[index].at(-1)!)).toBeLessThan(.01))
  // De cerca se olvida lo de hace más de tres kilómetros; de lejos se ve todo.
  show(5_000, true)
  expect(ends()[0]).toBeGreaterThan(1_800)
  expect(ends()[0]).toBeLessThanOrEqual(2_001)
  show(5_010, false)
  expect(ends()).toEqual([expect.closeTo(0, 0), expect.closeTo(5_010, 0)])
  // Al volver a empezar no queda nada pintado.
  show(0, true)
  expect(state.source.all()).toEqual([])
})
