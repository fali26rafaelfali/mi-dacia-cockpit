import { CAR_FRAMES, CAR_PITCH_DEG, carOnScreen, type CarView } from './followCamera'

/** Lado en App.css del recuadro del coche, que abarca 4,7 m, y ancho de la carrocería dentro de él. */
export const CAR_FRAME_PX = 160
const FRAME_M = 4.7
export const CAR_BODY_PX = CAR_FRAME_PX * 1.85 / FRAME_M

/** Todas las vistas, cada 5°. */
const ALL = { unit: 0, file: 'dacia-stepway-3d.webp', columns: 9, rows: 8, tilePx: 320 }
/** Las de ir recto o girando hasta 25° a cada lado, al doble de resolución, para cuando se acerca el mapa. */
const NEAR = { unit: 1, file: 'dacia-stepway-near.webp', columns: 4, rows: 3, tilePx: 640 }
const NEAR_REACH = 5
/** A qué altura está cada punto de cada vista: el blanco son 1,8 m. */
const HEIGHTS = { unit: 2, file: 'dacia-stepway-height.webp', columns: 9, rows: 8 }
const HEIGHT_TOP_M = 1.8
/** Más grande no se ve mejor: las vistas nítidas no dan para más. */
const MAX_SIDE_PX = 1024
/** El lienzo crece a saltos: al acercar el mapa no hay que rehacerlo en cada imagen. */
const SIDE_STEP_PX = 64
const RETRY_MS = 15_000

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`

/**
 * Para cada punto de la pantalla busca dónde está en las dos vistas vecinas y las mezcla. Sabiendo la altura
 * de cada punto, las dos se deforman hasta coincidir: solo girarlas las dejaba descuadradas y a mitad del
 * cambio el coche se emborronaba. En una curva eso era un parpadeo.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D all, near, heights;
uniform float side, bottom, mixing;
uniform vec2 drawn, shown, lean, lods;
uniform vec2 turns[2], heightTiles[2];
uniform vec3 tiles[2];
out vec4 color;

vec4 look(vec2 point, vec2 turn, vec2 heightTile, vec3 tile) {
  vec2 at = vec2(.5);
  float height = .8;
  for (int round = 0; round < 6; round++) {
    float ground = (point.y - height * shown.y) / shown.x;
    vec2 seen = vec2(point.x * turn.x - ground * turn.y, (point.x * turn.y + ground * turn.x) * drawn.x + height * drawn.y);
    at = clamp(vec2(.5 + seen.x / ${FRAME_M}, .5 - seen.y / ${FRAME_M}), .008, .992);
    height = mix(height, texture(heights, (heightTile + at) / vec2(${HEIGHTS.columns}, ${HEIGHTS.rows})).r * ${HEIGHT_TOP_M}, .75);
  }
  return tile.z > .5
    ? textureLod(near, (tile.xy + at) / vec2(${NEAR.columns}, ${NEAR.rows}), lods.y)
    : textureLod(all, (tile.xy + at) / vec2(${ALL.columns}, ${ALL.rows}), lods.x);
}

void main() {
  vec2 point = ((gl_FragCoord.xy - vec2(0., bottom)) / side - .5) * ${FRAME_M};
  point = vec2(point.x * lean.x - point.y * lean.y, point.x * lean.y + point.y * lean.x);
  color = mix(look(point, turns[0], heightTiles[0], tiles[0]), look(point, turns[1], heightTiles[1], tiles[1]), mixing);
}`

const radians = (degrees: number) => degrees * Math.PI / 180
const direction = (degrees: number) => [Math.cos(radians(degrees)), Math.sin(radians(degrees))] as const
const tileAt = (index: number, { columns }: { columns: number }) => [index % columns, Math.floor(index / columns)] as const

/**
 * Con el recuadro más grande que esto en píxeles reales entran las vistas nítidas. Antes de llegar al tamaño de
 * las normales: a su resolución justa, mezclar dos vistas ya las ablanda y en las curvas se notaba.
 */
export const needsSharpCar = (sidePx: number) => sidePx > ALL.tilePx * .7

/** Lo que necesita el dibujo de cada vista: cuánto girarla y qué casilla usar de cada imagen. */
export function viewUniforms(views: readonly CarView[], sharp: boolean) {
  return {
    turns: views.flatMap(({ turnDeg }) => direction(turnDeg)),
    heightTiles: views.flatMap(({ frame }) => tileAt(frame, HEIGHTS)),
    tiles: views.flatMap(({ frame }) => {
      const near = (frame + NEAR_REACH) % CAR_FRAMES
      return sharp && near <= NEAR_REACH * 2 ? [...tileAt(near, NEAR), 1] : [...tileAt(frame, ALL), 0]
    }),
  }
}

function buildProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program
  if (!gl.isContextLost()) console.warn('[Coche]', gl.getProgramInfoLog(program))
  return null
}

