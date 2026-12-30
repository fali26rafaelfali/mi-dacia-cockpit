import { TILE_UNITS } from './buildingShapes'
import { chance, clearanceOf, CROP, fillRings, isCitrus, KIND, ORCHARD_M, parcelAt, regionGrid, townMap, treeMissing, VINE_M, WORLD_M, type FieldScene, type Kind, type Parcel, type Region } from './fieldPlan'
import { createNoise, noiseAt, PATCHES } from './reliefNoise'
import { WORLD_M as SLOPES_WORLD_M } from './reliefPaint'

/** Qué planta va en cada sitio. Todo sale de la posición: al volver al mismo lugar están las mismas. */

/** Dibujos de la hoja, en su orden. Los que tienen vista desde arriba la llevan al lado. */
export const PLANTS = ['pino', 'alcornoque', 'encina', 'eucalipto', 'olivo', 'naranjo', 'masa', 'lentisco', 'jara', 'palmito', 'pita', 'canas', 'junco', 'seca', 'verde', 'cereal', 'roca'] as const
export type Plant = typeof PLANTS[number]
const P = Object.fromEntries(PLANTS.map((name, index) => [name, index])) as Record<Plant, number>

/** Metros que abarca cada dibujo a su tamaño normal. */
const FRAME_M: Record<Plant, number> = {
  pino: 10.6, alcornoque: 9.9, encina: 7.9, eucalipto: 16.4, olivo: 6.1, naranjo: 4.9, masa: 36, lentisco: 3.8, jara: 3, palmito: 2.4, pita: 2.8, canas: 5.3,
  junco: 2.2, seca: 2.15, verde: 1.85, cereal: 1.6, roca: 2.8,
}

/** Repartos: cada uno llega a una distancia. Las masas de copas, casi al horizonte; la hierba, solo alrededor. */
export const TIER = { arboles: 0, masa: 1, matas: 2, hierba: 3 } as const
export type Tier = typeof TIER[keyof typeof TIER]
/** Casillas por lado en que se parte una tesela de datos para cada reparto. */
export const TIER_CELLS = [8, 4, 16, 64] as const

/** Datos de cada planta: x, y (unidades de tesela), altura del suelo, metros que abarca y lo demás en un número. */
export const PLANT_FIELDS = 5

/** Dibujo, si va dado la vuelta, su tono (0 a 127) y su turno: las de turno alto son las primeras que se quitan de lejos. */
export const packPlant = (plant: number, flip: boolean, tint: number, turn: number) =>
  plant + (flip ? 32 : 0) + Math.min(127, Math.floor(tint * 128)) * 64 + Math.min(255, Math.max(0, Math.floor(turn * 256))) * 8192
export const turnOf = (packed: number) => Math.floor(packed / 8192) / 256
export const plantOf = (packed: number) => PLANTS[packed % 32]

/** De un bosque se ve la masa; de los árboles sueltos y en hilera, cada uno: a estos les toca antes. */
const FIRST_TURNS = .05

export interface Planting {
  scene: FieldScene
  grid: Uint8Array
  /** Unidades de tesela por casilla de `grid`. */
  step: number
  side: number
  toRoad: (x: number, y: number) => number
  toStream: (x: number, y: number) => number
  town: (x: number, y: number) => number
  tile: { x: number; y: number }
}

const GRID_SIDE = 1024

/** Lo que hace falta saber de una tesela para plantar en ella. */
export function preparePlanting(scene: FieldScene, tile: { x: number; y: number }, side = GRID_SIDE): Planting {
  const step = TILE_UNITS / side
  const window = { x: 0, y: 0, step, width: side, height: side }
  const grid = regionGrid(scene, window)
  // En el agua y en las casas no crece nada.
  for (const rings of [...scene.water, ...scene.buildings]) fillRings(grid, window, rings, 0)
  return { scene, grid, step, side, toRoad: clearanceOf(scene.roads, scene.metre), toStream: clearanceOf(scene.streams, scene.metre), town: townMap(scene), tile }
}

