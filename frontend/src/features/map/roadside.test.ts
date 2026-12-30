import { expect, test } from 'vitest'
import { planRoadside, signIcon, treeKind, varietyOf, type OsmElement, type OsmTags, type RoadSign } from './roadside'
import { buildDriveRoute, distanceBetween } from './route'
import { flatPlane, type Spot } from './streetMap'
import type { Coordinate } from './types'

/** Un pueblo inventado: la ruta sube 300 m hacia el norte y tuerce a la derecha. Todo en metros desde la salida. */
const plane = flatPlane([-3.5, 37.5])
const at = (x: number, y: number): Coordinate => plane.toCoordinate([x, y])
const route = buildDriveRoute([at(0, 0), at(0, 300), at(300, 300)], 'osrm')

let id = 1
const node = (x: number, y: number, tags: OsmTags): OsmElement => ({ type: 'node', id: id++, lon: at(x, y)[0], lat: at(x, y)[1], tags })
const way = (points: Spot[], tags: OsmTags): OsmElement => ({ type: 'way', id: id++, geometry: points.map(([x, y]) => ({ lon: at(x, y)[0], lat: at(x, y)[1] })), tags })

/** La calle de la ruta, con un punto cada 20 m, y la calle donde desemboca. */
const upTo = (metres: number): Spot[] => Array.from({ length: metres / 20 + 1 }, (_, index) => [0, index * 20])
const mainStreet = way(upTo(300), { highway: 'residential' })
const crossStreet = way([[-200, 300], [0, 300], [300, 300]], { highway: 'secondary' })

const spots = (signs: RoadSign[]) => signs.map(({ coordinate }) => plane.toSpot(coordinate))
const own = (elements: OsmElement[]) => planRoadside(elements, route).signs.filter((sign) => sign.own)

test('la señal de la ruta va al borde derecho, fuera de la calzada y no en el centro de la calle', () => {
  const signs = own([mainStreet, crossStreet, node(0, 280, { highway: 'stop', direction: 'forward' })])
  expect(signs.map(({ icon }) => icon)).toEqual(['stop'])
  const [[x, y]] = spots(signs)
  expect(x).toBeGreaterThan(5)
  expect(x).toBeLessThan(10)
  expect(Math.abs(y - 280)).toBeLessThan(10)
})

test('en el propio cruce la señal retrocede hasta la acera en vez de quedar sobre la otra calle', () => {
  const [[x, y]] = spots(own([mainStreet, crossStreet, node(0, 300, { highway: 'give_way', direction: 'forward' })]))
  expect(x).toBeGreaterThan(5)
  // La calle que se cruza ocupa unos 6,4 m a cada lado de su eje.
  expect(y).toBeLessThan(294)
  expect(y).toBeGreaterThan(280)
})

test('el stop de quien viene de frente no es de la ruta', () => {
  const { signs } = planRoadside([mainStreet, node(0, 200, { highway: 'stop', direction: 'backward' })], route)
  expect(signs.map((sign) => sign.own)).toEqual([false])
  // Y se coloca a la derecha de quien baja, que es la izquierda de quien sube.
  expect(spots(signs)[0][0]).toBeLessThan(-5)
})

test('el ceda de una calle lateral pegada a la ruta no se le atribuye', () => {
  const sideStreet = way([[80, 150], [6, 150], [0, 150]], { highway: 'residential' })
  const { signs } = planRoadside([mainStreet, sideStreet, node(6, 150, { highway: 'give_way', direction: 'forward' })], route)
  expect(signs).toHaveLength(1)
  expect(signs[0].own).toBe(false)
})

