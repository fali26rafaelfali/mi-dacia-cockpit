import type { BuildingReply, BuildingRequest } from './buildingMessages'
import { FACADE_LAYERS } from './buildingLooks'
import { CORNER_BYTES, insideArea, PIECES, PLACED_BYTES, type NearArea } from './buildingPieces'
import { DETAIL_LAYERS, RELIEF_PX, RELIEF_VERTEX, reliefFragment } from './buildingReliefShaders'
import { areaMatrix, cameraOf, compile, type Program } from './buildingProgram'
import type { Spot } from './routeCorridor'

/**
 * Balcones, ventanas hundidas, aleros y trastos de azotea de los edificios cercanos. Las piezas se cargan una
 * vez; el proceso aparte dice cuáles van en cada sitio y la tarjeta gráfica las repite.
 */

/** Desde dónde se mira, para saber qué edificios quedan cerca. */
export interface NearView {
  /** Punto del suelo bajo la cámara, en Mercator, y lo que mide ahí un metro. */
  eye: Spot
  perMetre: number
  /** Metros de la cámara al suelo. */
  heightM: number
  bearing: number
  pitch: number
  /** Medio campo de visión, en radianes. */
  halfAcross: number
  halfUp: number
  /** Píxeles por metro a un metro de la cámara. */
  sharp: number
}

/** Margen de la zona pedida, para no volver a pedirla con cada paso del coche. */
const SPARE_M = 34
/** Los edificios altos asoman en la imagen antes que su pie. */
const TALL_M = 26
const WANTED_SPARE_M = 6
const MAX_REACH_M = 260
/** Entre una petición y la siguiente. */
const ASK_EVERY_MS = 140

/** La parte de suelo que se ve de cerca: una cuña cortada delante de la cámara. Null si todo queda lejos. */
export function nearWedge({ heightM, pitch, halfAcross, halfUp, sharp, bearing }: Omit<NearView, 'eye' | 'perMetre'>): { edges: (spareM: number, spareAngle: number) => number[]; corners: [number, number][] } | null {
  const deepM = sharp / RELIEF_PX[0]
  const [sin, cos] = [Math.max(.17, Math.sin(pitch)), Math.max(0, Math.cos(pitch))]
  const from = pitch > halfUp ? Math.max(0, heightM * Math.tan(Math.min(1.5, pitch - halfUp)) - TALL_M) : -heightM * Math.tan(halfUp - pitch) - TALL_M
  const to = Math.min(MAX_REACH_M, (deepM - heightM * cos) / sin)
  if (!(to > from + 1)) return null
  const [ahead, right] = [[Math.sin(bearing), -Math.cos(bearing)], [Math.cos(bearing), Math.sin(bearing)]]
  const spread = (forward: number, extra = 0) => Math.max(3, forward * sin + heightM * cos) * (Math.tan(halfAcross) + extra)
  return {
    // Rectas (nx, ny, c): dentro es donde nx·x + ny·y <= c.
    edges: (spareM, extra) => {
      const slope = sin * (Math.tan(halfAcross) + extra)
      const open = heightM * cos * (Math.tan(halfAcross) + extra) + spareM + 3
      return [
        ahead[0], ahead[1], to + spareM, -ahead[0], -ahead[1], -from + spareM,
        right[0] - slope * ahead[0], right[1] - slope * ahead[1], open, -right[0] - slope * ahead[0], -right[1] - slope * ahead[1], open,
      ]
    },
    corners: [[from, -1], [from, 1], [to, -1], [to, 1]].map(([forward, side]) => [ahead[0] * forward + right[0] * spread(forward) * side, ahead[1] * forward + right[1] * spread(forward) * side]),
  }
}

interface Placed {
  area: NearArea
  arrays: WebGLVertexArrayObject[]
  /** Modelo, primera pieza y cuántas, para cada dibujo. */
  runs: Uint32Array
  places: WebGLBuffer | null
  bytes: number
}

type Picture = { texture: WebGLTexture; bytes: number }

export class BuildingRelief {
  private readonly ask: (request: BuildingRequest) => void
  private state: 'idle' | 'loading' | 'broken' = 'idle'
  private programs: { solid: Program; open: Program } | null = null
  private pictures: Partial<Record<'detail' | 'shade', Picture>> = {}
  private corners: WebGLBuffer | null = null
  private order: WebGLBuffer | null = null
  private cornerBytes = 0
  private index: Uint32Array | null = null
  private placed: Placed | null = null
  private asked: { area: NearArea; tiles: string; at: number } | null = null
  private waiting = false
  private number = 0

  constructor(ask: (request: BuildingRequest) => void) {
    this.ask = ask
  }

  get ready(): boolean {
    return !!(this.index && this.pictures.detail && this.pictures.shade && this.programs && this.placed?.runs.length)
  }

