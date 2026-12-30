import { addProtocol, type Map as MapLibreMap, type RasterTileSource } from 'maplibre-gl'
import { mapQuality } from './drawQuality'
import type { LandscapeLight } from './landscapeLight'
import type { ReliefReply, ReliefRequest, ReliefSources } from './reliefMessages'
import type { ReliefLight } from './reliefPaint'

/**
 * Las laderas de cerca. Un proceso aparte pinta cada tesela (monte bajo, roca, vaguadas, con la luz de la hora) y
 * MapLibre las coloca sobre el terreno como si vinieran de internet. Ocupan el sitio del sombreado de siempre, que
 * se queda si el navegador no puede con esto.
 */

export const SLOPES = 'terrain-slopes'
export const PAINTED = 'terrain-painted'
const PROTOCOL = 'relieve'
/** Al cambiar la luz las laderas nuevas se cargan sin verse en la otra pareja y luego se funden con las de antes. */
const PAIRS = [{ layer: SLOPES, source: PAINTED }, { layer: `${SLOPES}-next`, source: `${PAINTED}-next` }] as const
const FADE_STEPS = 8
const FADE_STEP_MS = 90
const LOOK_MS = 250
/** En marcha siempre falta alguna tesela por llegar: pasado este tiempo se cambia igual, que las de lejos llegan ya con la luz nueva. */
const LONGEST_WAIT_MS = 9_000
/** Lo que tapa una ladera corriente. Con ello el conjunto no se aclara ni se oscurece a medio fundido. */
const COVERS = .85
/** Un palmo por punto: es lo que se ve en la cuneta desde dentro del coche. */
const FINEST_ZOOM = 18
const SIZE = 512
/** Lo que MapLibre cree que miden: así pide las del doble de detalle, que es lo que cabe en una pantalla fina. */
const TILE_PX = 256
const LIGHT_SIZE = 256
const RETRY_MS = 20_000

interface Waiting { resolve: (image: ImageBitmap | null) => void; reject: (reason: Error) => void }

const painters = new Map<string, SlopePainter>()
let listening = false
let count = 0

/** Un número menos fino: con la luz casi igual no se repinta nada. */
const rounded = (value: number, steps: number) => Math.round(value * steps) / steps

export function slopeLightOf({ sun, sunColour, skyLight, groundLight, litWindows }: LandscapeLight): ReliefLight {
  const rough = (colour: readonly number[], steps: number) => colour.map((part) => rounded(part, steps)) as unknown as ReliefLight['sun']
  return { sun: rough(sun, 20), sunColour: rough(sunColour, 40), skyLight: rough(skyLight, 40), groundLight: rough(groundLight, 40), night: litWindows > 0 }
}

export class SlopePainter {
  private readonly map: MapLibreMap
  private readonly name = String(count += 1)
  private readonly sources: () => ReliefSources | null
  private readonly waiting = new Map<number, Waiting>()
  private worker: Worker | null = null
  private light: ReliefLight | null = null
  private key = ''
  private version = 0
  private number = 0
  private missed = false
  /** La pareja que se ve, y si la otra está cargando o fundiéndose. */
  private shown: 0 | 1 = 0
  private changing: ReturnType<typeof setTimeout> | null = null
  private visible = true
  private levels: number | null = null
  private readonly comeBack = () => { if (this.missed) this.reload() }

  constructor(map: MapLibreMap, sources: () => ReliefSources | null) {
    this.map = map
    this.sources = sources
  }

