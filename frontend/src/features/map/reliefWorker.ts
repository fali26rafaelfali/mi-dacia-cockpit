import { baseTiles, buildMesh, CLOSE, COARSE_ZOOM, FINE_ZOOM, fineTiles, gridHeights, gridOf, NEAR_ZOOM, toleranceFrom, UNDER_CLOSE, WIDE, zoneAt, type Grid, type Layered } from './mountainMesh'
import { paintMountains } from './mountainPaint'
import { COVER_LAYERS, drawCover, sortCover, type CoverShapes } from './reliefCover'
import { DEM_PX, heightIn, joinWindow, readHeights, roughness, tileKey, tilesUnder } from './reliefHeights'
import type { MountainGrid, ReliefReply, ReliefRequest, ReliefSources } from './reliefMessages'
import { createNoise } from './reliefNoise'
import { LATTICE, paintRelief, WORLD_M } from './reliefPaint'
import { readTilePolygons } from './vectorTile'

/** Trabajo pesado del relieve, fuera del hilo que mueve el mapa: pintar laderas y levantar las montañas del fondo. */

/** El relieve de España está medido cada 30 metros: más zoom no trae más detalle, solo más descargas. */
const FINEST = 12
/** Y las teselas del mapa se acaban aquí. */
const GROUND_ZOOM = 14
const CACHE = 'cockpit-relieve'
/** Unos 16 MB. */
const CACHE_MOST = 160

const send = (reply: ReliefReply, transfer: Transferable[] = []) => (self as unknown as { postMessage(message: ReliefReply, transfer: Transferable[]): void }).postMessage(reply, transfer)
const noise = createNoise()
const cancelled = new Set<number>()
let received = 0

/** Lo último que se ha leído, para no leerlo otra vez en la tesela de al lado. */
function shelf<T>(most: number, load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const kept = new Map<string, Promise<T>>()
  return (key) => {
    const known = kept.get(key)
    const value = known ?? load(key)
    if (!known) value.catch(() => kept.delete(key))
    kept.delete(key)
    kept.set(key, value)
    if (kept.size > most) kept.delete(kept.keys().next().value!)
    return value
  }
}

/** El relieve no cambia: lo descargado se queda en la tablet para el próximo viaje, y sin cobertura también vale. */
async function stored(url: string): Promise<Response> {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null)
  const known = await cache?.match(url)
  if (known) return known
  const response = await fetch(url)
  if (response.ok && cache) {
    received += Number(response.headers.get('content-length') ?? 0)
    void cache.put(url, response.clone()).then(async () => {
      const keys = await cache.keys()
      if (keys.length > CACHE_MOST) await Promise.all(keys.slice(0, keys.length - CACHE_MOST).map((key) => cache.delete(key)))
    }).catch(() => undefined)
  }
  return response
}

const heights = shelf(24, async (url) => {
  const response = await stored(url)
  if (!response.ok) throw new Error(`Relieve ${response.status}`)
  const image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const context = new OffscreenCanvas(DEM_PX, DEM_PX).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Sin lienzo para leer el relieve')
  context.drawImage(image, 0, 0)
  image.close()
  return readHeights(context.getImageData(0, 0, DEM_PX, DEM_PX).data)
})

const ground = shelf(10, async (url): Promise<CoverShapes> => {
  const response = await fetch(url)
  // Donde no hay tesela es mar abierto o campo.
  if (response.status === 404 || response.status === 204) return {}
  if (!response.ok) throw new Error(`Suelo ${response.status}`)
  return sortCover(readTilePolygons(new Uint8Array(await response.arrayBuffer()), COVER_LAYERS))
})

const address = (pattern: string, zoom: number, x: number, y: number) => pattern.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y))

async function slope({ id, zoom, x, y, size, light, sources }: Extract<ReliefRequest, { type: 'slope' }>): Promise<void> {
  const [west, north, wide] = [x / 2 ** zoom, y / 2 ** zoom, 1 / 2 ** zoom]
  const demZoom = Math.min(zoom, FINEST)
  const pixelM = WORLD_M / 2 ** demZoom / DEM_PX
  // Los vecinos hacen falta para que las zonas quebradas casen de una tesela a otra.
  const margin = demZoom === FINEST ? 14 : 4
  const wanted = tilesUnder(demZoom, west, north, west + wide, north + wide, margin)
  const found = new Map<string, Float32Array>()
  await Promise.all(wanted.map(async ([column, row]) => { found.set(tileKey(demZoom, column, row), await heights(address(sources.heights, demZoom, column, row))) }))
  const window = joinWindow(demZoom, west, north, west + wide, north + wide, margin, (column, row) => found.get(tileKey(demZoom, column, row)))
  if (cancelled.delete(id)) return
  if (!window) throw new Error('Sin relieve')
  const step = wide / size * LATTICE
  const side = size / LATTICE + 3
  const values = new Float32Array(side * side)
  let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]
  for (let row = 0, at = 0; row < side; row += 1) for (let column = 0; column < side; column += 1, at += 1) {
    values[at] = heightIn(window, west + (column - 1) * step, north + (row - 1) * step)
    low = Math.min(low, values[at])
    high = Math.max(high, values[at])
  }
  const rough = roughness(window, pixelM)
  const isFlat = high - low < wide * WORLD_M * .02 && [0, .5, 1].every((v) => [0, .5, 1].every((u) => rough(west + u * wide, north + v * wide) < .03))
  if (isFlat) return send({ type: 'slope', id, image: null })
  // Sin saber qué hay encima se pinta igual, pero los pueblos en cuesta saldrían verdes: mejor esperar a saberlo.
  const down = Math.max(0, zoom - GROUND_ZOOM)
  const shapes = sources.ground ? await ground(address(sources.ground, zoom - down, x >> down, y >> down)) : null
  if (cancelled.delete(id)) return
  const cells = size / LATTICE
  const cover = shapes && drawCover(cells, [{ shapes, left: -(x % 2 ** down) * cells, top: -(y % 2 ** down) * cells, size: cells * 2 ** down }])
  const pixels = paintRelief({
    x: west * WORLD_M, y: north * WORLD_M, stepM: wide * WORLD_M / size, size, light, noise, cover,
    heights: { values, size: side, stepM: step * WORLD_M }, rough: (u, v) => rough(west + u * wide, north + v * wide),
  })
  // MapLibre mezcla los colores ya multiplicados por su transparencia, y una imagen hecha aquí no la toca.
  const image = pixels && await createImageBitmap(new ImageData(pixels, size, size), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' })
  send({ type: 'slope', id, image }, image ? [image] : [])
}