interface Cell { x0: number; y0: number; x1: number; y1: number }

/** Lo que admite cada terreno en cada reparto: metros entre plantas, cuántas prosperan y cuáles son. */
type Mix = readonly (readonly [Plant, share: number])[]
interface Growth { every: number; thrive: number; mix: Mix; scale: readonly [number, number] }

const BUSHES: Mix = [['lentisco', .42], ['jara', .27], ['palmito', .2], ['pita', .03], ['roca', .08]]
const DRY: Mix = [['seca', .86], ['verde', .14]]
const GROWTH: Record<Tier, Partial<Record<Kind, Growth>>> = {
  [TIER.arboles]: {
    [KIND.bosque]: { every: 6.4, thrive: .93, mix: [], scale: [.72, 1.25] },
    [KIND.parque]: { every: 21, thrive: .5, mix: [['pino', .45], ['encina', .4], ['eucalipto', .15]], scale: [.7, 1.05] },
    [KIND.prado]: { every: 74, thrive: .4, mix: [['encina', .55], ['alcornoque', .25], ['olivo', .2]], scale: [.75, 1.1] },
    [KIND.matorral]: { every: 34, thrive: .5, mix: [['encina', .5], ['olivo', .35], ['pino', .15]], scale: [.45, .75] },
    [KIND.brezal]: { every: 60, thrive: .4, mix: [['encina', .6], ['olivo', .4]], scale: [.4, .65] },
  },
  // Las masas salen aparte, en `canopy`.
  [TIER.masa]: {},
  [TIER.matas]: {
    [KIND.campo]: { every: 4.4, thrive: .9, mix: BUSHES, scale: [.5, 1.1] },
    [KIND.natural]: { every: 4.4, thrive: 1, mix: BUSHES, scale: [.6, 1.3] },
    [KIND.prado]: { every: 13, thrive: .35, mix: [['jara', .4], ['palmito', .25], ['lentisco', .25], ['roca', .1]], scale: [.4, .8] },
    [KIND.matorral]: { every: 3, thrive: .78, mix: BUSHES, scale: [.55, 1.15] },
    [KIND.brezal]: { every: 3.7, thrive: .68, mix: [['jara', .55], ['lentisco', .18], ['palmito', .16], ['roca', .11]], scale: [.45, .9] },
    [KIND.bosque]: { every: 6.2, thrive: .5, mix: [['lentisco', .5], ['palmito', .28], ['jara', .22]], scale: [.5, .95] },
    [KIND.parque]: { every: 19, thrive: .3, mix: [['lentisco', 1]], scale: [.45, .7] },
    [KIND.humedal]: { every: 3.6, thrive: .72, mix: [['junco', .62], ['canas', .38]], scale: [.75, 1.1] },
    [KIND.roca]: { every: 7, thrive: .55, mix: [['roca', .68], ['jara', .22], ['palmito', .1]], scale: [.6, 1.7] },
  },
  [TIER.hierba]: {
    [KIND.campo]: { every: 1.25, thrive: .62, mix: DRY, scale: [.5, 1] },
    [KIND.natural]: { every: 1.15, thrive: .68, mix: DRY, scale: [.55, 1.1] },
    [KIND.frutal]: { every: 1.5, thrive: .4, mix: [['verde', .6], ['seca', .4]], scale: [.45, .8] },
    [KIND.vina]: { every: 1.7, thrive: .25, mix: DRY, scale: [.4, .7] },
    [KIND.prado]: { every: 1, thrive: .85, mix: [['seca', .8], ['verde', .2]], scale: [.7, 1.25] },
    [KIND.matorral]: { every: 1.2, thrive: .7, mix: DRY, scale: [.6, 1.15] },
    [KIND.brezal]: { every: 1.2, thrive: .7, mix: DRY, scale: [.5, 1] },
    [KIND.bosque]: { every: 1.6, thrive: .5, mix: [['seca', .7], ['verde', .3]], scale: [.5, .95] },
    [KIND.cesped]: { every: 1.7, thrive: .4, mix: [['verde', 1]], scale: [.35, .6] },
    [KIND.parque]: { every: 1.7, thrive: .4, mix: [['verde', 1]], scale: [.35, .6] },
    [KIND.arena]: { every: 6, thrive: .12, mix: [['seca', 1]], scale: [.5, .8] },
    [KIND.humedal]: { every: 1.2, thrive: .7, mix: [['junco', .45], ['verde', .55]], scale: [.6, 1] },
    [KIND.roca]: { every: 2.2, thrive: .4, mix: DRY, scale: [.4, .8] },
  },
}

