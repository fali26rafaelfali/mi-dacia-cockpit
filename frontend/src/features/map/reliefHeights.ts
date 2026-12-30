/** Alturas del terreno sacadas de las teselas de relieve. Las posiciones son partes del mundo (Mercator, de 0 a 1). */

export const DEM_PX = 256

/** Un trozo de relieve a un zoom, con las teselas que haga falta ya juntas. */
export interface HeightWindow {
  zoom: number
  /** Primer punto, contando desde la esquina del mundo. */
  left: number
  top: number
  width: number
  height: number
  values: Float32Array
}

export const tileKey = (zoom: number, x: number, y: number) => `${zoom}/${x}/${y}`

/** Colores «terrarium» a metros. Bajo el mar solo interesa que es mar: las teselas de lejos traen el fondo. */
export function readHeights(data: ArrayLike<number>): Float32Array {
  const heights = new Float32Array(data.length / 4)
  for (let index = 0, at = 0; index < heights.length; index += 1, at += 4) heights[index] = Math.max(0, data[at] * 256 + data[at + 1] + data[at + 2] / 256 - 32_768)
  return heights
}

/** Teselas que tocan un rectángulo, con ese margen alrededor en puntos. */
export function tilesUnder(zoom: number, west: number, north: number, east: number, south: number, marginPx = 0): [x: number, y: number][] {
  const count = 2 ** zoom
  const margin = marginPx / DEM_PX
  const tiles: [number, number][] = []
  for (let y = Math.max(0, Math.floor(north * count - margin)); y <= Math.min(count - 1, Math.floor(south * count + margin - 1e-9)); y += 1) {
    for (let x = Math.floor(west * count - margin); x <= Math.floor(east * count + margin - 1e-9); x += 1) tiles.push([(x + count) % count, y])
  }
  return tiles
}

/** Junta las teselas que haya. Donde falta alguna se repite el borde de la de al lado. */
export function joinWindow(zoom: number, west: number, north: number, east: number, south: number, marginPx: number, tile: (x: number, y: number) => Float32Array | undefined): HeightWindow | null {
  const world = 2 ** zoom * DEM_PX
  const [left, top] = [Math.floor(west * world) - marginPx, Math.floor(north * world) - marginPx]
  const [width, height] = [Math.ceil(east * world) + marginPx - left, Math.ceil(south * world) + marginPx - top]
  const values = new Float32Array(width * height)
  const known: [fromX: number, fromY: number, toX: number, toY: number][] = []
  for (let y = Math.floor(top / DEM_PX); y <= Math.floor((top + height - 1) / DEM_PX); y += 1) {
    for (let x = Math.floor(left / DEM_PX); x <= Math.floor((left + width - 1) / DEM_PX); x += 1) {
      const heights = tile(x, y)
      if (!heights) continue
      const [fromX, toX] = [Math.max(0, x * DEM_PX - left), Math.min(width, (x + 1) * DEM_PX - left)]
      const [fromY, toY] = [Math.max(0, y * DEM_PX - top), Math.min(height, (y + 1) * DEM_PX - top)]
      for (let row = fromY; row < toY; row += 1) {
        const start = (row + top - y * DEM_PX) * DEM_PX + fromX + left - x * DEM_PX
        values.set(heights.subarray(start, start + toX - fromX), row * width + fromX)
      }
      known.push([fromX, fromY, toX, toY])
    }
  }
  if (!known.length) return null
  if (known.reduce((sum, [fromX, fromY, toX, toY]) => sum + (toX - fromX) * (toY - fromY), 0) < width * height) fill(values, width, height, known)
  return { zoom, left, top, width, height, values }
}

