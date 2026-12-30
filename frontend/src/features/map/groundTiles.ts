import { addProtocol, type Map as MapLibreMap } from 'maplibre-gl'
import type { FieldReply, FieldRequest } from './fieldMessages'

/**
 * El suelo del campo entra en el mapa como unas teselas de imagen más, pero hechas aquí mismo a partir de las de
 * OSM. Así se pega solo al relieve, se funde a su color medio con la distancia y no cuesta nada en cada imagen.
 */

export const GROUND_TILES = 'campo-suelo'
const LAYER = GROUND_TILES
const PROTOCOL = 'campo'
const SIZE = 512
/** De lejos bastan los colores de siempre; más cerca que el último, la tesela se estira. */
const ZOOMS = [12, 19] as const
const DATA_ZOOM = 14
/** Procesos que pintan: dos si a la tablet le sobran núcleos. Cada uno lleva una tesela y la siguiente ya pedida. */
const PAINTERS = (navigator.hardwareConcurrency ?? 2) >= 6 ? 2 : 1
const AT_ONCE = PAINTERS + 1
/** Los colores del estilo que se quedan debajo, por si una tesela no se puede pintar. */
const UNDER = ['landcover_wood', 'landcover_grass', 'landcover_sand', 'landcover_wetland']

interface Job {
  request: Extract<FieldRequest, { type: 'ground' }>
  done(image: ImageBitmap | null): void
  fail(reason: Error): void
}

/** Cola de teselas por pintar. Las que dejan de hacer falta antes de empezar se quitan. */
class GroundPainter {
  private readonly workers: Worker[] = []
  private waiting: Job[] = []
  private readonly working = new Map<number, Job>()
  private next = 0

  paint(url: string, tile: Job['request']['tile'], signal: AbortSignal): Promise<ImageBitmap | null> {
    return new Promise((done, fail) => {
      const job: Job = { request: { type: 'ground', id: this.next += 1, url, tile }, done, fail }
      signal.addEventListener('abort', () => {
        this.waiting = this.waiting.filter((other) => other !== job)
        fail(new DOMException('Ya no hace falta', 'AbortError'))
      })
      this.waiting.push(job)
      this.pump()
    })
  }

  private pump(): void {
    while (this.working.size < AT_ONCE && this.waiting.length) {
      const job = this.waiting.shift()!
      this.working.set(job.request.id, job)
      this.worker(job.request.id % PAINTERS).postMessage(job.request)
    }
  }

  private worker(index: number): Worker {
    if (this.workers[index]) return this.workers[index]
    const worker = new Worker(new URL('./fieldWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<FieldReply>) => {
      const job = this.working.get(data.id)
      this.working.delete(data.id)
      if (data.type === 'ground') job?.done(data.image)
      else if (data.type === 'failed') job?.fail(new Error(data.reason))
      this.pump()
    }
    worker.onerror = (event) => {
      event.preventDefault()
      const lost = [...this.working.values()]
      this.working.clear()
      lost.forEach((job) => job.fail(new Error(`El proceso del suelo ha fallado: ${event.message}`)))
      this.pump()
    }
    return this.workers[index] = worker
  }
}

const painter = new GroundPainter()
/** De dónde salen los datos; lo dice el mapa cuando ya conoce la dirección. */
let dataUrl: (zoom: number, x: number, y: number) => string | null = () => null
let warned = false

async function load(url: string, signal: AbortSignal): Promise<{ data: ImageBitmap | ArrayBuffer }> {
  const [z, x, y] = url.slice(PROTOCOL.length + 3).split('/').map(Number)
  const dataZoom = Math.min(z, DATA_ZOOM)
  const address = dataUrl(dataZoom, x >> (z - dataZoom), y >> (z - dataZoom))
  if (!address) throw new Error('Aún no se sabe de dónde salen las teselas')
  try {
    const image = await painter.paint(address, { z, x, y, dataZoom, size: SIZE }, signal)
    // Sin campo en ella, una tesela vacía: MapLibre la da por transparente.
    return { data: image ?? new ArrayBuffer(0) }
  } catch (error) {
    if (!signal.aborted && !warned) {
      warned = true
      console.warn('[Suelo del campo]', error, 'Donde falte quedan los colores de siempre.')
    }
    throw error
  }
}

export interface GroundLook { night: boolean }

/** Pone el suelo del campo. Devuelve cómo cambiarle la luz y cómo quitarlo de la vista, o null si el estilo no es el esperado. */
export function installGround(map: MapLibreMap, address: typeof dataUrl): { setLook(look: GroundLook): void; show(shown: boolean): void } | null {
  if (!UNDER.every((layer) => map.getLayer(layer))) return null
  dataUrl = address
  addProtocol(PROTOCOL, ({ url }, { signal }) => load(url, signal))
  map.addSource(LAYER, { type: 'raster', tiles: [`${PROTOCOL}://{z}/{x}/{y}`], tileSize: SIZE, minzoom: ZOOMS[0], maxzoom: ZOOMS[1] })
  const order = map.getLayersOrder()
  // Justo debajo del sombreado del relieve, que así también le da volumen.
  const above = order.includes('terrain-slopes') ? 'terrain-slopes' : order[order.indexOf('park') + 1]
  map.addLayer({
    id: LAYER, type: 'raster', source: LAYER, minzoom: ZOOMS[0],
    paint: { 'raster-fade-duration': 0, 'raster-opacity': ['interpolate', ['linear'], ['zoom'], ZOOMS[0], 0, ZOOMS[0] + 1, 1] },
  }, above)
  UNDER.forEach((layer) => map.moveLayer(layer, LAYER))
  // Al volver la cobertura se piden otra vez las que fallaron.
  window.addEventListener('online', () => { if (warned && map.getSource(LAYER)) { warned = false; map.refreshTiles(LAYER) } })
  return {
    setLook({ night }) {
      // De noche, la misma mezcla que `atNight` hace con los demás colores del suelo.
      map.setPaintProperty(LAYER, 'raster-brightness-min', night ? .065 : 0)
      map.setPaintProperty(LAYER, 'raster-brightness-max', night ? .63 : 1)
      map.setPaintProperty(LAYER, 'raster-saturation', night ? -.3 : 0)
    },
    show(shown) {
      map.setLayoutProperty(LAYER, 'visibility', shown ? 'visible' : 'none')
    },
  }
}