/** Rodales: a una mancha de pinos le sigue otra de alcornoques, en vez de salir todo revuelto. */
const STANDS: readonly Mix[] = [
  [['pino', .85], ['encina', .15]],
  [['alcornoque', .7], ['encina', .3]],
  [['encina', .55], ['alcornoque', .25], ['pino', .2]],
  [['eucalipto', .85], ['encina', .15]],
  [['pino', .5], ['alcornoque', .5]],
]
const STAND_M = 150

function pick(mix: Mix, luck: number): Plant {
  let left = luck
  for (const [plant, share] of mix) if ((left -= share) < 0) return plant
  return mix[mix.length - 1][0]
}

/** Metros que necesita libres alrededor: en los árboles, el ancho de la copa. */
const ROOM_M: Partial<Record<Plant, number>> = { pino: 3.4, alcornoque: 3.4, encina: 2.8, eucalipto: 3, olivo: 2.2, naranjo: 1.7, lentisco: 1.4, jara: 1.1, palmito: 1, pita: 1, canas: 1.1, roca: 1 }

/**
 * Plantas de una casilla. Cada una pertenece a la casilla en la que cae su pie, así que entre teselas ni faltan
 * ni se repiten. `ground` da la altura del terreno en ese punto.
 */
export function plantCell(planting: Planting, tier: Tier, column: number, row: number, ground: (x: number, y: number) => number): Float32Array<ArrayBuffer> {
  const units = TILE_UNITS / TIER_CELLS[tier]
  const cell: Cell = { x0: column * units, y0: row * units, x1: (column + 1) * units, y1: (row + 1) * units }
  const found: number[] = []
  const kinds = regionsIn(planting, cell)
  const { regions } = planting.scene
  const spacings = new Map<number, Kind[]>()
  for (const index of kinds) {
    const growth = GROWTH[tier][regions[index].kind]
    if (growth && !spacings.get(growth.every)?.includes(regions[index].kind)) spacings.set(growth.every, [...spacings.get(growth.every) ?? [], regions[index].kind])
  }
  for (const [every, wanted] of spacings) scatter(planting, tier, cell, every, wanted, ground, found)
  for (const index of kinds) {
    const region = regions[index]
    if (region.kind === KIND.frutal && tier === TIER.arboles) grove(planting, cell, index, region, ground, found)
    if (region.kind === KIND.vina && tier === TIER.matas) vines(planting, cell, index, region, ground, found)
    if (region.kind === KIND.cultivo && (tier === TIER.matas || tier === TIER.hierba)) crops(planting, tier, cell, index, region, ground, found)
    if (region.kind === KIND.bosque && tier === TIER.masa) canopy(planting, cell, index, ground, found)
  }
  if (tier === TIER.matas && planting.scene.streams.length) reeds(planting, cell, ground, found)
  return byTurn(found)
}

function byTurn(found: readonly number[]): Float32Array<ArrayBuffer> {
  // El turno son los bits altos: basta con ordenar por el número entero.
  const order = Array.from({ length: found.length / PLANT_FIELDS }, (_, index) => index * PLANT_FIELDS).sort((a, b) => found[a + 4] - found[b + 4] || a - b)
  const sorted = new Float32Array(found.length)
  order.forEach((from, index) => { for (let part = 0; part < PLANT_FIELDS; part += 1) sorted[index * PLANT_FIELDS + part] = found[from + part] })
  return sorted
}

