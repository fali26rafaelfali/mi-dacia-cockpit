import { fixedSeed, floorsFor, houseGround, houseLayer, lookFor, PARAPET_M, pick, SHEET_LAYER, type BuildingLook, type Colour } from './buildingLooks'
import { triangulate } from './triangulate'
import { doubleArea, type Ring, type TilePolygon } from './vectorTile'

/**
 * De las huellas de una tesela a los triángulos de sus edificios. Se hace una vez por tesela y fuera del
 * hilo principal; la tarjeta gráfica solo tiene que colocarlos.
 */

/** Lado de una tesela en sus propias unidades. */
export const TILE_UNITS = 4096
/** Las posiciones se guardan en sextos de unidad: unos 8 cm. */
export const PLACE_STEPS = 6
export const HEIGHT_STEPS = 32
export const GROUND_STEPS = 8
export const MAP_STEPS = 128
export const ROOF_STEPS = 32
/** Cada tesela se reparte en 8 x 8 trozos: solo se dibujan los que se ven. */
export const CHUNKS = 8
export const VERTEX_BYTES = 20
/** Cada trozo: primer índice, cuántos, límites (4) y alturas mínima y máxima. */
export const CHUNK_FIELDS = 8

/** Un hueco de fachada: ventana y su parte de pared. */
export const BAY_M = 3.2
const MIN_BAY_M = 1.7
/** Lo que se hunden las paredes: en cuesta no pueden quedar en el aire. */
export const SUNK_M = 4
const COPING_M = .28
export const EAVES_M = .3
/** Los dibujos de tejado se miden desde aquí para no salir nunca en negativo. */
const ROOF_ORIGIN_M = 1_000
export const HUT = { heightM: 2.5, sideM: 3 }

/** Tipo de cara, y qué le pasa cuando los detalles aparecen o se van. */
export const FACE = { wall: 0, flat: 1, slope: 2, plain: 3 } as const
export const RIM = 8
export const LOWERED = 16
export const RISING = 32

export interface TilePlace { x: number; y: number }

export interface Building extends BuildingLook {
  seed: number
  /** Contorno y patios, en unidades de tesela con la y hacia el sur. */
  rings: Ring[]
  baseM: number
  topM: number
  /** Altura del terreno. */
  groundM: number
  areaM2: number
  /** Dirección de su lado más largo. */
  axis: number
  centre: readonly [x: number, y: number]
}

export interface Mesh {
  vertices: ArrayBuffer
  indices: Uint32Array
}

export interface TileMesh extends Mesh {
  chunks: Float32Array
}

/** Metros por unidad de tesela a la altura de esa fila del mapa. */
export function metresPerUnit(tileY: number, zoom = 14): number {
  const mercator = Math.PI * (1 - 2 * (tileY + .5) / 2 ** zoom)
  return 40_075_016.686 / Math.cosh(mercator) / 2 ** zoom / TILE_UNITS
}

/** Altura del terreno en cualquier punto, a partir de una cuadrícula que cubre la tesela. */
export function reliefSampler(heights: ArrayLike<number>, size: number): (x: number, y: number) => number {
  const at = (column: number, row: number) => heights[Math.min(size - 1, Math.max(0, row)) * size + Math.min(size - 1, Math.max(0, column))]
  return (x, y) => {
    const column = x / TILE_UNITS * size - .5
    const row = y / TILE_UNITS * size - .5
    const left = Math.floor(column)
    const top = Math.floor(row)
    const across = column - left
    const down = row - top
    return (at(left, top) * (1 - across) + at(left + 1, top) * across) * (1 - down)
      + (at(left, top + 1) * (1 - across) + at(left + 1, top + 1) * across) * down
  }
}

export function insideRing([px, py]: readonly [number, number], ring: Ring): boolean {
  let within = false
  for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
    const [x, y, lastX, lastY] = [ring[index], ring[index + 1], ring[last], ring[last + 1]]
    if (y > py !== lastY > py && px < (lastX - x) * (py - y) / (lastY - y) + x) within = !within
  }
  return within
}

