import type { Vec3 } from './rainMotion'
import { CABIN } from './seatView'

/**
 * Los limpiaparabrisas del interior del coche. Las medidas, en metros, son las de modelo-coche/cabina/cabina.py: x a la
 * derecha, y hacia delante, z arriba. La capa de la lluvia los mueve y Cabin.tsx los pone en su sitio: así van a la vez
 * que las gotas del cristal, que cada escobilla borra a su paso.
 */

export const EYE: Vec3 = [-.37, -.30, 1.25]
/** El cristal: dónde empieza, lo que se echa hacia atrás y sube por metro, y lo que se curva hacia los lados. */
export const GLASS = { y: 1.018, z: 1.052, back: .909, up: .416, bend: .1, height: .92, halfWidth: .74 }
/** Dónde gira cada escobilla y lo que mide. */
export const BLADES = [{ x: -.6, length: .62 }, { x: -.04, length: .59 }] as const
/** Ángulo sobre el borde de abajo del cristal en reposo, y lo que recorren hasta quedar de pie. */
export const REST_RAD = .064
export const SWEEP_RAD = 1.48
const THICK_M = .013

/** Lo que tarda en subir, y lo que espera abajo entre pasada y pasada, con llovizna y con lluvia fuerte. */
const HALF_S = { drizzle: .68, heavy: .46 }
const WAIT_S = 4.5
/** Con esta fuerza ya no paran abajo. */
const STEADY = .62
/** Menos no moja el cristal. */
const WORTH_WIPING = .08
/** Tanto rato sin pasar ya es como no haber pasado. */
const LONGEST = 60

export class Wipers {
  /** Medias pasadas desde que empezó esta: de 0 a 1 sube, de 1 a 2 baja, y luego espera abajo. */
  phase = LONGEST
  /** Lo que duró la anterior entera, con su espera, y cuántas van. */
  before = LONGEST
  count = 0
  halfS = HALF_S.drizzle
  private waitS = 0

  /** Una imagen más. Si deja de llover acaban la pasada: nunca se quedan a medias. */
  step(dt: number, strength: number): void {
    this.phase = Math.min(LONGEST, this.phase + dt / this.halfS)
    const whole = 2 + this.waitS / this.halfS
    if (strength < WORTH_WIPING || this.phase < whole) return
    this.before = this.phase
    // Lo que se pasa de una pasada es de la siguiente, para que el ritmo no dependa de las imágenes por segundo.
    this.phase = Math.min(this.phase - whole, dt / this.halfS)
    this.count = (this.count + 1) % 1_000
    const steady = Math.min(1, strength / STEADY)
    this.halfS = HALF_S.drizzle + (HALF_S.heavy - HALF_S.drizzle) * Math.max(0, (strength - STEADY) / (1 - STEADY))
    this.waitS = WAIT_S * (1 - steady)
  }

  park(): void {
    this.phase = this.before = LONGEST
    this.waitS = 0
  }

  get moving(): boolean {
    return this.phase < 2
  }

  /** Lo que se han levantado, en radianes. */
  get angle(): number {
    return this.moving ? (1 - Math.cos(Math.PI * this.phase)) / 2 * SWEEP_RAD : 0
  }
}

/** Un punto del cristal: x del coche y metros cristal arriba. */
const onGlass = (x: number, up: number): Vec3 => [x, GLASS.y - GLASS.bend * x * x - GLASS.back * up, GLASS.z + GLASS.up * up]
const minus = (a: Vec3, b: Vec3) => a.map((value, axis) => value - b[axis]) as Vec3
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/** Lo que miran los ojos a la derecha: coseno y seno. Es una función porque seatView.ts, por el camino, carga este archivo. */
export const yaw = (): [cos: number, sin: number] => [Math.cos(CABIN.yawDeg * Math.PI / 180), Math.sin(CABIN.yawDeg * Math.PI / 180)]

/** Lo que queda a la derecha, arriba y al fondo de los ojos. */
function seen([x, y, z]: Vec3): Vec3 {
  const [cos, sin] = yaw()
  return [x * cos - y * sin, z, x * sin + y * cos]
}

/** Dónde se ve la escobilla, como las demás superficies del interior: para `placeOn`. */
export function bladePlace({ x, length }: { x: number; length: number }, angle: number): number[] {
  const turn = REST_RAD + angle
  const pivot = onGlass(x, 0)
  const along = minus(onGlass(x + Math.cos(turn) * length, Math.sin(turn) * length), pivot)
  const middle = pivot.map((value, axis) => value + along[axis] / 2 - EYE[axis]) as Vec3
  // Es redonda: enseña siempre el mismo grueso, se mire desde donde se mire.
  const side = cross(middle, along)
  const size = Math.hypot(...side)
  const across = side.map((value) => value / size * THICK_M) as Vec3
  const [start, u, v] = [seen(minus(pivot, EYE).map((value, axis) => value - across[axis] / 2) as Vec3), seen(along), seen(across)]
  const column = ([right, high, deep]: Vec3) => [.5 * deep + CABIN.focal * right, CABIN.horizon * deep - CABIN.focal * 16 / 9 * high, deep]
  const [o, a, b] = [column(start), column(u), column(v)].map((values) => values.map((value) => value / start[2]))
  return [a[0], b[0], o[0], a[1], b[1], o[1], a[2], b[2]]
}

const watching = new Set<(angle: number) => void>()
let shown = 0

/** Avisa de dónde están las escobillas en cada imagen. Devuelve cómo dejar de escuchar. */
export function watchWipers(move: (angle: number) => void): () => void {
  watching.add(move)
  move(shown)
  return () => { watching.delete(move) }
}

export function moveWipers(angle: number): void {
  if (angle === shown) return
  shown = angle
  watching.forEach((move) => move(angle))
}
