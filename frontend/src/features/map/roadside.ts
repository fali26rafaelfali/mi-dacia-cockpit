import { LANE_OFFSET_M, roadStretch } from './scale'
import { StreetMap, LineIndex, arrivalBearing, bearingOf, flatPlane, gap, sameWay, shift, type Nearby, type Spot, type Street } from './streetMap'
import { planIslands, type IslandPiece } from './roundabouts'
import type { Coordinate, DriveRoute } from './types'
import { routeHeading } from './vehicleMotion'

export type OsmTags = Record<string, string>

export interface OsmElement {
  id: number
  type: string
  lat?: number
  lon?: number
  geometry?: { lat: number; lon: number }[]
  tags?: OsmTags
}

export type SignIcon = 'stop' | 'yield' | 'signal' | 'camera' | 'crossing' | `speed-${number}`

export interface RoadSign {
  coordinate: Coordinate
  icon: SignIcon
  /** Es para quien va por la ruta, no para una calle de al lado. */
  own: boolean
  /** Cuál se queda cuando no caben: 0 es la más importante. */
  rank: number
}

export const TREE_KINDS = ['palmera', 'pino', 'naranjo', 'ficus', 'frondoso'] as const
export type TreeKind = typeof TREE_KINDS[number]

/** Matas y piedras de jardín, en el orden en que están dibujadas. */
export const GARDEN_KINDS = ['arbusto', 'adelfa', 'lavanda', 'flores', 'roca'] as const
export type GardenKind = typeof GARDEN_KINDS[number]

export interface StreetTree {
  coordinate: Coordinate
  kind: TreeKind | GardenKind
  /** Entre 0 y 1, siempre el mismo para el mismo árbol: elige su dibujo y su tamaño. */
  variety: number
  heightM?: number
}

export interface StreetLamp {
  coordinate: Coordinate
  /** Hacia dónde sale el brazo: a la calle más cercana. */
  bearingDeg: number
}

export interface Roadside {
  signs: RoadSign[]
  /** Franjas de cada paso de peatones, para pintarlas en el suelo. */
  zebras: Coordinate[][][]
  trees: StreetTree[]
  lamps: StreetLamp[]
  /** Las isletas de las rotondas, por piezas. */
  islands: IslandPiece[]
}

/** La ruta se dibuja en el carril derecho y puede salirse del borde de una calle estrecha. */
const LANE_EDGE_M = LANE_OFFSET_M + 3.4 * roadStretch(18) / 2 * 1.16
/** De la calzada al poste. */
const KERB_M = 1.2
/** Un punto de OSM que está en la ruta queda a centímetros de ella; la calle de al lado, a varios metros. */
const ON_ROUTE_M = 2.5
const BESIDE_ROUTE_M = 14
/** Las señales de calles más alejadas no se ven desde la ruta. */
const SIGNS_REACH_M = 110
const TREES_REACH_M = 130
/** Hasta dónde puede estar el cruce al que obliga un stop sin sentido apuntado. */
const JUNCTION_REACH_M = 30
const MAX_TREES = 1_500
const MAX_LAMPS = 300
const ROW_EVERY_M = 8

const RANK = { stop: 0, yield: 1, signal: 2, camera: 3, speed: 4, crossing: 5 } as const
type SignKind = keyof typeof RANK
/** Metros de ruta en los que no se repite la misma señal: varios puntos de OSM son un solo cruce. */
const REPEAT_M: Record<SignKind, number> = { stop: 18, yield: 18, signal: 45, camera: 80, speed: 80, crossing: 38 }
const SPEEDS = new Set([20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120])

const kindOf = (icon: SignIcon): SignKind => icon.startsWith('speed-') ? 'speed' : icon as SignKind

