import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap, type MapSourceDataEvent } from 'maplibre-gl'
import { NIGHT_WINDOWS, type LandscapeLight, type Rgb } from './landscapeLight'
import { GARDEN_KINDS, TREE_KINDS, type GardenKind, type StreetLamp, type StreetTree } from './roadside'
import type { Coordinate } from './types'

/**
 * Árboles y farolas en 3D: cada uno es un dibujo de pie en su sitio, siempre de cara a quien mira, con su
 * tamaño real y su sombra. Los edificios los tapan. La tarjeta gráfica los coloca todos de una vez; aquí
 * solo se calcula una matriz por imagen, haya diez o mil.
 */

/** Hoja de dibujos hecha en Blender: cuatro por fila, dos de cada especie, la farola y las matas. */
const SHEET = { file: 'arboles.webp', columns: 4, rows: 4 }
/** Inclinación con la que se dibujaron y dónde queda el pie, desde abajo. */
const DRAWN_PITCH = 56 * Math.PI / 180
const FOOT = .05
/** Metros que abarca cada dibujo y altura del árbol que contiene. */
const DRAWN: Record<typeof TREE_KINDS[number], { frameM: number; heightM: number }> = {
  palmera: { frameM: 9.6, heightM: 9 },
  pino: { frameM: 9, heightM: 7.3 },
  naranjo: { frameM: 5, heightM: 4.3 },
  ficus: { frameM: 8, heightM: 6.9 },
  frondoso: { frameM: 9.4, heightM: 8.3 },
}
/** Las matas de jardín: un solo dibujo de cada una. */
const GARDEN: Record<GardenKind, { frameM: number; heightM: number }> = {
  arbusto: { frameM: 2.2, heightM: 1.2 },
  adelfa: { frameM: 3.4, heightM: 2.6 },
  lavanda: { frameM: 1.7, heightM: .8 },
  flores: { frameM: 2.1, heightM: .35 },
  roca: { frameM: 2.1, heightM: .7 },
}
const LAMP = { cell: TREE_KINDS.length * 2, frameM: 8.6 }
/** Aparecen poco a poco al acercar el mapa. */
const FADE_ZOOM = [16.9, 17.4] as const
/** Datos de cada uno: posición (3), dibujo, metros que abarca y dirección del brazo (2). */
const STRIDE = 7
/** Saber a qué altura pisa cada uno es lo único lento: en cada imagen se repasan unos pocos y se consultan aún menos. */
const GROUND_LOOK = 64
const GROUND_ASK = 6
const GROUND_REACH_PX = 3_000
/** Altura de los que aún no se sabe dónde pisan: no se dibujan. */
const UNKNOWN_M = -9_999

const VERTEX = `#version 300 es
layout(location=0) in vec3 a_base;
layout(location=1) in vec4 a_look;
uniform mat4 u_matrix;
uniform vec4 u_view;
uniform float u_part;
out vec2 v_uv;
const vec2 SHEET = vec2(${SHEET.columns}., ${SHEET.rows}.);
const float LEAN = ${Math.cos(DRAWN_PITCH).toFixed(5)};
const float RISE = ${Math.sin(DRAWN_PITCH).toFixed(5)};
void main() {
  if (a_base.z < -9000.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 at = (corner - vec2(.5, ${FOOT})) * a_look.y;
  vec2 right = u_view.xy;
  vec2 ahead = u_view.zw;
  bool lamp = dot(a_look.zw, a_look.zw) > 0.;
  vec3 place = a_base;
  vec3 depth;
  if (u_part < .5) {
    // La sombra es el mismo dibujo tumbado en el suelo, hacia el lado contrario a la luz.
    place.xy += right * (at.x + at.y * .34) + ahead * at.y * (lamp ? .42 : .62);
    depth = place;
  } else if (lamp) {
    // El brazo sale hacia la calle: se ve de lado, de frente o de espaldas según se mire.
    float side = dot(a_look.zw, right);
    side = (side < 0. ? -1. : 1.) * max(abs(side), .35);
    place += vec3(right * side * at.x + ahead * dot(a_look.zw, ahead) * at.x, at.y);
    depth = place;
  } else {
    depth = place + vec3(right * at.x, max(at.y, 0.) / RISE);
    place += vec3(right * at.x + ahead * LEAN * at.y, RISE * at.y);
  }
  vec4 seen = u_matrix * vec4(place, 1.);
  vec4 stands = u_matrix * vec4(depth, 1.);
  // Se dibuja inclinado, pero tapa y es tapado como si estuviera de pie.
  gl_Position = vec4(seen.xy, stands.z / stands.w * seen.w, seen.w);
  vec2 cell = vec2(mod(a_look.x, SHEET.x), floor(a_look.x / SHEET.x));
  v_uv = (cell + vec2(corner.x, 1. - corner.y)) / SHEET;
}`

