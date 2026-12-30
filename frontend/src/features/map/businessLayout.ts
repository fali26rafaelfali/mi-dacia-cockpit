import { CHIP_CENTRE, PLATE_HEIGHT, POST_PX, type PlateSide } from './businessIcons'
import type { Tier } from './businessKinds'

/**
 * Qué carteles se ponen y dónde. Lo decide la app y no MapLibre: su reparto se rehace desde cero en cada
 * imagen y, al girar la cámara con el coche, los carteles se encendían y se apagaban sin parar.
 */

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Spot { x: number; y: number }

export interface Slot { side: PlateSide; tall: boolean }

export interface Candidate {
  id: number
  group: string
  /** Pie del poste en la pantalla. */
  foot: Spot
  /** Lo que agranda o encoge la distancia. */
  scale: number
  widthPx: number
  score: number
  /** Conduciendo, dónde estará el pie en los próximos instantes: si ya no se va a ver, no merece la pena sacarlo. */
  later?: readonly Spot[]
  /** Útil, pero no para conducir: solo si hay sitio de sobra. */
  filler?: boolean
}

export interface Placed extends Slot {
  id: number
  since: number
  /** Desde cuándo molesta en su sitio, o null si está bien. */
  crowdedSince: number | null
}

export interface Scene {
  width: number
  height: number
  /** Botones, avisos y barras que hay encima del mapa. */
  covered: readonly Box[]
  /** Señales, coche y destino. */
  busy: readonly Box[]
  /** La ruta en la pantalla, con su medio ancho en cada punto. */
  road: readonly (Spot & { half: number })[]
  /** Lo que se aplasta el suelo al mirarlo de lado: 1 desde arriba, 0 a ras. El ancho de la ruta hacia arriba encoge así. */
  flat: number
  limit: number
  /** La ruta en esos próximos instantes, uno por cada `later` de los candidatos. */
  roadLater?: readonly Scene['road'][]
  /** Desde el asiento: poste largo, que el corto quedaría a la altura de los ojos, y en mitad de la placa. */
  seated?: boolean
  /** Mirando el mapa con el dedo: uno que queda a medias no se va a ir solo, como en marcha. */
  browsing?: boolean
}

/** Aire alrededor de uno nuevo. El que ya está puede acercarse más antes de tener que irse. */
const NEW_GAP = 12
const KEPT_GAP = -5
const ROAD_GAP = 5
/** Con los botones y los avisos: asomar un poco por debajo de uno al pasar no molesta a nadie. */
const NEW_COVER_GAP = 4
const KEPT_COVER_GAP = -16
/** Molestar un instante, en mitad de un giro, no basta para quitarlo. */
const PATIENCE_MS = 700
/** Tapar la ruta sí corre prisa. */
const ROAD_PATIENCE_MS = 250
/** El que se quita no vuelve hasta pasado esto. */
export const REST_MS = 5_000
const NEW_AT_ONCE = 2
/** Cada uno del mismo tipo que ya hay resta esto al siguiente. */
const SAME_GROUP_PENALTY = 26
/** Con estos a la vista ya no se rellena con los menos útiles. */
const ENOUGH = 2

export function plateBox({ foot, scale, widthPx }: Pick<Candidate, 'foot' | 'scale' | 'widthPx'>, { side, tall }: Slot): Box {
  const bottom = foot.y - (tall ? POST_PX.tall : POST_PX.short) * scale
  const toLeft = side === 'centre' ? widthPx / 2 : side === 'right' ? CHIP_CENTRE : widthPx - CHIP_CENTRE
  return {
    left: foot.x - toLeft * scale, right: foot.x + (widthPx - toLeft) * scale,
    top: bottom - PLATE_HEIGHT * scale, bottom,
  }
}

/** El poste también estorba: no puede salir de encima del coche, cruzar la ruta ni asomar por detrás de otra placa. */
function postBox(candidate: Candidate, slot: Slot): Box {
  const { foot, scale } = candidate
  return { left: foot.x - 3 * scale, right: foot.x + 3 * scale, top: plateBox(candidate, slot).bottom, bottom: foot.y }
}