export function signIcon(tags: OsmTags): SignIcon | null {
  switch (tags.highway) {
    case 'stop': return 'stop'
    case 'give_way': return 'yield'
    case 'traffic_signals': return 'signal'
    case 'speed_camera': return 'camera'
    case 'crossing':
      if (/^(unmarked|no|informal)$/.test(tags.crossing ?? '') || tags['crossing:markings'] === 'no') return null
      return tags.crossing === 'traffic_signals' ? 'signal' : 'crossing'
  }
  const code = tags.traffic_sign ?? ''
  if (/\bR-?2\b/i.test(code)) return 'stop'
  if (/\bR-?1\b/i.test(code)) return 'yield'
  // Solo el R-301 es un límite: en otros códigos (R-100, P-20…) el número no son kilómetros por hora.
  const limit = Number(/\bR-?301\D{0,3}(\d{2,3})\b/i.exec(code)?.[1] ?? (/\bR-?301\b|maxspeed/i.test(code) ? tags.maxspeed : undefined))
  if (SPEEDS.has(limit)) return `speed-${limit}`
  return /\bS-?13\b/i.test(code) ? 'crossing' : null
}

/** Pintado seguro: si OSM no dice que esté marcado, no se dibujan las franjas. */
const isZebra = (tags: OsmTags) => tags.highway === 'crossing' && signIcon(tags) !== null &&
  (/^(uncontrolled|marked|zebra|traffic_signals)$/.test(tags.crossing ?? '') || /^(yes|zebra)/.test(tags['crossing:markings'] ?? '') || tags.crossing_ref === 'zebra')

const keyOf = (lon: number, lat: number) => `${lon},${lat}`

/** El cruce más próximo siguiendo la calle, en metros. */
function junctionAhead(streets: StreetMap, { points, keys }: Street, index: number, step: 1 | -1): number {
  let metres = 0
  for (let at = index + step; points[at]; at += step) {
    metres += gap(points[at - step], points[at])
    if (metres > JUNCTION_REACH_M) break
    if (streets.exits(keys[at]) > 2) return metres
  }
  return Number.POSITIVE_INFINITY
}

/**
 * Para qué sentido de la calle es una señal: 1 como está dibujada, -1 al revés, 0 los dos, null no se sabe.
 * Un stop sin sentido apuntado obliga a quien llega al cruce que tiene al lado.
 */
function senseOf(tags: OsmTags, icon: SignIcon, streets: StreetMap, street: Street, index: number): 1 | -1 | 0 | null {
  const text = tags['traffic_signals:direction'] ?? tags['traffic_sign:direction'] ?? tags.direction ?? ''
  if (/^forward/.test(text)) return 1
  if (/^backward/.test(text)) return -1
  if (street.oneway) return street.oneway
  if (text === 'both' || (icon !== 'stop' && icon !== 'yield')) return 0
  const ahead = junctionAhead(streets, street, index, 1)
  const behind = junctionAhead(streets, street, index, -1)
  return ahead < behind ? 1 : behind < ahead ? -1 : null
}

/** Lado de cada grupo de árboles de la misma especie: unos 70 metros. */
const PATCH_DEG = .0007

/** Mezcla fija a partir del identificador de OSM: el mismo árbol sale siempre igual. */
export function varietyOf(id: number): number {
  let value = Math.imul(id % 4_294_967_291 ^ 0x5bd1e995, 0x9e3779b1)
  value = Math.imul(value ^ value >>> 15, 0x85ebca6b)
  return ((value ^ value >>> 13) >>> 0) / 4_294_967_296
}

/**
 * Especie del árbol. Casi nunca viene en OSM: entonces se elige una habitual en la zona, la misma para los
 * árboles que están juntos, como se plantan en las calles.
 */
export function treeKind(tags: OsmTags, [longitude, latitude]: Coordinate): TreeKind {
  const name = [tags.genus, tags.species, tags.taxon, tags['genus:es'], tags['species:es'], tags['taxon:es']].join(' ').toLowerCase()
  if (/phoenix|washingtonia|arecace|palm/.test(name) || tags.leaf_type === 'palm') return 'palmera'
  if (/pinus|pino/.test(name) || tags.leaf_type === 'needleleaved') return 'pino'
  if (/citrus|naranjo|limonero/.test(name)) return 'naranjo'
  if (/ficus|laurel|quercus|encina|olea|olivo/.test(name) || (tags.leaf_type === 'broadleaved' && tags.leaf_cycle === 'evergreen')) return 'ficus'
  if (name.trim() || tags.leaf_type === 'broadleaved') return 'frondoso'
  const patch = varietyOf(Math.floor(longitude / PATCH_DEG) * 7_919 + Math.floor(latitude / PATCH_DEG) * 104_729)
  return patch < .28 ? 'naranjo' : patch < .52 ? 'ficus' : patch < .78 ? 'frondoso' : patch < .95 ? 'palmera' : 'pino'
}