/** Zonas que tocan la casilla. */
function regionsIn({ grid, step, side }: Planting, { x0, y0, x1, y1 }: Cell): Set<number> {
  const regions = new Set<number>()
  for (let row = Math.floor(y0 / step); row < Math.min(side, y1 / step); row += 1) {
    for (let column = Math.floor(x0 / step); column < Math.min(side, x1 / step); column += 1) regions.add(grid[row * side + column])
  }
  regions.delete(0)
  return regions
}

/** Zona en un punto, o 0 si es pueblo, casa, agua o cae fuera de la tesela. */
function regionAt({ grid, step, side }: Planting, x: number, y: number): number {
  const [column, row] = [Math.floor(x / step), Math.floor(y / step)]
  return column < 0 || row < 0 || column >= side || row >= side ? 0 : grid[row * side + column]
}

/** ¿Cabe ahí? Ni pisa la calle, ni una casa, ni el agua, ni se sale de su terreno. */
function hasRoom(planting: Planting, x: number, y: number, roomM: number, tier: Tier): boolean {
  if (planting.toRoad(x, y) < (tier === TIER.hierba ? .45 : .5 + roomM * .85)) return false
  if (tier === TIER.hierba) return true
  return !around(planting, x, y, roomM).includes(0)
}

/** Zonas a los cuatro lados de un punto. Lo que se sale de la tesela cuenta como su borde. */
function around(planting: Planting, x: number, y: number, metres: number): number[] {
  const reach = metres / planting.scene.metre
  const inside = (value: number) => Math.min(TILE_UNITS - 1, Math.max(0, value))
  return [[reach, 0], [-reach, 0], [0, reach], [0, -reach]].map(([dx, dy]) => regionAt(planting, inside(x + dx), inside(y + dy)))
}

const toWorld = (tile: number, units: number) => (tile + units / TILE_UNITS) * WORLD_M / 16_384
const toUnits = (tile: number, metres: number) => (metres * 16_384 / WORLD_M - tile) * TILE_UNITS

function put(found: number[], x: number, y: number, plant: Plant, scale: number, luck: number, turn: number, ground: (x: number, y: number) => number): void {
  found.push(x, y, ground(x, y), FRAME_M[plant] * scale, packPlant(P[plant], luck * 53 % 1 < .5, luck * 17 % 1, turn))
}

let thickets: ((x: number, y: number) => number) | null = null

/**
 * Cuánto monte bajo hay en una ladera de la que OSM no dice nada, de 0 a 1: crece en las mismas manchas oscuras que
 * pinta `reliefPaint.ts`. En lo llano casi todo está segado o pastado, y quedan matas sueltas.
 */
function wildness(worldX: number, worldY: number, x: number, y: number, metre: number, ground: (x: number, y: number) => number): number {
  if (!thickets) {
    const noise = createNoise()
    const [wide, broad] = [noiseAt(noise, 2_300, 4), noiseAt(noise, 410, 4)]
    thickets = (px, py) => wide(px, py, PATCHES) * .5 + broad(px * .819 + py * .574, py * .819 - px * .574, PATCHES) * .5
  }
  const same = SLOPES_WORLD_M / WORLD_M
  const thick = Math.min(1, Math.max(0, (thickets(worldX * same, worldY * same) - .36) * 3.2))
  if (thick < .05) return .05
  const reach = 15 / metre
  const steep = Math.hypot(ground(x + reach, y) - ground(x - reach, y), ground(x, y + reach) - ground(x, y - reach)) / 30
  return .05 + (thick * .85) * Math.min(1, Math.max(0, (steep - .05) / .1))
}