export interface CarCanvas {
  /** Falso mientras cargan las vistas o si la tablet corta los gráficos: entonces hay que enseñar el círculo. */
  readonly ready: boolean
  /** Avisa de que ha cambiado `ready` o de que han llegado las vistas nítidas. */
  onChange: (() => void) | null
  /** `sidePx` es el lado del recuadro en píxeles reales de la pantalla. */
  draw(relativeDeg: number, mapPitchDeg: number, sidePx: number): void
  remove(): void
}

/** Dibuja el coche en su propio lienzo, desde cualquier lado y con la inclinación del mapa. */
export function createCarCanvas(canvas: HTMLCanvasElement): CarCanvas {
  const gl = canvas.getContext('webgl2', { depth: false, stencil: false, antialias: false })
  const loaded = new Set<number>()
  let place: ((name: string) => WebGLUniformLocation | null) | null = null
  /** Si la tablet corta los gráficos hay que cargarlo todo otra vez: lo pedido antes ya no vale. */
  let life = 0
  let nearAsked = false
  let lastDrawn = ''

  const load = async (sheet: { unit: number; file: string }) => {
    const mine = life
    const image = new Image()
    image.src = `${import.meta.env.BASE_URL}${sheet.file}`
    try {
      await image.decode()
    } catch {
      window.setTimeout(() => { if (mine === life) void load(sheet) }, RETRY_MS)
      return
    }
    if (!gl || mine !== life || gl.isContextLost()) return
    const isHeight = sheet.unit === HEIGHTS.unit
    gl.activeTexture(gl.TEXTURE0 + sheet.unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isHeight ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR)
    if (!isHeight) gl.generateMipmap(gl.TEXTURE_2D)
    loaded.add(sheet.unit)
    lastDrawn = ''
    api.onChange?.()
  }

  const start = () => {
    const program = gl && buildProgram(gl)
    if (!program) return
    gl.useProgram(program)
    const places = new Map<string, WebGLUniformLocation | null>()
    place = (name) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name))
      return places.get(name) ?? null
    }
    gl.uniform1i(place('all'), ALL.unit)
    gl.uniform1i(place('near'), NEAR.unit)
    gl.uniform1i(place('heights'), HEIGHTS.unit)
    gl.uniform2f(place('drawn'), ...direction(CAR_PITCH_DEG))
    void load(ALL)
    void load(HEIGHTS)
  }
  const forget = () => {
    life += 1
    loaded.clear()
    nearAsked = false
    place = null
  }
  const lost = (event: Event) => {
    // Sin esto el navegador no devuelve los gráficos.
    event.preventDefault()
    forget()
    api.onChange?.()
  }

  const api: CarCanvas = {
    get ready() { return loaded.has(ALL.unit) && loaded.has(HEIGHTS.unit) },
    onChange: null,
    draw(relativeDeg, mapPitchDeg, sidePx) {
      if (!gl || !place || !api.ready) return
      const side = Math.min(MAX_SIDE_PX, Math.max(16, Math.round(sidePx)))
      const sharp = needsSharpCar(side)
      if (sharp && !nearAsked) {
        nearAsked = true
        void load(NEAR)
      }
      const key = `${relativeDeg.toFixed(2)} ${mapPitchDeg.toFixed(2)} ${side}`
      if (key === lastDrawn) return
      lastDrawn = key
      const needed = Math.ceil(side / SIDE_STEP_PX) * SIDE_STEP_PX
      if (canvas.width < needed || canvas.width > needed * 2) canvas.width = canvas.height = needed
      // Cada punto del lienzo es uno de la pantalla: si no, el navegador lo reescala y lo emborrona.
      canvas.style.transform = `scale(${canvas.width / side})`
      const { views, mixing, pitchDeg, leanDeg } = carOnScreen(relativeDeg, mapPitchDeg)
      const { turns, heightTiles, tiles } = viewUniforms(views, sharp && loaded.has(NEAR.unit))
      // Medio nivel más nítido de lo normal: el coche se ve pequeño y tiene mucho detalle.
      const detail = ({ tilePx }: { tilePx: number }) => Math.min(3, Math.max(0, Math.log2(tilePx / side) - .5))
      gl.viewport(0, canvas.height - side, side, side)
      gl.uniform1f(place('side'), side)
      gl.uniform1f(place('bottom'), canvas.height - side)
      gl.uniform1f(place('mixing'), mixing)
      gl.uniform2f(place('shown'), ...direction(pitchDeg))
      gl.uniform2f(place('lean'), ...direction(leanDeg))
      gl.uniform2f(place('lods'), detail(ALL), detail(NEAR))
      gl.uniform2fv(place('turns'), turns)
      gl.uniform2fv(place('heightTiles'), heightTiles)
      gl.uniform3fv(place('tiles'), tiles)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    remove() {
      forget()
      api.onChange = null
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', start)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
  // Los lienzos nacen de 300 × 150 y este tiene que ser cuadrado.
  canvas.width = canvas.height = SIDE_STEP_PX
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', start)
  start()
  return api
}