interface Placed {
  spot: Spot
  bearingDeg: number
}

/** Punto de una calle unos metros antes de llegar a otro. Donde la calle se acaba, sigue recto. */
function backAlong(points: readonly Spot[], index: number, step: 1 | -1, metres: number): Placed {
  let at = index
  let left = metres
  for (let from = points[at - step]; from && gap(from, points[at]) < left; from = points[at - step]) {
    left -= gap(from, points[at])
    at -= step
  }
  const bearingDeg = points[at - step] ? bearingOf(points[at - step], points[at]) : bearingOf(points[at], points[at + step])
  return { spot: shift(points[at], bearingDeg, -left, 0), bearingDeg: metres === 0 ? arrivalBearing(points, index, step) : bearingDeg }
}

const nearest = <T>(hits: Nearby<T>[]) => hits.reduce<Nearby<T> | null>((best, hit) => !best || Math.abs(hit.sideM) < Math.abs(best.sideM) ? hit : best, null)

/** Coloca lo que hay junto a un tramo de la ruta con los datos de OSM que ya se tienen. */
export function planRoadside(elements: readonly OsmElement[], route: DriveRoute, fromM = 0, toM = Number.POSITIVE_INFINITY): Roadside {
  const points = route.points.filter(({ distanceM }) => distanceM >= fromM - 40 && distanceM <= toM + 40)
  if (points.length < 2) return { signs: [], zebras: [], trees: [], lamps: [], islands: [] }
  const { toSpot, toCoordinate } = flatPlane(points[0].coordinate)
  const lane = new LineIndex<'ruta'>()
  lane.add(points.map(({ coordinate }) => toSpot(coordinate)), 'ruta', points[0].distanceM)

  const streets = new StreetMap()
  for (const { type, geometry, tags } of elements) {
    if (type !== 'way' || !geometry || !tags?.highway) continue
    streets.add(geometry.map(({ lon, lat }) => toSpot([lon, lat])), geometry.map(({ lon, lat }) => keyOf(lon, lat)), tags.highway, tags.oneway)
  }
  /** Cuánto pisa la calzada o el carril de la ruta. */
  const overRoad = (spot: Spot) => Math.max(streets.overAsphalt(spot), ...lane.near(spot, 12).map(({ sideM }) => LANE_EDGE_M - Math.abs(sideM)))

  /**
   * El borde derecho de la calle por la que se llega. Si ahí hay asfalto de otra calle, el sitio libre más
   * próximo: un poco antes del cruce o algo más afuera.
   */
  const besideStreet = (backTo: (metres: number) => Placed, edgeM: number): Spot => {
    let best: Spot = backTo(0).spot
    let bestCost = Number.POSITIVE_INFINITY
    for (let back = 0; back <= 18; back += 2) {
      const { spot, bearingDeg } = backTo(back)
      for (let out = 0; out <= 6 && back + out < bestCost; out += 2) {
        const place = shift(spot, bearingDeg, 0, edgeM + out)
        const cost = back + out + Math.max(0, overRoad(place) + .4) * 10
        if (cost < bestCost) [best, bestCost] = [place, cost]
      }
    }
    return best
  }
  const routeSpots = points.map(({ coordinate, distanceM }) => ({ spot: toSpot(coordinate), distanceM }))
  const backOnRoute = (alongM: number) => (metres: number): Placed => {
    const next = Math.max(1, routeSpots.findIndex(({ distanceM }) => distanceM >= alongM - metres))
    const [from, to] = [routeSpots[next - 1], routeSpots[next]]
    const amount = Math.max(0, (alongM - metres - from.distanceM) / Math.max(.01, to.distanceM - from.distanceM))
    return { spot: [from.spot[0] + (to.spot[0] - from.spot[0]) * amount, from.spot[1] + (to.spot[1] - from.spot[1]) * amount], bearingDeg: bearingOf(from.spot, to.spot) }
  }

  const own: { icon: SignIcon; kind: SignKind; alongM: number; spot: Spot }[] = []
  const others: { icon: SignIcon; kind: SignKind; spot: Spot }[] = []
  const zebras: Coordinate[][][] = []
  const painted: Spot[] = []

  for (const { type, lat, lon, tags } of elements) {
    if (type !== 'node' || lat === undefined || lon === undefined || !tags) continue
    const icon = signIcon(tags)
    if (!icon) continue
    const at = toSpot([lon, lat])
    if (!lane.near(at, SIGNS_REACH_M).length) continue
    const kind = kindOf(icon)
    const nodes = streets.at(keyOf(lon, lat))

    if (nodes.length) {
      if (isZebra(tags)) {
        // Con los dos sentidos dibujados como calles separadas, cada una trae su paso y las franjas se pisarían.
        const stripes = zebraStripes(at, nodes[0].street, nodes[0].index).filter(({ centre }) => !painted.some((other) => gap(other, centre) < 1.6))
        painted.push(...stripes.map(({ centre }) => centre))
        zebras.push(stripes.map(({ ring }) => ring.map(toCoordinate)))
      }
      const passes = lane.near(at, ON_ROUTE_M, 40)
      const junction = streets.exits(keyOf(lon, lat)) > 2
      let sideStreet: { street: Street; index: number; step: 1 | -1 } | null = null
      let mine = false
      for (const { street, index } of nodes) {
        const sense = senseOf(tags, icon, streets, street, index)
        const senses = sense === null ? [] : sense === 0 ? [1, -1] as const : [sense]
        for (const step of senses) {
          const bearingDeg = arrivalBearing(street.points, index, step)
          for (const pass of passes) {
            const before = Math.max(pass.alongM - 1, 1)
            // En el propio cruce cuenta por dónde se llega: la ruta puede girar ahí hacia la calle del stop.
            const arrives = sameWay(routeHeading(route.points, before, 9, before < 6 ? 8 : 0), bearingDeg)
            if (!arrives && (junction || !sameWay(pass.bearingDeg, bearingDeg))) continue
            own.push({ icon, kind, alongM: pass.alongM, spot: besideStreet(backOnRoute(pass.alongM), Math.max(street.halfM, LANE_EDGE_M) + KERB_M) })
            mine = true
          }
          sideStreet ??= { street, index, step }
        }
      }
      // Un stop del que no se sabe a quién obliga no se pone: en la calle equivocada confunde más que ayuda.
      if (!mine && sideStreet) {
        const { street, index, step } = sideStreet
        others.push({ icon, kind, spot: besideStreet((metres) => backAlong(street.points, index, step, metres), street.halfM + KERB_M) })
      }
      continue
    }

    // Colocada en la acera, donde está de verdad: es de la ruta si la calle que tiene al lado es la de la ruta,
    // queda a su derecha y mira a quien llega. Un radar cuenta a cualquier lado: unos miran de frente y otros de espaldas.
    const reachM = kind === 'camera' ? 25 : BESIDE_ROUTE_M
    const pass = nearest(lane.near(at, reachM))
    const beside = nearest(streets.lines.near(at, reachM))
    const facingDeg = Number.parseFloat(tags.direction ?? '')
    const facesRoute = kind === 'camera' || Number.isNaN(facingDeg) || (pass !== null && sameWay(facingDeg + 180, pass.bearingDeg, 60))
    if (pass && facesRoute && (pass.sideM > 0 || kind === 'camera') && (!beside || lane.near(beside.spot, ON_ROUTE_M).length)) {
      const edgeM = Math.max(LANE_EDGE_M, ...streets.lines.near(at, BESIDE_ROUTE_M).filter(({ bearingDeg }) => sameWay(bearingDeg, pass.bearingDeg, 30) || sameWay(bearingDeg + 180, pass.bearingDeg, 30)).map(({ item }) => item.halfM)) + KERB_M
      own.push({ icon, kind, alongM: pass.alongM, spot: shift(pass.spot, pass.bearingDeg, 0, Math.sign(pass.sideM || 1) * Math.max(Math.abs(pass.sideM), edgeM)) })
    } else others.push({ icon, kind, spot: offRoad(at, overRoad, streets, lane, KERB_M) ?? at })
  }

  const signs = [...keepOwn(own), ...keepOthers(others, own.map(({ spot }) => spot))]
    .map(({ icon, kind, spot, mine }) => ({ coordinate: toCoordinate(spot), icon, own: mine, rank: RANK[kind] }))
  const planted = elements.flatMap(({ type, lat, lon, tags }) => type === 'node' && tags?.natural === 'tree' && lat !== undefined && lon !== undefined ? [toSpot([lon, lat])] : [])
  const { pieces, trees: centres, yields } = planIslands(elements, streets, { toSpot, toCoordinate }, (spot) => lane.near(spot, TREES_REACH_M).length > 0, planted)
  const { trees, lamps } = plant()
  return { signs, zebras: [...zebras, ...yields], trees: [...centres, ...trees], lamps, islands: pieces }

  function plant(): Pick<Roadside, 'trees' | 'lamps'> {
    const trees: { item: StreetTree; awayM: number }[] = []
    const lamps: { item: StreetLamp; awayM: number }[] = []
    const taken = new Set<string>()
    const mark = ([x, y]: Spot) => `${Math.round(x / 4)}:${Math.round(y / 4)}`
    const plantTree = (at: Spot, id: number, tags: OsmTags) => {
      const awayM = Math.abs(nearest(lane.near(at, TREES_REACH_M))?.sideM ?? Number.POSITIVE_INFINITY)
      if (awayM > TREES_REACH_M) return
      // Las calles se dibujan más anchas que en la realidad: el árbol de la acera quedaría en mitad de la calzada.
      const spot = offRoad(at, overRoad, streets, lane, 1.5)
      if (!spot) return
      const heightM = Number.parseFloat(tags.height ?? '')
      trees.push({ item: { coordinate: toCoordinate(spot), kind: treeKind(tags, toCoordinate(at)), variety: varietyOf(id), ...(heightM >= 2 && heightM <= 40 ? { heightM } : {}) }, awayM })
    }
    for (const { type, id, lat, lon, tags } of elements) {
      if (type !== 'node' || lat === undefined || lon === undefined || !tags) continue
      const at = toSpot([lon, lat])
      if (tags.natural === 'tree') {
        taken.add(mark(at))
        plantTree(at, id, tags)
      } else if (tags.highway === 'street_lamp') {
        const away = nearest(lane.near(at, TREES_REACH_M))
        const spot = away && offRoad(at, overRoad, streets, lane, .8)
        if (!away || !spot) continue
        const road = nearest<Street | 'ruta'>([...streets.lines.near(at, 25), ...lane.near(at, 25)]) ?? away
        lamps.push({ item: { coordinate: toCoordinate(spot), bearingDeg: road.bearingDeg + (road.sideM >= 0 ? -90 : 90) }, awayM: Math.abs(away.sideM) })
      }
    }
    for (const { type, id, geometry, tags } of elements) {
      if (type !== 'way' || tags?.natural !== 'tree_row' || !geometry) continue
      along(geometry.map(({ lon, lat }) => toSpot([lon, lat])), ROW_EVERY_M).forEach((at, index) => {
        const [x, y] = at
        // Hay hileras que además tienen apuntado cada árbol.
        if ([-4, 0, 4].some((dx) => [-4, 0, 4].some((dy) => taken.has(mark([x + dx, y + dy]))))) return
        plantTree(at, id * 64 + index, tags)
      })
    }
    const closest = <T>(items: { item: T; awayM: number }[], limit: number) => items.sort((a, b) => a.awayM - b.awayM).slice(0, limit).map(({ item }) => item)
    return { trees: closest(trees, MAX_TREES), lamps: closest(lamps, MAX_LAMPS) }
  }
}

