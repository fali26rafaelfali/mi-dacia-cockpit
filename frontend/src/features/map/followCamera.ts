import type { Coordinate } from './types'
import { angleBetween } from './vehicleMotion'

export interface CameraPose {
  center: Coordinate
  zoom: number
  bearing: number
  pitch: number
  /** Margen superior en píxeles: baja el coche en la pantalla para ver más carretera por delante. */
  top: number
}

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value))
const radians = (degrees: number) => degrees * Math.PI / 180
const degrees = (angle: number) => angle * 180 / Math.PI

function interpolate(stops: readonly (readonly [number, number])[], value: number): number {
  const next = stops.findIndex(([stop]) => value <= stop)
  if (next === 0) return stops[0][1]
  if (next < 0) return stops[stops.length - 1][1]
  const [from, fromValue] = stops[next - 1]
  const [to, toValue] = stops[next]
  return fromValue + (toValue - fromValue) * (value - from) / (to - from)
}

/** Cuanto más rápido, más lejos se mira; al llegar a un giro se acerca para verlo bien. */
export function autoZoom(speedKph: number, maneuverM: number): number {
  const base = interpolate([[0, 19.3], [30, 19.1], [50, 18.7], [80, 18], [100, 17.4], [120, 17]], speedKph)
  const reachM = Math.max(140, speedKph / 3.6 * 9)
  return Math.min(19.5, base + .5 * clamp(1 - maneuverM / reachM, 0, 1))
}

/** Continua, sin escalones: acercar o alejar el mapa no puede dar tirones de inclinación. De lejos, plano. */
export const pitchForZoom = (zoom: number) => interpolate([[8, 0], [11, 25], [14, 45], [16.5, 56], [18, 58]], zoom)
/** En Paisaje se ve el horizonte, pero al alejarse también acaba plano. */
export const landscapePitch = (zoom: number) => interpolate([[8, 0], [11, 30], [14, LANDSCAPE_PITCH_DEG]], zoom)

/** De lejos ya no manda la calle: el mapa se pone derecho, con el norte arriba. Con margen, para que no dude. */
export const northUp = (zoom: number, was: boolean) => zoom < (was ? 13.2 : 12.6)

/** Lo que tapan del mapa el cartel de giro, los botones y las etiquetas, en píxeles. Arriba, con sitio para la chincheta del destino. */
export const COVERED = { top: 140, right: 90, bottom: 150, left: 50 }
/** Oeste, sur, este y norte. */
export type Box = readonly [number, number, number, number]
/** Península y Baleares. */
const SPAIN: Box = [-9.4, 35.95, 4.4, 43.85]
const WORLD_PX = 512
/** Una ruta corta no se mira de más cerca que esto. */
export const OVERVIEW_MAX_ZOOM = 15.8
/** Niveles de zoom en los que el centro pasa del coche a España entera. */
const FAR_LEVELS = 2

const toWorld = ([longitude, latitude]: Coordinate): [number, number] => [(longitude + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + radians(latitude) / 2)) / Math.PI) / 2]
const fromWorld = ([x, y]: [number, number]): Coordinate => [x * 360 - 180, degrees(2 * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - Math.PI / 2)]

export interface FarView { center: Coordinate; zoom: number }

export const boxAround = (places: readonly Coordinate[]): Box =>
  places.reduce<Box>(([west, south, east, north], [x, y]) => [Math.min(west, x), Math.min(south, y), Math.max(east, x), Math.max(north, y)], [180, 90, -180, -90])

/** Desde dónde se ve esa zona entera, con el norte arriba, en lo que dejan libre los botones. */
export function fitBox([west, south, east, north]: Box, width: number, height: number, covered = COVERED, maxZoom = Number.POSITIVE_INFINITY): FarView {
  const [left, bottom] = toWorld([west, south])
  const [right, top] = toWorld([east, north])
  const pixels = Math.min(WORLD_PX * 2 ** maxZoom, Math.max(100, width - covered.left - covered.right) / (right - left), Math.max(100, height - covered.top - covered.bottom) / (bottom - top))
  return {
    zoom: Math.log2(pixels / WORLD_PX),
    center: fromWorld([(left + right - (covered.left - covered.right) / pixels) / 2, (top + bottom - (covered.top - covered.bottom) / pixels) / 2]),
  }
}

/** La ruta entera. «Centrar» taparía el coche o el destino: se le deja sitio al lado o por encima, lo que menos aleje. */
export function routeView(box: Box, width: number, height: number): FarView {
  const [above, beside] = [{ ...COVERED, bottom: 200 }, { ...COVERED, right: 175 }].map((covered) => fitBox(box, width, height, covered, OVERVIEW_MAX_ZOOM))
  return above.zoom > beside.zoom ? above : beside
}

