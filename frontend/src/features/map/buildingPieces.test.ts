import { expect, test } from 'vitest'
import { facadePiece, insideArea, MAX_PLACED, PIECE, PIECES, PLACED_BYTES, pieceScene, placePieces, readPieces, type NearArea, type PlacedPieces } from './buildingPieces'
import { nearWedge } from './buildingRelief'
import { metresPerUnit, readBuildings, TILE_UNITS } from './buildingShapes'
import type { Ring, TilePolygon } from './vectorTile'

/** Una tesela inventada. */
const place = { x: 9000, y: 7000 }
const metre = metresPerUnit(place.y)
const TILES = 2 ** 14
const box = (x: number, y: number, wideM: number, deepM: number): Ring => [x, y, x + wideM / metre, y, x + wideM / metre, y + deepM / metre, x, y + deepM / metre]
const feature = (ring: Ring, height: number): TilePolygon => ({ properties: { render_height: height }, polygons: [[ring]] })
const scene = (features: TilePolygon[], ground: (x: number, y: number) => number = () => 0) => pieceScene(readBuildings(features, [], place, ground), place, ground)
/** Todo lo que haya a menos de `reachM` del punto (x, y) de la tesela. */
const around = (x: number, y: number, reachM: number): NearArea => ({
  origin: { x: (place.x + x / TILE_UNITS) / TILES, y: (place.y + y / TILE_UNITS) / TILES }, perMetre: 1 / (metre * TILE_UNITS * TILES),
  edges: [1, 0, reachM, -1, 0, reachM, 0, 1, reachM, 0, -1, reachM],
})
const total = ({ places }: PlacedPieces) => places.byteLength / PLACED_BYTES
const read = ({ places, runs }: PlacedPieces) => {
  const shorts = new Int16Array(places)
  return Array.from({ length: runs.length / 3 }, (_, run) => Array.from({ length: runs[run * 3 + 2] }, (_, index) => {
    const at = (runs[run * 3 + 1] + index) * PLACED_BYTES / 2
    return { piece: runs[run * 3], x: shorts[at] / 100, y: shorts[at + 1] / 100, dx: shorts[at + 2] / 100, dy: shorts[at + 3] / 100, zM: shorts[at + 5] / 100, tallM: shorts[at + 6] / 100, liftM: shorts[at + 7] / 100 }
  })).flat()
}

test('cada ventana de cada planta lleva su pieza, y las del bajo son de las suyas', () => {
  const pieces = read(placePieces([scene([feature(box(2000, 2000, 16, 12.8), 21)])], around(2000, 2000, 200)))
  const facade = pieces.filter(({ piece }) => piece < PIECE.liso)
  // Un bloque de 18 ventanas por planta (5 + 4 + 5 + 4) y seis plantas.
  expect(facade).toHaveLength(18 * 6)
  expect(facade.filter(({ zM }) => zM === 0).every(({ piece }) => piece >= facadePiece(8, 0, 0))).toBe(true)
  expect(facade.every(({ dx, dy }) => Math.abs(Math.hypot(dx, dy) - 3.2) < .1)).toBe(true)
  // Alrededor, el pretil; y todas las piezas existen.
  expect(pieces.filter(({ piece }) => piece > PIECE.liso && piece <= PIECE.canalon)).toHaveLength(18)
  expect(pieces.every(({ piece }) => piece >= 0 && piece < PIECES)).toBe(true)
})

test('en cuesta cada puerta sube hasta su acera y debajo sigue el muro', () => {
  const slope = (x: number) => (x - 2000) * metre * .05
  const pieces = read(placePieces([scene([feature(box(2000, 2000, 16, 12.8), 21)], slope)], around(2000, 2000, 200)))
  const lifts = pieces.filter(({ piece, zM }) => piece < PIECE.liso && zM === 0).map(({ liftM }) => liftM)
  expect(Math.max(...lifts)).toBeCloseTo(.4, 1)
  expect(Math.min(...lifts)).toBeLessThan(-.2)
  const feet = pieces.filter(({ piece }) => piece === PIECE.liso)
  expect(feet.length).toBeGreaterThanOrEqual(18)
  expect(feet.every(({ zM }) => zM === -4)).toBe(true)
})

test('solo se colocan los de la zona, los más cercanos primero y sin pasar del tope', () => {
  const [near, far] = [feature(box(2000, 2000, 16, 12.8), 21), feature(box(3500, 2000, 16, 12.8), 21)]
  expect(total(placePieces([scene([near, far])], around(2000, 2000, 60)))).toBe(total(placePieces([scene([near])], around(2000, 2000, 60))))
  const town = Array.from({ length: 200 }, (_, index) => feature(box(1000 + index % 20 * 40, 1000 + Math.floor(index / 20) * 60, 16, 12.8), 21))
  const crowded = placePieces([scene(town)], around(1000, 1000, 900))
  expect(total(crowded)).toBe(MAX_PLACED)
  expect(read(crowded).some(({ x, y }) => Math.hypot(x, y) < 5)).toBe(true)
})

test('una biblioteca de piezas estropeada se rechaza', () => {
  expect(() => readPieces(new Uint8Array(64))).toThrow()
})

test('la zona cercana cubre lo que hay delante de la cámara y nada si todo queda lejos', () => {
  const view = { heightM: 55, pitch: 58 * Math.PI / 180, bearing: 0, halfUp: .32, halfAcross: .52, sharp: 860 }
  const wedge = nearWedge(view)!
  const edges = wedge.edges(30, .2)
  // Rumbo norte: lo de delante tiene la y negativa.
  expect(insideArea(edges, 0, -90)).toBe(true)
  expect(insideArea(edges, 0, 90)).toBe(false)
  expect(insideArea(edges, 0, -400)).toBe(false)
  expect(wedge.corners.every(([x, y]) => insideArea(edges, x, y))).toBe(true)
  // Desde dentro del coche, casi a ras de suelo, lo que hay pegado también cuenta.
  expect(insideArea(nearWedge({ ...view, heightM: 1.4, pitch: 90 * Math.PI / 180 })!.edges(30, .2), 12, -3)).toBe(true)
  expect(nearWedge({ ...view, heightM: 900 })).toBeNull()
})
