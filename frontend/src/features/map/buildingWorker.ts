import { pieceScene, placePieces, readPieces, type PieceScene } from './buildingPieces'
import { buildDetail, buildTile, readBuildings, reliefSampler, type Building } from './buildingShapes'
import { readRelief } from './reliefGaps'
import { readTilePolygons } from './vectorTile'
import type { BuildingReply, BuildingRequest } from './buildingMessages'

/** Trabajo pesado de los edificios, fuera del hilo que mueve el mapa. */

/** Teselas de las que se guardan los edificios, para poder pedir después sus detalles. */
const REMEMBERED = 14
const remembered = new Map<string, { buildings: Building[]; scene: PieceScene }>()

const send = (reply: BuildingReply, transfer: Transferable[] = []) => (self as unknown as { postMessage(message: BuildingReply, transfer: Transferable[]): void }).postMessage(reply, transfer)

/** Colores de una imagen tal cual están en el archivo, sin que el navegador los retoque. */
async function pixels(url: string): Promise<ImageData> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} en ${new URL(url).pathname}`)
  const image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Sin lienzo para leer imágenes')
  context.drawImage(image, 0, 0)
  image.close()
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height)
}

/** Las dos hojas en una: luz, pared, carpintería y cristal, con las casillas una detrás de otra. */
async function sheet({ light, kind, columns, layers }: Extract<BuildingRequest, { type: 'sheet' }>): Promise<void> {
  const [lit, kinds] = await Promise.all([pixels(light), pixels(kind)])
  const size = lit.width / columns
  const packed = new Uint8Array(size * size * layers * 4)
  for (let layer = 0, to = 0; layer < layers; layer += 1) {
    const left = layer % columns * size
    const top = Math.floor(layer / columns) * size
    for (let row = 0; row < size; row += 1) {
      for (let from = ((top + row) * lit.width + left) * 4, end = from + size * 4; from < end; from += 4, to += 4) {
        packed[to] = lit.data[from + 1]
        packed[to + 1] = kinds.data[from]
        packed[to + 2] = kinds.data[from + 1]
        packed[to + 3] = kinds.data[from + 2]
      }
    }
  }
  send({ type: 'sheet', pixels: packed, size, layers }, [packed.buffer])
}

/** Relieve de la tesela. Las alturas vienen escritas en los colores (formato «terrarium»). */
async function relief(url: string): Promise<{ heights: Float32Array; size: number }> {
  const { data, width } = await readRelief(url)
  const heights = new Float32Array(width * width)
  for (let index = 0; index < heights.length; index += 1) heights[index] = data[index * 4] * 256 + data[index * 4 + 1] + data[index * 4 + 2] / 256 - 32_768
  return { heights, size: width }
}

async function tile({ key, x, y, url, reliefUrl, grid }: Extract<BuildingRequest, { type: 'tile' }>): Promise<void> {
  const measured = grid ? Promise.resolve({ heights: grid, size: Math.sqrt(grid.length) }) : reliefUrl ? relief(reliefUrl).catch(() => null) : Promise.resolve({ heights: new Float32Array(1), size: 1 })
  const response = await fetch(url)
  // Una tesela que no existe es mar abierto o campo: no hay nada que dibujar, pero tampoco es un fallo.
  if (!response.ok && response.status !== 404 && response.status !== 204) throw new Error(`Tesela ${response.status}`)
  const layers = response.ok ? readTilePolygons(new Uint8Array(await response.arrayBuffer()), ['building', 'landuse']) : {}
  const features = layers.building?.features ?? []
  const heights = await measured
  if (!heights) return send({ type: 'no-relief', key })
  const ground = reliefSampler(heights.heights, heights.size)
  const buildings = readBuildings(features, layers.landuse?.features ?? [], { x, y }, ground)
  const mesh = buildTile(buildings, y)
  remembered.delete(key)
  remembered.set(key, { buildings, scene: pieceScene(buildings, { x, y }, ground) })
  for (const old of remembered.keys()) {
    if (remembered.size <= REMEMBERED) break
    remembered.delete(old)
  }
  send({ type: 'tile', key, buildings: buildings.length, ...mesh }, [mesh.vertices, mesh.indices.buffer, mesh.chunks.buffer])
}

async function detail({ key, chunk, y }: Extract<BuildingRequest, { type: 'detail' }>): Promise<void> {
  const known = remembered.get(key)
  if (!known) return send({ type: 'forgotten', key })
  const mesh = buildDetail(known.buildings, chunk, y)
  send({ type: 'detail', key, chunk, ...mesh }, [mesh.vertices, mesh.indices.buffer])
}

/** Casillas de una hoja puestas una detrás de otra. `parts` dice de qué casilla y color sale cada canal. */
function stack({ data, width }: ImageData, columns: number, layers: number, parts: (layer: number) => readonly (readonly [cell: number, colour: number])[]): { pixels: Uint8Array; size: number; layers: number } {
  const size = width / columns
  const channels = parts(0).length
  const pixels = new Uint8Array(size * size * layers * channels)
  for (let layer = 0; layer < layers; layer += 1) {
    parts(layer).forEach(([cell, colour], channel) => {
      const corner = (Math.floor(cell / columns) * size * width + cell % columns * size) * 4 + colour
      for (let row = 0, to = layer * size * size * channels + channel; row < size; row += 1) {
        for (let from = corner + row * width * 4, end = from + size * 4; from < end; from += 4, to += channels) pixels[to] = data[from]
      }
    })
  }
  return { pixels, size, layers }
}

/** Todo lo del relieve. Llega por separado para no subir tanto a la tarjeta gráfica en la misma imagen. */
async function kit({ pieces, detail: detailUrl, detailLayers, shade: shadeUrl, shadeLayers }: Extract<BuildingRequest, { type: 'kit' }>): Promise<void> {
  const [model, detailed, shaded] = await Promise.all([pixels(pieces), pixels(detailUrl), pixels(shadeUrl)])
  const bytes = new Uint8Array(model.width * model.height * 3)
  for (let from = 0, to = 0; to < bytes.length; from += 4, to += 3) { bytes[to] = model.data[from]; bytes[to + 1] = model.data[from + 1]; bytes[to + 2] = model.data[from + 2] }
  const read = readPieces(bytes)
  const looks = stack(detailed, 4, detailLayers, (layer) => [[layer, 0], [layer, 1], [layer, 2], [layer, 3]])
  // Sol y cielo vienen en casillas aparte.
  const shades = stack(shaded, 6, shadeLayers, (layer) => [[layer, 1], [layer + shadeLayers, 1]])
  send({ type: 'kit', ...read }, [read.corners, read.index.buffer])
  send({ type: 'picture', name: 'shade', ...shades }, [shades.pixels.buffer])
  send({ type: 'picture', name: 'detail', ...looks }, [looks.pixels.buffer])
}

function near({ number, tiles, area }: Extract<BuildingRequest, { type: 'near' }>): void {
  const placed = placePieces(tiles.flatMap((key) => remembered.get(key)?.scene ?? []), area)
  send({ type: 'near', number, area, ...placed }, [placed.places, placed.runs.buffer])
}

self.onmessage = ({ data }: MessageEvent<BuildingRequest>) => {
  if (data.type === 'kit') return void kit(data).catch((error: unknown) => send({ type: 'no-kit', reason: String(error) }))
  if (data.type === 'near') {
    try { near(data) } catch (error) { send({ type: 'no-kit', reason: String(error) }) }
    return
  }
  const work = data.type === 'sheet' ? sheet(data) : data.type === 'tile' ? tile(data) : detail(data)
  work.catch((error: unknown) => send({ type: 'failed', key: data.type === 'tile' ? data.key : null, reason: String(error) }))
}