/** Recorta un contorno por el borde de la tesela: la de al lado dibuja el resto. */
export function clipToTile(ring: Ring): Ring {
  let shape = ring
  for (const [axis, limit, sign] of [[0, 0, 1], [0, TILE_UNITS, -1], [1, 0, 1], [1, TILE_UNITS, -1]] as const) {
    const kept: Ring = []
    for (let index = 0, last = shape.length - 2; index < shape.length; last = index, index += 2) {
      const now = (shape[index + axis] - limit) * sign
      const before = (shape[last + axis] - limit) * sign
      if (now >= 0 !== before >= 0) {
        const amount = before / (before - now)
        const cut = [shape[last] + (shape[index] - shape[last]) * amount, shape[last + 1] + (shape[index + 1] - shape[last + 1]) * amount]
        cut[axis] = limit
        kept.push(cut[0], cut[1])
      }
      if (now >= 0) kept.push(shape[index], shape[index + 1])
    }
    shape = kept
  }
  return shape
}

type Crossing = readonly [border: number, along: number, axis: number]

/**
 * Número fijo de cada edificio. En los que cruzan de una tesela a otra sale del punto por el que cruzan,
 * que es lo único que ven igual las dos.
 */
export function buildingSeed(ring: Ring, { x, y }: TilePlace): number {
  let crossing: Crossing | null = null
  let corner = [Infinity, Infinity]
  for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
    if (ring[index] < corner[0] || (ring[index] === corner[0] && ring[index + 1] < corner[1])) corner = [ring[index], ring[index + 1]]
    for (const axis of [0, 1]) {
      for (const limit of [0, TILE_UNITS]) {
        const now = ring[index + axis] - limit
        const before = ring[last + axis] - limit
        if (now > 0 === before > 0) continue
        const along = ring[last + 1 - axis] + (ring[index + 1 - axis] - ring[last + 1 - axis]) * before / (before - now)
        const tile = [x, y]
        const place: Crossing = [tile[axis] * TILE_UNITS + limit, Math.round((tile[1 - axis] * TILE_UNITS + along) / 4), axis]
        if (!crossing || axis < crossing[2] || (axis === crossing[2] && place[1] < crossing[1])) crossing = place
      }
    }
  }
  return crossing ? fixedSeed(...crossing as Crossing) : fixedSeed(x * TILE_UNITS + corner[0], y * TILE_UNITS + corner[1])
}

interface Measured { areaM2: number; axis: number; rectangular: number; centre: [number, number] }

export function measure(rings: readonly Ring[], metre: number): Measured {
  const [outline] = rings
  let longest = 0
  let axis = 0
  let [x, y, twice] = [0, 0, 0]
  const [originX, originY] = outline
  for (let index = 0, last = outline.length - 2; index < outline.length; last = index, index += 2) {
    const [ax, ay, bx, by] = [outline[last] - originX, outline[last + 1] - originY, outline[index] - originX, outline[index + 1] - originY]
    const length = Math.hypot(bx - ax, by - ay)
    if (length > longest) { longest = length; axis = Math.atan2(by - ay, bx - ax) }
    const cross = ax * by - bx * ay
    twice += cross
    x += (ax + bx) * cross
    y += (ay + by) * cross
  }
  const [cos, sin] = [Math.cos(axis), Math.sin(axis)]
  let [left, right, back, front] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let index = 0; index < outline.length; index += 2) {
    const along = outline[index] * cos + outline[index + 1] * sin
    const across = outline[index + 1] * cos - outline[index] * sin
    left = Math.min(left, along); right = Math.max(right, along)
    back = Math.min(back, across); front = Math.max(front, across)
  }
  const solid = rings.reduce((sum, ring) => sum + doubleArea(ring), 0) / 2
  return {
    areaM2: solid * metre * metre, axis, rectangular: twice / 2 / Math.max(1e-6, (right - left) * (front - back)),
    centre: [originX + x / (3 * twice), originY + y / (3 * twice)],
  }
}

const WORKING_LAND = new Set(['industrial', 'commercial', 'retail', 'garages'])

