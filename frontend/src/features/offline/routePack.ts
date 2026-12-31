import type { Destination } from '../../core/types'
import { OPENFREEMAP_LIBERTY } from '../demo/constants'
import { buildDriveRoute, nameStops } from '../map/route'
import type { Coordinate, DriveRoute, RawRoute } from '../map/types'
import { projectOnRoute } from '../map/vehicleMotion'
import { isSamePlace } from '../places/places'
import { corridorTiles } from './corridor'

/*
 * Una ruta guardada para hacerla sin conexión: sus indicaciones y el mapa de alrededor. Todo queda en la tablet.
 *
 * El mapa se guarda con otra dirección (`sin-conexion/…`) y sin el número de versión, que cambia cada semana. El
 * service worker (vite.config.ts) mira ahí cuando no tiene una tesela; lo demás, solo si no hay red.
 */
const HOST = 'https://tiles.openfreemap.org'
const SAVED = `${HOST}/sin-conexion`
const CACHE_PREFIX = 'ruta-'
const ROUTE_KEY = `${SAVED}/ruta.json`
/** Letras de los nombres del mapa: las normales, las de otros idiomas de Europa y las comillas y guiones. */
const GLYPH_RANGES = ['0-255', '256-511', '8192-8447']
const AT_ONCE = 6
const TRIES = 3
/** Alguna tesela suelta puede fallar; más, y quedarían agujeros en el camino. */
const MOST_FAILED = .02
/** Pasado este tiempo las calles pueden haber cambiado y solo ocupa sitio. */
const KEEP_MS = 30 * 24 * 3_600_000
/** Lo que pesa cada una al bajarla, medido entre Estepona y Málaga. Ya abierta en la tablet ocupa cerca del doble. */
const USUAL_TILE_BYTES = 40_000
/** Más lejos de la ruta guardada, seguirla sería mandar al coche campo a través. */
const NEAR_ROUTE_M = 150

export interface SavedRoute {
  destination: Destination
  /** Las paradas con las que se calculó. */
  stops: Destination[]
  raw: RawRoute
  savedAt: number
  /** Lo que ocupa en la tablet. */
  bytes: number
  distanceM: number
}

export const packSupported = () => typeof caches !== 'undefined'
export const tilesFor = (route: Pick<DriveRoute, 'points'>) => corridorTiles(route.points.map(({ coordinate }) => coordinate))
/** Los datos que gasta, para avisar antes de descargar. */
export const estimatePackBytes = (route: Pick<DriveRoute, 'points'>) => tilesFor(route).length * USUAL_TILE_BYTES

/** Dónde se guarda cada cosa del mapa. En vite.config.ts se hace la misma cuenta al revés. */
export function savedAddress(url: string): string {
  const { pathname } = new URL(url)
  const tile = /^\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/.exec(pathname)
  return `${SAVED}${tile ? `/planet/${tile[1]}` : pathname}`
}

interface MapStyle {
  sources: Record<string, { type: string; url?: string }>
  sprite?: string
  glyphs?: string
  layers: { layout?: Record<string, unknown> }[]
}

/** Lo que necesita el estilo del mapa para dibujarse, aparte de las teselas. */
export function styleResources({ sources, sprite, glyphs, layers }: MapStyle): string[] {
  const fonts = new Set(layers.flatMap(({ layout }) => {
    const font = layout?.['text-font']
    return Array.isArray(font) && font.every((name) => typeof name === 'string') ? [font.join(',')] : []
  }))
  return [
    ...Object.values(sources).flatMap(({ type, url }) => type === 'vector' && url ? [url] : []),
    ...(sprite ? ['.json', '.png', '@2x.json', '@2x.png'].map((end) => `${sprite}${end}`) : []),
    ...(glyphs ? [...fonts].flatMap((font) => GLYPH_RANGES.map((range) => encodeURI(glyphs.replace('{fontstack}', font).replace('{range}', range)))) : []),
  ]
}

const packNames = async () => (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX))