/** Lo más lejos que se llega al alejar: España entera, y también la ruta y el coche si salen de ella. */
export const farthestView = (route: Box, car: Coordinate, width: number, height: number): FarView =>
  fitBox(boxAround([[SPAIN[0], SPAIN[1]], [SPAIN[2], SPAIN[3]], [route[0], route[1]], [route[2], route[3]], car]), width, height)

/** Dónde mira el mapa: al coche y, al alejarse del todo, a España entera. El coche no se sale de la pantalla. */
export function farCenter(car: Coordinate, zoom: number, far: FarView): Coordinate {
  const share = clamp(1 - (zoom - far.zoom) / FAR_LEVELS, 0, 1)
  if (share === 0) return car
  const [from, to] = [toWorld(car), toWorld(far.center)]
  return fromWorld([from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share])
}

/** Paso suave de una vista a otra que acaba justo en el coche aunque siga moviéndose. */
export function blendCamera(from: CameraPose, to: CameraPose, progress: number): CameraPose {
  const linear = clamp(progress, 0, 1)
  const amount = linear < .5 ? 2 * linear ** 2 : 1 - (2 - 2 * linear) ** 2 / 2
  const mix = (a: number, b: number) => a + (b - a) * amount
  const zoom = mix(from.zoom, to.zoom)
  // La distancia en pantalla al coche baja de forma uniforme: al acercar mucho no se sale del mapa.
  const centerAmount = clamp(1 - (1 - amount) / 2 ** (zoom - from.zoom), 0, 1)
  return {
    center: [
      from.center[0] + (to.center[0] - from.center[0]) * centerAmount,
      from.center[1] + (to.center[1] - from.center[1]) * centerAmount,
    ],
    zoom,
    bearing: from.bearing + angleBetween(from.bearing, to.bearing) * amount,
    pitch: mix(from.pitch, to.pitch),
    top: mix(from.top, to.top),
  }
}

/** Vistas del coche dando la vuelta entera, cada una 5° más a la derecha. */
export const CAR_FRAMES = 72
/** Inclinación con la que se hicieron esas vistas: la que lleva el mapa circulando por ciudad. */
export const CAR_PITCH_DEG = 58
export const LANDSCAPE_PITCH_DEG = 72
/** Más allá, las vistas no enseñan lo que habría que ver y el coche saldría estirado. */
const LESS_PITCH_DEG = 23
const MORE_PITCH_DEG = 8

/** Hacia dónde se ve en la pantalla algo que apunta a `facingDeg` sobre el suelo inclinado. */
const directionOnScreen = (facingDeg: number, pitchDeg: number) => degrees(Math.atan2(Math.sin(radians(facingDeg)), Math.cos(radians(facingDeg)) * Math.cos(radians(pitchDeg))))

export interface CarView {
  frame: number
  /** Lo que hay que girar sobre el suelo el coche de esa vista para que apunte justo hacia donde va. */
  turnDeg: number
}

export interface CarOnScreen {
  /** Hacia dónde apunta en la pantalla. Con el mapa inclinado, una calle a 45° se ve a unos 60°. */
  directionDeg: number
  pitchDeg: number
  /** Lo que se endereza en la pantalla si el mapa está más tumbado de lo que admiten las vistas. */
  leanDeg: number
  views: [CarView, CarView]
  /** Cuánto hay de la segunda vista, de 0 a 1. */
  mixing: number
}

/** Qué cara del coche se ve: las dos vistas vecinas y cuánto hay de cada una. `viewsPitchDeg` es con la que se hicieron. */
export function carOnScreen(relativeDeg: number, mapPitchDeg: number, viewsPitchDeg = CAR_PITCH_DEG): CarOnScreen {
  const step = 360 / CAR_FRAMES
  // Las millonésimas evitan que en recta, a 0° clavados, el redondeo elija la vista anterior.
  const first = Math.floor(relativeDeg / step + 1e-6)
  const turnDeg = relativeDeg - first * step
  const frame = (index: number) => (index % CAR_FRAMES + CAR_FRAMES) % CAR_FRAMES
  const directionDeg = directionOnScreen(relativeDeg, mapPitchDeg)
  const pitchDeg = clamp(mapPitchDeg, viewsPitchDeg - LESS_PITCH_DEG, viewsPitchDeg + MORE_PITCH_DEG)
  return {
    directionDeg, pitchDeg,
    leanDeg: angleBetween(directionOnScreen(relativeDeg, pitchDeg), directionDeg),
    views: [{ frame: frame(first), turnDeg }, { frame: frame(first + 1), turnDeg: turnDeg - step }],
    mixing: clamp(turnDeg / step, 0, 1),
  }
}
