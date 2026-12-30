import { FINISH, GROUND_SETS, PARAPET_M, SHEET_LAYER, FACADE_LAYERS, fixedSeed, pick, type Colour } from './buildingLooks'
import {
  BAY_M, chunkOf, CHUNKS, EAVES_M, eavesOf, facadesOf, GROUND_STEPS, hutOn, HUT, insideRing, metresPerUnit, pitchedFrame, PLACE_STEPS, sidesOf, SUNK_M, TILE_UNITS, wallsOf,
  type Building, type Facade, type TilePlace, type Wall,
} from './buildingShapes'

/**
 * El relieve de cerca: qué piezas (ventanas, balcones, bajos, cornisas, aleros, trastos de azotea) van en
 * cada edificio y dónde. Las piezas están modeladas en Blender una sola vez; aquí solo se colocan, a 32 bytes
 * cada una, y la tarjeta gráfica las repite.
 */

/** Medidas con las que se modeló cada módulo de fachada. */
export const PIECE_FLOOR_M = 3.4
/** Bytes por esquina de pieza y por pieza colocada. */
export const CORNER_BYTES = 16
export const PLACED_BYTES = 32
/** Las primeras son las fachadas: 4 ventanas por 4 plantas de cada una. */
const LOOSE = FACADE_LAYERS * 16
/** En el orden de `piezas.py`. */
export const PIECE = {
  liso: LOOSE, cornisa: LOOSE + 1, albardilla: LOOSE + 2, huecos: LOOSE + 3, metal: LOOSE + 4, borde: LOOSE + 5, alero: LOOSE + 6, cumbrera: LOOSE + 7, canalon: LOOSE + 8,
  caseton: LOOSE + 9, chimenea: LOOSE + 10, tubo: LOOSE + 11, antena: LOOSE + 12, clima: LOOSE + 13, climas: LOOSE + 14, deposito: LOOSE + 15, solar: LOOSE + 16,
  parabolica: LOOSE + 17, lucernario: LOOSE + 18, extractor: LOOSE + 19, tendedero: LOOSE + 20,
} as const
export const PIECES = LOOSE + 21
/** Desde aquí son objetos sueltos de azotea y no partes de una fachada. */
export const FIRST_PROP = PIECE.caseton
export const facadePiece = (layer: number, column: number, row: number) => layer * 16 + (row & 3) * 4 + (column & 3)

export interface PieceKit {
  /** Esquinas de todas las piezas seguidas, listas para la tarjeta gráfica. */
  corners: ArrayBuffer
  /** Por pieza: primera cara, caras opacas y caras que dejan ver lo de detrás. */
  index: Uint32Array
}

const MARK = 0x31455a50

/** Lee la biblioteca de piezas, que viaja escrita en los colores de una imagen sin pérdidas. Si algo no cuadra no vale nada. */
export function readPieces(bytes: Uint8Array): PieceKit {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const [mark, pieces, quads, check] = [0, 4, 8, 12].map((at) => view.getUint32(at, true))
  const size = pieces * 4 + quads * 49
  if (mark !== MARK || pieces !== PIECES || size + 16 > bytes.length) throw new Error('Piezas de otra versión')
  let sum = 0
  for (let at = 16; at < 16 + size; at += 1) sum = (sum * 31 + bytes[at]) % 4_294_967_291
  // Hay navegadores que alteran a propósito lo que se lee de un lienzo.
  if (sum !== check) throw new Error('Piezas estropeadas')
  const index = new Uint32Array(pieces * 3)
  for (let piece = 0, first = 0; piece < pieces; piece += 1) {
    const [solid, open] = [view.getUint16(16 + piece * 4, true), view.getUint16(18 + piece * 4, true)]
    index.set([first, solid, open], piece * 3)
    first += solid + open
  }
  const corners = new ArrayBuffer(quads * 4 * CORNER_BYTES)
  const [shorts, octets] = [new Int16Array(corners), new Uint8Array(corners)]
  const planes = 16 + pieces * 4
  const count = quads * 4
  const own = planes + count * 11
  for (let corner = 0; corner < count; corner += 1) {
    const [short, octet, quad] = [corner * 8, corner * 16, corner >> 2]
    for (let axis = 0; axis < 5; axis += 1) shorts[short + axis] = bytes[planes + count * axis * 2 + corner] | bytes[planes + count * (axis * 2 + 1) + corner] << 8
    octets[octet + 10] = bytes[own + quad]
    octets[octet + 11] = bytes[planes + count * 10 + corner]
    for (let part = 1; part < 5; part += 1) octets[octet + 11 + part] = bytes[own + quads * part + quad]
  }
  return { corners, index }
}

