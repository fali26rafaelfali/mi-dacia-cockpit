import { metresPerUnit, TILE_UNITS } from './buildingShapes'
import { roadStretch, streetWidthM } from './scale'
import { doubleArea, readTileLines, readTilePolygons, type Ring } from './vectorTile'

/**
 * Qué hay en el campo según OSM: a qué terreno pertenece cada punto, cómo se reparten las parcelas y por dónde
 * pasan calles y arroyos. Lo usan igual el suelo y la vegetación, para que cuenten lo mismo.
 */

export const KIND = {
  /** Pueblo, agua o sin datos: aquí no se pinta ni se planta nada. */
  nada: 0,
  /** Campo del que OSM no dice qué es: tierra y hierba, sin cultivos ni árboles. */
  campo: 1,
  /** Parque natural sin más detalle: igual, con algo más de monte bajo. */
  natural: 2,
  cultivo: 3, frutal: 4, vina: 5, prado: 6, matorral: 7, brezal: 8, bosque: 9, cesped: 10, parque: 11, arena: 12, humedal: 13, roca: 14,
} as const
export type Kind = typeof KIND[keyof typeof KIND]

/** Metros que mide el mundo a la altura de Cádiz. Con una sola medida, los dibujos casan entre teselas. */
export const WORLD_M = 32_340_000

export interface Region {
  kind: Kind
  /** Siempre el mismo para el mismo terreno, en todas sus teselas. */
  seed: number
  /** Hacia dónde van sus surcos o sus hileras. */
  cos: number
  sin: number
  /** Tan grande que se reparte en varias parcelas. */
  split: boolean
}

export interface Way { points: number[]; halfM: number }

export interface FieldScene {
  /** La primera es «nada» y la segunda, el campo sin datos. */
  regions: Region[]
  /** En el orden en que se pintan: lo último queda encima. */
  shapes: { region: number; rings: Ring[] }[]
  water: Ring[][]
  buildings: Ring[][]
  roads: Way[]
  streams: Way[]
  /** Metros por unidad de tesela. */
  metre: number
}

/** Número entre 0 y 1 que parece al azar, pero siempre el mismo para lo mismo. */
export function chance(a: number, b: number, c = 0): number {
  let h = Math.imul(a | 0, 374_761_393) ^ Math.imul(b | 0, 668_265_263) ^ Math.imul(c | 0, 2_147_483_629)
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177)
  h = Math.imul(h ^ (h >>> 16), 2_246_822_519)
  return ((h ^ (h >>> 14)) >>> 0) / 4_294_967_296
}

const LANDCOVER: Record<string, Kind> = {
  farmland: KIND.cultivo, orchard: KIND.frutal, plant_nursery: KIND.frutal, vineyard: KIND.vina,
  meadow: KIND.prado, grassland: KIND.prado, fell: KIND.prado, scrub: KIND.matorral, shrubbery: KIND.matorral, heath: KIND.brezal, tundra: KIND.brezal,
  park: KIND.parque, garden: KIND.parque, golf_course: KIND.parque,
}
const COVER_CLASS: Record<string, Kind> = { wood: KIND.bosque, farmland: KIND.cultivo, grass: KIND.cesped, wetland: KIND.humedal, sand: KIND.arena, rock: KIND.roca }

/** Usos del suelo que no son campo. Lo militar se queda fuera: casi todo es terreno abierto. */
const TOWN = /residential|suburb|quarter|neighbourhood|industrial|commercial|retail|garages|railway|bus_station|hospital|school|university|college|kindergarten|stadium|pitch|track|playground|cemetery|library|theme_park|zoo|dam/
/** A partir de aquí un cultivo se reparte en parcelas. */
const SPLIT_M2 = 45_000

/** El rumbo que más se repite en los lados del contorno. */
function mainDirection(ring: Ring): number {
  const votes = new Float64Array(36)
  for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
    const dx = ring[index] - ring[last]
    const dy = ring[index + 1] - ring[last + 1]
    const turn = ((Math.atan2(dy, dx) / Math.PI * 36) % 36 + 36) % 36
    votes[Math.floor(turn)] += Math.hypot(dx, dy)
  }
  return (votes.indexOf(Math.max(...votes)) + .5) * Math.PI / 36
}