/** Reparto suelto: una cuadrícula en la que cada planta se mueve de su sitio al azar. */
function scatter(planting: Planting, tier: Tier, cell: Cell, every: number, wanted: readonly Kind[], ground: (x: number, y: number) => number, found: number[]): void {
  const { tile, scene } = planting
  const salt = tier * 100 + Math.round(every * 10)
  const [fromX, toX] = [Math.floor(toWorld(tile.x, cell.x0) / every) - 1, Math.ceil(toWorld(tile.x, cell.x1) / every)]
  const [fromY, toY] = [Math.floor(toWorld(tile.y, cell.y0) / every) - 1, Math.ceil(toWorld(tile.y, cell.y1) / every)]
  for (let row = fromY; row <= toY; row += 1) {
    for (let column = fromX; column <= toX; column += 1) {
      const luck = chance(column, row, salt)
      const worldX = (column + .08 + .84 * luck) * every
      const worldY = (row + .08 + .84 * chance(row, column, salt + 1)) * every
      const [x, y] = [toUnits(tile.x, worldX), toUnits(tile.y, worldY)]
      if (x < cell.x0 || y < cell.y0 || x >= cell.x1 || y >= cell.y1) continue
      const region = scene.regions[regionAt(planting, x, y)]
      if (!wanted.includes(region.kind)) continue
      const growth = GROWTH[tier][region.kind]!
      const fate = chance(column, row, salt + 2)
      // A corros: donde hay una mata suele haber más.
      const patchy = tier === TIER.arboles ? 1 : .55 + .9 * clump(worldX / (every * 7), worldY / (every * 7), salt)
      if (fate > growth.thrive * patchy) continue
      const wild = tier === TIER.matas && (region.kind === KIND.campo || region.kind === KIND.natural)
      if (wild && fate > growth.thrive * wildness(worldX, worldY, x, y, scene.metre, ground)) continue
      if (region.kind === KIND.campo && planting.town(x, y) > .15) continue
      const kind = chance(column, row, salt + 3)
      const plant = pick(region.kind === KIND.bosque && tier === TIER.arboles ? standAt(worldX, worldY) : growth.mix, kind)
      const size = growth.scale[0] + (growth.scale[1] - growth.scale[0]) * chance(column, row, salt + 4)
      if (!hasRoom(planting, x, y, (ROOM_M[plant] ?? 0) * size, tier)) continue
      const turn = chance(column, row, salt + 5)
      const trees = tier === TIER.arboles
      put(found, x, y, plant, size, kind * 7 + luck, !trees ? turn : region.kind === KIND.bosque ? FIRST_TURNS + .01 + turn * (.99 - FIRST_TURNS) : turn * FIRST_TURNS, ground)
    }
  }
}

/** Manchas suaves de 0 a 1. */
function clump(x: number, y: number, salt: number): number {
  const [column, row] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [x - column, y - row]
  const at = (dx: number, dy: number) => chance(column + dx, row + dy, salt + 9)
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
}

/** Rodal de ese punto, con los bordes movidos para que no salgan cuadrados. */
function standAt(x: number, y: number): Mix {
  const bentX = x + (clump(x / 60, y / 60, 5) - .5) * 120
  const bentY = y + (clump(x / 60, y / 60, 6) - .5) * 120
  return STANDS[Math.floor(chance(Math.floor(bentX / STAND_M), Math.floor(bentY / STAND_M), 8) * STANDS.length)]
}