/** Edificios de una tesela repartidos por trozos, y la altura del terreno. */
export interface PieceScene {
  place: TilePlace
  groups: readonly (readonly Building[])[]
  relief: (x: number, y: number) => number
  /** Lados ya mirados de cada trozo, para no repetirlos en cada petición. */
  walls: Map<number, readonly Outlined[]>
}

/** Un edificio con los lados que se ven y hasta dónde llega desde su centro, en unidades de tesela. */
interface Outlined { building: Building; walls: readonly Wall[]; reach: number }

export const pieceScene = (buildings: readonly Building[], place: TilePlace, relief: PieceScene['relief']): PieceScene => {
  const groups: Building[][] = Array.from({ length: CHUNKS * CHUNKS }, () => [])
  for (const building of buildings) groups[chunkOf(building.centre)].push(building)
  return { place, groups, relief, walls: new Map() }
}

const WALLS_KEPT = 12

function chunkWalls(scene: Pick<PieceScene, 'groups' | 'walls'>, chunk: number, metre: number): readonly Outlined[] {
  const known = scene.walls.get(chunk)
  if (known) return known
  const [column, row] = [chunk % CHUNKS, Math.floor(chunk / CHUNKS)]
  const around: Building[] = []
  for (let y = Math.max(0, row - 1); y <= Math.min(CHUNKS - 1, row + 1); y += 1) for (let x = Math.max(0, column - 1); x <= Math.min(CHUNKS - 1, column + 1); x += 1) around.push(...scene.groups[y * CHUNKS + x])
  const sides = sidesOf(around, metre)
  const walls = scene.groups[chunk].map((building): Outlined => {
    const { centre: [x, y], rings: [outline] } = building
    let reach = 0
    for (let at = 0; at < outline.length; at += 2) reach = Math.max(reach, Math.hypot(outline[at] - x, outline[at + 1] - y))
    return { building, reach, walls: wallsOf(building, sides, eavesOf(building, metre)) }
  })
  scene.walls.set(chunk, walls)
  if (scene.walls.size > WALLS_KEPT) scene.walls.delete(scene.walls.keys().next().value!)
  return walls
}

/**
 * Zona que se va a ver de cerca, en metros desde `origin` (este y sur). `edges` son rectas (nx, ny, c): dentro
 * es donde nx·x + ny·y <= c para todas.
 */
export interface NearArea {
  origin: { x: number; y: number }
  /** Unidades Mercator por metro. */
  perMetre: number
  edges: readonly number[]
}

export function insideArea(edges: readonly number[], x: number, y: number, spareM = 0): boolean {
  for (let at = 0; at < edges.length; at += 3) if (edges[at] * x + edges[at + 1] * y > edges[at + 2] + spareM) return false
  return true
}

/** Las piezas colocadas, ya ordenadas por modelo. `runs`: modelo, primera y cuántas. */
export interface PlacedPieces {
  places: ArrayBuffer
  runs: Uint32Array
}

/** Más piezas que estas no aportan nada y la tableta lo nota: se quedan fuera las últimas. */
export const MAX_PLACED = 7_000
/** Metros que tendría que moverse la cámara, situada en el origen de la zona, para ver un muro que ahora le da la espalda. */
const TURNED_M = 32

interface Spot {
  x: number; y: number
  dx: number; dy: number
  groundM: number
  zM: number
  /** Metros que miden en su sitio los 3,4 del modelo. */
  tallM: number
  /** Lo que sube el pie por el terreno, y lo que gana de una punta a otra. */
  liftM?: number
  riseM?: number
  tint: Colour
  roof: Colour
  finish: number
  seed: number
  before?: number
  after?: number
  bay?: number
  floor?: number
}

class Placer {
  private shorts = new Int16Array(PLACED_BYTES / 2 * 1024)
  private octets = new Uint8Array(this.shorts.buffer)
  private readonly pieces: number[] = []

  get full(): boolean { return this.pieces.length >= MAX_PLACED }