function along(points: readonly Spot[], everyM: number): Spot[] {
  const spots: Spot[] = []
  let next = 0
  let metres = 0
  for (let index = 1; index < points.length; index += 1) {
    const [from, to] = [points[index - 1], points[index]]
    const length = gap(from, to)
    for (; next <= metres + length; next += everyM) {
      const amount = length > 0 ? (next - metres) / length : 0
      spots.push([from[0] + (to[0] - from[0]) * amount, from[1] + (to[1] - from[1]) * amount])
    }
    metres += length
  }
  return spots
}

/** Aparta algo de la calzada hacia la acera de su lado. Si no hay hueco, null. */
function offRoad(at: Spot, overRoad: (spot: Spot) => number, streets: StreetMap, lane: LineIndex<'ruta'>, marginM: number): Spot | null {
  let spot = at
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (overRoad(spot) <= -marginM + .05) return spot
    const walls = [
      ...streets.lines.near(spot, 12).map((hit) => ({ ...hit, halfM: hit.item.halfM })),
      ...lane.near(spot, 12).map((hit) => ({ ...hit, halfM: LANE_EDGE_M })),
    ]
    const worst = walls.reduce((a, b) => b.halfM - Math.abs(b.sideM) > a.halfM - Math.abs(a.sideM) ? b : a)
    const side = worst.sideM >= 0 ? 1 : -1
    spot = shift(worst.spot, worst.bearingDeg, 0, side * (worst.halfM + marginM))
  }
  return overRoad(spot) <= -.5 ? spot : null
}

