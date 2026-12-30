import { expect, test } from 'vitest'
import { visibleRuns } from './mountainLayer'
import { baseTiles, BEND, buildMesh, CLOSE, COARSE_ZOOM, dropAt, elevationAngle, fineTiles, gridHeights, gridOf, HEIGHT_STEPS, PIECE_FIELDS, REACH_M, skylineAt, sway, toleranceFrom, WIDE, zoneAt, type Grid, type Layered } from './mountainMesh'
import { DEM_PX, joinWindow, tileKey, tilesUnder } from './reliefHeights'
import { mercator } from './routeCorridor'
import type { Coordinate } from './types'

/** Un sitio, un monte y una sierra inventados. */
const HERE: Coordinate = [10.02, 36.4]
const PEAK: Coordinate = [10.065, 36.365]
const PEAK_M = 420
const RANGE: Coordinate = [10.25, 36.62]
const RANGE_M = 1_300

const RADIUS = 6_371_008.8
const rad = Math.PI / 180

/** Distancia y rumbo por la superficie de la esfera, sin nada que ver con las cuentas de la malla. */
function course([lng, lat]: Coordinate, [toLng, toLat]: Coordinate): { metres: number; bearing: number } {
  const [a, b, turn] = [lat * rad, toLat * rad, (toLng - lng) * rad]
  const half = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(turn / 2) ** 2
  const bearing = Math.atan2(Math.sin(turn) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(turn)) / rad
  return { metres: 2 * RADIUS * Math.asin(Math.sqrt(half)), bearing: (bearing + 360) % 360 }
}

/** Relieve inventado: dos montes sobre un llano a cero metros. */
function groundAt(x: number, y: number): number {
  let height = 0
  for (const [place, top, wideM] of [[PEAK, PEAK_M, 1_200], [RANGE, RANGE_M, 5_000]] as const) {
    const at = mercator(place)
    const metres = Math.hypot(x - at.x, y - at.y) * 2 * Math.PI * 6_378_137 * Math.cos(place[1] * rad)
    height = Math.max(height, top * Math.max(0, 1 - metres / wideM))
  }
  return height
}

function layer(zoom: number, grid: Grid, tiles: readonly (readonly [number, number])[]): Layered {
  const count = 2 ** zoom * DEM_PX
  const made = new Map(tiles.map(([x, y]) => [tileKey(zoom, x, y), Float32Array.from({ length: DEM_PX * DEM_PX }, (_, at) => groundAt((x * DEM_PX + at % DEM_PX + .5) / count, (y * DEM_PX + Math.floor(at / DEM_PX) + .5) / count))]))
  const window = joinWindow(zoom, grid.left, grid.top, grid.left + grid.step * grid.cells, grid.top + grid.step * grid.cells, 4, (x, y) => made.get(tileKey(zoom, x, y)))
  return { window: window!, has: new Set(made.keys()) }
}

const zone = zoneAt(HERE)
const from = mercator(HERE)
const EYE_M = 6
const [wide, close] = [WIDE, CLOSE].map((kind) => {
  const grid = gridOf(zone, kind)
  const covered = tilesUnder(kind.zoom, grid.left, grid.top, grid.left + grid.step * grid.cells, grid.top + grid.step * grid.cells)
  const heights = gridHeights(grid, [layer(COARSE_ZOOM, grid, baseTiles(zone).coarse), layer(kind.zoom, grid, covered)])
  const stepM = grid.step * zone.worldM
  return { grid, heights, stepM, mesh: buildMesh(heights, grid.cells, toleranceFrom(grid.cells, stepM)) }
})

/** Lo más alto que se ve hacia un lado, con los mismos puntos y la misma cuenta que usa la tarjeta gráfica. */
function drawnTop({ grid, stepM, mesh: { places } }: typeof wide, bearing: number, aside: number): { angle: number; bearing: number } {
  let best = { angle: -90, bearing: 0 }
  const [eyeX, eyeY] = [(from.x - zone.centre.x) * zone.worldM, (from.y - zone.centre.y) * zone.worldM]
  for (let at = 0; at < places.length; at += 4) {
    const [x, y] = [(places[at] - grid.cells / 2) * stepM - eyeX, (places[at + 1] - grid.cells / 2) * stepM - eyeY]
    const towards = (Math.atan2(x, -y) / rad + 360) % 360
    if (Math.abs((towards - bearing + 540) % 360 - 180) > aside) continue
    const metres = Math.hypot(x, y)
    const angle = Math.atan2(places[at + 2] / HEIGHT_STEPS - metres * metres * BEND - EYE_M, metres) / rad
    if (angle > best.angle) best = { angle, bearing: towards }
  }
  return best
}

test('un monte sale con el rumbo y la altura que tiene de verdad', () => {
  for (const [place, top, scene] of [[PEAK, PEAK_M, close], [PEAK, PEAK_M, wide], [RANGE, RANGE_M, wide]] as const) {
    const { metres, bearing } = course(HERE, place)
    const angle = Math.atan2(top - metres * metres * .87 / (2 * RADIUS) - EYE_M, metres) / rad
    const drawn = drawnTop(scene, bearing, 6)
    expect(Math.abs(drawn.bearing - bearing)).toBeLessThan(.6)
    // La cima cae entre dos puntos medidos: puede faltarle un poco, nunca sobrarle.
    expect(angle - drawn.angle).toBeGreaterThan(-.02)
    expect(angle - drawn.angle).toBeLessThan(angle * .08)
    const skyline = skylineAt(scene.heights, scene.grid, zone.worldM, from, EYE_M, bearing)
    expect(Math.abs(skyline.metres - metres)).toBeLessThan(250)
    expect(Math.abs(skyline.angleDeg - drawn.angle)).toBeLessThan(.15)
  }
})