/** Lo que cubre una cuadrícula, dibujado a partir de las teselas del mapa de ese zoom. */
async function groundOf({ left, top, step, cells }: Grid, zoom: number, pixels: number, sources: ReliefSources) {
  const wide = step * cells
  const size = 1 / 2 ** zoom / wide * pixels
  const tiles = sources.ground ? await Promise.all(tilesUnder(zoom, left, top, left + wide, top + wide).map(async ([x, y]) => ({
    shapes: await ground(address(sources.ground!, zoom, x, y)), size, left: (x / 2 ** zoom - left) / wide * pixels, top: (y / 2 ** zoom - top) / wide * pixels,
  }))) : []
  return drawCover(pixels, tiles)
}

const TEXTURE_PX = 1_024

async function mountains({ coordinate, sources }: Extract<ReliefRequest, { type: 'mountains' }>): Promise<void> {
  received = 0
  const zone = zoneAt(coordinate)
  const load = async (zoom: number, tiles: readonly [number, number][]) => {
    const found = new Map<string, Float32Array>()
    await Promise.all(tiles.map(async ([x, y]) => { found.set(tileKey(zoom, x, y), await heights(address(sources.heights, zoom, x, y))) }))
    return found
  }
  const base = baseTiles(zone)
  const coarse = await load(COARSE_ZOOM, base.coarse)
  const [near, fine] = await Promise.all([load(NEAR_ZOOM, base.near), load(FINE_ZOOM, fineTiles(zone, (x, y) => coarse.get(tileKey(COARSE_ZOOM, x, y))))])
  const build = async (grid: Grid, levels: readonly (readonly [zoom: number, tiles: Map<string, Float32Array>])[], groundZoom: number, skip?: (column: number, row: number) => boolean): Promise<MountainGrid> => {
    const [right, bottom] = [grid.left + grid.step * grid.cells, grid.top + grid.step * grid.cells]
    const layers = levels.flatMap(([zoom, tiles]): Layered[] => {
      const window = tiles.size ? joinWindow(zoom, grid.left, grid.top, right, bottom, 4, (x, y) => tiles.get(tileKey(zoom, x, y))) : null
      return window ? [{ window, has: new Set(tiles.keys()) }] : []
    })
    const surface = gridHeights(grid, layers)
    const stepM = grid.step * zone.worldM
    const mesh = buildMesh(surface, grid.cells, toleranceFrom(grid.cells, stepM), skip)
    const side = grid.cells + 1
    const world = 1 / grid.step
    const rough = roughness({ zoom: Math.log2(world / DEM_PX), left: Math.round(grid.left * world), top: Math.round(grid.top * world), width: side, height: side, values: surface }, stepM)
    const cover = await groundOf(grid, groundZoom, TEXTURE_PX, sources)
    return { grid, ...mesh, ...paintMountains({ grid, worldM: zone.worldM, heights: surface, pixels: TEXTURE_PX, rough, cover, noise, plain: sources.plain }), pixels: TEXTURE_PX }
  }
  const middle = WIDE.cells / 2
  const wide = await build(gridOf(zone, WIDE), [[COARSE_ZOOM, coarse], [FINE_ZOOM, fine]], 8, (column, row) => Math.max(Math.abs(column - middle), Math.abs(row - middle)) < UNDER_CLOSE)
  const close = await build(gridOf(zone, CLOSE), [[COARSE_ZOOM, coarse], [FINE_ZOOM, fine], [NEAR_ZOOM, near]], 10)
  send({ type: 'mountains', zone, wide, close, bytes: received }, [wide, close].flatMap(({ places, indices, pieces, colours, shapes }) => [places.buffer, indices.buffer, pieces.buffer, colours.buffer, shapes.buffer]))
}

self.onmessage = ({ data }: MessageEvent<ReliefRequest>) => {
  if (data.type === 'cancel') { cancelled.add(data.id); return }
  if (data.type === 'mountains') return void mountains(data).catch((error: unknown) => send({ type: 'no-mountains', reason: String(error) }))
  slope(data).catch((error: unknown) => send({ type: 'no-slope', id: data.id, reason: String(error) }))
}
