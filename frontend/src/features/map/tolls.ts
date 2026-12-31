import type { Coordinate, DriveRoute } from './types'

/*
 * Qué parte de la ruta es de pago. El servicio de rutas no lo dice, así que se le pregunta a Valhalla (FOSSGIS), que
 * coloca la línea sobre las carreteras de OpenStreetMap y contesta cuáles llevan peaje.
 */
const TRACE_URL = 'https://valhalla1.openstreetmap.de/trace_attributes'
/** Con un punto cada tanto le basta para no confundir la autopista con la nacional que va al lado. */
const SPACING_M = 400
/** Con más de 200 km contesta que es demasiado: las rutas largas van por trozos. */
const CHUNK_M = 150_000
/** Los dos extremos no se mandan: para saber si hay peaje no hace falta decir de qué puerta a qué puerta se va. */
const HIDDEN_END_M = 500
/** Entre dos tramos de pago tan juntos no se sale de la autopista. */
const SAME_STRETCH_M = 1_500
/** Menos que esto es un error al colocar la línea, no un peaje. */
const SHORTEST_M = 300
/** El servicio es gratuito y pide una consulta por segundo como mucho. */
const GAP_MS = 1_100
const TIMEOUT_MS = 12_000

export interface TollStretch {
  fromM: number
  toM: number
  /** «AP-7», si se sabe. */
  road?: string
}

export const tollLengthM = (stretches: readonly TollStretch[]) => stretches.reduce((sum, { fromM, toM }) => sum + toM - fromM, 0)

/** «49 km de peaje (AP-7)» */
export function describeTolls(stretches: readonly TollStretch[]): string {
  const km = tollLengthM(stretches) / 1000
  const roads = tollRoads(stretches)
  return `${km < 1 ? 'Menos de 1' : Math.round(km)} km de peaje${roads.length ? ` (${roads.join(', ')})` : ''}`
}

/** Los nombres de las carreteras de pago, sin repetir. */
export const tollRoads = (stretches: readonly TollStretch[]) => [...new Set(stretches.flatMap(({ road }) => road ?? []))]

/** La forma en la que Valhalla recibe las líneas: diferencias de seis decimales en letras. */
export function encodeLine(coordinates: readonly Coordinate[]): string {
  let text = ''
  let previous = [0, 0]
  const put = (difference: number) => {
    let value = difference < 0 ? ~(difference << 1) : difference << 1
    while (value >= 0x20) { text += String.fromCharCode((0x20 | (value & 0x1f)) + 63); value >>= 5 }
    text += String.fromCharCode(value + 63)
  }
  for (const [longitude, latitude] of coordinates) {
    const next = [Math.round(latitude * 1e6), Math.round(longitude * 1e6)]
    put(next[0] - previous[0])
    put(next[1] - previous[1])
    previous = next
  }
  return text
}

interface Chunk { fromM: number; toM: number; coordinates: Coordinate[] }

/** La ruta en trozos que el servicio admite, con un punto cada SPACING_M. */
export function splitRoute({ points, distanceM }: Pick<DriveRoute, 'points' | 'distanceM'>): Chunk[] {
  const hidden = Math.min(HIDDEN_END_M, distanceM / 10)
  const inner = points.filter((point) => point.distanceM >= hidden && point.distanceM <= distanceM - hidden)
  const kept = inner.filter((point, index) => index === 0 || index === inner.length - 1 || Math.floor(point.distanceM / SPACING_M) !== Math.floor(inner[index - 1].distanceM / SPACING_M))
  const chunks: Chunk[] = []
  for (const { coordinate, distanceM: at } of kept) {
    const current = chunks.at(-1)
    if (current) {
      current.coordinates.push(coordinate)
      current.toM = at
    }
    // El trozo siguiente empieza donde acaba este, para no dejar huecos.
    if (!current || at - current.fromM > CHUNK_M) chunks.push({ fromM: at, toM: at, coordinates: [coordinate] })
  }
  return chunks.filter(({ coordinates }) => coordinates.length > 1)
}

interface Edge { toll?: boolean; length?: number; names?: string[] }

/** `edges` viene en kilómetros y seguidos: se reparten sobre el trozo de ruta que se preguntó. */
export function tollsOnChunk(edges: readonly Edge[], { fromM, toM }: Pick<Chunk, 'fromM' | 'toM'>): TollStretch[] {
  const total = edges.reduce((sum, { length = 0 }) => sum + length, 0)
  if (!total) return []
  const found: TollStretch[] = []
  let done = 0
  for (const { toll, length = 0, names } of edges) {
    const start = fromM + done / total * (toM - fromM)
    done += length
    if (!toll) continue
    const road = names?.find((name) => /^[A-Z]{1,3}-?\d/.test(name))
    found.push({ fromM: start, toM: fromM + done / total * (toM - fromM), ...(road && { road }) })
  }
  return found
}

/** Junta los trozos seguidos y quita los que son demasiado cortos para ser un peaje. */
export function joinStretches(stretches: readonly TollStretch[]): TollStretch[] {
  const joined: TollStretch[] = []
  for (const stretch of stretches) {
    const last = joined.at(-1)
    if (last && stretch.fromM - last.toM <= SAME_STRETCH_M && (!last.road || !stretch.road || last.road === stretch.road)) {
      last.toM = stretch.toM
      if (stretch.road) last.road = stretch.road
    } else joined.push({ ...stretch })
  }
  return joined.filter(({ fromM, toM }) => toM - fromM >= SHORTEST_M)
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Ya no hace falta', 'AbortError')) }, { once: true })
})

/** Falla si no se ha podido preguntar por toda la ruta: no saberlo no es lo mismo que no haber peajes. */
export async function findTolls(route: DriveRoute, signal: AbortSignal): Promise<TollStretch[]> {
  const found: TollStretch[] = []
  for (const [index, chunk] of splitRoute(route).entries()) {
    if (index) await pause(GAP_MS, signal)
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(abort, TIMEOUT_MS)
    try {
      const response = await fetch(TRACE_URL, {
        method: 'POST',
        // Como texto, el navegador no tiene que pedir permiso antes con otra consulta.
        headers: { 'Content-Type': 'text/plain' },
        signal: controller.signal,
        body: JSON.stringify({
          encoded_polyline: encodeLine(chunk.coordinates), costing: 'auto', shape_match: 'map_snap',
          filters: { attributes: ['edge.toll', 'edge.length', 'edge.names'], action: 'include' },
        }),
      })
      if (!response.ok) throw new Error(`No se han podido mirar los peajes: ${response.status}`)
      const { edges } = await response.json() as { edges?: Edge[] }
      if (!Array.isArray(edges) || !edges.length) throw new Error('La respuesta de los peajes no trae carreteras')
      found.push(...tollsOnChunk(edges, chunk))
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
  }
  return joinStretches(found)
}

/** Lo que queda de pago por delante. */
export const tollsAhead = (stretches: readonly TollStretch[], distanceM: number) =>
  stretches.flatMap((stretch) => stretch.toM > distanceM ? [{ ...stretch, fromM: Math.max(stretch.fromM, distanceM) }] : [])