/** Franjas a lo largo de la marcha, de bordillo a bordillo. Miden lo que en la calle, ensanchadas como ella. */
export function zebraStripes(at: Spot, street: Street, index: number): { centre: Spot; ring: Spot[] }[] {
  const bearingDeg = arrivalBearing(street.points, index, 1)
  const halfM = street.halfM * roadStretch(20) / roadStretch(18) - .35
  const pairs = Math.max(2, Math.round(halfM * 2 / 1.5))
  const stripeM = halfM * 2 / (pairs * 2 - 1)
  return Array.from({ length: pairs }, (_, stripe) => {
    const left = -halfM + stripe * 2 * stripeM
    const corners = [shift(at, bearingDeg, -2.4, left), shift(at, bearingDeg, 2.4, left), shift(at, bearingDeg, 2.4, left + stripeM), shift(at, bearingDeg, -2.4, left + stripeM)]
    return { centre: shift(at, bearingDeg, 0, left + stripeM / 2), ring: [...corners, corners[0]] }
  })
}

/** De la ruta: una por cruce, y sin paso de peatones donde ya hay un stop, un ceda o un semáforo. */
function keepOwn(found: { icon: SignIcon; kind: SignKind; alongM: number; spot: Spot }[]) {
  const kept: typeof found = []
  for (const sign of found.sort((a, b) => a.alongM - b.alongM)) {
    if (!kept.some(({ icon, alongM }) => icon === sign.icon && sign.alongM - alongM < REPEAT_M[sign.kind])) kept.push(sign)
  }
  return kept
    .filter(({ kind, alongM }) => kind !== 'crossing' || !kept.some((other) => other.kind !== 'crossing' && RANK[other.kind] <= RANK.signal && Math.abs(other.alongM - alongM) < 16))
    .map((sign) => ({ ...sign, mine: true }))
}

/** De otras calles: las importantes primero, una por esquina y ninguna pegada a las de la ruta. Sus pasos de peatones ya se ven pintados. */
function keepOthers(found: { icon: SignIcon; kind: SignKind; spot: Spot }[], own: readonly Spot[]) {
  const kept: typeof found = []
  for (const sign of found.sort((a, b) => RANK[a.kind] - RANK[b.kind])) {
    if (sign.kind === 'crossing' || own.some((spot) => gap(spot, sign.spot) < 7)) continue
    if (kept.some(({ kind, spot }) => gap(spot, sign.spot) < (kind === sign.kind ? 20 : 5))) continue
    kept.push(sign)
  }
  return kept.map((sign) => ({ ...sign, mine: false }))
}
