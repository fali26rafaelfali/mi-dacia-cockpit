import type { Mesh, TileMesh } from './buildingShapes'

/** Lo que se le pide al proceso de los edificios. */
export type BuildingRequest =
  | { type: 'sheet'; light: string; kind: string; columns: number; layers: number }
  | {
    type: 'tile'; key: string; x: number; y: number; url: string
    /** Relieve de la misma zona; sin él el terreno se toma como llano. */
    reliefUrl: string | null
    /** Alturas ya medidas en el mapa, por si el relieve no se pudo descargar. */
    grid?: Float32Array
  }
  | { type: 'detail'; key: string; chunk: number; y: number }

export type BuildingReply =
  | { type: 'sheet'; pixels: Uint8Array; size: number; layers: number }
  | ({ type: 'tile'; key: string; buildings: number } & TileMesh)
  | ({ type: 'detail'; key: string; chunk: number } & Mesh)
  /** El proceso ya no guarda esa tesela: hay que volver a pedirla. */
  | { type: 'forgotten'; key: string }
  | { type: 'no-relief'; key: string }
  | { type: 'failed'; key: string | null; reason: string }