test('un stop sin sentido apuntado obliga a quien llega al cruce que tiene al lado', () => {
  const crossing = way([[-100, 100], [0, 100], [100, 100]], { highway: 'residential' })
  // Antes del cruce es para quien sube; pasado el cruce, para quien baja.
  expect(own([mainStreet, crossing, node(0, 80, { highway: 'stop' })])).toHaveLength(1)
  expect(own([mainStreet, crossing, node(0, 120, { highway: 'stop' })])).toHaveLength(0)
  // En mitad de una calle, sin cruces cerca, no se sabe a quién obliga y no se inventa.
  expect(planRoadside([mainStreet, node(0, 200, { highway: 'stop' })], route).signs).toHaveLength(0)
})

test('varios puntos del mismo cruce dan una sola señal, pero dos cruces separados dan dos', () => {
  const crossing = (y: number) => node(0, y, { highway: 'crossing', crossing: 'uncontrolled' })
  expect(own([mainStreet, crossing(100), crossing(120)])).toHaveLength(1)
  expect(own([mainStreet, crossing(100), crossing(200)])).toHaveLength(2)
})

test('junto a un stop, un ceda o un semáforo sobra la señal de peatones, pero el paso sigue pintado', () => {
  const plan = planRoadside([mainStreet, crossStreet, node(0, 280, { highway: 'stop', direction: 'forward' }), node(0, 280, { highway: 'crossing', crossing: 'zebra' })], route)
  expect(plan.signs.filter((sign) => sign.own).map(({ icon }) => icon)).toEqual(['stop'])
  expect(plan.zebras).toHaveLength(1)
})

test('cuando no caben, el orden es stop, ceda, semáforo, radar, límite y peatones', () => {
  const tags: OsmTags[] = [
    { highway: 'crossing', crossing: 'zebra' }, { traffic_sign: 'ES:R301-50' }, { highway: 'speed_camera' },
    { highway: 'traffic_signals' }, { highway: 'give_way', direction: 'forward' }, { highway: 'stop', direction: 'forward' },
  ]
  const signs = own([mainStreet, ...tags.map((tag, index) => node(0, 40 + index * 40, tag))])
  expect(signs.sort((a, b) => a.rank - b.rank).map(({ icon }) => icon)).toEqual(['stop', 'yield', 'signal', 'camera', 'speed-50', 'crossing'])
})

test('una señal puesta en la acera es de la ruta solo si está a su derecha y la calle de al lado es la suya', () => {
  const sign = (x: number, extra: OsmTags = {}) => node(x, 100, { traffic_sign: 'ES:R301-40', ...extra })
  expect(own([mainStreet, sign(7)]).map(({ icon }) => icon)).toEqual(['speed-40'])
  expect(own([mainStreet, sign(-7)])).toHaveLength(0)
  // Mira hacia el norte: es para quien baja.
  expect(own([mainStreet, sign(7, { direction: '0' })])).toHaveLength(0)
  const parallel = way([[12, 0], [12, 280]], { highway: 'residential' })
  expect(own([mainStreet, parallel, sign(11)])).toHaveLength(0)
})

test('solo se pone lo que dice OSM: ni límites sacados de otros códigos ni pasos sin marcar', () => {
  expect(signIcon({ traffic_sign: 'ES:R301-90' })).toBe('speed-90')
  expect(signIcon({ traffic_sign: 'maxspeed', maxspeed: '30' })).toBe('speed-30')
  expect(signIcon({ traffic_sign: 'ES:R2' })).toBe('stop')
  expect(signIcon({ traffic_sign: 'ES:R-1' })).toBe('yield')
  expect(signIcon({ traffic_sign: 'ES:R100' })).toBeNull()
  expect(signIcon({ traffic_sign: 'ES:P-20' })).toBeNull()
  expect(signIcon({ traffic_sign: 'city_limit', maxspeed: '50' })).toBeNull()
  expect(signIcon({ highway: 'crossing', crossing: 'unmarked' })).toBeNull()
  expect(signIcon({ highway: 'crossing', crossing: 'traffic_signals' })).toBe('signal')
})