  put(piece: number, spot: Spot): void {
    if (this.full) return
    const at = this.pieces.length * PLACED_BYTES
    if (at + PLACED_BYTES > this.octets.length) {
      const larger = new Int16Array(this.shorts.length * 2)
      larger.set(this.shorts)
      this.shorts = larger
      this.octets = new Uint8Array(larger.buffer)
    }
    const cm = (metres: number) => Math.max(-32_767, Math.min(32_767, Math.round(metres * 100)))
    this.shorts.set([
      cm(spot.x), cm(spot.y), cm(spot.x + spot.dx) - cm(spot.x), cm(spot.y + spot.dy) - cm(spot.y),
      Math.round(spot.groundM * GROUND_STEPS), cm(spot.zM), cm(spot.tallM), cm(spot.liftM ?? 0), cm(spot.riseM ?? 0), piece,
    ], at / 2)
    const lean = (value = 0) => Math.round(value * 50) + 128
    this.octets.set([...spot.tint, spot.seed & 255, ...spot.roof, spot.finish, lean(spot.before), lean(spot.after), (spot.bay ?? 0) & 255, (spot.floor ?? 0) & 255], at + 20)
    this.pieces.push(piece)
  }

  done(): PlacedPieces {
    const counts = new Uint32Array(PIECES + 1)
    for (const piece of this.pieces) counts[piece + 1] += 1
    const runs: number[] = []
    for (let piece = 0; piece < PIECES; piece += 1) {
      if (counts[piece + 1]) runs.push(piece, counts[piece], counts[piece + 1])
      counts[piece + 1] += counts[piece]
    }
    const sorted = new Uint8Array(this.pieces.length * PLACED_BYTES)
    this.pieces.forEach((piece, index) => sorted.set(this.octets.subarray(index * PLACED_BYTES, (index + 1) * PLACED_BYTES), counts[piece]++ * PLACED_BYTES))
    return { places: sorted.buffer, runs: new Uint32Array(runs) }
  }
}

/** Todo lo que hace falta saber de un edificio para colocarle las piezas. */
interface Site {
  building: Building
  metre: number
  relief: PieceScene['relief']
  /** De unidades de tesela a metros de la zona. */
  local: (x: number, y: number) => [number, number]
  placer: Placer
  edges: readonly number[]
}

const parapetPiece = ({ kind }: Building, seed: number) => {
  const dice = (seed >>> 11) % 100
  if (kind === 'nave' || kind === 'oficina') return PIECE.metal
  if (kind === 'bloque') return dice < 45 ? PIECE.metal : dice < 80 ? PIECE.cornisa : PIECE.huecos
  return dice < 38 ? PIECE.cornisa : dice < 66 ? PIECE.albardilla : dice < 88 ? PIECE.huecos : PIECE.metal
}

/** El pie de la calle a lo largo de un tramo, desde la altura del edificio. */
function streetAt({ building: { groundM }, relief }: Site, x: number, y: number): number {
  // Más abajo sigue el muro liso: una puerta no puede estirarse sin fin.
  return Math.max(-.9, Math.min(1.4, relief(x, y) - groundM))
}