const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D u_sheet;
uniform highp float u_part;
uniform float u_opacity;
uniform vec4 u_tint;
in vec2 v_uv;
out vec4 color;
void main() {
  if (u_part < .5) {
    color = vec4(.02, .04, .05, 1.) * texture(u_sheet, v_uv, 1.8).a * .34 * u_opacity;
    return;
  }
  vec4 leaf = texture(u_sheet, v_uv, -.5);
  // Primero lo macizo, que tapa a lo de detrás; luego los bordes finos, que solo se funden.
  if (u_part < 1.5 ? leaf.a < .5 : leaf.a >= .5 || leaf.a < .02) discard;
  float grey = dot(leaf.rgb, vec3(.3, .59, .11));
  color = vec4(mix(leaf.rgb, vec3(grey), u_tint.a) * u_tint.rgb, leaf.a) * u_opacity;
}`

interface Placed {
  coordinate: Coordinate
  x: number
  y: number
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Árboles: ${gl.getProgramInfoLog(program)}`)
  return program
}

/** Matriz de MapLibre (columnas) para trabajar en metros alrededor de un punto: este, norte y altura. */
export function localMatrix(matrix: ArrayLike<number>, x: number, y: number, unitsPerMetre: number, unitsPerMetreUp: number): Float32Array {
  const local = new Float32Array(16)
  for (let row = 0; row < 4; row += 1) {
    local[row] = matrix[row] * unitsPerMetre
    local[4 + row] = -matrix[4 + row] * unitsPerMetre
    local[8 + row] = matrix[8 + row] * unitsPerMetreUp
    local[12 + row] = matrix[row] * x + matrix[4 + row] * y + matrix[12 + row]
  }
  return local
}

/** Casilla de la hoja y metros que abarca, con un tamaño algo distinto para cada árbol. */
export function treeLook({ kind, variety, heightM }: StreetTree): [cell: number, frameM: number] {
  const tree = TREE_KINDS.find((name) => name === kind)
  const { frameM, heightM: drawnM } = tree ? DRAWN[tree] : GARDEN[kind as GardenKind]
  const cell = tree ? TREE_KINDS.indexOf(tree) * 2 + (variety < .5 ? 0 : 1) : LAMP.cell + 1 + GARDEN_KINDS.indexOf(kind as GardenKind)
  const scale = heightM === undefined ? .78 + variety * 7 % 1 * .4 : Math.min(1.7, Math.max(.45, heightM / drawnM))
  return [cell, frameM * scale]
}

/** Los dibujos se hicieron a pleno sol: esto es lo que les quita la luz de ahora, y cuánto apaga la noche los colores. */
export function treeTint(light: LandscapeLight | null): [red: number, green: number, blue: number, grey: number] {
  if (!light) return [1, 1, 1, 0]
  const NOON: Rgb = [.99, .987, .943]
  const [red, green, blue] = NOON.map((noon, part) => Math.min(1.04, (light.skyLight[part] * .75 + light.groundLight[part] * .25 + light.sunColour[part] * .7) / noon))
  const night = Math.min(1, light.litWindows / NIGHT_WINDOWS)
  const dark = 1 - .2 * night
  return [red * dark, green * dark, blue * dark, .35 * night]
}

