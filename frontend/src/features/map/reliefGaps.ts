import { DEM_PX, heightIn, joinWindow, readHeights, tileKey, tilesUnder } from './reliefHeights'

/*
 * Huecos del relieve. Al servicio le faltan teselas de cerca (niveles 14 y 15): alguna suelta y toda la franja del
 * meridiano de Greenwich, del Pirineo a Alicante. No da error: vienen vacías, que leído como altura son 32.768 m bajo
 * el mar, y allí el suelo desaparecía. El nivel de encima sí las tiene, así que se rellenan con él.
 */

export const RELIEF_PROTOCOL = 'terreno'
const SERVICE = 's3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
/** La dirección que se le da al mapa, para que pase por aquí. */
export const RELIEF_TILES = `${RELIEF_PROTOCOL}://${SERVICE}`
/** Y la que entiende cualquiera, para los procesos aparte. */
export const plainAddress = (address: string) => address.replace(`${RELIEF_PROTOCOL}://`, 'https://')

/** Ni la fosa más honda baja de aquí (11.000 m): en el color rojo, 85. */
const DEEPEST_RED = 85
/** Una vacía ocupa 270 bytes, y las de mar con una tira vacía menos de 800. Las de tierra, muchos miles. */
const SUSPICIOUS_BYTES = 4_000
const MOST_LEVELS_UP = 4
const MARGIN_PX = 3

type Pixels = ArrayLike<number>
type ReadTile = (zoom: number, x: number, y: number) => Promise<Pixels>

const isGap = (data: Pixels, at: number) => data[at] < DEEPEST_RED

export function countGaps(data: Pixels): number {
  let gaps = 0
  for (let at = 0; at < data.length; at += 4) if (isGap(data, at)) gaps += 1
  return gaps
}

/** Rellena en el sitio los puntos sin medir. Devuelve false si no hay de dónde sacarlos. */
export async function fillGaps(data: Uint8ClampedArray, zoom: number, x: number, y: number, read: ReadTile): Promise<boolean> {
  const wide = 1 / 2 ** zoom
  const [west, north] = [x * wide, y * wide]
  for (let up = 1; up <= Math.min(MOST_LEVELS_UP, zoom); up += 1) {
    const parentZoom = zoom - up
    const found = new Map<string, Float32Array>()
    // Con las de al lado, para que en el borde case con la vecina.
    await Promise.all(tilesUnder(parentZoom, west, north, west + wide, north + wide, MARGIN_PX).map(async ([column, row]) => {
      const pixels = await read(parentZoom, column, row).catch(() => null)
      if (pixels && countGaps(pixels) < pixels.length / 8) found.set(tileKey(parentZoom, column, row), readHeights(pixels))
    }))
    if (!found.has(tileKey(parentZoom, x >> up, y >> up))) continue
    const window = joinWindow(parentZoom, west, north, west + wide, north + wide, MARGIN_PX, (column, row) => found.get(tileKey(parentZoom, column, row)))
    if (!window) continue
    for (let row = 0, at = 0; row < DEM_PX; row += 1) {
      for (let column = 0; column < DEM_PX; column += 1, at += 4) {
        if (!isGap(data, at)) continue
        const value = heightIn(window, west + (column + .5) / DEM_PX * wide, north + (row + .5) / DEM_PX * wide) + 32_768
        data[at] = Math.floor(value / 256)
        data[at + 1] = Math.floor(value % 256)
        data[at + 2] = Math.floor(value % 1 * 256)
        data[at + 3] = 255
      }
    }
    return true
  }
  return false
}

const AS_WRITTEN: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

/** Colores de la imagen tal cual están en el archivo, sin que el navegador los retoque. */
async function decode(blob: Blob): Promise<ImageData> {
  const image = await createImageBitmap(blob, AS_WRITTEN)
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Sin lienzo para leer el relieve')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, image.width, image.height)
  image.close()
  return pixels
}

async function download(url: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Relieve ${response.status}`)
  return response.blob()
}

async function mend(pixels: ImageData, url: string, signal?: AbortSignal): Promise<boolean> {
  const [zoom, x, y] = (/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url) ?? []).slice(1).map(Number)
  if (zoom === undefined || !countGaps(pixels.data)) return false
  return fillGaps(pixels.data, zoom, x, y, async (...tile) => (await decode(await download(url.replace(/\d+\/\d+\/\d+\.png$/, `${tile.join('/')}.png`), signal))).data)
}

/** Una tesela del relieve ya sin huecos, para los procesos aparte. */
export async function readRelief(url: string): Promise<ImageData> {
  const pixels = await decode(await download(url))
  await mend(pixels, url)
  return pixels
}

/** Para el mapa. Las normales pasan sin abrirlas. */
export async function reliefTile(address: string, signal: AbortSignal): Promise<ArrayBuffer | ImageBitmap> {
  const url = plainAddress(address)
  const blob = await download(url, signal)
  if (blob.size < SUSPICIOUS_BYTES && typeof OffscreenCanvas !== 'undefined') {
    const pixels = await decode(blob)
    if (await mend(pixels, url, signal)) return createImageBitmap(pixels, AS_WRITTEN)
    signal.throwIfAborted()
    // Sin datos de ningún nivel es mejor que falte: el mapa usa entonces la de más lejos, y no un pozo.
    if (countGaps(pixels.data) === pixels.data.length / 4) throw new Error('Tesela de relieve vacía')
  }
  return blob.arrayBuffer()
}