function placeFacade(site: Site, wall: Wall, facade: Facade): void {
  const { building, placer, metre, local, edges } = site
  const { groundM, floors, parapet, baseM, roofColour: roof } = building
  const { tint, seed, first, layer, groundRow } = facade
  const [dx, dy] = [wall.bx - wall.ax, wall.by - wall.ay]
  const bays = Math.max(1, Math.round(facade.bays))
  // Las mismas puntas redondeadas que el muro de siempre: con un par de centímetros de más asomaría por los huecos.
  const end = (amount: number) => [wall.ax + dx * amount, wall.ay + dy * amount].map((value) => Math.round(value * PLACE_STEPS) / PLACE_STEPS)
  const [from, to] = [end(facade.start), end(facade.end)]
  const topM = wall.toM - (parapet ? PARAPET_M : 0)
  const floorM = topM / floors
  const wide = Math.hypot(to[0] - from[0], to[1] - from[1]) * metre / bays
  const common = { groundM, tint, roof, finish: building.finish, seed }
  const corner = (bay: number) => [from[0] + (to[0] - from[0]) * bay / bays, from[1] + (to[1] - from[1]) * bay / bays] as const
  /** Al final de un lado la pared vuela hasta encontrarse con la del siguiente, si ese lado se ve a esa altura. */
  const mitre = (bay: number, count: number, upToM: number) => ({
    before: bay === 0 && facade.start === 0 && upToM > wall.beforeM + .2 ? wall.before : 0,
    after: bay + count === bays && facade.end === 1 && upToM > wall.afterM + .2 ? wall.after : 0,
  })
  const put = (piece: number, bay: number, count: number, zM: number, tallM: number, upToM: number, more: Partial<Spot> = {}) => {
    const [[x, y], [endX, endY]] = [local(...corner(bay)), local(...corner(bay + count))]
    // De espaldas a la cámara, y tan lejos de dejar de estarlo que antes se vuelve a pedir la zona.
    if (((endY - y) * (x + endX) - (endX - x) * (y + endY)) / 2 > TURNED_M * Math.hypot(endX - x, endY - y) && piece <= PIECE.liso) return
    if (insideArea(edges, (x + endX) / 2, (y + endY) / 2, wide * count / 2)) placer.put(piece, { ...common, x, y, dx: endX - x, dy: endY - y, zM, tallM, ...mitre(bay, count, upToM), ...more })
  }
  const plain = (bay: number, count: number, fromM: number, toM: number) => { if (toM > fromM + .02) put(PIECE.liso, bay, count, fromM, toM - fromM, toM) }

  const finished = building.kind === 'caseta' ? wall.toM : topM
  if (facade.blank) plain(0, bays, wall.fromM, finished)
  else {
    for (let bay = 0; bay < bays; bay += 1) {
      const column = first + bay
      for (let floor = 0; floor < floors; floor += 1) {
        const [lowM, highM] = [floor * floorM, (floor + 1) * floorM]
        if (highM <= wall.fromM + .05) continue
        if (lowM < wall.fromM - .05 || highM <= baseM) { plain(bay, 1, wall.fromM, highM); continue }
        if (floor > 0 || baseM > 0) {
          put(facadePiece(layer, column, floor + (layer === SHEET_LAYER.nave ? 0 : Math.floor((seed & 255) / 5))), bay, 1, lowM, floorM, highM, { bay: column, floor })
          continue
        }
        // El bajo pisa la calle: en cuesta, cada puerta arranca donde está su acera y debajo sigue el muro.
        const [here, next] = [corner(bay), corner(bay + 1)]
        const liftM = Math.min(floorM * .4, Math.max(streetAt(site, ...here), streetAt(site, ...next)))
        put(facadePiece(SHEET_LAYER.bajos + (seed & 255) % GROUND_SETS, column, groundRow), bay, 1, 0, floorM, highM, { bay: column, floor: 0, liftM })
        plain(bay, 1, -SUNK_M, liftM)
      }
    }
  }
  if (building.kind === 'caseta') return
  if (parapet) {
    const piece = parapetPiece(building, seed)
    for (let bay = 0; bay < bays; bay += 1) put(piece, bay, 1, topM, PIECE_FLOOR_M, wall.toM)
  } else if (building.roof !== 'plano') {
    // Por los lados que vierte vuela el alero; por los hastiales basta con rematar el muro.
    const { walls: [a, b], slope } = pitchedFrame(building, metre, wall.toM)
    const pours = building.roof === 'cuatro aguas' || Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) < .3 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(dx, dy)
    const piece = building.kind === 'nave' ? PIECE.canalon : pours ? PIECE.alero : PIECE.borde
    const scale = Math.min(1.5, Math.max(.5, slope * metre / .4))
    for (let bay = 0; bay < bays; bay += 1) {
      if (piece === PIECE.alero) put(piece, bay, 1, wall.toM - EAVES_M * slope * metre + .015, PIECE_FLOOR_M * scale, wall.toM)
      else put(piece, bay, 1, wall.toM, PIECE_FLOOR_M, wall.toM)
    }
  }
}