export class TreeLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  readonly id: string
  private map: MapLibreMap | null = null
  private program: WebGLProgram | null = null
  private uniforms: Record<'matrix' | 'view' | 'part' | 'opacity' | 'sheet' | 'tint', WebGLUniformLocation | null> | null = null
  private vertices: WebGLVertexArrayObject | null = null
  private buffer: WebGLBuffer | null = null
  private texture: WebGLTexture | null = null
  private image: HTMLImageElement | null = null
  private anchor = { x: 0, y: 0, metre: 1 }
  private placed: Placed[] = []
  private data = new Float32Array(0)
  private changed = false
  private groundNext = 0
  /** Los que faltan por repasar, y los que hay que volver a medir porque ha llegado un relieve más fino. */
  private pending = 0
  private stale = 0
  private groundZoom = 0
  private seenFrom = { x: 0, y: 0 }

  private readonly light: (map: MapLibreMap) => LandscapeLight | null

  constructor(id: string, light: (map: MapLibreMap) => LandscapeLight | null = () => null) {
    this.id = id
    this.light = light
  }

  set(trees: readonly StreetTree[], lamps: readonly StreetLamp[]): void {
    // Al recalcular la ruta casi todos siguen en su sitio: conservan la altura que ya se sabía.
    const known = new Map(this.placed.map(({ coordinate }, index) => [coordinate.map((value) => value.toFixed(6)).join(), this.data[index * STRIDE + 2]]))
    const looks = [
      ...trees.map((tree) => ({ coordinate: tree.coordinate, look: [...treeLook(tree), 0, 0] })),
      ...lamps.map(({ coordinate, bearingDeg }) => ({ coordinate, look: [LAMP.cell, LAMP.frameM, Math.sin(bearingDeg * Math.PI / 180), Math.cos(bearingDeg * Math.PI / 180)] })),
    ]
    this.placed = []
    this.data = new Float32Array(looks.length * STRIDE)
    if (looks.length) {
      const origin = MercatorCoordinate.fromLngLat([...looks[0].coordinate])
      this.anchor = { x: origin.x, y: origin.y, metre: origin.meterInMercatorCoordinateUnits() }
      looks.forEach(({ coordinate, look }, index) => {
        const at = MercatorCoordinate.fromLngLat([...coordinate])
        const x = (at.x - origin.x) / this.anchor.metre
        const y = (origin.y - at.y) / this.anchor.metre
        this.placed.push({ coordinate, x, y })
        this.data.set([x, y, known.get(coordinate.map((value) => value.toFixed(6)).join()) ?? UNKNOWN_M, ...look], index * STRIDE)
      })
    }
    this.changed = true
    this.groundNext = 0
    this.pending = this.stale = this.placed.length
    this.map?.triggerRepaint()
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    try {
      this.program = compile(gl)
    } catch (error) {
      // Sin árboles se conduce igual: que no se lleve por delante el resto del mapa.
      console.warn('[Árboles 3D]', error)
      return
    }
    const at = (name: string) => gl.getUniformLocation(this.program!, `u_${name}`)
    this.uniforms = { matrix: at('matrix'), view: at('view'), part: at('part'), opacity: at('opacity'), sheet: at('sheet'), tint: at('tint') }
    this.buffer = gl.createBuffer()
    this.vertices = gl.createVertexArray()
    gl.bindVertexArray(this.vertices)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    for (const [location, size, offset] of [[0, 3, 0], [1, 4, 12]] as const) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE * 4, offset)
      gl.vertexAttribDivisor(location, 1)
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.changed = true
    map.on('sourcedata', this.onRelief)
    if (this.image) return
    this.image = new Image()
    this.image.decoding = 'async'
    this.image.onload = () => map.triggerRepaint()
    this.image.src = `${import.meta.env.BASE_URL}${SHEET.file}`
  }

  onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    map.off('sourcedata', this.onRelief)
    gl.deleteProgram(this.program)
    gl.deleteVertexArray(this.vertices)
    gl.deleteBuffer(this.buffer)
    gl.deleteTexture(this.texture)
    this.forget()
  }

  private readonly onRelief = ({ sourceId, tile }: MapSourceDataEvent): void => {
    if (!tile || sourceId !== this.map?.getTerrain()?.source) return
    this.stale = this.placed.length
    this.map.triggerRepaint()
  }

  /** La tarjeta gráfica se ha reiniciado: lo que tenía guardado ya no existe. */
  forget(): void {
    this.map?.off('sourcedata', this.onRelief)
    this.map = this.program = this.vertices = this.buffer = this.texture = this.uniforms = null
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput): void {
    const { map, program, uniforms, image } = this
    if (!map || !program || !uniforms || !this.placed.length || !image?.complete || !image.naturalWidth) return
    const zoom = map.getZoom()
    const opacity = Math.min(1, (zoom - FADE_ZOOM[0]) / (FADE_ZOOM[1] - FADE_ZOOM[0]))
    if (opacity <= 0) return
    this.followGround(map, zoom)

    gl.activeTexture(gl.TEXTURE0)
    if (this.texture) gl.bindTexture(gl.TEXTURE_2D, this.texture)
    else this.upload(gl, image)
    if (this.changed) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW)
      this.changed = false
    }

    const { lat } = map.getCenter()
    const up = MercatorCoordinate.fromLngLat([0, lat]).meterInMercatorCoordinateUnits()
    const bearing = map.getBearing() * Math.PI / 180
    gl.useProgram(program)
    gl.uniformMatrix4fv(uniforms.matrix, false, localMatrix(defaultProjectionData.mainMatrix as ArrayLike<number>, this.anchor.x, this.anchor.y, this.anchor.metre, up))
    gl.uniform4f(uniforms.view, Math.cos(bearing), -Math.sin(bearing), Math.sin(bearing), Math.cos(bearing))
    gl.uniform1f(uniforms.opacity, opacity)
    gl.uniform1i(uniforms.sheet, 0)
    gl.uniform4f(uniforms.tint, ...treeTint(this.light(map)))
    gl.bindVertexArray(this.vertices)
    for (const part of [0, 1, 2]) {
      gl.uniform1f(uniforms.part, part)
      if (part === 0) gl.disable(gl.DEPTH_TEST)
      else gl.enable(gl.DEPTH_TEST)
      gl.depthMask(part === 1)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.placed.length)
    }
    gl.bindVertexArray(null)
  }

  private upload(gl: WebGL2RenderingContext, image: HTMLImageElement): void {
    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // Las casillas no se mezclan al verse muy pequeñas.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 5)
  }

  /** Pone cada pie sobre el terreno, unos pocos en cada imagen. */
  private followGround(map: MapLibreMap, zoom: number): void {
    const total = this.placed.length
    const centre = MercatorCoordinate.fromLngLat(map.getCenter())
    const x = (centre.x - this.anchor.x) / this.anchor.metre
    const y = (this.anchor.y - centre.y) / this.anchor.metre
    if (Math.abs(zoom - this.groundZoom) > .75) {
      this.groundZoom = zoom
      this.stale = total
    }
    if (Math.hypot(x - this.seenFrom.x, y - this.seenFrom.y) > 5) {
      this.seenFrom = { x, y }
      this.pending = total
    }
    const reachM = GROUND_REACH_PX / (512 * 2 ** zoom * this.anchor.metre)
    for (let looked = 0, asked = 0; looked < Math.min(GROUND_LOOK, total) && asked < GROUND_ASK; looked += 1) {
      const index = this.groundNext
      const item = this.placed[index]
      const at = index * STRIDE + 2
      const again = this.stale > 0
      this.groundNext = (index + 1) % total
      this.pending -= 1
      this.stale -= 1
      if ((!again && this.data[at] !== UNKNOWN_M) || Math.abs(item.x - x) > reachM || Math.abs(item.y - y) > reachM) continue
      asked += 1
      const height = map.queryTerrainElevation([...item.coordinate]) ?? 0
      if (Math.abs(this.data[at] - height) < .05) continue
      this.data[at] = height
      this.changed = true
    }
    // Con el mapa quieto nadie pide otra imagen: hay que pedirla hasta terminar el repaso.
    if (this.pending > 0 || this.stale > 0) map.triggerRepaint()
  }
}
