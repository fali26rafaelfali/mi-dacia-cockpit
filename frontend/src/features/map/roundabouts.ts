import type { DataDrivenPropertyValueSpecification, ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { atNight } from './landscapeLight'
import { ON_THE_GROUND } from './mapDrawing'
import { planGarden } from './roundaboutGarden'
import type { OsmElement, StreetTree } from './roadside'
import { arrivalBearing, gap, shift, streetHalfWidthM, type Spot, type StreetMap } from './streetMap'
import { addCovers, coverImage, type Cover } from './surfacePatterns'
import type { Coordinate } from './types'

/**
 * Rotondas: OSM solo da el anillo por el que se circula. Lo de dentro se inventa como son casi todas por aquí:
 * bordillo, una franja de gravilla, césped y un jardín en medio, distinto en cada una.
 */

export interface IslandPiece {
  part: 'bordillo' | Cover
  /** Las piezas del bordillo alternan dos tonos: así se ven las juntas. */
  tone: number
  rings: Coordinate[][]
}

export interface Islands {
  pieces: IslandPiece[]
  trees: StreetTree[]
  /** Tacos blancos de la línea de ceda, en cada entrada. */
  yields: Coordinate[][][]
}

const DIRECTIONS = 48
/** Más grande ya no es una rotonda, sino una manzana con calles alrededor. */
const MAX_RADIUS_M = 90
/** Con menos hueco es una rotonda pintada en el suelo, que se pisa. */
const MIN_ISLAND_M = 2
const KERB_M = .38
/**
 * Las calles se dibujan ensanchadas y en una rotonda pequeña taparían todo el centro: la isleta ocupa al menos
 * esta parte del radio. La línea de la ruta va por el carril de fuera y no llega a tocarla.
 */
const ISLAND_PART = .55

const KERB = ['#d8d4ca', '#c9c4b9']

/** Junta los tramos en que OSM parte una misma rotonda. Solo sirven los anillos que se cierran. */
function closedRings(elements: readonly OsmElement[]) {
  const key = ({ lon, lat }: { lon: number; lat: number }) => `${lon},${lat}`
  const open = elements.filter(({ type, tags, geometry }) => type === 'way' && tags?.highway && /^(roundabout|circular)$/.test(tags.junction ?? '') && geometry && geometry.length > 1)
    .map(({ id, geometry, tags }) => ({ id, highway: tags!.highway, points: geometry! }))
  const rings: typeof open = []
  while (open.length) {
    const ring = { ...open.pop()! }
    for (;;) {
      const last = key(ring.points[ring.points.length - 1])
      if (last === key(ring.points[0])) { rings.push(ring); break }
      const next = open.findIndex(({ points }) => key(points[0]) === last)
      if (next < 0) break
      const [{ id, points }] = open.splice(next, 1)
      ring.points = [...ring.points, ...points.slice(1)]
      ring.id = Math.min(ring.id, id)
    }
  }
  return rings
}

/** Distancia del centro al anillo en cada dirección. Null si no es redondeada. */
function radii(centre: Spot, points: readonly Spot[]): number[] | null {
  const found: number[] = []
  for (let index = 0; index < DIRECTIONS; index += 1) {
    const angle = index * 2 * Math.PI / DIRECTIONS
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
    let hits = 0
    for (let at = 1; at < points.length; at += 1) {
      const [ax, ay] = [points[at - 1][0] - centre[0], points[at - 1][1] - centre[1]]
      const [bx, by] = [points[at][0] - centre[0], points[at][1] - centre[1]]
      const [a, b] = [dx * ay - dy * ax, dx * by - dy * bx]
      if (a < 0 === b < 0) continue
      const amount = a / (a - b)
      const ahead = (ax + (bx - ax) * amount) * dx + (ay + (by - ay) * amount) * dy
      if (ahead <= 0) continue
      hits += 1
      found[index] = ahead
    }
    if (hits !== 1) return null
  }
  return found
}

interface Plane { toSpot(at: Coordinate): Spot; toCoordinate(at: Spot): Coordinate }

/** `isNear`: si queda a la vista desde la ruta. */
export function planIslands(elements: readonly OsmElement[], streets: StreetMap, { toSpot, toCoordinate }: Plane, isNear: (spot: Spot) => boolean, taken: readonly Spot[] = []): Islands {
  const islands: Islands = { pieces: [], trees: [], yields: [] }
  for (const { id, highway, points } of closedRings(elements)) {
    const ring = points.map(({ lon, lat }) => toSpot([lon, lat]))
    const loose = ring.slice(1)
    const centre: Spot = [loose.reduce((sum, [x]) => sum + x, 0) / loose.length, loose.reduce((sum, [, y]) => sum + y, 0) / loose.length]
    const away = isNear(centre) && radii(centre, ring)
    if (!away || Math.max(...away) > MAX_RADIUS_M) continue
    const halfM = streetHalfWidthM(highway)
    yieldLines(points.map(({ lon, lat }) => `${lon},${lat}`), ring, halfM)

    const edge = away.map((metres) => Math.max(metres - halfM, metres * ISLAND_PART))
    const inner = Math.min(...edge)
    const at = (index: number, insetM: number): Spot => {
      const angle = index * 2 * Math.PI / DIRECTIONS
      const metres = edge[index % DIRECTIONS] - insetM
      return [centre[0] + Math.cos(angle) * metres, centre[1] + Math.sin(angle) * metres]
    }
    if (inner < MIN_ISLAND_M) continue
    // Algunas las cruza una calle por el medio, o un tranvía: ahí no hay isleta.
    if (streets.lines.near(centre, inner * .95).length) continue

    const outline = (insetM: number) => Array.from({ length: DIRECTIONS + 1 }, (_, index) => toCoordinate(at(index % DIRECTIONS, insetM)))
    const cover = (part: Cover, ring: Coordinate[]) => islands.pieces.push({ part, tone: 0, rings: [ring] })
    const gravelM = Math.min(1.5, inner * .16)
    const lawnM = inner - KERB_M - gravelM
    cover('gravilla', outline(KERB_M / 2))
    cover('cesped', outline(KERB_M + gravelM))
    for (let index = 0; index < DIRECTIONS; index += 1) {
      const next = (index + 1) % DIRECTIONS
      const corners = [at(index, 0), at(next, 0), at(next, KERB_M), at(index, KERB_M)]
      islands.pieces.push({ part: 'bordillo', tone: index % 2, rings: [[...corners, corners[0]].map(toCoordinate)] })
    }
    // Si OSM ya tiene árboles apuntados, los suyos: aquí solo se ponen las matas.
    const garden = planGarden(id, lawnM, taken.some((spot) => gap(spot, centre) < inner))
    const place = ([x, y]: Spot): Coordinate => toCoordinate([centre[0] + x, centre[1] + y])
    garden.beds.forEach((bed) => cover('tierra', bed.map(place)))
    islands.trees.push(...garden.plants.map(({ spot, ...plant }) => ({ ...plant, coordinate: place(spot) })))
  }
  return islands

  /** La línea a trozos en la que se cede el paso, en el borde del anillo. */
  function yieldLines(keys: readonly string[], ring: readonly Spot[], ringHalfM: number): void {
    const own = new Set(keys)
    keys.slice(1).forEach((key, index) => {
      for (const { street, index: node } of streets.at(key)) {
        const other = node === 0 ? 1 : node - 1
        if (street.keys.every((name) => own.has(name)) || own.has(street.keys[other])) continue
        // Solo si la calle muere en la rotonda y por ella se puede entrar.
        const step = node === 0 ? -1 : node === street.points.length - 1 ? 1 : 0
        if (!step || street.oneway === -step) continue
        const bearing = arrivalBearing(street.points, node, step)
        const line = shift(ring[index + 1], bearing, -(ringHalfM + .7), 0)
        const left = street.oneway ? -street.halfM + .5 : .3
        const width = street.halfM - .5 - left
        const blocks = Math.max(2, Math.round(width / 1.3))
        const size = width / (blocks * 2 - 1)
        islands.yields.push(Array.from({ length: blocks }, (_, block) => {
          const from = left + block * 2 * size
          const corners = [shift(line, bearing, -.25, from), shift(line, bearing, .25, from), shift(line, bearing, .25, from + size), shift(line, bearing, -.25, from + size)]
          return [...corners, corners[0]].map(toCoordinate)
        }))
      }
    })
  }
}

const SOURCE = 'rotondas'
const COVER = 'rotondas-suelo'
const EDGE = 'rotondas-sombra'
/** De abajo arriba. */
export const ISLAND_LAYERS = [COVER, EDGE, SOURCE]

const kerbColour = (night: boolean) => ['match', ['get', 'tone'], 0, ...KERB.map((colour) => night ? atNight(colour) : colour)] as unknown as ExpressionSpecification
const coverPattern = (night: boolean) => ['concat', coverImage('', false), ['get', 'part'], night ? '-noche' : ''] as unknown as DataDrivenPropertyValueSpecification<string>

export function installIslands(map: MapLibreMap): void {
  addCovers(map)
  map.addSource(SOURCE, { ...ON_THE_GROUND, data: { type: 'FeatureCollection', features: [] } })
  const from = { source: SOURCE, minzoom: 15.5 }
  const kerb = ['==', ['get', 'part'], 'bordillo'] as unknown as ExpressionSpecification
  map.addLayer({ ...from, id: COVER, type: 'fill', filter: ['!', kerb], paint: { 'fill-pattern': coverPattern(false), 'fill-antialias': false } })
  // Al pie de cada borde, un poco de sombra: sin ella parecen pegatinas.
  map.addLayer({
    ...from, id: EDGE, type: 'line', filter: ['!', kerb], minzoom: 17,
    paint: { 'line-color': '#241c10', 'line-opacity': .3, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 17, 1, 20, 7], 'line-blur': ['interpolate', ['exponential', 2], ['zoom'], 17, 1, 20, 6] },
  })
  map.addLayer({
    // Pintado y no en volumen: a 15 cm de alto solo se notarían los dientes de sierra y el tinte de la luz.
    ...from, id: SOURCE, type: 'fill', filter: kerb, paint: { 'fill-color': kerbColour(false) },
  })
}

export const islandFeatures = (pieces: readonly IslandPiece[]) => ({
  type: 'FeatureCollection' as const,
  features: pieces.map(({ rings, ...properties }) => ({ type: 'Feature' as const, properties, geometry: { type: 'Polygon' as const, coordinates: rings.map((ring) => ring.map((point) => [...point])) } })),
})

export const ISLANDS = SOURCE

export function lightIslands(map: MapLibreMap, night: boolean): void {
  if (!map.getLayer(SOURCE)) return
  map.setPaintProperty(SOURCE, 'fill-color', kerbColour(night))
  map.setPaintProperty(COVER, 'fill-pattern', coverPattern(night))
}
