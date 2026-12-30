import { expect, test, vi } from 'vitest'
import type { Map } from 'maplibre-gl'
import { buildDriveRoute, distanceBetween } from './route'
import { updateNextManeuver } from './Maneuvers3D'
import type { Coordinate } from './types'
import { moveCoordinate } from './vehicleMotion'

const START: Coordinate = [-5.35, 36.17]
const CORNER = moveCoordinate(START, 0, 400)
const maneuver = (distanceM: number, type: string, modifier: string) => ({ distanceM, coordinate: [-5.5, 36.2] as const, type, modifier, roadName: '' })

function setup() {
  const route = buildDriveRoute([START, CORNER, moveCoordinate(CORNER, 90, 400)], 'osrm')
  const setData = vi.fn()
  const map = { getSource: () => ({ setData }) } as unknown as Map
  return { route, map, shown: () => setData.mock.lastCall![0].features }
}

test('la flecha del giro va sobre la ruta y apunta a la calle nueva', () => {
  const { route, map, shown } = setup()
  route.maneuvers = [maneuver(400, 'turn', 'right')]
  updateNextManeuver(map, route, 100)
  expect(shown()).toEqual([])
  updateNextManeuver(map, route, 300)
  const [arrow, head] = shown()
  // Pasa por la esquina, redondeada, aunque la maniobra llegue con otras coordenadas.
  expect(Math.min(...arrow.geometry.coordinates.map((point: Coordinate) => distanceBetween(point, CORNER)))).toBeLessThan(5)
  expect(head.geometry.coordinates).toEqual(arrow.geometry.coordinates.at(-1))
  expect(head.properties.bearing).toBeCloseTo(90, 0)
  // No desaparece a mitad del giro.
  updateNextManeuver(map, route, 408)
  expect(shown()).toHaveLength(2)
  updateNextManeuver(map, route, 420)
  expect(shown()).toEqual([])
})

test('en una rotonda la flecha llega hasta la salida y sin giro no se dibuja nada', () => {
  const { route, map, shown } = setup()
  route.maneuvers = [maneuver(200, 'new name', 'straight'), maneuver(350, 'roundabout', 'right'), maneuver(450, 'exit roundabout', 'right'), maneuver(800, 'arrive', 'straight')]
  updateNextManeuver(map, route, 180)
  const end = shown()[1].geometry.coordinates
  expect(distanceBetween(end, moveCoordinate(CORNER, 90, 74))).toBeLessThan(3)
  updateNextManeuver(map, route, 700)
  expect(shown()).toEqual([])
})
