import { expect, test } from 'vitest'
import { buildDriveRoute } from './route'
import { planRoadside, type OsmElement } from './roadside'
import { planGarden } from './roundaboutGarden'
import { GARDEN_KINDS } from './roadside'
import type { IslandPiece } from './roundabouts'
import type { Coordinate } from './types'

const at = (east: number, north: number): Coordinate => [-5.35 + east / 89_700, 36.2 + north / 111_195]
const point = (east: number, north: number) => { const [lon, lat] = at(east, north); return { lon, lat } }
const way = (id: number, points: [number, number][], tags: Record<string, string>): OsmElement => ({ id, type: 'way', geometry: points.map(([x, y]) => point(x, y)), tags })
/** Anillo de ese radio alrededor de (0, 100), en el sentido en que se circula. */
const circle = (radius: number, from = 0, to = 24): [number, number][] => Array.from({ length: to - from + 1 }, (_, index) => {
  const angle = (from + index) % 24 * Math.PI / 12
  return [Math.round(Math.cos(angle) * radius * 100) / 100, 100 + Math.round(Math.sin(angle) * radius * 100) / 100]
})
const ring = { highway: 'tertiary', junction: 'roundabout', oneway: 'yes' }
const route = buildDriveRoute([at(0, 0), at(0, 70), at(30, 100), at(0, 130), at(0, 220)], 'osrm')
/** Metros del centro al borde de fuera del bordillo. */
const kerbOf = (pieces: IslandPiece[]) => pieces.filter(({ part }) => part === 'bordillo').flatMap(({ rings: [corners] }) => corners.slice(0, 2))
  .map(([lon, lat]) => Math.hypot((lon + 5.35) * 89_700, (lat - 36.2) * 111_195 - 100))
const arrive = way(9, [[0, 0], [0, 80]], { highway: 'tertiary' })

test('una rotonda tiene isleta con bordillo, césped y jardín, y no pisa la calzada', () => {
  const { islands, trees } = planRoadside([way(1, circle(20), ring)], route)
  expect(new Set(islands.map(({ part }) => part))).toEqual(new Set(['gravilla', 'cesped', 'bordillo', 'tierra']))
  const metres = kerbOf(islands)
  // Radio 20 menos media calzada tal como se dibuja: 7,5 m ensanchados, entre dos.
  expect(Math.max(...metres)).toBeLessThan(14)
  expect(Math.min(...metres)).toBeGreaterThan(12.5)
  expect(trees.length).toBeGreaterThan(10)
})

test('la que OSM trae partida en dos tramos es la misma; la que no se cierra no se inventa', () => {
  const halves = [way(1, circle(20, 0, 12), ring), way(2, circle(20, 12, 24), ring)]
  expect(planRoadside(halves, route).islands).toEqual(planRoadside([way(1, circle(20), ring)], route).islands)
  expect(planRoadside([halves[0]], route).islands).toHaveLength(0)
})

test('sin isleta si no cabe, si la cruza una calle o si queda lejos de la ruta', () => {
  expect(planRoadside([way(1, circle(3), ring)], route).islands).toHaveLength(0)
  expect(planRoadside([way(1, circle(20), ring), way(2, [[-40, 100], [40, 100]], { highway: 'tertiary' })], route).islands).toHaveLength(0)
  const far = circle(20).map(([x, y]): [number, number] => [x + 500, y])
  expect(planRoadside([way(1, far, ring)], route).islands).toHaveLength(0)
})

test('en una rotonda pequeña la isleta se ve y no llega a la línea de la ruta', () => {
  const { islands } = planRoadside([way(1, circle(7), ring)], route)
  const metres = kerbOf(islands)
  expect(Math.min(...metres)).toBeGreaterThan(3)
  // La ruta se dibuja 2,1 m por fuera del anillo y mide unos 3 m a cada lado.
  expect(Math.max(...metres)).toBeLessThan(7 + 2.1 - 2.96)
})

test('cada rotonda tiene su jardín, siempre el mismo, y nada se sale del césped', () => {
  const looks = new Set<string>()
  for (let id = 1; id <= 40; id += 1) for (const lawnM of [1.4, 3, 6, 12, 25]) {
    const garden = planGarden(id, lawnM, false)
    expect(planGarden(id, lawnM, false)).toEqual(garden)
    for (const { spot } of garden.plants) expect(Math.hypot(...spot)).toBeLessThan(lawnM)
    for (const bed of garden.beds) for (const corner of bed) expect(Math.hypot(...corner)).toBeLessThan(lawnM * 1.2)
    expect(garden.plants.length).toBeLessThan(110)
    if (lawnM === 6) looks.add(garden.plants.map(({ kind }) => kind).join())
  }
  expect(looks.size).toBeGreaterThan(4)
})

test('si OSM ya tiene los árboles apuntados no se inventan otros', () => {
  expect(planGarden(5, 12, true).plants.every(({ kind }) => GARDEN_KINDS.some((name) => name === kind))).toBe(true)
})

test('la línea de ceda va en las entradas, no en las calles por las que solo se sale', () => {
  const entry = [way(1, circle(20), ring), arrive]
  expect(planRoadside(entry, route).zebras).toHaveLength(1)
  const exit = way(9, [[0, 80], [0, 0]], { highway: 'tertiary', oneway: 'yes' })
  expect(planRoadside([entry[0], exit], route).zebras).toHaveLength(0)
  // Quien llega por la derecha encuentra la línea a su derecha.
  const [[block]] = planRoadside(entry, route).zebras
  expect(block.every(([lon]) => lon > -5.35)).toBe(true)
})