function fill(values: Float32Array, width: number, height: number, known: readonly (readonly [number, number, number, number])[]): void {
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      let best = Number.POSITIVE_INFINITY
      let from = 0
      for (const [fromX, fromY, toX, toY] of known) {
        const [x, y] = [Math.min(toX - 1, Math.max(fromX, column)), Math.min(toY - 1, Math.max(fromY, row))]
        const away = Math.abs(x - column) + Math.abs(y - row)
        if (away < best) { best = away; from = y * width + x }
      }
      if (best > 0) values[row * width + column] = values[from]
    }
  }
}

const curve = (a: number, b: number, c: number, d: number, t: number) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))

/** Altura en un punto, pasando con suavidad por las medidas: el sombreado no enseña la cuadrícula. */
export function heightIn({ zoom, left, top, width, height, values }: HeightWindow, x: number, y: number): number {
  const world = 2 ** zoom * DEM_PX
  const [u, v] = [Math.min(width - 1.001, Math.max(0, x * world - .5 - left)), Math.min(height - 1.001, Math.max(0, y * world - .5 - top))]
  const [column, row] = [Math.floor(u), Math.floor(v)]
  const [across, down] = [u - column, v - row]
  const [c0, c2, c3] = [Math.max(0, column - 1), Math.min(width - 1, column + 1), Math.min(width - 1, column + 2)]
  const line = (at: number) => { const start = Math.min(height - 1, Math.max(0, at)) * width; return curve(values[start + c0], values[start + column], values[start + c2], values[start + c3], across) }
  return Math.max(0, curve(line(row - 1), line(row), line(row + 1), line(row + 2), down))
}

/** Lado de las casillas con las que se mira si una zona es monte. */
const ROUGH_M = 124

/**
 * Lo quebrada que es la zona de un punto, en metros de desnivel por metro: distingue un monte entero, con sus lomas
 * y rellanos, de una llanura con un talud suelto.
 */
export function roughness({ zoom, left, top, width, height, values }: HeightWindow, metresPerPx: number): (x: number, y: number) => number {
  const group = Math.max(1, Math.round(ROUGH_M / metresPerPx))
  const [firstX, firstY] = [Math.floor(left / group), Math.floor(top / group)]
  const [across, down] = [Math.floor((left + width - 1) / group) - firstX + 1, Math.floor((top + height - 1) / group) - firstY + 1]
  const [low, high] = [new Float32Array(across * down).fill(Number.POSITIVE_INFINITY), new Float32Array(across * down).fill(Number.NEGATIVE_INFINITY)]
  for (let row = 0; row < height; row += 1) {
    const line = (Math.floor((row + top) / group) - firstY) * across
    for (let column = 0; column < width; column += 1) {
      const at = line + Math.floor((column + left) / group) - firstX
      const value = values[row * width + column]
      if (value < low[at]) low[at] = value
      if (value > high[at]) high[at] = value
    }
  }
  const rough = new Float32Array(across * down)
  for (let row = 0; row < down; row += 1) {
    for (let column = 0; column < across; column += 1) {
      let [min, max] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]
      for (let y = Math.max(0, row - 1); y <= Math.min(down - 1, row + 1); y += 1) {
        for (let x = Math.max(0, column - 1); x <= Math.min(across - 1, column + 1); x += 1) {
          min = Math.min(min, low[y * across + x])
          max = Math.max(max, high[y * across + x])
        }
      }
      rough[row * across + column] = (max - min) / (3 * group * metresPerPx)
    }
  }
  const world = 2 ** zoom * DEM_PX / group
  return (x, y) => {
    const [u, v] = [Math.min(across - 1.001, Math.max(0, x * world - firstX - .5)), Math.min(down - 1.001, Math.max(0, y * world - firstY - .5))]
    const [column, row] = [Math.floor(u), Math.floor(v)]
    const [right, below] = [Math.min(across - 1, column + 1), Math.min(down - 1, row + 1) * across]
    const [s, t] = [u - column, v - row]
    return (rough[row * across + column] * (1 - s) + rough[row * across + right] * s) * (1 - t) + (rough[below + column] * (1 - s) + rough[below + right] * s) * t
  }
}