/** Los edificios que toca dibujar en esta tesela, ya con su aspecto decidido. */
export function readBuildings(features: readonly TilePolygon[], landuse: readonly TilePolygon[], place: TilePlace, relief: (x: number, y: number) => number): Building[] {
  const metre = metresPerUnit(place.y)
  const land = landuse.filter(({ properties }) => WORKING_LAND.has(String(properties.class))).flatMap(({ properties, polygons }) => polygons.map(([outline]) => {
    const [xs, ys] = [outline.filter((_, index) => index % 2 === 0), outline.filter((_, index) => index % 2 === 1)]
    return { kind: String(properties.class), outline, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
  }))
  const buildings: Building[] = []
  for (const { properties, polygons } of features) {
    // El mapa marca así el contorno de los edificios que además vienen por partes.
    if (properties.hide_3d) continue
    const topM = Number(properties.render_height)
    const baseM = Math.max(0, Number(properties.render_min_height) || 0)
    if (!(topM - baseM >= .5)) continue
    for (const whole of polygons) {
      const seed = buildingSeed(whole[0], place)
      let rings = whole
      if (whole[0].some((value) => value < 0 || value > TILE_UNITS)) {
        rings = whole.map(clipToTile).filter((ring) => ring.length >= 6)
        if (rings.length === 0 || clipToTile(whole[0]).length < 6) continue
      }
      const { areaM2, axis, rectangular, centre } = measure(rings, metre)
      if (!(areaM2 > 2) || !centre.every(Number.isFinite)) continue
      const use = areaM2 > 12 ? land.find(({ box, outline }) => centre[0] >= box[0] && centre[1] >= box[1] && centre[0] <= box[2] && centre[1] <= box[3] && insideRing(centre, outline)) : undefined
      const look = lookFor({
        seed, areaM2, rectangular, heightM: topM - baseM, corners: rings === whole ? rings[0].length / 2 : 99,
        hasYards: rings.length > 1, landuse: use?.kind, colour: typeof properties.colour === 'string' ? properties.colour : undefined,
      })
      // Las partes elevadas cuentan sus plantas desde el suelo, como el resto del edificio.
      if (baseM > 0) look.floors = floorsFor(topM - (look.parapet ? PARAPET_M : 0))
      buildings.push({ ...look, seed, rings, baseM, topM, groundM: relief(...footOf(rings[0], centre)), areaM2, axis, centre })
    }
  }
  return buildings
}

/**
 * Dónde se mide el suelo de un edificio. Si lo corta el borde de la tesela, en mitad del corte: es lo único que
 * ven igual las dos, y con alturas distintas la azotea quedaba partida por una raja.
 */
function footOf(outline: Ring, centre: readonly [number, number]): readonly [number, number] {
  let [x, y, count] = [0, 0, 0]
  for (let index = 0; index < outline.length; index += 2) {
    if (outline[index] > 0 && outline[index] < TILE_UNITS && outline[index + 1] > 0 && outline[index + 1] < TILE_UNITS) continue
    x += outline[index]; y += outline[index + 1]; count += 1
  }
  return count > 1 ? [x / count, y / count] : centre
}

class MeshWriter {
  private bytes = new ArrayBuffer(VERTEX_BYTES * 4096)
  private shorts = new Int16Array(this.bytes)
  private words = new Uint16Array(this.bytes)
  private octets = new Uint8Array(this.bytes)
  private list = new Uint32Array(8192)
  vertices = 0
  indices = 0

  vertex(place: readonly [x: number, y: number, zM: number], groundM: number, map: readonly [number, number], tint: Colour, layer: number, facing: number, face: number, floors: number, seed: number): number {
    if ((this.vertices + 1) * VERTEX_BYTES > this.bytes.byteLength) {
      const larger = new ArrayBuffer(this.bytes.byteLength * 2)
      new Uint8Array(larger).set(this.octets)
      this.bytes = larger
      this.shorts = new Int16Array(larger)
      this.words = new Uint16Array(larger)
      this.octets = new Uint8Array(larger)
    }
    const short = this.vertices * VERTEX_BYTES / 2
    this.shorts[short] = Math.round(place[0] * PLACE_STEPS)
    this.shorts[short + 1] = Math.round(place[1] * PLACE_STEPS)
    this.shorts[short + 2] = Math.round(place[2] * HEIGHT_STEPS)
    this.shorts[short + 3] = Math.round(groundM * GROUND_STEPS)
    this.words[short + 4] = Math.round(map[0])
    this.words[short + 5] = Math.round(map[1])
    const octet = short * 2 + 12
    this.octets[octet] = tint[0]
    this.octets[octet + 1] = tint[1]
    this.octets[octet + 2] = tint[2]
    this.octets[octet + 3] = layer
    this.octets[octet + 4] = Math.round(facing / (2 * Math.PI) * 256) & 255
    this.octets[octet + 5] = face
    this.octets[octet + 6] = floors
    this.octets[octet + 7] = seed & 255
    return this.vertices++
  }

  triangle(a: number, b: number, c: number): void {
    if (this.indices + 3 > this.list.length) {
      const larger = new Uint32Array(this.list.length * 2)
      larger.set(this.list)
      this.list = larger
    }
    this.list[this.indices++] = a
    this.list[this.indices++] = b
    this.list[this.indices++] = c
  }

  done(): Mesh {
    return { vertices: this.bytes.slice(0, this.vertices * VERTEX_BYTES), indices: this.list.slice(0, this.indices) }
  }
}

const mixWhite = (colour: Colour, amount: number) => colour.map((part) => Math.round(part + (248 - part) * amount)) as unknown as Colour

/** Un lado del edificio que se ve desde fuera, yendo de `a` a `b` con el edificio a la derecha. */
export interface Wall {
  ax: number; ay: number; bx: number; by: number
  fromM: number
  toM: number
  /** Medianera: sin ventanas. */
  blank: boolean
  /** Lo que se alarga cada punta por metro de vuelo para que las esquinas cierren, y desde qué altura sigue el lado de al lado. */
  before: number; beforeM: number
  after: number; afterM: number
}

/** Tramo de pared con el mismo aspecto. Las ventanas se cuentan desde `first` para que no empiecen todas igual. */
export interface Facade {
  start: number
  end: number
  first: number
  bays: number
  tint: Colour
  seed: number
  layer: number
  groundRow: number
  blank: boolean
}

export function facadesOf(building: Building, { ax, ay, bx, by, blank }: Pick<Wall, 'ax' | 'ay' | 'bx' | 'by' | 'blank'>, metre: number): Facade[] {
  const { seed, wall: tint, groundRow } = building
  const length = Math.hypot(bx - ax, by - ay) * metre
  const windowless = blank || length < MIN_BAY_M || building.kind === 'caseta'
  const first = seed >>> 8 & 3
  const bays = windowless ? length / BAY_M : Math.max(1, Math.round(length / BAY_M))
  if (!building.rowOfHouses || windowless || bays < 5) return [{ start: 0, end: 1, first, bays, tint, seed, layer: windowless ? SHEET_LAYER.liso : building.layer, groundRow, blank: windowless }]
  // Una manzana de casas: cada tres o cuatro ventanas empieza otra fachada.
  const facades: Facade[] = []
  for (let bay = 0, house = 0; bay < bays; house += 1) {
    const own = fixedSeed(seed, Math.round(ax), Math.round(ay), house)
    const wide = bays - bay < 6 ? bays - bay : 3 + own % 2
    facades.push({ start: bay / bays, end: (bay + wide) / bays, first: first + bay, bays: wide, tint: pick(HOUSES_IN_ROW, own, 4), seed: own, layer: houseLayer(own), groundRow: houseGround(own), blank: false })
    bay += wide
  }
  return facades
}

function paintWall(mesh: MeshWriter, building: Building, wall: Wall, metre: number): void {
  const { ax, ay, fromM, toM } = wall
  const [dx, dy] = [wall.bx - ax, wall.by - ay]
  const facing = Math.atan2(-dx, dy)
  const face = FACE.wall | (building.parapet ? RIM : 0)
  for (const { start, end, first, bays, tint, seed, layer, groundRow, blank } of facadesOf(building, wall, metre)) {
    // Las alturas de planta se cuentan desde el pie del edificio, o de su parte elevada.
    const code = blank ? 0 : building.floors * 4 + groundRow
    const corner = (amount: number, zM: number, u: number) => mesh.vertex([ax + dx * amount, ay + dy * amount, zM], building.groundM, [u * MAP_STEPS, toM * HEIGHT_STEPS], tint, layer, facing, face, code, seed)
    const [low1, low2] = [corner(start, fromM, first), corner(end, fromM, first + bays)]
    const [high1, high2] = [corner(start, toM, first), corner(end, toM, first + bays)]
    mesh.triangle(low1, low2, high2)
    mesh.triangle(low1, high2, high1)
  }
}

const HOUSES_IN_ROW: Colour[] = [[243, 240, 232], [238, 234, 224], [245, 243, 238], [233, 226, 211], [235, 220, 192], [226, 200, 147], [221, 181, 157], [228, 204, 189], [211, 207, 198]]

const onBorder = (ax: number, ay: number, bx: number, by: number) => (ax === bx && (ax === 0 || ax === TILE_UNITS)) || (ay === by && (ay === 0 || ay === TILE_UNITS))

const sideKey = (ax: number, ay: number, bx: number, by: number) => {
  const wide = TILE_UNITS + 1
  return ((Math.round(ax) * wide + Math.round(ay)) * wide + Math.round(bx)) * wide + Math.round(by)
}

/** Lo que asoma por encima del vecino suele ser una medianera sin ventanas, menos en las torres. */
const isPartyWall = ({ seed }: Building, showsM: number) => showsM < 7.5 || (showsM < 18 && seed % 3 === 0)

/** Hasta dónde llega el tejado inclinado: el alero queda por debajo de la altura que da el mapa. */
export function eavesOf({ rings, roof, topM, baseM, kind }: Building, metre: number): number {
  if (roof === 'plano') return topM
  const [ring] = rings
  const sides = [0, 2].map((at) => Math.hypot(ring[at + 2] - ring[at], ring[at + 3] - ring[at + 1]) * metre)
  const half = Math.min(...sides) / 2
  return topM - (kind === 'nave' ? Math.min(2.4, half * .2) : Math.min(2.6, half * .44, (topM - baseM) * .36))
}

/** Hasta qué altura tapa cada lado a su vecino. */
export function sidesOf(buildings: readonly Building[], metre: number): Map<number, number> {
  const sides = new Map<number, number>()
  for (const building of buildings) {
    if (building.baseM > 0) continue
    const top = building.groundM + eavesOf(building, metre)
    for (const ring of building.rings) {
      for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
        const key = sideKey(ring[last], ring[last + 1], ring[index], ring[index + 1])
        sides.set(key, Math.max(sides.get(key) ?? -Infinity, top))
      }
    }
  }
  return sides
}

