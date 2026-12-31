import { CARS, carImage, type CarId } from '../../core/cars'
import { CAR_FRAMES, CAR_PITCH_DEG, carOnScreen, LANDSCAPE_PITCH_DEG, type CarView } from './followCamera'

/** Antes de ajustarlo al carril, 4,7 m del coche son 160 px. Lo mismo para todos: al lado de otro, cada uno se ve como es de grande. */
export const carPx = (metres: number) => 160 * metres / 4.7
/** Ancho del Dacia, que es el que se ajusta al carril. */
export const CAR_BODY_PX = carPx(1.85)

/**
 * El mapa normal y Paisaje tienen cada uno sus vistas, hechas con su inclinación. Con un solo juego, en Paisaje
 * había que deformarlas tanto que los retrovisores salían retorcidos y separados de la puerta.
 */
const VIEW_SETS = [{ pitchDeg: CAR_PITCH_DEG, suffix: '' }, { pitchDeg: LANDSCAPE_PITCH_DEG, suffix: '-paisaje' }]
const LANDSCAPE_FROM_DEG = (CAR_PITCH_DEG + LANDSCAPE_PITCH_DEG) / 2

interface Sheet { unit: number; name: string; columns: number }
interface Loaded { texture: WebGLTexture; tilePx: number }
/** Todas las vistas, cada 5°. */
const ALL = { unit: 0, name: '3d', columns: 9, rows: 8 }
const ALL_TILE_PX = 320
/** Las de ir recto o girando hasta 25° a cada lado, a más del doble de resolución, para cuando se acerca el mapa. */
const NEAR = { unit: 1, name: 'near', columns: 4, rows: 3 }
const NEAR_REACH = 5
/** A qué altura está cada punto de cada vista: el blanco son 1,8 m. */
const HEIGHTS = { unit: 2, name: 'height', columns: 9, rows: 8 }
const HEIGHT_TOP_M = 1.8
/** Para subir una imagen a la gráfica sin tocar las que se están usando. */
const LOADING_UNIT = 3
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
 * cambio el coche se emborronaba. En una curva eso era un parpadeo. La altura se busca desde arriba: en un borde
 * manda lo que está más cerca del ojo, y empezando a media altura el techo salía mordido.
 *
 * Las vistas están hechas sin perspectiva. Aquí se les pone la del mapa, con `eye` metros del ojo al coche: de
 * cerca la calle se estrecha hacia el fondo, y sin ella el morro se veía más ancho que la parte de atrás.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D all, near, heights;
uniform float side, bottom, mixing, eye, frame;
uniform vec2 drawn, shown, lean, lods;
uniform vec2 turns[2], heightTiles[2];
uniform vec3 tiles[2];
out vec4 color;

vec4 look(vec2 point, vec2 turn, vec2 heightTile, vec3 tile) {
  vec2 at = vec2(.5);
  float height = ${HEIGHT_TOP_M};
  for (int round = 0; round < 7; round++) {
    float ground = (point.y * (1. - height * shown.x / eye) - height * shown.y) / (shown.x - point.y * shown.y / eye);
    float across = point.x * (1. + (ground * shown.y - height * shown.x) / eye);
    vec2 seen = vec2(across * turn.x - ground * turn.y, (across * turn.y + ground * turn.x) * drawn.x + height * drawn.y);
    at = clamp(vec2(.5 + seen.x / frame, .5 - seen.y / frame), .008, .992);
    height = mix(height, texture(heights, (heightTile + at) / vec2(${HEIGHTS.columns}, ${HEIGHTS.rows})).r * ${HEIGHT_TOP_M}, .75);
  }
  return tile.z > .5
    ? textureLod(near, (tile.xy + at) / vec2(${NEAR.columns}, ${NEAR.rows}), lods.y)
    : textureLod(all, (tile.xy + at) / vec2(${ALL.columns}, ${ALL.rows}), lods.x);
}

void main() {
  vec2 point = ((gl_FragCoord.xy - vec2(0., bottom)) / side - .5) * frame;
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
export const needsSharpCar = (sidePx: number) => sidePx > ALL_TILE_PX * .7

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
  /** Lado del recuadro del coche en App.css, antes de ajustarlo al carril. */
  readonly framePx: number
  /** Pasa a dibujar otro. Suelta las vistas del de antes: los dos a la vez son mucha memoria para la tablet. */
  setCar(car: CarId): void
  /** Avisa de que ha cambiado `ready` o de que han llegado las vistas nítidas. */
  onChange: (() => void) | null
  /** En píxeles reales de la pantalla: `sidePx` es el lado del recuadro y `eyePx`, lo que hay de la cámara al coche. */
  draw(relativeDeg: number, mapPitchDeg: number, sidePx: number, eyePx: number): void
  remove(): void
}

