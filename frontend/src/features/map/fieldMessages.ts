import type { GroundTile } from './groundPatterns'
import type { Tier } from './fieldPlants'

/** Lo que se le pide al proceso del campo. */
export type FieldRequest =
  /** Dibujo del suelo de una tesela. */
  | { type: 'ground'; id: number; url: string; tile: GroundTile }
  | {
    type: 'plants'; id: number; tier: Tier; x: number; y: number; url: string
    /** Relieve de zoom 15: sus cuatro trozos, por filas. */
    relief: string[]
    /** Casillas de la tesela que hacen falta. */
    cells: number[]
    /** Punto desde el que se miden las plantas, en unidades Mercator, y cuántas son un metro. */
    anchor: { x: number; y: number; metre: number }
  }

export type FieldReply =
  | { type: 'ground'; id: number; image: ImageBitmap | null }
  /** `starts`: dónde empiezan las plantas de cada casilla, en el orden en que se pidieron, y el final. */
  | { type: 'plants'; id: number; data: Float32Array<ArrayBuffer>; starts: Uint32Array<ArrayBuffer> }
  | { type: 'failed'; id: number; reason: string }