/** Los lados pegados a otro edificio no se ven, o solo asoman por encima del vecino. */
export function wallsOf(building: Building, sides: ReadonlyMap<number, number>, eavesM: number): Wall[] {
  const { groundM, baseM, rings } = building
  const walls: Wall[] = []
  for (const ring of rings) {
    const count = ring.length / 2
    const at = (index: number) => { const from = (index + count) % count * 2; const to = (index + 1 + count) % count * 2; return [ring[from], ring[from + 1], ring[to], ring[to + 1]] as const }
    /** Desde qué altura se ve cada lado; infinito si no se ve. */
    const from = (index: number) => {
      const [ax, ay, bx, by] = at(index)
      if (onBorder(ax, ay, bx, by)) return Infinity
      const beside = (sides.get(sideKey(bx, by, ax, ay)) ?? -Infinity) - groundM
      return beside >= eavesM - .05 ? Infinity : beside > baseM ? Math.max(baseM, beside - PARAPET_M) : baseM > 0 ? baseM : -SUNK_M
    }
    const seen = Array.from({ length: count }, (_, index) => from(index))
    /** Tangente de medio giro entre un lado y el siguiente: positiva en las esquinas hacia fuera. */
    const corner = (index: number) => {
      const [ax, ay, bx, by] = at(index)
      const [, , cx, cy] = at(index + 1)
      const [one, two] = [Math.hypot(bx - ax, by - ay) || 1, Math.hypot(cx - bx, cy - by) || 1]
      const [tx, ty, ux, uy] = [(bx - ax) / one, (by - ay) / one, (cx - bx) / two, (cy - by) / two]
      return Math.max(-2.4, Math.min(2.4, (uy * tx - ux * ty) / Math.max(.05, 1 + tx * ux + ty * uy)))
    }
    for (let index = 0; index < count; index += 1) {
      const fromM = seen[index]
      if (fromM === Infinity) continue
      const [ax, ay, bx, by] = at(index)
      const [beforeM, afterM] = [seen[(index + count - 1) % count], seen[(index + 1) % count]]
      const hidden = fromM > -SUNK_M && fromM > baseM
      walls.push({ ax, ay, bx, by, fromM, toM: eavesM, blank: hidden && isPartyWall(building, eavesM - fromM - PARAPET_M), before: corner(index - 1), beforeM, after: corner(index), afterM })
    }
  }
  return walls
}

