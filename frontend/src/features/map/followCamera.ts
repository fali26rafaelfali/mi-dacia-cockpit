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

/** Continua, sin escalones: acercar o alejar el mapa no puede dar tirones de inclinación. */
export const pitchForZoom = (zoom: number) => interpolate([[11, 25], [14, 45], [16.5, 56], [18, 58]], zoom)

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
/** Inclinación con la que se hizo esa imagen. */
const CAR_PITCH_DEG = 50

const radians = (degrees: number) => degrees * Math.PI / 180
const degrees = (angle: number) => angle * 180 / Math.PI
/** Hacia dónde se ve en la pantalla algo que apunta a `facingDeg` sobre el suelo inclinado. */
const directionOnScreen = (facingDeg: number, pitchDeg: number) => degrees(Math.atan2(Math.sin(radians(facingDeg)), Math.cos(radians(facingDeg)) * Math.cos(radians(pitchDeg))))

export interface CarView {
  frame: number
  /** Lo que hay que girar esa vista para que apunte justo hacia donde va el coche. */
  turnDeg: number
  opacity: number
}

/**
 * Qué cara del coche se ve. Con el mapa inclinado, una calle a 45° se ve a unos 60° en la pantalla. Se
 * dibujan las dos vistas más cercanas y se funde una en la otra: al girar no se nota el cambio.
 */
export function carOnScreen(relativeDeg: number, pitchDeg: number): { directionDeg: number; views: [CarView, CarView] } {
  const directionDeg = directionOnScreen(relativeDeg, pitchDeg)
  const step = 360 / CAR_FRAMES
  const facing = degrees(Math.atan2(Math.sin(radians(directionDeg)) * Math.cos(radians(CAR_PITCH_DEG)), Math.cos(radians(directionDeg)))) / step
  // Las centésimas evitan que en recta, a 0° clavados, el redondeo elija la vista anterior.
  const first = Math.floor(facing + 1e-6)
  const second = clamp((facing - first - .5) * 2 + .5, 0, 1)
  const view = (index: number, opacity: number): CarView => ({
    frame: (index + CAR_FRAMES) % CAR_FRAMES, turnDeg: angleBetween(directionOnScreen(index * step, CAR_PITCH_DEG), directionDeg), opacity,
  })
  return { directionDeg, views: [view(first, 1 - second), view(first + 1, second)] }
}
