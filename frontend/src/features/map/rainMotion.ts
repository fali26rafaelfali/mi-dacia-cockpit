import type { DrawQuality } from './drawQuality'

/**
 * Cómo cae la lluvia, sin saber nada de cómo se dibuja. Las gotas llenan un cubo de aire delante de la cámara que se
 * repite: al avanzar, las que se quedan atrás vuelven a entrar por delante, y ninguna se mueve con el coche.
 */

export type Vec3 = [x: number, y: number, z: number]

/** Lado del cubo visto desde el asiento, en metros. Desde más lejos todo crece en proporción: cubo, gotas y caída. */
export const SEAT_CUBE_M = 18
const CUBE_REACH = 1.15
const LARGEST_M = 1_400
/** Metros por segundo a los que cae una gota y un copo. */
const FALL_MPS = 8.5
const SNOW_MPS = 1.5
/** Lo que se queda la imagen en el ojo: de ahí sale el largo del trazo. */
const EXPOSURE_S = .034
/** Desde lejos el coche apenas mueve el cubo. Así también se ve que cae más de lado cuanto más corre. */
const PUSHED = .4
/** Un salto así entre dos imágenes es un cambio de vista, no el coche que avanza. */
const JUMP_PARTS = .6

export const cubeSize = (reachM: number, seat: boolean) => seat ? SEAT_CUBE_M : Math.min(LARGEST_M, Math.max(SEAT_CUBE_M, reachM * CUBE_REACH))

/** Gotas que se dibujan a la vez con toda la fuerza. */
const DROPS: Record<DrawQuality, number> = { 0: 900, 1: 1_800, 2: 3_600, 3: 5_500 }
const SPLASHES: Record<DrawQuality, number> = { 0: 0, 1: 120, 2: 260, 3: 420 }
/** Cortinas del fondo, una detrás de otra. */
const SHEETS: Record<DrawQuality, number> = { 0: 3, 1: 4, 2: 6, 3: 8 }
/** Gotas en el parabrisas. */
const BEADS: Record<DrawQuality, number> = { 0: 120, 1: 260, 2: 420, 3: 560 }

export const MOST_DROPS = DROPS[3]
export const rainAmount = (strength: number, level: DrawQuality) => ({
  drops: Math.round(DROPS[level] * strength ** .95), splashes: Math.round(SPLASHES[level] * strength), sheets: SHEETS[level], beads: Math.round(BEADS[level] * strength ** .7),
})

const wrap = (value: number) => value - Math.floor(value)
const toward = (from: number, to: number, dt: number, seconds: number) => from + (to - from) * (1 - Math.exp(-dt / seconds))

export interface Step {
  dt: number
  sizeM: number
  /** Lo que se ha movido el centro del cubo y el coche desde la imagen anterior: este, sur y arriba, en metros. */
  moved: Vec3
  car: Vec3
  /** Hacia dónde sopla, en metros por segundo: este y sur. */
  wind: readonly [east: number, south: number]
  snow: boolean
  timeS: number
}

export class RainMotion {
  /** Cuánto se ha corrido el dibujo de las gotas y el de las salpicaduras, en partes de su cubo: de 0 a 1. */
  readonly drops: Vec3 = [0, 0, 0]
  readonly ground: Vec3 = [0, 0, 0]
  /** De la cola a la cabeza de una gota, en metros. */
  readonly trail: Vec3 = [0, 0, -1]
  private readonly camera: Vec3 = [0, 0, 0]
  private readonly speed: Vec3 = [0, 0, 0]

  /** Una imagen más. `groundM` es el lado del trozo de suelo que se salpica. */
  step({ dt, sizeM, moved, car, wind, snow, timeS }: Step, groundM: number): void {
    const jumped = dt <= 0 || Math.hypot(...moved) > sizeM * JUMP_PARTS
    const scale = sizeM / SEAT_CUBE_M
    for (let axis = 0; axis < 3; axis += 1) {
      if (!jumped) {
        this.camera[axis] = toward(this.camera[axis], moved[axis] / dt, dt, .2)
        this.speed[axis] = toward(this.speed[axis], Math.abs(car[axis]) / dt > 80 ? 0 : car[axis] / dt, dt, .5)
      }
      // Los copos revolotean; las gotas caen a plomo, empujadas por el viento.
      const drift = axis === 2 ? 0 : wind[axis] * (snow ? .8 : .5) + (snow ? Math.sin(timeS * .9 + axis * 1.7) * .5 : 0)
      const fall = axis === 2 ? -(snow ? SNOW_MPS : FALL_MPS) : 0
      const pushed = axis === 2 ? 0 : this.speed[axis] * PUSHED * Math.max(0, 1 - 1 / scale)
      const velocity = (drift + fall - pushed) * scale
      if (!jumped) {
        this.drops[axis] = wrap(this.drops[axis] + (velocity * dt - moved[axis]) / sizeM)
        this.ground[axis] = wrap(this.ground[axis] - moved[axis] / groundM)
      }
      this.trail[axis] = (velocity - this.camera[axis]) * EXPOSURE_S
    }
  }
}

/** Radios de las cortinas de lluvia del fondo, de lejos a cerca. */
export function sheetRadii(nearM: number, farM: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => farM * (nearM / farM) ** (count === 1 ? 0 : index / (count - 1)))
}

/** Lo que tapa cada cortina con toda el agua: la parte del camino que le toca a cada una. */
export function sheetAlpha(radii: readonly number[], perKm: number): number[] {
  return radii.map((radius, index) => {
    const nearer = radii[index + 1] ?? radius * radius / (radii[index - 1] ?? radius * 2)
    return 1 - Math.exp(-Math.max(0, radius - nearer) / 1_000 * perKm)
  })
}

/** Lo que pesa no saber nada de un sitio. */
export const UNASKED = .12

/** Cuánto llueve en un sitio según los puntos de la previsión. Fuera de la ruta se va perdiendo: allí no se ha preguntado. */
export function densityAt(spots: readonly (readonly [x: number, y: number, strength: number])[], x: number, y: number, reachM: number): number {
  let [rain, total] = [0, UNASKED]
  for (const [spotX, spotY, strength] of spots) {
    const weight = Math.exp(-((spotX - x) ** 2 + (spotY - y) ** 2) / (2 * reachM ** 2))
    rain += weight * strength
    total += weight
  }
  return rain / total
}

/** El suelo se moja en unos segundos y tarda en secarse. */
export const wetter = (wetness: number, goal: number, dt: number) => toward(wetness, goal, dt, goal > wetness ? 6 : 45)
