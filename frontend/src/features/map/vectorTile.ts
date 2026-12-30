/**
 * Lector mínimo de teselas vectoriales: solo los polígonos o las líneas de las capas que se piden. MapLibre ya las lee,
 * pero en su propio proceso y sin dar acceso a las huellas de los edificios.
 */

/** Contorno sin repetir el primer punto: x0, y0, x1, y1… Con la y hacia el sur. */
export type Ring = number[]

export interface TilePolygon {
  /** Número del objeto en OSM: es el mismo en todas las teselas por las que pasa. */
  id?: number
  properties: Record<string, string | number | boolean>
  /** Cada uno con su contorno exterior primero y los patios después. */
  polygons: Ring[][]
}

export interface TileLine {
  id?: number
  properties: TilePolygon['properties']
  /** Sin cerrar: x0, y0, x1, y1… */
  lines: number[][]
}

interface Layer<T> { extent: number; features: T[] }

const LINE = 2
const POLYGON = 3

class Reader {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  at: number
  readonly end: number

  constructor(bytes: Uint8Array, at = 0, end = bytes.length) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.at = at
    this.end = end
  }

  varint(): number {
    let value = 0
    let scale = 1
    for (;;) {
      if (this.at >= this.end) throw new Error('Tesela cortada')
      const byte = this.bytes[this.at++]
      value += (byte & 127) * scale
      if (byte < 128) return value
      scale *= 128
    }
  }

  signed(): number {
    const value = this.varint()
    return value % 2 ? -(value + 1) / 2 : value / 2
  }

  part(): Reader {
    const length = this.varint()
    const start = this.at
    this.at += length
    if (this.at > this.end) throw new Error('Tesela cortada')
    return new Reader(this.bytes, start, this.at)
  }

  text(): string {
    const { at, end } = this.part()
    return new TextDecoder().decode(this.bytes.subarray(at, end))
  }

  float(): number {
    this.at += 4
    return this.view.getFloat32(this.at - 4, true)
  }

  double(): number {
    this.at += 8
    return this.view.getFloat64(this.at - 8, true)
  }

  /** Recorre los campos; los que `read` no quiere se saltan. */
  fields(read: (field: number) => boolean): void {
    while (this.at < this.end) {
      const tag = this.varint()
      if (read(Math.floor(tag / 8))) continue
      const kind = tag % 8
      if (kind === 0) this.varint()
      else if (kind === 1) this.at += 8
      else if (kind === 2) this.part()
      else if (kind === 5) this.at += 4
      else throw new Error('Tesela en un formato desconocido')
    }
  }
}

/** El doble de la superficie: positiva en los contornos exteriores y negativa en los patios. */
export function doubleArea(ring: Ring): number {
  let sum = 0
  for (let index = 0, last = ring.length - 2; index < ring.length; last = index, index += 2) {
    sum += ring[last] * ring[index + 1] - ring[index] * ring[last + 1]
  }
  return sum
}

function readValue(reader: Reader): string | number | boolean {
  let value: string | number | boolean = ''
  reader.fields((field) => {
    if (field === 1) value = reader.text()
    else if (field === 2) value = reader.float()
    else if (field === 3) value = reader.double()
    else if (field === 4 || field === 5) value = reader.varint()
    else if (field === 6) value = reader.signed()
    else if (field === 7) value = reader.varint() !== 0
    else return false
    return true
  })
  return value
}

function readPolygons(reader: Reader): Ring[][] {
  const polygons: Ring[][] = []
  let ring: Ring = []
  let x = 0
  let y = 0
  const close = () => {
    const [firstX, firstY] = ring
    if (ring.length > 2 && ring[ring.length - 2] === firstX && ring[ring.length - 1] === firstY) ring.length -= 2
    const area = ring.length >= 6 ? doubleArea(ring) : 0
    if (area > 0) polygons.push([ring])
    else if (area < 0) polygons[polygons.length - 1]?.push(ring)
    ring = []
  }
  while (reader.at < reader.end) {
    const command = reader.varint()
    const order = command % 8
    if (order === 7) { close(); continue }
    for (let count = Math.floor(command / 8); count > 0; count -= 1) {
      x += reader.signed()
      y += reader.signed()
      if (order === 1) ring = []
      if (!ring.length || ring[ring.length - 2] !== x || ring[ring.length - 1] !== y) ring.push(x, y)
    }
  }
  return polygons
}

function readLines(reader: Reader): number[][] {
  const lines: number[][] = []
  let x = 0
  let y = 0
  while (reader.at < reader.end) {
    const command = reader.varint()
    if (command % 8 === 7) continue
    for (let count = Math.floor(command / 8); count > 0; count -= 1) {
      x += reader.signed()
      y += reader.signed()
      if (command % 8 === 1) lines.push([])
      lines[lines.length - 1]?.push(x, y)
    }
  }
  return lines.filter((line) => line.length >= 4)
}

/** Polígonos de cada capa pedida, en unidades de `extent` por tesela. */
export const readTilePolygons = (bytes: Uint8Array, names: readonly string[]): Record<string, Layer<TilePolygon>> =>
  readFeatures(bytes, names, POLYGON, (shape) => ({ polygons: readPolygons(shape) }))

/** Lo mismo con las líneas: calles, arroyos… */
export const readTileLines = (bytes: Uint8Array, names: readonly string[]): Record<string, Layer<TileLine>> =>
  readFeatures(bytes, names, LINE, (shape) => ({ lines: readLines(shape) }))

function readFeatures<T>(bytes: Uint8Array, names: readonly string[], wanted: number, read: (shape: Reader) => T) {
  type Feature = T & Pick<TilePolygon, 'id' | 'properties'>
  const layers: Record<string, Layer<Feature>> = {}
  const tile = new Reader(bytes)
  tile.fields((field) => {
    if (field !== 3) return false
    const layer = tile.part()
    const keys: string[] = []
    const values: (string | number | boolean)[] = []
    const found: Reader[] = []
    let name = ''
    let extent = 4096
    layer.fields((part) => {
      if (part === 1) name = layer.text()
      else if (part === 2) found.push(layer.part())
      else if (part === 3) keys.push(layer.text())
      else if (part === 4) values.push(readValue(layer.part()))
      else if (part === 5) extent = layer.varint()
      else return false
      return true
    })
    if (!names.includes(name)) return true
    const features: Feature[] = []
    for (const feature of found) {
      let kind = 0
      let id: number | undefined
      let shape: Reader | null = null
      const properties: TilePolygon['properties'] = {}
      feature.fields((part) => {
        if (part === 1) id = feature.varint()
        else if (part === 2) {
          const tags = feature.part()
          while (tags.at < tags.end) {
            const key = tags.varint()
            properties[keys[key]] = values[tags.varint()]
          }
        } else if (part === 3) kind = feature.varint()
        else if (part === 4) shape = feature.part()
        else return false
        return true
      })
      if (kind === wanted && shape) features.push({ ...(id === undefined ? {} : { id }), properties, ...read(shape) })
    }
    layers[name] = { extent, features }
    return true
  })
  return layers
}