function flatRoof(mesh: MeshWriter, building: Building, metre: number): void {
  const { rings, axis, topM, groundM, roofColour, roofLayer, parapet, seed } = building
  const [cos, sin] = [Math.cos(axis) * metre * ROOF_STEPS, Math.sin(axis) * metre * ROOF_STEPS]
  const [originX, originY] = rings[0]
  const shift = ROOF_ORIGIN_M * ROOF_STEPS + (seed >>> 4 & 63) * 8
  const first = mesh.vertices
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 2) {
      const [x, y] = [ring[index] - originX, ring[index + 1] - originY]
      mesh.vertex([ring[index], ring[index + 1], topM - (parapet ? PARAPET_M : 0)], groundM, [shift + x * cos + y * sin, shift + y * cos - x * sin], roofColour, roofLayer, 0, FACE.flat | (parapet ? LOWERED : 0), 0, seed)
    }
  }
  const triangles = triangulate(rings)
  for (let index = 0; index < triangles.length; index += 3) mesh.triangle(first + triangles[index], first + triangles[index + 1], first + triangles[index + 2])
}

export interface PitchedFrame {
  /** Esquinas del muro empezando por un lado largo, y puntas de la cumbrera. */
  walls: readonly (readonly [number, number])[]
  /** Centros de los dos lados cortos. */
  ends: readonly (readonly [number, number])[]
  ridge: readonly (readonly [number, number])[]
  along: readonly [number, number]
  wide: number
  slope: number
}

