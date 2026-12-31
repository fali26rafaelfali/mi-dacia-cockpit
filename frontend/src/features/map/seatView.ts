import type { Map as MapLibreMap } from 'maplibre-gl'
import { CARS, carImage, type CarId } from '../../core/cars'
import { showFromInside } from './landscape'
import { scaleRoute } from './routeLayers'
import { dressStreets } from './streetColours'
import type { Coordinate, DriveRoute } from './types'
import { moveCoordinate } from './vehicleMotion'

/** El mapa visto desde el asiento del conductor, con el interior del coche (hecho en Blender) por delante. */

/**
 * La cámara con la que modelo-coche/cabina/cabina.py hace la imagen del interior, en partes de ella. Es la misma en
 * todos los coches: el mapa y la lluvia se colocan con estas medidas.
 */
export const CABIN = {
  /** Lo que mira a la derecha del frente, para que quepa el salpicadero. */
  yawDeg: 6,
  horizon: .37,
  /** Distancia focal, en anchos de imagen. */
  focal: .555306,
  /** Lo más bajo que llega un cristal. */
  glassBottom: .7,
} as const

interface CabinPlaces {
  cluster: readonly number[]
  screen: readonly number[]
  wheel: readonly number[]
  /** El trozo de la imagen que ocupa el capó, que va aparte. */
  hood: { left: number; top: number; width: number; height: number }
}
const DACIA_PLACES: CabinPlaces = {
  cluster: [.21016, -.012178, .344579, .013445, .126654, .608621, .036339, -.027574],
  screen: [.133648, -.007485, .638044, -.002237, .139722, .575603, -.006045, -.014572],
  wheel: [.357219, -.105562, .276664, .022854, .444476, .580462, .061766, -.239026],
  hood: { left: 500, top: 421.875, width: 875, height: 78.125 },
}
/** Dónde van los relojes, la pantalla, el volante y el capó en cada interior: también lo da Blender al hacer la imagen. */
export const CABIN_PLACES: Record<CarId, CabinPlaces> = { dacia: DACIA_PLACES, kia: DACIA_PLACES, leon: DACIA_PLACES }
/** Tamaño al que se dibuja el interior antes de ajustarlo a la pantalla. */
export const CABIN_PX = { width: 1600, height: 900 }
/** En pantallas estrechas se ve un trozo: entre el volante y la pantalla central. */
const NARROW_FOCUS = .55
/** Si la pantalla es más ancha que la imagen se recorta más por abajo que por arriba. */
const CROP_TOP = .25

/** Desde aquí de cerca se ofrece entrar en el coche. */
export const SEAT_ZOOM = 18.3
/** Las calles se dibujan algo más anchas que en la realidad: con los ojos un poco más altos no se nota. */
const EYE_M = 1.4
const EYE_LEFT_M = .4
/** Distancia al punto que MapLibre toma como centro. Más lejos carga menos detalle; más cerca, corta lo próximo. */
const LOOK_M = 60
const METRES_PER_PIXEL = 78_271.517
const LEVEL_DEG = .05

/** Para que al entrar ya estén cargadas. */
export function preloadCabin(car: CarId): void {
  const { cabin, wheel, hood } = CARS[car].images
  for (const name of [cabin, wheel, hood]) new Image().src = carImage(name)
}

export interface Box { left: number; top: number; width: number; height: number }
export interface CabinLayout {
  image: Box
  /** Donde va el mapa: centrado en el punto de fuga y tapando todos los cristales. */
  map: Box
  fovDeg: number
}

export function cabinLayout(width: number, height: number): CabinLayout {
  const imageWidth = Math.max(width, height * CABIN_PX.width / CABIN_PX.height)
  const imageHeight = imageWidth * CABIN_PX.height / CABIN_PX.width
  const left = -Math.min(imageWidth - width, Math.max(0, imageWidth * NARROW_FOCUS - width / 2))
  const top = -(imageHeight - height) * CROP_TOP
  const vanishing = { x: left + imageWidth / 2, y: top + imageHeight * CABIN.horizon }
  const half = {
    x: Math.max(vanishing.x, width - vanishing.x),
    y: Math.max(vanishing.y, Math.min(height, top + imageHeight * CABIN.glassBottom) - vanishing.y),
  }
  return {
    image: { left, top, width: imageWidth, height: imageHeight },
    map: { left: vanishing.x - half.x, top: vanishing.y - half.y, width: half.x * 2, height: half.y * 2 },
    fovDeg: 2 * Math.atan(half.y / (CABIN.focal * imageWidth)) * 180 / Math.PI,
  }
}

/** Pone un elemento de ese tamaño sobre una superficie del interior, con su perspectiva. */
export function placeOn([a, b, c, d, e, f, g, h]: readonly number[], width: number, height: number): string {
  const { width: W, height: H } = CABIN_PX
  return `matrix3d(${[a * W / width, d * H / width, 0, g / width, b * W / height, e * H / height, 0, h / height, 0, 0, 1, 0, c * W, f * H, 0, 1].map((value) => Number(value.toFixed(8))).join(',')})`
}