  /** Aún está llegando algo: lo que tarde la imagen no dice nada de la tablet. */
  get busy(): boolean { return this.state === 'loading' && !(this.index && this.pictures.detail && this.pictures.shade) }

  /** Mira si lo que se tiene colocado sigue valiendo para esta vista y, si no, pide lo que falte. */
  want(gl: WebGL2RenderingContext, view: NearView, tiles: readonly string[], now: number): void {
    if (this.state === 'broken' || !tiles.length) return
    const wedge = nearWedge(view)
    if (!wedge) return
    if (this.state === 'idle') {
      this.state = 'loading'
      try {
        this.programs = { solid: compile(gl, RELIEF_VERTEX, reliefFragment({ open: false })), open: compile(gl, RELIEF_VERTEX, reliefFragment({ open: true })) }
      } catch (error) { return this.fail(String(error)) }
      const file = (name: string) => new URL(`${import.meta.env.BASE_URL}${name}`, location.href).href
      this.ask({ type: 'kit', pieces: file('edificios-piezas.webp'), detail: file('edificios-detalle.webp'), detailLayers: DETAIL_LAYERS, shade: file('edificios-sombra.webp'), shadeLayers: FACADE_LAYERS })
    }
    if (this.waiting || (this.asked && now - this.asked.at < ASK_EVERY_MS)) return
    const names = tiles.join(' ')
    if (this.asked?.tiles === names) {
      const { origin, perMetre, edges } = this.asked.area
      const [east, south] = [(view.eye.x - origin.x) / perMetre, (view.eye.y - origin.y) / perMetre]
      if (wedge.corners.every(([x, y]) => insideArea(edges, x + east, y + south, -WANTED_SPARE_M))) return
    }
    const area: NearArea = { origin: view.eye, perMetre: view.perMetre, edges: wedge.edges(SPARE_M, .22) }
    this.asked = { area, tiles: names, at: now }
    this.waiting = true
    this.number += 1
    this.ask({ type: 'near', number: this.number, tiles: [...tiles], area })
  }

  receive(gl: WebGL2RenderingContext, reply: Extract<BuildingReply, { type: 'kit' | 'picture' | 'near' | 'no-kit' }>): void {
    if (reply.type === 'no-kit') return this.fail(reply.reason)
    if (this.state === 'broken') return
    if (reply.type === 'picture') this.pictures[reply.name] = uploadPicture(gl, reply)
    else if (reply.type === 'kit') this.uploadKit(gl, reply)
    else {
      this.waiting = false
      if (reply.number === this.number) this.place(gl, reply)
    }
  }

  private fail(reason: string): void {
    // Sin relieve los edificios siguen viéndose como siempre: no hace falta dejarlos todos.
    console.warn('[Edificios] Sin relieve de cerca:', reason)
    this.state = 'broken'
  }