export function pitchedFrame({ rings: [ring], topM, roof }: Building, metre: number, eavesM: number): PitchedFrame {
  const point = (index: number): [number, number] => [ring[index % 4 * 2], ring[index % 4 * 2 + 1]]
  const start = span(point(0), point(1)) >= span(point(1), point(2)) ? 0 : 1
  const [a, b, c, d] = [0, 1, 2, 3].map((index) => point(start + index))
  const middle = (p: readonly number[], q: readonly number[]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  const [west, east] = [middle(d, a), middle(b, c)]
  const long = span(west, east)
  const wide = (span(b, c) + span(d, a)) / 2
  const along: [number, number] = [(east[0] - west[0]) / long, (east[1] - west[1]) / long]
  const inset = roof === 'cuatro aguas' ? Math.min(wide / 2, long * .36) : -EAVES_M / metre
  return {
    walls: [a, b, c, d], ends: [west, east], along, wide, slope: (topM - eavesM) / (wide / 2),
    ridge: [[west[0] + along[0] * inset, west[1] + along[1] * inset], [east[0] - along[0] * inset, east[1] - along[1] * inset]],
  }
}

const span = (a: readonly number[], b: readonly number[]) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Tejado a dos o cuatro aguas sobre una huella de cuatro esquinas. */
function pitchedRoof(mesh: MeshWriter, building: Building, metre: number, eavesM: number): void {
  const { topM, groundM, roofColour, roofLayer, seed, roof, wall: tint } = building
  const { walls: [a, b, c, d], ends: [west, east], ridge: [ridge1, ridge2], along, wide, slope } = pitchedFrame(building, metre, eavesM)
  const hipped = roof === 'cuatro aguas'
  const out = EAVES_M / metre
  const low = eavesM - out * slope
  const down = Math.hypot(wide / 2 * metre, topM - eavesM) * ROOF_STEPS
  const origin = ROOF_ORIGIN_M * ROOF_STEPS
  /** Esquina del alero, un poco por fuera de la pared. */
  const eave = (p: readonly number[], lengthwise: number, sideways: number): [number, number] => [
    p[0] + along[0] * out * lengthwise - along[1] * out * sideways,
    p[1] + along[1] * out * lengthwise + along[0] * out * sideways,
  ]
  const corners = [eave(a, -1, -1), eave(b, 1, -1), eave(c, 1, 1), eave(d, -1, 1)]
  const side = (points: readonly (readonly [number, number])[], heights: readonly number[], from: readonly number[], to: readonly number[]) => {
    const length = span(from, to)
    const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length]
    const facing = Math.atan2(-ux, uy)
    const at = points.map((p, index) => mesh.vertex([p[0], p[1], heights[index]], groundM, [
      origin + ((p[0] - from[0]) * ux + (p[1] - from[1]) * uy) * metre * ROOF_STEPS, origin + (heights[index] === topM ? 0 : down),
    ], roofColour, roofLayer, facing, FACE.slope, 0, seed))
    mesh.triangle(at[0], at[1], at[2])
    if (at.length === 4) mesh.triangle(at[0], at[2], at[3])
  }
  side([corners[0], corners[1], ridge2, ridge1], [low, low, topM, topM], a, b)
  side([corners[2], corners[3], ridge1, ridge2], [low, low, topM, topM], c, d)
  if (hipped) {
    side([corners[1], corners[2], ridge2], [low, low, topM], b, c)
    side([corners[3], corners[0], ridge1], [low, low, topM], d, a)
    return
  }
  // A dos aguas quedan dos triángulos de pared en los extremos.
  for (const [p, q, peak] of [[b, c, east], [d, a, west]] as const) {
    const facing = Math.atan2(-(q[0] - p[0]), q[1] - p[1])
    const width = span(p, q) * metre / BAY_M * MAP_STEPS
    const at = [[p, eavesM, 0], [q, eavesM, width], [peak, topM, width / 2]].map((corner) => {
      const [place, zM, u] = corner as [[number, number], number, number]
      return mesh.vertex([place[0], place[1], zM], groundM, [u, topM * HEIGHT_STEPS], tint, SHEET_LAYER.liso, facing, FACE.wall, 0, seed)
    })
    mesh.triangle(at[0], at[1], at[2])
  }
}

