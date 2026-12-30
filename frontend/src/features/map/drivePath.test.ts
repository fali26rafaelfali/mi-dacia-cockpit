import { expect, test } from 'vitest'
import { drivePath, lanePath } from './drivePath'
import { bearingBetween, buildDriveRoute, distanceBetween } from './route'
import { LANE_OFFSET_M } from './scale'
import type { Coordinate } from './types'
import { pointAtDistance } from './useDemoDrive'
import { angleBetween, moveCoordinate, projectOnRoute } from './vehicleMotion'

const START: Coordinate = [-5.35, 36.17]
type Leg = [bearing: number, metres: number]
const legs = (...parts: Leg[]) => {
  const coordinates: Coordinate[] = [START]
  for (const [bearing, metres] of parts) coordinates.push(moveCoordinate(coordinates[coordinates.length - 1], bearing, metres))
  return buildDriveRoute(coordinates, 'osrm')
}
const roundabout = Array.from({ length: 9 }, (_, index): Leg => [80 - index * 20, 6])
/** Forma de una esquina real, en un sitio inventado: el mapa trae un punto casi en línea recta a menos de 3 m del giro. */
const realCorner = buildDriveRoute([
  [-4.348657, 36.070616], [-4.348818, 36.070642], [-4.348885, 36.070653], [-4.348947, 36.07066], [-4.349009, 36.07066], [-4.349277, 36.070643],
  [-4.349411, 36.070634], [-4.349472, 36.070631], [-4.349503, 36.070629], [-4.349534, 36.070924], [-4.34954, 36.071003], [-4.349607, 36.07194],
], 'osrm')
const streets: Record<string, ReturnType<typeof legs>> = {
  'esquina real con un punto pegado': realCorner,
  'esquina a la derecha': legs([0, 200], [90, 200]),
  'esquina a la izquierda': legs([0, 200], [270, 200]),
  'giros seguidos': legs([10, 100], [300, 40], [350, 100]),
  'tramos muy cortos en un cruce': legs([0, 100], [50, 3], [90, 2.5], [40, 4], [90, 100]),
  'mediana estrecha': legs([0, 100], [270, 5], [180, 100]),
  'rotonda': legs([30, 80], ...roundabout, [0, 80]),
}

test.each(Object.entries(streets))('%s: el coche avanza siempre, a ritmo parejo y girando poco a poco', (_name, route) => {
  const path = drivePath(route)
  let previous = pointAtDistance(path, 0)
  for (let distanceM = .5; distanceM <= route.distanceM; distanceM += .5) {
    const next = pointAtDistance(path, distanceM)
    const step = distanceBetween(previous.coordinate, next.coordinate)
    expect(step).toBeGreaterThan(.5 * .55)
    expect(step).toBeLessThan(.5 * 1.35)
    // Va hacia donde mira: ni de lado ni marcha atrás.
    expect(Math.abs(angleBetween(bearingBetween(previous.coordinate, next.coordinate), next.bearingDeg))).toBeLessThan(15)
    // Lo que gira un coche de verdad: nunca con menos de unos 3 m de radio (medio metro, 9°).
    expect(Math.abs(angleBetween(previous.bearingDeg, next.bearingDeg))).toBeLessThan(9)
    previous = next
  }
})

test('va por la derecha del eje, conserva las distancias de la ruta y no se sale de la calle', () => {
  const route = legs([0, 200], [90, 60], [0, 200], [45, 30], [135, 150])
  const path = drivePath(route)
  expect(distanceBetween(path[0].coordinate, moveCoordinate(START, 90, LANE_OFFSET_M))).toBeLessThan(.05)
  expect(path[0].distanceM).toBe(0)
  expect(path[path.length - 1].distanceM).toBeCloseTo(route.distanceM, 6)
  for (let index = 1; index < path.length; index += 1) expect(path[index].distanceM).toBeGreaterThan(path[index - 1].distanceM)
  for (let distanceM = 0; distanceM < route.distanceM; distanceM += 1) {
    const { coordinate } = pointAtDistance(path, distanceM)
    expect(projectOnRoute(route.points, coordinate, distanceM).offsetM).toBeLessThan(3.6)
    expect(distanceBetween(coordinate, pointAtDistance(route.points, distanceM).coordinate)).toBeLessThan(6)
  }
  // En recta, justo en el centro de su carril.
  expect(projectOnRoute(route.points, pointAtDistance(path, 100).coordinate, 100).offsetM).toBeCloseTo(LANE_OFFSET_M, 1)
  // Se calcula una vez por ruta, no en cada imagen.
  expect(drivePath(route)).toBe(path)
})

test('un cambio de sentido y los puntos repetidos no rompen el trazado', () => {
  const turnBack = drivePath(legs([0, 100], [180, 100]))
  expect(turnBack.every(({ coordinate, bearingDeg, distanceM }) => [...coordinate, bearingDeg, distanceM].every(Number.isFinite))).toBe(true)
  expect(Math.abs(angleBetween(pointAtDistance(turnBack, 50).bearingDeg, 0))).toBeLessThan(1)
  expect(Math.abs(angleBetween(pointAtDistance(turnBack, 150).bearingDeg, 180))).toBeLessThan(1)

  const route = legs([0, 100], [90, 100])
  const repeated = [route.points[0], ...route.points, route.points[route.points.length - 1]]
  expect(lanePath(repeated).every(({ coordinate }) => coordinate.every(Number.isFinite))).toBe(true)
  expect(lanePath([route.points[0], route.points[0]])).toHaveLength(2)
})

test('un punto pegado a la esquina no la cierra: la curva sale igual de abierta', () => {
  const tightest = (route: ReturnType<typeof legs>) => {
    const path = drivePath(route)
    let most = 0
    for (let distanceM = 1; distanceM < route.distanceM; distanceM += 1) most = Math.max(most, Math.abs(angleBetween(pointAtDistance(path, distanceM - 1).bearingDeg, pointAtDistance(path, distanceM).bearingDeg)))
    return most
  }
  // Grados por metro: con más de 10 el coche giraría casi en el sitio.
  expect(tightest(realCorner)).toBeLessThan(10)
  expect(tightest(legs([0, 97], [2, 3], [90, 100]))).toBeLessThan(10)
})

test('una ruta de 500 km se prepara sin congelar la tablet', () => {
  const long = legs(...Array.from({ length: 25_000 }, (_, index): Leg => [40 + 25 * Math.sin(index / 9) + (index % 40 === 0 ? 40 : 0), 20]))
  const startedAt = performance.now()
  const path = lanePath(long.points)
  expect(performance.now() - startedAt).toBeLessThan(1_500)
  expect(path.length).toBeLessThan(long.points.length * 5)
})