/** Baja la ruta y su mapa. Si falla o se cancela no deja nada a medias, y la que hubiera sigue estando. */
export async function savePack({ route, destination, stops, signal, onProgress }: {
  route: DriveRoute
  destination: Destination
  stops: Destination[]
  signal: AbortSignal
  /** De 0 a 1. */
  onProgress: (done: number) => void
}): Promise<SavedRoute> {
  if (!route.raw) throw new Error('Esta ruta no se puede guardar')
  const savedAt = Date.now()
  const name = `${CACHE_PREFIX}${savedAt}`
  const cache = await caches.open(name)
  let bytes = 0
  // Sin pasar por la memoria del navegador, que lo guardaría dos veces. El service worker tampoco lo guarda.
  const get = async (url: string) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await fetch(url, { signal, cache: 'no-store' })
        if (!response.ok) throw new Error(`El mapa respondió ${response.status}`)
        const body = await response.blob()
        return { body, type: response.headers.get('Content-Type') ?? body.type }
      } catch (error) {
        if (signal.aborted || attempt === TRIES) throw error
      }
    }
  }
  const keep = async (url: string) => {
    const { body, type } = await get(url)
    signal.throwIfAborted()
    bytes += body.size
    await cache.put(savedAddress(url), new Response(body, { headers: { 'Content-Type': type } }))
    return body
  }
  try {
    const style = JSON.parse(await (await keep(OPENFREEMAP_LIBERTY)).text()) as MapStyle
    const resources = styleResources(style)
    const tileJson = Object.values(style.sources).find(({ type, url }) => type === 'vector' && url)?.url
    if (!tileJson) throw new Error('El mapa ha cambiado y no se sabe de dónde bajar las teselas')
    const template = (JSON.parse(await (await keep(tileJson)).text()) as { tiles?: string[] }).tiles?.[0]
    if (!template) throw new Error('El mapa no dice dónde están las teselas')
    const pending = [
      ...resources.filter((url) => url !== tileJson),
      ...tilesFor(route).map(({ z, x, y }) => template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))),
    ]
    let next = 0
    let done = 0
    let failed = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (next < pending.length) {
        const url = pending[next]
        next += 1
        try {
          await keep(url)
        } catch (error) {
          failed += 1
          // Sin sitio en la tablet o sin conexión no tiene sentido seguir pidiendo las demás.
          if (signal.aborted || (error instanceof DOMException && error.name === 'QuotaExceededError') || failed > pending.length * MOST_FAILED) throw error
        }
        done += 1
        onProgress(done / pending.length)
      }
    }))
    const saved: SavedRoute = { destination, stops, raw: route.raw, savedAt, bytes, distanceM: route.distanceM }
    await cache.put(ROUTE_KEY, new Response(JSON.stringify(saved), { headers: { 'Content-Type': 'application/json' } }))
    for (const old of await packNames()) if (old !== name) await caches.delete(old)
    // Para que el sistema no la borre él solo si le falta sitio.
    void navigator.storage?.persist?.().catch(() => undefined)
    return saved
  } catch (error) {
    await caches.delete(name)
    throw error
  }
}

/** La ruta guardada, si la hay. De paso quita la caducada y las que quedaron a medias al cerrarse la app. */
export async function loadPack(now = Date.now()): Promise<SavedRoute | null> {
  if (!packSupported()) return null
  let found: SavedRoute | null = null
  for (const name of (await packNames()).sort().reverse()) {
    const response = found ? undefined : await (await caches.open(name)).match(ROUTE_KEY)
    const saved = await response?.json().catch(() => null) as SavedRoute | null | undefined
    if (saved && now - saved.savedAt < KEEP_MS) found = saved
    else await caches.delete(name)
  }
  return found
}

export async function removePacks(): Promise<void> {
  for (const name of await packNames()) await caches.delete(name)
}

/** Las paradas que faltan tienen que ser las últimas de las que se guardaron. */
export const sameStops = (saved: readonly Destination[], pending: readonly Destination[]) =>
  pending.length <= saved.length && pending.every((stop, index) => isSamePlace(stop, saved[saved.length - pending.length + index]))

/** La ruta guardada, si lleva a ese sitio y el coche está en ella. */
export function routeFromPack(saved: SavedRoute | null, here: Coordinate, destination: Destination, stops: readonly Destination[]): DriveRoute | null {
  if (!saved || !isSamePlace(saved.destination, destination) || !sameStops(saved.stops, stops)) return null
  const route = nameStops(buildDriveRoute(saved.raw.coordinates, 'osrm', saved.raw.steps), saved.stops.map(({ label }) => label))
  return projectOnRoute(route.points, here, 0).offsetM <= NEAR_ROUTE_M ? { ...route, raw: saved.raw } : null
}
