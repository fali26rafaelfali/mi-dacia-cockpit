import type { Grid, Mesh, Zone } from './mountainMesh'
import type { ReliefLight } from './reliefPaint'
import type { Coordinate } from './types'

/** De dónde salen las teselas, con {z}, {x} e {y} por rellenar. Sin `ground` no se sabe qué hay sembrado o construido. */
export interface ReliefSources {
  heights: string
  ground: string | null
  /** Color de día del suelo sin nada encima, para que lo llano de lejos sea como lo llano de cerca. */
  plain: string
}

/** Lo que se le pide al proceso del relieve. */
export type ReliefRequest =
  | { type: 'slope'; id: number; zoom: number; x: number; y: number; size: number; light: ReliefLight; sources: ReliefSources }
  | { type: 'cancel'; id: number }
  | { type: 'mountains'; coordinate: Coordinate; sources: ReliefSources }

/** Una cuadrícula lista para la tarjeta gráfica. */
export interface MountainGrid extends Mesh {
  grid: Grid
  /** Color natural y, en el cuarto valor, cuánta agua hay. */
  colours: Uint8Array<ArrayBuffer>
  /** Inclinación hacia el este y el sur, vaguadas, y dónde hay casas. */
  shapes: Uint8Array<ArrayBuffer>
  pixels: number
}

export type ReliefReply =
  /** Sin imagen: una zona llana, donde no hay nada que pintar. */
  | { type: 'slope'; id: number; image: ImageBitmap | null }
  | { type: 'no-slope'; id: number; reason: string }
  | { type: 'mountains'; zone: Zone; wide: MountainGrid; close: MountainGrid; bytes: number }
  | { type: 'no-mountains'; reason: string }
