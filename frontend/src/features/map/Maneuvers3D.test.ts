import { expect, test, vi } from 'vitest'
import type { Map } from 'maplibre-gl'
import { buildDriveRoute, distanceBetween } from './route'
import { createManeuverPreview } from './Maneuvers3D'
import type { Coordinate } from './types'
import { moveCoordinate } from './vehicleMotion'

const START: Coordinate = [-5.35, 36.17]
const CORNER = moveCoordinate(START, 0, 400)
const maneuver = (distanceM: number, type: string, modifier: string) => ({ distanceM, coordinate: [-5.5, 36.2] as const, type, modifier, roadName: '' })

function setup() {
  const route = buildDriveRoute([START, CORNER, moveCoordinate(CORNER, 90, 400)], 'osrm')
  let features: { id: number; geometry: { coordinates: never }; properties: { bearing: number } }[] = []
  const source = {
    setData: vi.fn((data: { features: typeof features }) => { features = data.features }),
    updateData: vi.fn(({ remove, add }: { remove: number[]; add: typeof features }) => {
      features = [...features.filter(({ id }) => !remove.includes(id) && !add.some((next) => next.id === id)), ...add]
    }),
  }
  const map = { getSource: () => source } as unknown as Map
  return { route, map, source, shown: () => features as { geometry: { coordinates: any }; properties: { bearing: number } }[] }
}

test('la flecha del giro va sobre la ruta y apunta a la calle nueva', () => {
  const { route, map, source, shown } = setup()
  route.maneuvers = [maneuver(400, 'turn', 'right')]
  const show = createManeuverPreview(map, route)
  show(100)
  expect(shown()).toEqual([])
  show(300)
  const [arrow, head] = shown()
  // Pasa por la esquina, redondeada, aunque la maniobra llegue con otras coordenadas.
  expect(Math.min(...arrow.geometry.coordinates.map((point: Coordinate) => distanceBetween(point, CORNER)))).toBeLessThan(5)
  expect(head.geometry.coordinates).toEqual(arrow.geometry.coordinates.at(-1))
  expect(head.properties.bearing).toBeCloseTo(90, 0)
  // Mientras el coche se acerca no cambia: no se vuelve a mandar.
  show(340)
  expect(source.updateData).toHaveBeenCalledTimes(1)
  // No desaparece a mitad del giro.
  show(408)
  expect(shown()).toHaveLength(2)
  show(420)
  expect(shown()).toEqual([])
})

test('en una rotonda la flecha llega hasta la salida y sin giro no se dibuja nada', () => {
  const { route, map, shown } = setup()
  route.maneuvers = [maneuver(200, 'new name', 'straight'), maneuver(350, 'roundabout', 'right'), maneuver(450, 'exit roundabout', 'right'), maneuver(800, 'arrive', 'straight')]
  const show = createManeuverPreview(map, route)
  show(180)
  const end = shown()[1].geometry.coordinates
  expect(distanceBetween(end, moveCoordinate(CORNER, 90, 74))).toBeLessThan(3)
  show(700)
  expect(shown()).toEqual([])
})