const overlap = (a: Box, b: Box, gap: number) => a.left - gap < b.right && a.right + gap > b.left && a.top - gap < b.bottom && a.bottom + gap > b.top

/** Si la línea entre dos puntos, con ese medio ancho a los lados y ese otro hacia arriba, toca la caja. */
function crosses(box: Box, a: Spot, b: Spot, half: number, tall: number): boolean {
  let from = 0
  let to = 1
  for (const [start, delta, low, high] of [[a.x, b.x - a.x, box.left - half, box.right + half], [a.y, b.y - a.y, box.top - tall, box.bottom + tall]]) {
    if (Math.abs(delta) < 1e-6) {
      if (start < low || start > high) return false
      continue
    }
    const enter = (low - start) / delta
    const leave = (high - start) / delta
    from = Math.max(from, Math.min(enter, leave))
    to = Math.min(to, Math.max(enter, leave))
  }
  return from <= to
}

export const onRoad = (box: Box, { road, flat }: Pick<Scene, 'road' | 'flat'>, gap: number) => road.some((point, index) => {
  if (!index) return false
  const half = (road[index - 1].half + point.half) / 2
  return crosses(box, road[index - 1], point, half + gap, half * flat + gap)
})

const inside = (box: Box, { width, height }: Scene, gap: number) => box.left >= gap && box.right <= width - gap && box.top >= gap && box.bottom <= height - gap

/** Hacia fuera de la ruta y con el poste corto, si se puede. */
function slots({ foot }: Candidate, { road, seated }: Scene): Slot[] {
  if (seated) return [{ side: 'centre', tall: true }]
  const nearest = road.reduce<Spot | null>((best, point) => !best || Math.abs(point.y - foot.y) < Math.abs(best.y - foot.y) ? point : best, null)
  const away: PlateSide = nearest && nearest.x > foot.x ? 'left' : 'right'
  const towards: PlateSide = away === 'left' ? 'right' : 'left'
  return [{ side: away, tall: false }, { side: away, tall: true }, { side: towards, tall: false }, { side: towards, tall: true }]
}

/** Se ha salido del mapa o ha pasado por debajo de una barra: ahí nadie ve cómo desaparece. */
export function outOfSight(box: Box, { width, height, covered }: Pick<Scene, 'width' | 'height' | 'covered'>): boolean {
  const middle = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
  return box.right < 0 || box.left > width || box.bottom < 0 || box.top > height
    || covered.some((cover) => middle.x > cover.left && middle.x < cover.right && middle.y > cover.top && middle.y < cover.bottom)
}

export interface Arrangement {
  placed: Placed[]
  /** Los que se han quitado a la vista de todos: se apagan poco a poco y descansan un rato. */
  leaving: Placed[]
}

/**
 * Los que ya están se quedan donde están mientras no molesten de verdad; los huecos que queden son para los
 * nuevos, de más a menos útil.
 */