test('la Tierra se curva: lo lejano se hunde y hacia el llano no asoma nada', () => {
  expect(dropAt(30_000)).toBeCloseTo(61.5, 0)
  expect(elevationAngle(100, 2, 50_000)).toBeLessThan(0)
  expect(skylineAt(wide.heights, wide.grid, zone.worldM, from, EYE_M, 300).angleDeg).toBeLessThan(0)
})

test('la malla no tiene rendijas y no se separa del relieve más de lo que se admite', () => {
  const cells = 64
  const heights = Float32Array.from({ length: (cells + 1) ** 2 }, (_, at) => 90 * Math.sin(at % (cells + 1) * .4) * Math.cos(Math.floor(at / (cells + 1)) * .27) + 100)
  const { places, indices } = buildMesh(heights, cells, () => 4)
  expect(indices.length / 3).toBeLessThan(cells * cells * 2)
  const edges = new Map<string, number>()
  let surface = 0
  let worst = 0
  for (let at = 0; at < indices.length; at += 3) {
    const corners = [0, 1, 2].map((corner) => indices[at + corner] * 4).map((place) => ({ x: places[place], y: places[place + 1], z: places[place + 2] / HEIGHT_STEPS }))
    const [a, b, c] = corners
    surface += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2
    corners.forEach((corner, index) => {
      const next = corners[(index + 1) % 3]
      const key = [corner, next].map(({ x, y }) => `${x},${y}`).sort().join(' ')
      edges.set(key, (edges.get(key) ?? 0) + 1)
      const [midX, midY] = [(corner.x + next.x) / 2, (corner.y + next.y) / 2]
      if (Number.isInteger(midX) && Number.isInteger(midY)) worst = Math.max(worst, Math.abs((corner.z + next.z) / 2 - heights[midY * (cells + 1) + midX]))
    })
  }
  // Lo cubre todo una sola vez, y cada lado es de dos triángulos salvo en el borde.
  expect(surface).toBe(cells * cells)
  const alone = [...edges].filter(([, count]) => count !== 2)
  expect(alone.every(([key, count]) => count === 1 && key.split(' ').map((corner) => corner.split(',').map(Number)).reduce(([ax, ay], [bx, by]) => [ax === bx && (ax === 0 || ax === cells) ? 1 : 0, ay === by && (ay === 0 || ay === cells) ? 1 : 0]).some(Boolean))).toBe(true)
  expect(worst).toBeLessThan(4.2)
})

test('se pide el relieve fino de donde hay montañas y no el del llano', () => {
  const { coarse } = baseTiles(zone)
  const grid = gridOf(zone, WIDE)
  const { window } = layer(COARSE_ZOOM, grid, coarse)
  const read = (x: number, y: number) => {
    const heights = new Float32Array(DEM_PX * DEM_PX)
    for (let at = 0; at < heights.length; at += 1) heights[at] = groundAt((x * DEM_PX + at % DEM_PX + .5) / 2 ** COARSE_ZOOM / DEM_PX, (y * DEM_PX + Math.floor(at / DEM_PX) + .5) / 2 ** COARSE_ZOOM / DEM_PX)
    return heights
  }
  expect(window.width).toBeGreaterThan(200)
  const tiles = fineTiles(zone, read, 2).map(([x, y]) => tileKey(10, x, y))
  for (const place of [PEAK, RANGE]) expect(tiles).toContain(tileKey(10, Math.floor(mercator(place).x * 1_024), Math.floor(mercator(place).y * 1_024)))
  expect(fineTiles(zone, () => new Float32Array(DEM_PX * DEM_PX))).toEqual([])
})

test('un relieve fino se funde con el de debajo donde se queda sin vecinas', () => {
  const one: Layered = { window: { zoom: 2, left: 0, top: 0, width: 1, height: 1, values: new Float32Array(1) }, has: new Set([tileKey(2, 1, 1), tileKey(2, 2, 1)]) }
  expect(sway(one, .375, .375)).toBe(1)
  expect(sway(one, .2501, .375)).toBeLessThan(.01)
  // Con la de al lado puesta, el borde entre las dos no se nota.
  expect(sway(one, .4999, .375)).toBe(1)
  expect(sway(one, .8, .375)).toBe(0)
})

test('solo se dibujan los trozos que se ven y los seguidos van juntos', () => {
  const pieces = new Float32Array(4 * PIECE_FIELDS)
  // Tres seguidos hacia el este y uno lejísimos.
  ;[[0, 30, 0, 0, 10, 10, 0, 50], [30, 60, 10, 0, 20, 10, 0, 50], [90, 9, 20, 0, 30, 10, 0, 50], [99, 6, 2_000, 0, 2_010, 10, 0, 50]].forEach((piece, at) => pieces.set(piece, at * PIECE_FIELDS))
  // Con esta matriz se ve todo.
  const all = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
  const grid = { pieces, stepM: 100, half: 0 }
  expect(visibleRuns(grid, all, [0, 500, 2], 0)).toEqual([[0, 99]])
  expect(visibleRuns(grid, all, [0, 500, 2], 1_500)).toEqual([[30, 69]])
  expect(2_000 * 100).toBeGreaterThan(REACH_M)
})