/** Dibuja el coche en su propio lienzo, desde cualquier lado y con la inclinación del mapa. */
export function createCarCanvas(canvas: HTMLCanvasElement, first: CarId): CarCanvas {
  let car = first
  const gl = canvas.getContext('webgl2', { depth: false, stencil: false, antialias: false })
  /** De cada juego de vistas, las imágenes ya cargadas y las pedidas. */
  const sets = VIEW_SETS.map(() => ({ textures: new Map<number, Loaded>(), asked: new Set<number>() }))
  let using = 0
  let wanted = 0
  let place: ((name: string) => WebGLUniformLocation | null) | null = null
  /** Si la tablet corta los gráficos hay que cargarlo todo otra vez: lo pedido antes ya no vale. */
  let life = 0
  let lastDrawn = ''

  const complete = (set: number) => sets[set].textures.has(ALL.unit) && sets[set].textures.has(HEIGHTS.unit)
  /** Dos juegos a la vez son mucha memoria para la tablet: solo se guarda el que se usa. */
  const drop = (set: number) => {
    for (const { texture } of sets[set].textures.values()) gl?.deleteTexture(texture)
    sets[set].textures.clear()
    sets[set].asked.clear()
  }

  const load = async (set: number, sheet: Sheet) => {
    const mine = life
    const image = new Image()
    image.src = carImage(`${CARS[car].images.views}-${sheet.name}${VIEW_SETS[set].suffix}`)
    try {
      await image.decode()
    } catch {
      window.setTimeout(() => { if (mine === life) void load(set, sheet) }, RETRY_MS)
      return
    }
    if (!gl || mine !== life || gl.isContextLost()) return
    if (set !== using && set !== wanted) { drop(set); return }
    const isHeight = sheet.unit === HEIGHTS.unit
    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + LOADING_UNIT)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isHeight ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR)
    if (!isHeight) gl.generateMipmap(gl.TEXTURE_2D)
    sets[set].textures.set(sheet.unit, { texture, tilePx: image.naturalWidth / sheet.columns })
    lastDrawn = ''
    api.onChange?.()
  }
  const ask = (set: number, sheet: Sheet) => {
    if (sets[set].asked.has(sheet.unit)) return
    sets[set].asked.add(sheet.unit)
    void load(set, sheet)
  }

  const askBoth = () => {
    ask(using, ALL)
    ask(using, HEIGHTS)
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
    askBoth()
  }
  const unload = () => {
    life += 1
    sets.forEach((_, set) => drop(set))
  }
  const forget = () => {
    unload()
    place = null
  }
  const lost = (event: Event) => {
    // Sin esto el navegador no devuelve los gráficos.
    event.preventDefault()
    forget()
    api.onChange?.()
  }

  const api: CarCanvas = {
    get ready() { return complete(using) },
    get framePx() { return carPx(CARS[car].frameM) },
    onChange: null,
    setCar(next) {
      if (next === car) return
      car = next
      unload()
      lastDrawn = ''
      // Sin gráficos no hay dónde cargarlas: se piden al recuperarlos.
      if (place) askBoth()
      api.onChange?.()
    },
    draw(relativeDeg, mapPitchDeg, sidePx, eyePx) {
      if (!gl || !place || !api.ready) return
      const side = Math.min(MAX_SIDE_PX, Math.max(16, Math.round(sidePx)))
      const sharp = needsSharpCar(side)
      wanted = mapPitchDeg > LANDSCAPE_FROM_DEG ? 1 : 0
      for (const sheet of sharp ? [ALL, HEIGHTS, NEAR] : [ALL, HEIGHTS]) ask(wanted, sheet)
      // Se cambia de juego cuando el otro está entero: si no, el coche desaparecería o se vería borroso un momento.
      if (wanted !== using && complete(wanted) && (!sharp || sets[wanted].textures.has(NEAR.unit))) {
        drop(using)
        using = wanted
        lastDrawn = ''
      }
      const { frameM } = CARS[car]
      const eyeM = eyePx / sidePx * frameM
      const key = `${relativeDeg.toFixed(2)} ${mapPitchDeg.toFixed(2)} ${side} ${eyeM.toFixed(1)}`
      if (key === lastDrawn) return
      lastDrawn = key
      const needed = Math.ceil(side / SIDE_STEP_PX) * SIDE_STEP_PX
      if (canvas.width < needed || canvas.width > needed * 2) canvas.width = canvas.height = needed
      // Cada punto del lienzo es uno de la pantalla: si no, el navegador lo reescala y lo emborrona.
      canvas.style.transform = `scale(${canvas.width / side})`
      const { textures } = sets[using]
      for (const [unit, { texture }] of textures) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, texture)
      }
      const { views, mixing, pitchDeg, leanDeg } = carOnScreen(relativeDeg, mapPitchDeg, VIEW_SETS[using].pitchDeg)
      const { turns, heightTiles, tiles } = viewUniforms(views, sharp && textures.has(NEAR.unit))
      // Medio nivel más nítido de lo normal: el coche se ve pequeño y tiene mucho detalle.
      const detail = ({ unit }: Sheet) => Math.min(3, Math.max(0, Math.log2((textures.get(unit)?.tilePx || side) / side) - .5))
      gl.viewport(0, canvas.height - side, side, side)
      gl.uniform1f(place('side'), side)
      gl.uniform1f(place('bottom'), canvas.height - side)
      gl.uniform1f(place('mixing'), mixing)
      gl.uniform1f(place('eye'), eyeM)
      gl.uniform1f(place('frame'), frameM)
      gl.uniform2f(place('drawn'), ...direction(VIEW_SETS[using].pitchDeg))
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