/**
 * Igual, pero solo inclinado. Chrome 159 dibuja finísimas las líneas de un SVG en perspectiva, y los relojes y la pantalla
 * tienen tan poca que sin ella no se separan más de tres píxeles de su sitio.
 */
export function placeFlatOn([a, b, c, d, e, f, g, h]: readonly number[], width: number, height: number): string {
  const corner = (u: number, v: number) => {
    const depth = g * u + h * v + 1
    return [(a * u + b * v + c) / depth * CABIN_PX.width, (d * u + e * v + f) / depth * CABIN_PX.height]
  }
  const [topLeft, topRight, bottomLeft, bottomRight] = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)]
  const across = [0, 1].map((axis) => (topRight[axis] - topLeft[axis] + bottomRight[axis] - bottomLeft[axis]) / 2)
  const down = [0, 1].map((axis) => (bottomLeft[axis] - topLeft[axis] + bottomRight[axis] - topRight[axis]) / 2)
  const start = [0, 1].map((axis) => (topLeft[axis] + topRight[axis] + bottomLeft[axis] + bottomRight[axis]) / 4 - (across[axis] + down[axis]) / 2)
  return `matrix(${[across[0] / width, across[1] / width, down[0] / height, down[1] / height, ...start].map((value) => Number(value.toFixed(6))).join(',')})`
}

export interface SeatView {
  fovDeg: number
  heightPx: number
  /** Giro del volante, a la derecha en positivo. */
  onSteer(degrees: number): void
}

/** Cámara en los ojos del conductor. MapLibre la pide por el punto al que mira. */
export function seatCamera(car: Coordinate, headingDeg: number, groundM: number, slopeDeg: number, { fovDeg, heightPx }: Pick<SeatView, 'fovDeg' | 'heightPx'>) {
  // A 90 grados justos MapLibre no acierta a colocar los símbolos y llena la memoria en segundos.
  const pitch = 90 + (Math.abs(slopeDeg) < LEVEL_DEG ? LEVEL_DEG : slopeDeg)
  const bearing = headingDeg + CABIN.yawDeg
  const eye = moveCoordinate(car, headingDeg - 90, EYE_LEFT_M)
  const tilt = pitch * Math.PI / 180
  const center = moveCoordinate(eye, bearing, LOOK_M * Math.sin(tilt))
  const pixelsPerMetre = heightPx / 2 / Math.tan(fovDeg * Math.PI / 360) / LOOK_M
  return {
    center, bearing, pitch,
    elevation: groundM + EYE_M - LOOK_M * Math.cos(tilt),
    zoom: Math.log2(pixelsPerMetre * METRES_PER_PIXEL * Math.cos(center[1] * Math.PI / 180)),
  }
}

const WHEELBASE_M = 2.6
/** Vueltas de volante por cada grado de las ruedas. */
const STEERING_RATIO = 15.5
const MAX_STEER_DEG = 430

/** Lo que hay que girar el volante para una curva, en grados de rumbo por metro. */
export function steeringFor(degreesPerMetre: number): number {
  const wheels = Math.atan(degreesPerMetre * Math.PI / 180 * WHEELBASE_M) * 180 / Math.PI
  return Math.max(-MAX_STEER_DEG, Math.min(MAX_STEER_DEG, wheels * STEERING_RATIO))
}

const usual = new WeakMap<MapLibreMap, { maxPitch: number; fovDeg: number; restore: (() => void)[] }>()

/** Desde dentro sobran los rótulos, que saldrían flotando por delante de los ojos. */
function hideNames(map: MapLibreMap): (() => void)[] {
  const restore: (() => void)[] = []
  for (const layer of map.getStyle().layers) {
    const from = 'source-layer' in layer ? layer['source-layer'] : undefined
    if (!from) continue
    if (layer.type === 'symbol' && layer.layout?.visibility !== 'none') {
      map.setLayoutProperty(layer.id, 'visibility', 'none')
      restore.push(() => map.setLayoutProperty(layer.id, 'visibility', 'visible'))
    }
  }
  return restore
}

export function enterSeat(map: MapLibreMap, route: DriveRoute): void {
  if (usual.has(map)) return
  usual.set(map, { maxPitch: map.getMaxPitch(), fovDeg: map.getVerticalFieldOfView(), restore: hideNames(map) })
  dressStreets(map, { inside: true })
  map.setCenterClampedToGround(false)
  map.setMaxPitch(110)
  map.dragPan.disable()
  scaleRoute(map, route, true)
  showFromInside(map, true)
}

export function leaveSeat(map: MapLibreMap, route: DriveRoute): void {
  const before = usual.get(map)
  if (!before) return
  usual.delete(map)
  before.restore.forEach((undo) => undo())
  dressStreets(map, { inside: false })
  map.setVerticalFieldOfView(before.fovDeg)
  map.setMaxPitch(before.maxPitch)
  map.setCenterClampedToGround(true)
  map.dragPan.enable()
  scaleRoute(map, route, false)
  showFromInside(map, false)
}