  private uploadKit(gl: WebGL2RenderingContext, { corners, index }: Extract<BuildingReply, { type: 'kit' }>): void {
    this.corners = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners)
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    let most = 0
    for (let piece = 0; piece < PIECES; piece += 1) most = Math.max(most, index[piece * 3 + 1] + index[piece * 3 + 2])
    const order = new Uint16Array(most * 6)
    for (let quad = 0; quad < most; quad += 1) order.set([0, 1, 2, 0, 2, 3].map((corner) => quad * 4 + corner), quad * 6)
    gl.bindVertexArray(null)
    this.order = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.order)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null)
    this.cornerBytes = corners.byteLength
    this.index = index
    this.asked = null
  }

  /** Un juego de punteros por modelo: al dibujar solo hay que elegirlo. */
  private place(gl: WebGL2RenderingContext, { places, runs, area }: Extract<BuildingReply, { type: 'near' }>): void {
    if (!this.index) { this.asked = null; return }
    this.clear(gl)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW)
    const arrays: WebGLVertexArrayObject[] = []
    for (let at = 0; at < runs.length; at += 3) {
      const array = gl.createVertexArray()
      gl.bindVertexArray(array)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.order)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.corners)
      const from = this.index[runs[at] * 3] * 4 * CORNER_BYTES
      for (const [location, size, type, offset] of [[0, 3, gl.SHORT, 0], [1, 2, gl.SHORT, 6], [2, 2, gl.UNSIGNED_BYTE, 10], [3, 4, gl.BYTE, 12]]) {
        gl.enableVertexAttribArray(location)
        gl.vertexAttribPointer(location, size, type, false, CORNER_BYTES, from + offset)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      const first = runs[at + 1] * PLACED_BYTES
      for (const [location, size, type, offset] of [[4, 4, gl.SHORT, 0], [5, 4, gl.SHORT, 8], [6, 2, gl.SHORT, 16], [7, 4, gl.UNSIGNED_BYTE, 20], [8, 4, gl.UNSIGNED_BYTE, 24], [9, 4, gl.UNSIGNED_BYTE, 28]]) {
        gl.enableVertexAttribArray(location)
        gl.vertexAttribPointer(location, size, type, false, PLACED_BYTES, first + offset)
        gl.vertexAttribDivisor(location, 1)
      }
      arrays.push(array)
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.placed = { area, arrays, runs, places: buffer, bytes: places.byteLength }
  }

  /**
   * `solid` son las piezas macizas; después, con todos los edificios ya dibujados, van las que dejan ver lo de
   * detrás. `set` pone la luz y la ruta, comunes a todos los edificios.
   */
  draw(gl: WebGL2RenderingContext, pass: 'solid' | 'open', matrix: ArrayLike<number>, metreUp: number, set: (program: Program) => void, placeRoute: (program: Program, eye: Spot) => void, sharp: number, exaggeration: number): void {
    const { placed, index, programs, pictures } = this
    if (!placed || !index || !programs || !pictures.detail || !pictures.shade) return
    const { origin, perMetre } = placed.area
    const program = programs[pass]
    set(program)
    const { at } = program
    const local = areaMatrix(matrix, origin, perMetre, metreUp)
    const eye = cameraOf(local)
    gl.uniformMatrix4fv(at.u_matrix, false, local)
    gl.uniform3fv(at.u_eye, eye)
    gl.uniform2f(at.u_scale, exaggeration, sharp)
    placeRoute(program, { x: origin.x + eye[0] * perMetre, y: origin.y + eye[1] * perMetre })
    gl.uniform1i(at.u_detail, 2)
    gl.uniform1i(at.u_shade, 3)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, pictures.detail.texture)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, pictures.shade.texture)
    gl.activeTexture(gl.TEXTURE0)
    const { runs, arrays } = placed
    for (let run = 0; run < arrays.length; run += 1) {
      const piece = runs[run * 3] * 3
      const [solid, open] = [index[piece + 1], index[piece + 2]]
      const count = pass === 'solid' ? solid : open
      if (!count) continue
      gl.bindVertexArray(arrays[run])
      gl.drawElementsInstanced(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, pass === 'solid' ? 0 : solid * 12, runs[run * 3 + 2])
    }
    gl.bindVertexArray(null)
  }

  /** Suelta lo colocado; las piezas siguen cargadas. */
  clear(gl: WebGL2RenderingContext): void {
    this.placed?.arrays.forEach((array) => gl.deleteVertexArray(array))
    if (this.placed) gl.deleteBuffer(this.placed.places)
    this.placed = null
  }

  remove(gl: WebGL2RenderingContext): void {
    this.clear(gl)
    gl.deleteBuffer(this.corners)
    gl.deleteBuffer(this.order)
    for (const picture of Object.values(this.pictures)) gl.deleteTexture(picture.texture)
    for (const { program } of Object.values(this.programs ?? {})) gl.deleteProgram(program)
    this.forget()
  }

  /** La tarjeta gráfica se ha reiniciado: hay que volver a cargarlo todo. */
  forget(): void {
    this.placed = this.programs = this.corners = this.order = this.index = this.asked = null
    this.pictures = {}
    this.waiting = false
    if (this.state === 'loading') this.state = 'idle'
  }

  stats(): { piezas: number; caras: number; memoriaMB: number } {
    let [pieces, quads] = [0, 0]
    const { placed, index } = this
    if (placed && index) for (let at = 0; at < placed.runs.length; at += 3) {
      pieces += placed.runs[at + 2]
      quads += placed.runs[at + 2] * (index[placed.runs[at] * 3 + 1] + index[placed.runs[at] * 3 + 2])
    }
    const bytes = this.cornerBytes + (placed?.bytes ?? 0) + (this.pictures.detail?.bytes ?? 0) + (this.pictures.shade?.bytes ?? 0)
    return { piezas: pieces, caras: quads, memoriaMB: Number((bytes / 1e6).toFixed(1)) }
  }
}

function uploadPicture(gl: WebGL2RenderingContext, { pixels, size, layers, name }: Extract<BuildingReply, { type: 'picture' }>): Picture {
  const texture = gl.createTexture()
  const [inner, outer] = name === 'detail' ? [gl.RGBA8, gl.RGBA] : [gl.RG8, gl.RG]
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, inner, size, size, layers, 0, outer, gl.UNSIGNED_BYTE, pixels)
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, key, value)
  const wide = name === 'detail' ? gl.getExtension('EXT_texture_filter_anisotropic') : null
  // Desde la calle las paredes se ven casi de canto.
  if (wide) gl.texParameterf(gl.TEXTURE_2D_ARRAY, wide.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(wide.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number))
  return { texture, bytes: pixels.byteLength * 4 / 3 }
}