function regionOf(kind: Kind, id: number, polygons: Ring[][], metre: number): Region {
  const seed = Math.floor(chance(id % 1_000_003, Math.floor(id / 1_000_003)) * 1_000_000)
  const outline = polygons.reduce<Ring>((best, [ring]) => ring.length > best.length ? ring : best, [])
  // Si sigue en la tesela de al lado, allí solo se ve el otro trozo: el rumbo sale del número, que es el mismo.
  const cut = polygons.some(([ring]) => ring.some((value) => value <= 0 || value >= TILE_UNITS))
  const turn = cut ? chance(seed, 7) * Math.PI : mainDirection(outline)
  const area = polygons.reduce((sum, [ring]) => sum + doubleArea(ring) / 2, 0) * metre * metre
  return { kind, seed, cos: Math.cos(turn), sin: Math.sin(turn), split: kind === KIND.cultivo && (cut || area > SPLIT_M2) }
}

function roadHalfM(kind: string, ramp: boolean): number | null {
  const layer = kind === 'motorway' ? ramp ? 'motorway_link' : 'motorway'
    : kind === 'trunk' || kind === 'primary' ? ramp ? 'link' : 'trunk_primary'
    : kind === 'secondary' || kind === 'tertiary' ? 'secondary'
    : kind === 'minor' || kind === 'busway' ? 'minor' : kind === 'service' ? 'service'
    : kind === 'track' || kind === 'path' ? 'path' : null
  // Con su borde, y tan ancha como se llega a dibujar.
  if (layer) return streetWidthM(`${layer}_casing`)! * roadStretch(18) / 2
  return kind === 'rail' || kind === 'transit' ? 3 : null
}

/** Lee una tesela de OpenFreeMap. Sin bytes (mar abierto o campo vacío) sale una escena sin nada dentro. */
export function readScene(bytes: Uint8Array | null, tileY: number, zoom = 14): FieldScene {
  const metre = metresPerUnit(tileY, zoom)
  const base = (kind: Kind): Region => ({ kind, seed: kind, cos: 1, sin: 0, split: false })
  const scene: FieldScene = { regions: [base(KIND.nada), base(KIND.campo)], shapes: [], water: [], buildings: [], roads: [], streams: [], metre }
  if (!bytes) return scene
  const layers = readTilePolygons(bytes, ['park', 'landuse', 'aeroway', 'landcover', 'water', 'building'])
  const features = (name: string) => layers[name]?.features ?? []
  const add = (region: number, polygons: Ring[][]) => polygons.forEach((rings) => scene.shapes.push({ region, rings }))
  const region = (kind: Kind, id: number, polygons: Ring[][]) => {
    // Las zonas se guardan en un byte: si no caben más, se comparte una del mismo tipo.
    if (scene.regions.length < 255) return scene.regions.push(regionOf(kind, id, polygons, metre)) - 1
    return Math.max(1, scene.regions.findIndex((known) => known.kind === kind))
  }
  const nature = features('park')
  if (nature.length) {
    const shared = scene.regions.push(base(KIND.natural)) - 1
    nature.forEach(({ polygons }) => add(shared, polygons))
  }
  for (const { id = 0, properties, polygons } of features('landuse')) {
    const use = String(properties.class)
    if (use === 'quarry') add(region(KIND.roca, id, polygons), polygons)
    else if (TOWN.test(use)) add(0, polygons)
  }
  features('aeroway').forEach(({ polygons }) => add(0, polygons))
  const area = (polygons: Ring[][]) => polygons.reduce((sum, [ring]) => sum + doubleArea(ring), 0)
  const cover = features('landcover').map((feature) => ({ ...feature, size: area(feature.polygons) })).sort((a, b) => b.size - a.size)
  for (const { id = 0, properties, polygons } of cover) {
    const kind = LANDCOVER[String(properties.subclass)] ?? COVER_CLASS[String(properties.class)]
    if (kind !== undefined) add(region(kind, id, polygons), polygons)
  }
  scene.water = features('water').flatMap(({ polygons }) => polygons)
  scene.buildings = features('building').flatMap(({ polygons }) => polygons)
  const lines = readTileLines(bytes, ['transportation', 'waterway'])
  for (const { properties, lines: found } of lines.transportation?.features ?? []) {
    const halfM = properties.brunnel === 'tunnel' ? null : roadHalfM(String(properties.class), properties.ramp === 1)
    if (halfM !== null) found.forEach((points) => scene.roads.push({ points, halfM }))
  }
  for (const { properties, lines: found } of lines.waterway?.features ?? []) {
    if (properties.brunnel === 'tunnel' || properties.class === 'drain') continue
    found.forEach((points) => scene.streams.push({ points, halfM: properties.class === 'river' ? 4 : 1.5 }))
  }
  return scene
}

