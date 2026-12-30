import type { Map as MapLibreMap } from 'maplibre-gl'

/** 3: todo. 2: sin el relieve de cerca. 1: además, sin sombras ni pretiles. 0: volúmenes con su color, sin fachadas. */
export type DrawQuality = 0 | 1 | 2 | 3

const shared = new WeakMap<MapLibreMap, ReturnType<typeof createDrawQuality>>()

/** La misma para todo lo que se dibuja en un mapa. La miden los edificios; las demás capas solo preguntan el nivel. */
export function mapQuality(map: MapLibreMap): ReturnType<typeof createDrawQuality> {
  const quality = shared.get(map) ?? createDrawQuality()
  shared.set(map, quality)
  return quality
}

const SAMPLE = 45
/** Tiempo medio por imagen a partir del cual se baja de cada nivel. */
const TOO_SLOW_MS = {
  /** No llega a 60 por segundo: se quitan los adornos, primero los que más cuestan. */
  3: 23,
  2: 23,
  /** Ni siquiera aguanta 30, que es a lo que va el mapa cuando no puede con 60. */
  1: 40,
} as const
/** Muestras lentas seguidas: un tirón suelto no cuenta. */
const PATIENCE = 3
/** Tras una pausa así el mapa estaba quieto u oculto, no lento. */
const PAUSE_MS = 250

/**
 * Aligera los edificios si la tablet no puede con ellos. Solo baja: subir y bajar cada poco se notaría
 * más que dejarlos sencillos.
 */
export function createDrawQuality(start: DrawQuality = 3): { level(): DrawQuality; frame(now: number, busy: boolean): void } {
  let level = start
  let last = Number.NEGATIVE_INFINITY
  let since = 0
  let frames = 0
  let slow = 0
  return {
    level: () => level,
    /** `busy`: se están cargando edificios, así que lo que tarde no cuenta. */
    frame(now, busy) {
      const gap = now - last
      last = now
      if (gap > PAUSE_MS || busy) { frames = 0; return }
      if (frames === 0) since = now - gap
      frames += 1
      if (frames < SAMPLE || level === 0) return
      frames = 0
      slow = (now - since) / SAMPLE > TOO_SLOW_MS[level] ? slow + 1 : 0
      if (slow < PATIENCE) return
      level = (level - 1) as DrawQuality
      slow = 0
    },
  }
}
