import type { OsmElement } from './roadside'

/**
 * Lo descargado de OSM se queda en la tablet: por donde ya se ha pasado hay señales y árboles aunque no haya
 * cobertura o el servidor público esté saturado. Si el navegador no deja guardar, la app sigue igual que sin esto.
 */
export interface SavedBatch {
  tiles: ReadonlySet<string>
  elements: OsmElement[]
  /** Tan reciente que no hace falta volver a pedirlo. */
  fresh: boolean
}

const STORE = 'cockpit-osm-v1'
/** Alrededor de 1 MB por cada 8 km de ciudad. */
const KEPT = 40
const FRESH_MS = 30 * 24 * 3_600_000

interface Entry {
  request: Request
  tiles: string[]
  savedAt: number
}

async function entries(store: Cache): Promise<Entry[]> {
  return (await store.keys()).map((request) => {
    const data = new URL(request.url).searchParams
    return { request, tiles: (data.get('casillas') ?? '').split('_'), savedAt: Number(data.get('guardado')) }
  }).sort((a, b) => b.savedAt - a.savedAt)
}

/** Lo guardado que cubre alguna de estas casillas, de lo más antiguo a lo más nuevo. */
export async function readSaved(wanted: ReadonlySet<string>, now = Date.now()): Promise<SavedBatch[]> {
  try {
    const store = await caches.open(STORE)
    const left = new Set(wanted)
    const found: SavedBatch[] = []
    for (const { request, tiles, savedAt } of await entries(store)) {
      if (!left.size) break
      if (!tiles.some((tile) => left.has(tile))) continue
      const elements = await (await store.match(request))?.json() as OsmElement[] | undefined
      if (!Array.isArray(elements)) continue
      for (const tile of tiles) left.delete(tile)
      found.unshift({ tiles: new Set(tiles), elements, fresh: now - savedAt < FRESH_MS })
    }
    return found
  } catch {
    return []
  }
}

export async function saveBatch(tiles: ReadonlySet<string>, elements: readonly OsmElement[], now = Date.now()): Promise<void> {
  try {
    const store = await caches.open(STORE)
    const address = new URL('/osm-guardado', window.location.origin)
    address.search = new URLSearchParams({ guardado: String(now), casillas: [...tiles].join('_') }).toString()
    await store.put(address.href, new Response(JSON.stringify(elements), { headers: { 'Content-Type': 'application/json' } }))
    // Fuera lo que ya cubre algo más nuevo, y lo más antiguo si hay demasiado.
    const covered = new Set<string>()
    const spare = (await entries(store)).filter(({ tiles: own }, index) => {
      const repeated = own.every((tile) => covered.has(tile))
      for (const tile of own) covered.add(tile)
      return repeated || index >= KEPT
    })
    await Promise.all(spare.map(({ request }) => store.delete(request)))
  } catch {
    // Sin sitio o sin permiso para guardar: la próxima vez se vuelve a descargar.
  }
}
