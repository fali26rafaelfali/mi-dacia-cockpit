import type { Coordinate } from './types'

/**
 * Por dónde va la ruta, dicho de forma que la tarjeta gráfica pueda preguntarlo en cada píxel: un dibujo
 * pequeño de los alrededores con la calle en blanco. Los edificios se transparentan donde la taparían.
 */

export const CORRIDOR_PX = 512
/** Lo que abarca el dibujo, en píxeles del mapa: llega de sobra al fondo de la vista. */
const REACH_PX = 4_200
/** Se rehace al moverse esta parte de su tamaño o al cambiar así el zoom. */
const MOVED = .08
const ZOOMED = .3
/** Bordes difusos, de fuera adentro: metros de más a cada lado y cuánto se transparenta. */
const FEATHER = [[4.5, 45], [3.2, 105], [2, 175], [.9, 235], [0, 255]] as const
/** Desde dentro del coche se guardan distancias al eje de la ruta: tantos escalones, hasta tantos metros. */
const RINGS = 20
/** Así de cerca ya abarca de sobra lo que se ve de la calle: acercarse más solo lo rehacería a cada momento. */
const INSIDE_ZOOM = 19.3
/** Trozos de tesela: 8 x 8 en cada una de zoom 14. */
export const CELL_ZOOM = 17
const FAR = 9

export interface Spot { x: number; y: number }

export function mercator([longitude, latitude]: Coordinate): Spot {
  const sin = Math.sin(latitude * Math.PI / 180)
  return { x: longitude / 360 + .5, y: .5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}

const cellId = (x: number, y: number) => x * 2 ** CELL_ZOOM + y

/** Trozos por los que pasa la línea, sin saltarse ninguno en las rectas largas. */
export function cellsAlong(line: readonly Spot[]): Set<number> {
  const cells = new Set<number>()
  const scale = 2 ** CELL_ZOOM
  line.forEach(({ x, y }, index) => {
    const from = index ? line[index - 1] : { x, y }
    const steps = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) * scale * 4))
    for (let step = 1; step <= steps; step += 1) {
      const amount = step / steps
      cells.add(cellId(Math.floor((from.x + (x - from.x) * amount) * scale), Math.floor((from.y + (y - from.y) * amount) * scale)))
    }
  })
  return cells
}

export class RouteCorridor {
  private line: Spot[] = []
  private cells = new Set<number>()
  private readonly canvas: HTMLCanvasElement | null
  private readonly context: CanvasRenderingContext2D | null
  private zoom = Number.NaN
  private inside = false
  /** Esquina noroeste y lado de lo dibujado, en unidades Mercator. */
  origin: Spot = { x: 0, y: 0 }
  size = 1
  /** Cambia con cada ruta: así se sabe qué hay que volver a mirar. */
  version = 0

  constructor(canvas: HTMLCanvasElement | null = document.createElement('canvas')) {
    this.canvas = canvas
    if (canvas) canvas.width = canvas.height = CORRIDOR_PX
    this.context = canvas?.getContext('2d', { alpha: false, willReadFrequently: true }) ?? null
  }

  set(route: readonly Coordinate[]): void {
    this.line = route.map(mercator)
    this.cells = cellsAlong(this.line)
    this.zoom = Number.NaN
    this.version += 1
  }

  /** A cuántos trozos queda la ruta de cada uno de los 64 de una tesela (9: lejos). */
  distances(tileX: number, tileY: number): Uint8Array {
    const near = new Uint8Array(64).fill(FAR)
    if (!this.cells.size) return near
    for (let chunk = 0; chunk < 64; chunk += 1) {
      const x = tileX * 8 + chunk % 8
      const y = tileY * 8 + (chunk >> 3)
      search: for (let away = 0; away < 4; away += 1) {
        for (let dx = -away; dx <= away; dx += 1) {
          for (let dy = -away; dy <= away; dy += 1) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== away || !this.cells.has(cellId(x + dx, y + dy))) continue
            near[chunk] = away
            break search
          }
        }
      }
    }
    return near
  }

  /**
   * Dibuja los alrededores si hace falta. Devuelve el lienzo solo cuando ha cambiado.
   * `halfWidthM` es media calzada de la ruta tal como se ve con ese zoom. Con `reachM`, para la vista desde
   * dentro del coche, en vez de bordes difusos guarda la distancia al eje: blanco en él, negro a esos metros.
   */
  paint(centre: Spot, mapZoom: number, metre: number, halfWidthM: number, reachM = 0): HTMLCanvasElement | null {
    const { context, canvas } = this
    if (!context || !canvas) return null
    const inside = reachM > 0
    const zoom = inside ? Math.min(mapZoom, INSIDE_ZOOM) : mapZoom
    const size = REACH_PX / (512 * 2 ** zoom)
    const middle = { x: this.origin.x + this.size / 2, y: this.origin.y + this.size / 2 }
    if (inside === this.inside && Math.abs(zoom - this.zoom) < ZOOMED && Math.abs(centre.x - middle.x) < this.size * MOVED && Math.abs(centre.y - middle.y) < this.size * MOVED) return null
    this.zoom = zoom
    this.inside = inside
    this.size = size
    this.origin = { x: centre.x - size / 2, y: centre.y - size / 2 }
    context.fillStyle = '#000'
    context.fillRect(0, 0, CORRIDOR_PX, CORRIDOR_PX)
    const scale = CORRIDOR_PX / size
    context.beginPath()
    const margin = size * .1
    let drawing = false
    this.line.forEach(({ x, y }, index) => {
      const next = this.line[index + 1] ?? { x, y }
      const [left, right] = [this.origin.x - margin, this.origin.x + size + margin]
      const [top, bottom] = [this.origin.y - margin, this.origin.y + size + margin]
      // De una ruta larga solo interesa lo que pasa por aquí.
      if ((x < left && next.x < left) || (x > right && next.x > right) || (y < top && next.y < top) || (y > bottom && next.y > bottom)) { drawing = false; return }
      if (!drawing) context.moveTo((x - this.origin.x) * scale, (y - this.origin.y) * scale)
      context.lineTo((next.x - this.origin.x) * scale, (next.y - this.origin.y) * scale)
      drawing = true
    })
    context.lineCap = context.lineJoin = 'round'
    const lines = inside ? Array.from({ length: RINGS }, (_, ring) => [reachM * (1 - ring / RINGS), Math.round(255 * (ring + .5) / RINGS)] as const) : FEATHER.map(([extraM, strength]) => [halfWidthM + extraM, strength] as const)
    for (const [halfM, strength] of lines) {
      // Nunca más fino que un par de puntos: de lejos desaparecería.
      context.lineWidth = Math.max(1.6, 2 * halfM * metre * scale)
      context.strokeStyle = `rgb(${strength},${strength},${strength})`
      context.stroke()
    }
    return canvas
  }
}