/** Ventana de una cuadrícula sobre la tesela: esquina en unidades de tesela y unidades por casilla. */
export interface Window { x: number; y: number; step: number; width: number; height: number }

/** Rellena un polígono con sus huecos. Cuenta una casilla si su centro cae dentro. */
export function fillRings(grid: Uint8Array, { x: left, y: top, step, width, height }: Window, rings: readonly Ring[], value: number): void {
  const rows: number[][] = []
  for (const ring of rings) {
    for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
      let [ax, ay, bx, by] = [(ring[last] - left) / step - .5, (ring[last + 1] - top) / step - .5, (ring[index] - left) / step - .5, (ring[index + 1] - top) / step - .5]
      if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay]
      for (let row = Math.max(0, Math.ceil(ay)); row < by && row < height; row += 1) (rows[row] ??= []).push(ax + (bx - ax) * (row - ay) / (by - ay))
    }
  }
  rows.forEach((crossings, row) => {
    crossings.sort((a, b) => a - b)
    for (let at = 0; at + 1 < crossings.length; at += 2) {
      const from = Math.max(0, Math.ceil(crossings[at]))
      const to = Math.min(width, Math.ceil(crossings[at + 1]))
      if (to > from) grid.fill(value, row * width + from, row * width + to)
    }
  })
}

/** A qué zona pertenece cada casilla. */
export function regionGrid(scene: FieldScene, window: Window): Uint8Array {
  const grid = new Uint8Array(window.width * window.height).fill(1)
  for (const { region, rings } of scene.shapes) fillRings(grid, window, rings, region)
  return grid
}

const TOWN_CELLS = 64
const TOWN_UNITS = TILE_UNITS / TOWN_CELLS

/**
 * Cuánto pueblo hay alrededor de cada punto, de 0 a 1. Muchos núcleos no tienen dibujado su suelo urbano en OSM:
 * donde hay casas juntas tampoco es campo.
 */
export function townMap(scene: FieldScene): (x: number, y: number) => number {
  const built = new Float32Array(TOWN_CELLS * TOWN_CELLS)
  for (const [ring] of scene.buildings) {
    const column = Math.floor(ring[0] / TOWN_UNITS)
    const row = Math.floor(ring[1] / TOWN_UNITS)
    if (column >= 0 && row >= 0 && column < TOWN_CELLS && row < TOWN_CELLS) built[row * TOWN_CELLS + column] += doubleArea(ring) / 2 / TOWN_UNITS ** 2
  }
  const spread = new Float32Array(built.length)
  for (let row = 0; row < TOWN_CELLS; row += 1) {
    for (let column = 0; column < TOWN_CELLS; column += 1) {
      let sum = 0
      let weight = 0
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (row + dy < 0 || column + dx < 0 || row + dy >= TOWN_CELLS || column + dx >= TOWN_CELLS) continue
          const near = 1 / (1 + dx * dx + dy * dy)
          sum += Math.min(.6, built[(row + dy) * TOWN_CELLS + column + dx]) * near
          weight += near
        }
      }
      spread[row * TOWN_CELLS + column] = Math.min(1, Math.max(0, (sum / weight - .05) / .1))
    }
  }
  const at = (column: number, row: number) => spread[Math.min(TOWN_CELLS - 1, Math.max(0, row)) * TOWN_CELLS + Math.min(TOWN_CELLS - 1, Math.max(0, column))]
  return (x, y) => {
    const [across, down] = [x / TOWN_UNITS - .5, y / TOWN_UNITS - .5]
    const [column, row] = [Math.floor(across), Math.floor(down)]
    const [fx, fy] = [across - column, down - row]
    return (at(column, row) * (1 - fx) + at(column + 1, row) * fx) * (1 - fy) + (at(column, row + 1) * (1 - fx) + at(column + 1, row + 1) * fx) * fy
  }
}