export const chunkOf = ([x, y]: readonly [number, number]) => {
  const cell = (value: number) => Math.min(CHUNKS - 1, Math.max(0, Math.floor(value / TILE_UNITS * CHUNKS)))
  return cell(y) * CHUNKS + cell(x)
}

/** Paredes y tejados de toda la tesela, ordenados por trozos. */
export function buildTile(buildings: readonly Building[], tileY: number): TileMesh {
  const metre = metresPerUnit(tileY)
  const mesh = new MeshWriter()
  const groups: Building[][] = Array.from({ length: CHUNKS * CHUNKS }, () => [])
  const sides = sidesOf(buildings, metre)
  for (const building of buildings) groups[chunkOf(building.centre)].push(building)
  const chunks = new Float32Array(CHUNKS * CHUNKS * CHUNK_FIELDS)
  groups.forEach((group, chunk) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity, Infinity, -Infinity]
    const first = mesh.indices
    for (const building of group) {
      const eavesM = eavesOf(building, metre)
      const { groundM, rings: [outline] } = building
      for (let index = 0; index < outline.length; index += 2) {
        box[0] = Math.min(box[0], outline[index]); box[1] = Math.min(box[1], outline[index + 1]); box[2] = Math.max(box[2], outline[index]); box[3] = Math.max(box[3], outline[index + 1])
      }
      for (const wall of wallsOf(building, sides, eavesM)) paintWall(mesh, building, wall, metre)
      box[4] = Math.min(box[4], groundM - SUNK_M)
      box[5] = Math.max(box[5], groundM + building.topM + HUT.heightM)
      if (building.roof === 'plano') flatRoof(mesh, building, metre)
      else pitchedRoof(mesh, building, metre, eavesM)
    }
    chunks.set([first, mesh.indices - first, ...(group.length ? box : [0, 0, 0, 0, 0, 0])], chunk * CHUNK_FIELDS)
  })
  return { ...mesh.done(), chunks }
}

/** Contorno metido hacia dentro del edificio. */
export function insetRing(ring: Ring, distance: number): Ring {
  const inner: Ring = []
  const total = ring.length
  for (let index = 0; index < total; index += 2) {
    const [px, py, x, y, nx, ny] = [ring[(index + total - 2) % total], ring[(index + total - 1) % total], ring[index], ring[index + 1], ring[(index + 2) % total], ring[(index + 3) % total]]
    const [before, after] = [Math.hypot(x - px, y - py) || 1, Math.hypot(nx - x, ny - y) || 1]
    const [ax, ay] = [-(y - py) / before, (x - px) / before]
    const [bx, by] = [-(ny - y) / after, (nx - x) / after]
    // En las esquinas muy cerradas el inglete se iría lejísimos.
    const reach = distance / Math.max(.45, 1 + ax * bx + ay * by)
    inner.push(x + (ax + bx) * reach, y + (ay + by) * reach)
  }
  return inner
}