/** Una pieza suelta: `x`, `y` en unidades de tesela, girada `angle` y a tamaño real por `scale`. */
function placeProp({ building, local, placer, edges }: Site, piece: number, x: number, y: number, angle: number, zM: number, scale = 1): void {
  const [cx, cy] = local(x, y)
  if (!insideArea(edges, cx, cy, 2)) return
  const [dx, dy] = [Math.cos(angle) * BAY_M * scale, Math.sin(angle) * BAY_M * scale]
  placer.put(piece, { x: cx - dx / 2, y: cy - dy / 2, dx, dy, groundM: building.groundM, zM, tallM: PIECE_FLOOR_M * scale, tint: building.wall, roof: building.roofColour, finish: FINISH.revoco, seed: building.seed })
}

const HOUSE_THINGS = [PIECE.clima, PIECE.deposito, PIECE.solar, PIECE.antena, PIECE.tendedero, PIECE.parabolica, PIECE.chimenea, PIECE.antena, PIECE.clima, PIECE.chimenea]
const BLOCK_THINGS = [PIECE.climas, PIECE.antena, PIECE.clima, PIECE.lucernario, PIECE.antena, PIECE.tubo, PIECE.solar, PIECE.climas, PIECE.parabolica]
const SHED_THINGS = [PIECE.extractor, PIECE.extractor, PIECE.climas, PIECE.lucernario]

function placeRoof(site: Site, eavesM: number): void {
  const { building, metre } = site
  const { rings, roof, seed, areaM2, kind, axis, topM, parapet, floors } = building
  if (kind === 'caseta') return
  if (roof !== 'plano') {
    const frame = pitchedFrame(building, metre, eavesM)
    const { ridge: [one, two], walls } = frame
    const line = (from: readonly number[], to: readonly number[], fromM: number, toM: number) => {
      const [[x, y], [endX, endY]] = [site.local(from[0], from[1]), site.local(to[0], to[1])]
      const parts = Math.max(1, Math.round(Math.hypot(endX - x, endY - y) / BAY_M))
      for (let part = 0; part < parts; part += 1) {
        const [startX, startY] = [x + (endX - x) * part / parts, y + (endY - y) * part / parts]
        if (insideArea(site.edges, startX, startY, BAY_M)) site.placer.put(PIECE.cumbrera, { x: startX, y: startY, dx: (endX - x) / parts, dy: (endY - y) / parts, groundM: building.groundM, zM: fromM + (toM - fromM) * part / parts, riseM: (toM - fromM) / parts, tallM: PIECE_FLOOR_M, tint: building.wall, roof: building.roofColour, finish: FINISH.revoco, seed })
      }
    }
    if (kind === 'nave') {
      const count = Math.min(5, Math.floor(Math.hypot(two[0] - one[0], two[1] - one[1]) * metre / 9))
      for (let index = 0; index < count; index += 1) { const amount = (index + .5) / count; placeProp(site, PIECE.extractor, one[0] + (two[0] - one[0]) * amount, one[1] + (two[1] - one[1]) * amount, axis, topM) }
      return
    }
    line(one, two, topM, topM)
    if (roof === 'cuatro aguas') for (const [corner, end] of [[walls[0], one], [walls[1], two], [walls[2], two], [walls[3], one]] as const) line(corner, end, eavesM, topM)
    if (seed % 10 < 7) {
      const amount = .2 + (seed >>> 6 & 15) / 26
      const down = ((seed >>> 10 & 7) / 7 * .3 + .18) * (seed & 1 ? 1 : -1)
      const [x, y] = [one[0] + (two[0] - one[0]) * amount - frame.along[1] * frame.wide / 2 * down, one[1] + (two[1] - one[1]) * amount + frame.along[0] * frame.wide / 2 * down]
      placeProp(site, PIECE.chimenea, x, y, axis, topM - Math.abs(down) * (topM - eavesM))
    }
    if (seed % 7 === 0) placeProp(site, PIECE.antena, (one[0] + two[0]) / 2, (one[1] + two[1]) / 2, axis, topM - .1)
    return
  }
  const floorM = topM - (parapet ? PARAPET_M : 0)
  const hut = hutOn(building, metre)
  const taken: [number, number, number][] = []
  if (hut) {
    const [x, y] = [(hut[0][0] + hut[2][0]) / 2, (hut[0][1] + hut[2][1]) / 2]
    const side = Math.hypot(hut[1][0] - hut[0][0], hut[1][1] - hut[0][1]) * metre
    // Un poco mayor que el sencillo, que se queda dentro.
    placeProp(site, PIECE.caseton, x, y, axis + (seed >>> 7 & 3) * Math.PI / 2, floorM, side / HUT.sideM * 1.14)
    taken.push([x, y, side * .8])
  }
  const things = kind === 'nave' ? SHED_THINGS : kind === 'casa' ? HOUSE_THINGS : BLOCK_THINGS
  const wanted = areaM2 < 28 ? 0 : kind === 'casa' ? Math.min(4, 1 + Math.floor(areaM2 / 90)) : Math.min(8, 2 + Math.floor(areaM2 / 110))
  const [outline] = rings
  const count = outline.length / 2
  for (let index = 0, tries = 0; index < wanted && tries < wanted * 4; tries += 1) {
    const own = fixedSeed(seed, tries, 77)
    // Casi todo se arrima a un pretil; en los bloques, también por el medio.
    const at = own % count * 2
    const [ax, ay, bx, by] = [outline[at], outline[at + 1], outline[(at + 2) % outline.length], outline[(at + 3) % outline.length]]
    const long = Math.hypot(bx - ax, by - ay)
    if (long * metre < 2.6) continue
    const [ux, uy] = [(bx - ax) / long, (by - ay) / long]
    const inwards = (kind === 'casa' ? 1.1 + (own >>> 20 & 3) * .3 : 1.6 + (own >>> 20 & 15) * .35) / metre
    const amount = .18 + (own >>> 12 & 63) / 63 * .64
    const [x, y] = [ax + ux * long * amount - uy * inwards, ay + uy * long * amount + ux * inwards]
    const clear = (away: number) => [[away, 0], [-away, 0], [0, away], [0, -away]].every(([u, v]) => insideRing([x + u / metre, y + v / metre], outline) && !rings.slice(1).some((yard) => insideRing([x + u / metre, y + v / metre], yard)))
    if (!clear(.75) || taken.some(([px, py, away]) => Math.hypot(px - x, py - y) * metre < away + 1.1)) continue
    let piece: number = pick(things, own, 5)
    if ((piece === PIECE.climas || piece === PIECE.tendedero || piece === PIECE.lucernario) && !clear(1.7)) piece = PIECE.antena
    placeProp(site, piece, x, y, Math.atan2(uy, ux) + (piece === PIECE.solar ? 0 : Math.PI), floorM, kind === 'casa' && floors < 2 ? .9 : 1)
    taken.push([x, y, 1.2])
    index += 1
  }
}