export function arrangePlates(previous: readonly Placed[], candidates: readonly Candidate[], scene: Scene, resting: ReadonlyMap<number, number>, now: number, keep: number | null = null): Arrangement {
  const known = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const placed: Placed[] = []
  const boxes: Box[] = []
  const leaving: Placed[] = []
  const groups = new Map<string, number>()

  const collides = (box: Box, gap: number, coverGap: number) => [...boxes, ...scene.busy].some((other) => overlap(box, other, gap)) || scene.covered.some((other) => overlap(box, other, coverGap))
  const free = (candidate: Candidate, slot: Slot) => {
    const box = plateBox(candidate, slot)
    const post = postBox(candidate, slot)
    return inside(box, scene, 4) && !onRoad(box, scene, ROAD_GAP) && !collides(box, NEW_GAP, NEW_COVER_GAP)
      && !onRoad(post, scene, 1) && ![...boxes, ...scene.busy].some((other) => overlap(post, other, 3))
  }
  const lasts = (candidate: Candidate, slot: Slot) => !candidate.later?.some((foot, index) => {
    const box = plateBox({ ...candidate, foot }, slot)
    return outOfSight(box, scene) || scene.covered.some((other) => overlap(box, other, KEPT_COVER_GAP)) || onRoad(box, { road: scene.roadLater?.[index] ?? [], flat: scene.flat }, 0)
  })
  /** Al acercarse se van hacia los lados: mejor el sitio en el que no acaba cortada por el borde. */
  const staysWhole = (candidate: Candidate, slot: Slot) => !candidate.later?.some((foot) => {
    const { left, right } = plateBox({ ...candidate, foot }, slot)
    return left < 0 || right > scene.width
  })
  const put = (plate: Placed, candidate: Candidate) => {
    placed.push(plate)
    boxes.push(plateBox(candidate, plate))
    groups.set(candidate.group, (groups.get(candidate.group) ?? 0) + 1)
  }

  // El que tiene la tarjeta abierta va el primero: que no se lo lleve otro por delante.
  for (const plate of [...previous].sort((a, b) => Number(b.id === keep) - Number(a.id === keep) || a.since - b.since)) {
    const candidate = known.get(plate.id)
    if (!candidate) { leaving.push(plate); continue }
    const box = plateBox(candidate, plate)
    if (outOfSight(box, scene)) continue
    const blocksRoad = onRoad(box, scene, -2)
    const fits = scene.browsing ? inside(box, scene, 0) && !collides(box, KEPT_GAP, 0) : !collides(box, KEPT_GAP, KEPT_COVER_GAP)
    if (!blocksRoad && (plate.id === keep || fits)) { put({ ...plate, crowdedSince: null }, candidate); continue }
    const crowdedSince = plate.crowdedSince ?? now
    if (now - crowdedSince < (blocksRoad ? ROAD_PATIENCE_MS : PATIENCE_MS)) { put({ ...plate, crowdedSince }, candidate); continue }
    const other = slots(candidate, scene).find((slot) => free(candidate, slot))
    if (other) put({ ...plate, ...other, crowdedSince: null }, candidate)
    else leaving.push(plate)
  }

  const used = new Set(previous.map(({ id }) => id))
  const waiting = candidates.filter(({ id }) => !used.has(id) && now - (resting.get(id) ?? Number.NEGATIVE_INFINITY) >= REST_MS)
  for (let added = 0; added < NEW_AT_ONCE && placed.length < scene.limit;) {
    const score = ({ group, score: base }: Candidate) => base - (groups.get(group) ?? 0) * SAME_GROUP_PENALTY
    waiting.sort((a, b) => score(b) - score(a))
    const next = waiting.shift()
    if (!next) break
    if (next.filler && placed.length >= ENOUGH) continue
    const options = slots(next, scene).filter((option) => lasts(next, option) && free(next, option))
    const slot = options.find((option) => staysWhole(next, option)) ?? options[0]
    if (!slot) continue
    put({ id: next.id, ...slot, since: now, crowdedSince: null }, next)
    added += 1
  }
  return { placed, leaving }
}

/** Qué tipos salen: conduciendo, lo del conductor; parado y mirando el mapa, más cuanto más cerca. */
export function lowestTier(zoom: number, driving: boolean): Tier | 0 {
  if (driving) return zoom < 14.8 ? 0 : zoom < 18.4 ? 1 : zoom < 19 ? 2 : 3
  return zoom < 16 ? 0 : zoom < 17.4 ? 1 : zoom < 18.4 ? 2 : zoom < 19.6 ? 3 : 4
}

/** Cuántos caben sin agobiar en un mapa de ese tamaño. */
export function plateLimit(width: number, height: number, driving: boolean): number {
  const area = width * height
  return driving ? Math.max(3, Math.min(6, Math.round(area / 65_000))) : Math.max(4, Math.min(14, Math.round(area / 30_000)))
}