/** Un casetón de escalera, si cabe holgado en la azotea. */
export function hutOn({ rings, centre, axis, seed, floors, areaM2, kind }: Building, metre: number): [number, number][] | null {
  if (kind === 'nave' || floors < 2 || areaM2 < 60 || (seed >>> 13) % 100 > (floors > 3 ? 85 : 45)) return null
  const half = HUT.sideM / 2 / metre * (floors > 3 ? 1.25 : 1)
  const [cos, sin] = [Math.cos(axis), Math.sin(axis)]
  const spread = Math.sqrt(areaM2) / metre * .22
  const [offX, offY] = [((seed >>> 18 & 15) / 15 - .5) * spread, ((seed >>> 22 & 15) / 15 - .5) * spread]
  const corner = (along: number, across: number, scale = 1): [number, number] => {
    const [u, v] = [offX + along * half * scale, offY + across * half * scale]
    return [centre[0] + u * cos - v * sin, centre[1] + u * sin + v * cos]
  }
  const turns = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
  const fits = turns.every(([u, v]) => { const at = corner(u, v, 1.5); return insideRing(at, rings[0]) && !rings.slice(1).some((yard) => insideRing(at, yard)) })
  return fits ? turns.map(([u, v]) => corner(u, v)) : null
}

/** Lo que solo se aprecia de cerca: pretiles con su albardilla y casetones. */
export function buildDetail(buildings: readonly Building[], chunk: number, tileY: number): Mesh {
  const metre = metresPerUnit(tileY)
  const mesh = new MeshWriter()
  for (const building of buildings) {
    if (!building.parapet || chunkOf(building.centre) !== chunk) continue
    const { rings, topM, groundM, seed, wall: tint, roofColour, roofLayer } = building
    const coping = mixWhite(tint, .22)
    const inner = mixWhite(tint, .08)
    const floorM = topM - PARAPET_M
    for (const ring of rings) {
      const inset = insetRing(ring, COPING_M / metre)
      const count = ring.length / 2
      const first = mesh.vertices
      for (const line of [ring, inset]) {
        for (let index = 0; index < line.length; index += 2) mesh.vertex([line[index], line[index + 1], topM], groundM, [0, 0], coping, SHEET_LAYER.liso, 0, FACE.plain, 0, seed)
      }
      for (let index = 0; index < count; index += 1) {
        const next = (index + 1) % count
        const [ax, ay, bx, by] = [ring[index * 2], ring[index * 2 + 1], ring[next * 2], ring[next * 2 + 1]]
        if (onBorder(ax, ay, bx, by)) continue
        mesh.triangle(first + index, first + next, first + count + next)
        mesh.triangle(first + index, first + count + next, first + count + index)
        const [px, py, qx, qy] = [inset[index * 2], inset[index * 2 + 1], inset[next * 2], inset[next * 2 + 1]]
        const facing = Math.atan2(qx - px, py - qy)
        const width = Math.hypot(qx - px, qy - py) * metre / BAY_M * MAP_STEPS
        const corner = (x: number, y: number, zM: number, u: number, low: number) => mesh.vertex([x, y, zM], groundM, [u, topM * HEIGHT_STEPS], inner, SHEET_LAYER.liso, facing, FACE.wall | low, 0, seed)
        const [low1, low2] = [corner(px, py, floorM, 0, LOWERED), corner(qx, qy, floorM, width, LOWERED)]
        const [high1, high2] = [corner(px, py, topM, 0, 0), corner(qx, qy, topM, width, 0)]
        mesh.triangle(low2, low1, high1)
        mesh.triangle(low2, high1, high2)
      }
    }
    const hut = hutOn(building, metre)
    if (!hut) continue
    const roofM = floorM + HUT.heightM
    const first = mesh.vertices
    for (const [x, y] of hut) mesh.vertex([x, y, roofM], groundM, [ROOF_ORIGIN_M * ROOF_STEPS + x * metre * ROOF_STEPS % 400, ROOF_ORIGIN_M * ROOF_STEPS + y * metre * ROOF_STEPS % 400], roofColour, roofLayer, 0, FACE.flat | RISING, 0, seed)
    mesh.triangle(first, first + 1, first + 2)
    mesh.triangle(first, first + 2, first + 3)
    hut.forEach((a, index) => {
      const b = hut[(index + 1) % 4]
      const facing = Math.atan2(-(b[0] - a[0]), b[1] - a[1])
      const at = ([[a, floorM], [b, floorM], [b, roofM], [a, roofM]] as const).map(([[x, y], zM], corner) => mesh.vertex([x, y, zM], groundM, [corner === 0 || corner === 3 ? 0 : MAP_STEPS, roofM * HEIGHT_STEPS], tint, SHEET_LAYER.liso, facing, FACE.wall | RISING, 0, seed))
      mesh.triangle(at[0], at[1], at[2])
      mesh.triangle(at[0], at[2], at[3])
    })
  }
  return mesh.done()
}
