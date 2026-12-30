import { TILE_UNITS } from './buildingShapes'
import type { FieldReply, FieldRequest } from './fieldMessages'
import { readScene, type FieldScene } from './fieldPlan'
import { fineRelief, PLANT_FIELDS, plantCell, preparePlanting, TIER_CELLS, type Planting } from './fieldPlants'
import { paintGround } from './groundPatterns'

/** Trabajo pesado del campo, fuera del hilo que mueve el mapa. */

const send = (reply: FieldReply, transfer: Transferable[] = []) => (self as unknown as { postMessage(message: FieldReply, transfer: Transferable[]): void }).postMessage(reply, transfer)

/** Guarda lo último que se ha usado: cada tesela de datos sirve para muchas de suelo y muchas casillas. */
function remember<T>(most: number, load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const known = new Map<string, Promise<T>>()
  return (key) => {
    const value = known.get(key) ?? load(key)
    known.delete(key)
    known.set(key, value)
    // Un fallo de cobertura no se recuerda: la próxima vez se vuelve a pedir.
    value.catch(() => known.delete(key))
    for (const old of known.keys()) {
      if (known.size <= most) break
      known.delete(old)
    }
    return value
  }
}

const tileOf = (url: string) => (/(\d+)\/(\d+)\/(\d+)\.\w+$/.exec(new URL(url).pathname) ?? []).slice(1).map(Number)

async function readTile(url: string): Promise<FieldScene> {
  const response = await fetch(url)
  // Una tesela que no existe es mar abierto o campo sin nada dentro.
  if (!response.ok && response.status !== 404 && response.status !== 204) throw new Error(`Tesela ${response.status}`)
  const [zoom, , y] = tileOf(url)
  return readScene(response.ok && response.status !== 204 ? new Uint8Array(await response.arrayBuffer()) : null, y, zoom)
}

const scenes = remember(10, readTile)
const plantings = remember<Planting>(9, async (url) => {
  const [, x, y] = tileOf(url)
  return preparePlanting(await scenes(url), { x, y })
})

/** Alturas de una imagen «terrarium», leídas tal cual están en el archivo. */
async function heightsOf(url: string): Promise<{ heights: Float32Array; size: number }> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Relieve ${response.status}`)
  const image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Sin lienzo para leer imágenes')
  context.drawImage(image, 0, 0)
  const { data, width: size } = context.getImageData(0, 0, image.width, image.height)
  image.close()
  const heights = new Float32Array(size * size)
  for (let index = 0; index < heights.length; index += 1) heights[index] = data[index * 4] * 256 + data[index * 4 + 1] + data[index * 4 + 2] / 256 - 32_768
  return { heights, size }
}

/** Los cuatro trozos de una tesela en una sola cuadrícula. */
const reliefs = remember(9, async (urls) => {
  const parts = await Promise.all(urls.split(' ').map(heightsOf))
  const { size } = parts[0]
  const whole = new Float32Array(size * size * 4)
  parts.forEach(({ heights }, index) => {
    for (let row = 0; row < size; row += 1) whole.set(heights.subarray(row * size, (row + 1) * size), ((index >> 1) * size + row) * size * 2 + (index & 1) * size)
  })
  return fineRelief(whole, size * 2)
})

async function ground({ id, url, tile }: Extract<FieldRequest, { type: 'ground' }>): Promise<void> {
  const pixels = paintGround(await scenes(url), tile)
  const image = pixels && await createImageBitmap(new ImageData(pixels, tile.size, tile.size), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' })
  send({ type: 'ground', id, image }, image ? [image] : [])
}

async function plants({ id, tier, x, y, url, relief, cells, anchor }: Extract<FieldRequest, { type: 'plants' }>): Promise<void> {
  const [planting, height] = await Promise.all([plantings(url), reliefs(relief.join(' '))])
  const side = TIER_CELLS[tier]
  const parts = cells.map((cell) => plantCell(planting, tier, cell % side, Math.floor(cell / side), height))
  const data = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0))
  const starts = new Uint32Array(cells.length + 1)
  let at = 0
  parts.forEach((part, index) => {
    data.set(part, at)
    at += part.length
    starts[index + 1] = at / PLANT_FIELDS
  })
  // De unidades de tesela a metros desde el punto de referencia, con la y hacia el sur.
  for (let index = 0; index < data.length; index += PLANT_FIELDS) {
    data[index] = ((x + data[index] / TILE_UNITS) / 16_384 - anchor.x) / anchor.metre
    data[index + 1] = ((y + data[index + 1] / TILE_UNITS) / 16_384 - anchor.y) / anchor.metre
  }
  send({ type: 'plants', id, data, starts }, [data.buffer, starts.buffer])
}

self.onmessage = ({ data }: MessageEvent<FieldRequest>) => {
  const work = data.type === 'ground' ? ground(data) : plants(data)
  work.catch((error: unknown) => send({ type: 'failed', id: data.id, reason: String(error) }))
}