test('la cebra cruza la calle de lado a lado y solo si consta que está pintada', () => {
  const { zebras } = planRoadside([mainStreet, node(0, 100, { highway: 'crossing', crossing: 'uncontrolled' }), node(0, 200, { highway: 'crossing' })], route)
  expect(zebras).toHaveLength(1)
  const corners = zebras[0].flat().map((corner) => plane.toSpot(corner))
  expect(Math.min(...corners.map(([x]) => x))).toBeLessThan(-3)
  expect(Math.max(...corners.map(([x]) => x))).toBeGreaterThan(3)
  for (const [, y] of corners) expect(Math.abs(y - 100)).toBeLessThan(3)
})

test('dos calzadas pegadas no pintan las franjas dos veces', () => {
  const lanes = [way([[-2, 0], [-2, 100], [-2, 200]], { highway: 'residential', oneway: 'yes' }), way([[2, 0], [2, 100], [2, 200]], { highway: 'residential', oneway: 'yes' })]
  const { zebras } = planRoadside([...lanes, node(-2, 100, { highway: 'crossing', crossing: 'zebra' }), node(2, 100, { highway: 'crossing', crossing: 'zebra' })], route)
  const centres = zebras.flat().map((ring) => plane.toSpot(ring[0])[0]).sort((a, b) => a - b)
  for (let index = 1; index < centres.length; index += 1) expect(centres[index] - centres[index - 1]).toBeGreaterThan(1)
})

test('ningún árbol ni farola queda sobre la calzada, y los de lejos no se cargan', () => {
  const tree = (x: number, y: number, tags: OsmTags = {}) => node(x, y, { natural: 'tree', ...tags })
  const { trees, lamps } = planRoadside([mainStreet, tree(4, 50), tree(-3, 90), tree(30, 120), tree(400, 100), node(5, 160, { highway: 'street_lamp' })], route)
  expect(trees).toHaveLength(3)
  for (const { coordinate } of [...trees, ...lamps]) expect(Math.abs(plane.toSpot(coordinate)[0])).toBeGreaterThan(5.5)
  // Cada uno sigue en su lado de la calle.
  expect(trees.map(({ coordinate }) => Math.sign(plane.toSpot(coordinate)[0])).sort()).toEqual([-1, 1, 1])
  // El brazo de la farola de la derecha apunta a la calle: hacia el oeste.
  expect(Math.sin(lamps[0].bearingDeg * Math.PI / 180)).toBeCloseTo(-1, 3)
})

test('una hilera se reparte en árboles sin repetir los que ya están apuntados', () => {
  const row = way([[20, 40], [20, 121]], { natural: 'tree_row' })
  const alone = planRoadside([row], route).trees
  expect(alone).toHaveLength(11)
  expect(distanceBetween(alone[0].coordinate, alone[1].coordinate)).toBeGreaterThan(7)
  const known = [40, 48, 56].map((y) => node(20, y, { natural: 'tree' }))
  const together = planRoadside([row, ...known], route).trees.length
  expect(together).toBeGreaterThan(8)
  expect(together).toBeLessThanOrEqual(11)
})

test('la especie sale de OSM si consta; si no, no cambia al recalcular la ruta', () => {
  expect(treeKind({ genus: 'Phoenix' }, [0, 0])).toBe('palmera')
  expect(treeKind({ species: 'Pinus pinea' }, [0, 0])).toBe('pino')
  expect(treeKind({ 'species:es': 'Naranjo amargo' }, [0, 0])).toBe('naranjo')
  expect(varietyOf(9_876_543_210)).toBe(varietyOf(9_876_543_210))
  const elements = Array.from({ length: 12 }, (_, index) => node(12, 30 + index * 20, { natural: 'tree' }))
  const kinds = (from: Coordinate) => {
    const { trees } = planRoadside(elements, buildDriveRoute([from, at(0, 300)], 'osrm'))
    return new Map(trees.map(({ variety, kind }) => [variety, kind]))
  }
  expect(kinds(at(0, 40))).toEqual(kinds(at(0, 0)))
})