/** Recorre los puntos de una cuadrícula girada como los surcos de la zona que caen en la casilla y en ella. */
function rows(planting: Planting, cell: Cell, index: number, { cos, sin }: Region, acrossM: number, alongM: number, visit: (x: number, y: number, row: number, column: number, worldX: number, worldY: number) => void): void {
  const { tile } = planting
  const corners = [[cell.x0, cell.y0], [cell.x1, cell.y0], [cell.x0, cell.y1], [cell.x1, cell.y1]].map(([x, y]) => [toWorld(tile.x, x), toWorld(tile.y, y)])
  const u = corners.map(([x, y]) => (x * cos + y * sin) / alongM)
  const v = corners.map(([x, y]) => (y * cos - x * sin) / acrossM)
  for (let row = Math.floor(Math.min(...v)); row <= Math.max(...v); row += 1) {
    for (let column = Math.floor(Math.min(...u)); column <= Math.max(...u); column += 1) {
      const [along, across] = [(column + .5) * alongM, (row + .5) * acrossM]
      const [worldX, worldY] = [along * cos - across * sin, across * cos + along * sin]
      const [x, y] = [toUnits(tile.x, worldX), toUnits(tile.y, worldY)]
      if (x < cell.x0 || y < cell.y0 || x >= cell.x1 || y >= cell.y1 || regionAt(planting, x, y) !== index) continue
      visit(x, y, row, column, worldX, worldY)
    }
  }
}

/** Olivar o frutales: en hileras, con alguna falta. */
function grove(planting: Planting, cell: Cell, index: number, region: Region, ground: (x: number, y: number) => number, found: number[]): void {
  const plant = isCitrus(region) ? 'naranjo' : 'olivo'
  rows(planting, cell, index, region, ORCHARD_M, ORCHARD_M, (x, y, row, column) => {
    const luck = chance(row, column, region.seed + 1)
    if (treeMissing(row, column, region.seed) || !hasRoom(planting, x, y, ROOM_M[plant]!, TIER.arboles)) return
    const off = (luck - .5) * .6 / planting.scene.metre
    put(found, Math.min(cell.x1 - .01, Math.max(cell.x0, x + off)), y, plant, .82 + .3 * luck, luck * 3, luck * FIRST_TURNS, ground)
  })
}

function vines(planting: Planting, cell: Cell, index: number, region: Region, ground: (x: number, y: number) => number, found: number[]): void {
  rows(planting, cell, index, region, VINE_M, 1.6, (x, y, row, column) => {
    const luck = chance(row, column, region.seed)
    if (luck > .94 || !hasRoom(planting, x, y, .6, TIER.matas)) return
    put(found, x, y, 'lentisco', .36 + .1 * luck, luck * 3, luck, ground)
  })
}

const parcel: Parcel = { crop: 0, seed: 0, across: 0, along: 0, edgeM: 0 }
const CROP_PLANT: Partial<Record<number, readonly [Plant, thrive: number, low: number, high: number]>> = {
  [CROP.cereal]: ['cereal', .97, .78, 1], [CROP.rastrojo]: ['seca', .5, .4, .65], [CROP.verde]: ['verde', .75, .45, .7], [CROP.barbecho]: ['seca', .5, .5, .95],
}

/** Lo sembrado va en surcos; en las lindes, que nadie labra, crecen matas y hierba. */
function crops(planting: Planting, tier: Tier, cell: Cell, index: number, region: Region, ground: (x: number, y: number) => number, found: number[]): void {
  const hedge = tier === TIER.matas
  rows(planting, cell, index, region, hedge ? 3.4 : 1.15, hedge ? 3.4 : 1.2, (x, y, row, column, worldX, worldY) => {
    const luck = chance(row, column, region.seed + tier)
    parcelAt(region, worldX, worldY, parcel)
    if (hedge) {
      if (parcel.edgeM > 2.2 || luck > .34 || !hasRoom(planting, x, y, 1.2, TIER.matas)) return
      put(found, x, y, pick([['lentisco', .5], ['jara', .28], ['palmito', .12], ['pita', .1]], luck / .34), .45 + luck, luck * 9, luck / .34, ground)
      return
    }
    if (!hasRoom(planting, x, y, 0, TIER.hierba)) return
    const wild = parcel.edgeM < 1.6
    const sown = wild ? ['seca', .9, .6, 1.1] as const : CROP_PLANT[parcel.crop]
    if (!sown || luck > sown[1]) return
    const loose = wild || parcel.crop === CROP.barbecho ? (chance(column, row, 4) - .5) / planting.scene.metre : 0
    const at = Math.min(cell.x1 - .01, Math.max(cell.x0, x + loose))
    const other = chance(column, row, region.seed + 7)
    put(found, at, y, sown[0], sown[2] + (sown[3] - sown[2]) * other, luck * 5, other, ground)
  })
}