  /** Cambia el sombreado de siempre por las laderas pintadas. Antes hay que saber la luz. */
  install(light: LandscapeLight): boolean {
    const { map } = this
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || !map.getLayer(SLOPES)) return false
    try {
      this.worker = new Worker(new URL('./reliefWorker.ts', import.meta.url), { type: 'module' })
    } catch (error) {
      console.warn('[Laderas]', error)
      return false
    }
    this.worker.onmessage = ({ data }: MessageEvent<ReliefReply>) => this.receive(data)
    this.worker.onerror = (event) => { event.preventDefault(); this.giveUp(event.message) }
    if (!listening) {
      listening = true
      addProtocol(PROTOCOL, async ({ url }, { signal }) => {
        const [name, , zoom, x, y] = url.slice(PROTOCOL.length + 3).split('/')
        const painter = painters.get(name)
        return { data: painter ? await painter.paint(Number(zoom), Number(x), Number(y), signal) : null }
      })
    }
    painters.set(this.name, this)
    this.light = slopeLightOf(light)
    this.key = JSON.stringify(this.light)
    // Por debajo de ríos, mar, calles y nombres; por encima de los colores del suelo.
    const order = map.getLayersOrder()
    const above = order.find((id) => /^(waterway|water|aeroway|tunnel|road|bridge)/.test(id))
    map.removeLayer(SLOPES)
    this.addPair(0, above)
    map.once('remove', () => this.remove())
    window.addEventListener('online', this.comeBack)
    return true
  }

  setLight(light: LandscapeLight): void {
    const next = slopeLightOf(light)
    const key = JSON.stringify(next)
    if (key === this.key || !this.worker) return
    this.light = next
    this.key = key
    this.repaint()
  }

  private address(): string {
    return `${PROTOCOL}://${this.name}/${this.version}/{z}/{x}/{y}`
  }

  private addPair(index: 0 | 1, above: string | undefined): void {
    const { map } = this
    const { layer, source } = PAIRS[index]
    map.addSource(source, { type: 'raster', tiles: [this.address()], tileSize: TILE_PX, minzoom: 7, maxzoom: FINEST_ZOOM })
    if (this.levels !== null) map.setSourceTileLodParams(this.levels, 3, source)
    map.addLayer({
      id: layer, type: 'raster', source,
      paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': index === this.shown ? 1 : 0, 'raster-opacity-transition': { duration: 0, delay: 0 } },
    }, above)
  }

  get present(): boolean {
    return PAIRS.some(({ layer }) => this.map.getLayer(layer))
  }

  /** Con la foto del satélite no se ven. */
  show(visible: boolean): void {
    this.visible = visible
    for (const { layer } of PAIRS) if (this.map.getLayer(layer)) this.map.setLayoutProperty(layer, 'visibility', visible ? 'visible' : 'none')
  }

  /** Niveles de detalle que puede haber a la vez en pantalla. */
  setLevels(levels: number): void {
    this.levels = levels
    for (const { source } of PAIRS) if (this.map.getSource(source)) this.map.setSourceTileLodParams(levels, 3, source)
  }

  /** Las mismas otra vez, porque faltaba alguna. */
  private reload(): void {
    this.missed = false
    this.version += 1
    ;(this.map.getSource(PAIRS[this.shown].source) as RasterTileSource | undefined)?.setTiles([this.address()])
  }

  /** Cambiarlas de una en una dejaba el monte a parches durante un par de segundos. */
  private repaint(): void {
    if (this.changing !== null) return
    if (!this.visible) return this.reload()
    const { map } = this
    const next = this.shown === 0 ? 1 : 0
    const order = map.getLayersOrder()
    this.missed = false
    this.version += 1
    const key = this.key
    this.addPair(next, order[order.indexOf(PAIRS[this.shown].layer) + 1])
    const until = performance.now() + LONGEST_WAIT_MS
    const wait = () => {
      if (!map.isSourceLoaded(PAIRS[next].source) && performance.now() < until) this.changing = setTimeout(wait, LOOK_MS)
      else fade(1)
    }
    const fade = (step: number) => {
      const amount = step / FADE_STEPS
      if (step <= FADE_STEPS) {
        map.setPaintProperty(PAIRS[next].layer, 'raster-opacity', amount)
        map.setPaintProperty(PAIRS[this.shown].layer, 'raster-opacity', (1 - (1 - COVERS) / (1 - COVERS * amount)) / COVERS)
        this.changing = setTimeout(() => fade(step + 1), FADE_STEP_MS)
        return
      }
      map.removeLayer(PAIRS[this.shown].layer)
      map.removeSource(PAIRS[this.shown].source)
      this.shown = next
      this.changing = null
      // Mientras tanto ha vuelto a cambiar la luz.
      if (key !== this.key) this.repaint()
    }
    this.changing = setTimeout(wait, LOOK_MS)
  }

  private remove(): void {
    painters.delete(this.name)
    window.removeEventListener('online', this.comeBack)
    if (this.changing !== null) clearTimeout(this.changing)
    this.worker?.terminate()
    this.worker = null
    for (const { resolve } of this.waiting.values()) resolve(null)
    this.waiting.clear()
  }

  /** Sin el proceso las teselas salen vacías: el mapa queda liso, pero queda. */
  private giveUp(reason: string): void {
    console.warn('[Laderas]', reason)
    this.worker?.terminate()
    this.worker = null
    for (const { resolve } of this.waiting.values()) resolve(null)
    this.waiting.clear()
  }

  private receive(data: ReliefReply): void {
    if (data.type !== 'slope' && data.type !== 'no-slope') return
    const known = this.waiting.get(data.id)
    this.waiting.delete(data.id)
    if (data.type === 'slope') {
      if (known) known.resolve(data.image)
      else data.image?.close()
      return
    }
    // Sin cobertura: se vuelve a probar al rato, no tesela a tesela.
    if (!this.missed) {
      this.missed = true
      console.warn('[Laderas]', data.reason)
      window.setTimeout(() => { if (navigator.onLine) this.comeBack() }, RETRY_MS)
    }
    known?.resolve(null)
  }

  private paint(zoom: number, x: number, y: number, signal: AbortSignal): Promise<ImageBitmap | null> {
    const { worker, light } = this
    const sources = this.sources()
    if (!worker || !light || !sources) return Promise.resolve(null)
    const id = this.number += 1
    const request: ReliefRequest = { type: 'slope', id, zoom, x, y, size: mapQuality(this.map).level() >= 2 ? SIZE : LIGHT_SIZE, light, sources }
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      signal.addEventListener('abort', () => {
        if (!this.waiting.delete(id)) return
        this.worker?.postMessage({ type: 'cancel', id } satisfies ReliefRequest)
        reject(new DOMException('Ya no hace falta', 'AbortError'))
      }, { once: true })
      worker.postMessage(request)
    })
  }
}