const WAY_CELLS = 64
const WAY_UNITS = TILE_UNITS / WAY_CELLS
export const WAY_REACH_M = 14

/** Lo que falta para tocar la calle o el arroyo más cercano, en metros; negativo si se está encima. */
export function clearanceOf(ways: readonly Way[], metre: number): (x: number, y: number) => number {
  const cells: number[][] = []
  const segments: number[] = []
  for (const { points, halfM } of ways) {
    const reach = (halfM + WAY_REACH_M) / metre
    for (let index = 2; index < points.length; index += 2) {
      const [ax, ay, bx, by] = [points[index - 2], points[index - 1], points[index], points[index + 1]]
      const id = segments.push(ax, ay, bx - ax, by - ay, (bx - ax) ** 2 + (by - ay) ** 2 || 1, halfM) - 6
      for (let row = Math.max(0, Math.floor((Math.min(ay, by) - reach) / WAY_UNITS)); row <= Math.min(WAY_CELLS - 1, (Math.max(ay, by) + reach) / WAY_UNITS); row += 1) {
        for (let column = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / WAY_UNITS)); column <= Math.min(WAY_CELLS - 1, (Math.max(ax, bx) + reach) / WAY_UNITS); column += 1) (cells[row * WAY_CELLS + column] ??= []).push(id)
      }
    }
  }
  return (x, y) => {
    const cell = cells[Math.min(WAY_CELLS - 1, Math.max(0, Math.floor(y / WAY_UNITS))) * WAY_CELLS + Math.min(WAY_CELLS - 1, Math.max(0, Math.floor(x / WAY_UNITS)))]
    let least = WAY_REACH_M
    if (cell) for (const id of cell) {
      const px = x - segments[id]
      const py = y - segments[id + 1]
      const dx = segments[id + 2]
      const dy = segments[id + 3]
      const amount = Math.min(1, Math.max(0, (px * dx + py * dy) / segments[id + 4]))
      const [offX, offY] = [px - dx * amount, py - dy * amount]
      least = Math.min(least, Math.sqrt(offX * offX + offY * offY) * metre - segments[id + 5])
    }
    return least
  }
}

export const CROP = { arado: 0, rastrojo: 1, verde: 2, barbecho: 3, cereal: 4 } as const
const CROPS = [CROP.arado, CROP.rastrojo, CROP.rastrojo, CROP.verde, CROP.barbecho, CROP.cereal, CROP.cereal, CROP.verde] as const

export interface Parcel {
  crop: typeof CROP[keyof typeof CROP]
  seed: number
  /** Metros a lo ancho de los surcos y a lo largo de ellos. */
  across: number
  along: number
  /** Metros hasta la linde más cercana de las que reparten el terreno. */
  edgeM: number
}

const BAND_M = 74
const PIECE_M = 128

/** Parcela en la que cae un punto (en metros del mundo). Escribe en `out`: se pregunta por cada píxel. */
export function parcelAt({ seed, cos, sin, split }: Region, x: number, y: number, out: Parcel): Parcel {
  const u = x * cos + y * sin
  const v = y * cos - x * sin
  out.across = v
  out.along = u
  out.edgeM = 99
  out.seed = seed
  if (split) {
    const band = Math.floor(v / BAND_M)
    const wide = PIECE_M * (.8 + .7 * chance(band, seed, 1))
    const shifted = u + chance(band, seed, 2) * wide
    const piece = Math.floor(shifted / wide)
    const inBand = v - band * BAND_M
    const inPiece = shifted - piece * wide
    out.edgeM = Math.min(inBand, BAND_M - inBand, inPiece, wide - inPiece)
    out.seed = Math.floor(chance(band * 31 + piece, seed, 3) * 1_000_000)
    // Alguna se labra al revés que las demás.
    if (chance(out.seed, 5) > .7) { out.across = u; out.along = v }
  }
  out.crop = CROPS[Math.floor(chance(out.seed, 11) * CROPS.length)]
  return out
}

/** Separación entre árboles de una plantación y entre cepas. */
export const ORCHARD_M = 6.6
export const VINE_M = 2.8
/** Naranjos o frutales en vez de olivos. */
export const isCitrus = ({ seed }: Region) => chance(seed, 21) > .6
/** A cada hilera le falta algún árbol. */
export const treeMissing = (row: number, column: number, seed: number) => chance(row, column, seed) < .05