/** Trozos de bosque ya hechos, para cuando está tan lejos que no se distinguen los árboles. */
const CANOPY_M = 20
/** Todas al mismo aire, para que casen entre teselas. Seno y coseno exactos: tan lejos del origen, un redondeo son kilómetros. */
const CANOPY_TURN = { cos: Math.cos(.54), sin: Math.sin(.54) }
function canopy(planting: Planting, cell: Cell, index: number, ground: (x: number, y: number) => number, found: number[]): void {
  const { scene } = planting
  const wooded = (x: number, y: number, roomM: number) => around(planting, x, y, roomM).every((region) => scene.regions[region].kind === KIND.bosque)
  rows(planting, cell, index, { ...scene.regions[index], ...CANOPY_TURN }, CANOPY_M, CANOPY_M, (x, y, row, column) => {
    const luck = chance(row, column, 61)
    const turn = chance(column, row, 62)
    const across = Math.min(cell.x1 - .01, Math.max(cell.x0, x + (luck - .5) * 13 / scene.metre))
    const down = Math.min(cell.y1 - .01, Math.max(cell.y0, y + (turn - .5) * 13 / scene.metre))
    // Más pequeños donde el bosque se estrecha: nunca más anchos que él.
    const scale = [1, .7, .46].find((size) => planting.toRoad(across, down) > 13 * size && wooded(across, down, 15 * size))
    if (scale) put(found, across, down, 'masa', scale * (.76 + .42 * (luck * 7 % 1)), luck * 3, turn, ground)
  })
}

/** Cañas a la orilla de los arroyos. */
function reeds(planting: Planting, cell: Cell, ground: (x: number, y: number) => number, found: number[]): void {
  const every = 2.6 / planting.scene.metre
  for (let row = Math.floor(cell.y0 / every); row <= cell.y1 / every; row += 1) {
    for (let column = Math.floor(cell.x0 / every); column <= cell.x1 / every; column += 1) {
      const luck = chance(column + planting.tile.x * 4099, row + planting.tile.y * 4099, 71)
      const [x, y] = [(column + .2 + .6 * luck) * every, (row + .5) * every]
      if (luck > .72 || x < cell.x0 || y < cell.y0 || x >= cell.x1 || y >= cell.y1) continue
      const away = planting.toStream(x, y)
      if (away < .2 || away > 3.4 || regionAt(planting, x, y) === 0 || planting.town(x, y) > .15 || !hasRoom(planting, x, y, .8, TIER.matas)) continue
      put(found, x, y, luck < .56 ? 'canas' : 'junco', .7 + luck * .5, luck * 11, luck / .72, ground)
    }
  }
}

/** Altura del terreno con las cuatro teselas de relieve de zoom 15 ya juntas: la misma cuenta que hace el mapa. */
export function fineRelief(heights: Float32Array, side: number): (x: number, y: number) => number {
  const at = (column: number, row: number) => heights[Math.min(side - 1, row) * side + Math.min(side - 1, column)]
  return (x, y) => {
    const [across, down] = [Math.max(0, x / TILE_UNITS * side), Math.max(0, y / TILE_UNITS * side)]
    const [column, row] = [Math.floor(across), Math.floor(down)]
    const [fx, fy] = [across - column, down - row]
    return (at(column, row) * (1 - fx) + at(column + 1, row) * fx) * (1 - fy) + (at(column, row + 1) * (1 - fx) + at(column + 1, row + 1) * fx) * fy
  }
}