/** Coloca las piezas de todos los edificios de la zona. */
export function placePieces(scenes: readonly PieceScene[], { origin, perMetre, edges }: NearArea): PlacedPieces {
  const placer = new Placer()
  const work: { site: Site; walls: readonly Wall[]; away: number }[] = []
  const tiles = 2 ** 14
  for (const { place, relief, groups, walls } of scenes) {
    const metre = metresPerUnit(place.y)
    const local = (px: number, py: number): [number, number] => [((place.x + px / TILE_UNITS) / tiles - origin.x) / perMetre, ((place.y + py / TILE_UNITS) / tiles - origin.y) / perMetre]
    const sideM = local(TILE_UNITS / CHUNKS, 0)[0] - local(0, 0)[0]
    groups.forEach((group, chunk) => {
      const [x, y] = local((chunk % CHUNKS + .5) * TILE_UNITS / CHUNKS, (Math.floor(chunk / CHUNKS) + .5) * TILE_UNITS / CHUNKS)
      // Un edificio cuenta en el trozo de su centro: el margen es para los que se salen.
      if (!group.length || !insideArea(edges, x, y, sideM * .71 + 40)) return
      for (const { building, walls: seen, reach } of chunkWalls({ groups, walls }, chunk, metre)) {
        const at = local(...building.centre)
        if (insideArea(edges, at[0], at[1], reach * metre)) work.push({ site: { building, metre, relief, local, placer, edges }, walls: seen, away: Math.hypot(...at) - reach * metre })
      }
    })
  }
  // Los más cercanos primero: si no caben todos, los que se quedan lisos son los del fondo.
  for (const { site, walls } of work.sort((a, b) => a.away - b.away)) {
    if (placer.full) break
    for (const wall of walls) for (const facade of facadesOf(site.building, wall, site.metre)) placeFacade(site, wall, facade)
    placeRoof(site, eavesOf(site.building, site.metre))
  }
  return placer.done()
}
