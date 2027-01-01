import type { Map as MapLibreMap } from 'maplibre-gl'
import { atNight } from './landscapeLight'

/** Dibujos que se repiten sin que se note la junta: el asfalto y lo que cubre las isletas de las rotondas. */

const SIZE = 256

/** Azar fijo entre 0 y 1: el dibujo sale siempre igual. */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => (state = state * 16_807 % 2_147_483_647) / 2_147_483_647
}

/** Manchas suaves de -1 a 1 que casan por los bordes. `cells`: cuántas caben de lado a lado. */
export function patches(size: number, cells: number, seed: number): Float32Array {
  const random = randomFrom(seed)
  const grid = Float32Array.from({ length: cells * cells }, () => random() * 2 - 1)
  const smooth = (value: number) => value * value * (3 - 2 * value)
  return Float32Array.from({ length: size * size }, (_, index) => {
    const x = index % size * cells / size
    const y = Math.floor(index / size) * cells / size
    const [left, top] = [Math.floor(x), Math.floor(y)]
    const [fx, fy] = [smooth(x - left), smooth(y - top)]
    const at = (column: number, row: number) => grid[row % cells * cells + column % cells]
    const upper = at(left, top) + (at(left + 1, top) - at(left, top)) * fx
    const lower = at(left, top + 1) + (at(left + 1, top + 1) - at(left, top + 1)) * fx
    return upper + (lower - upper) * fy
  })
}

interface Layer { cells: number; strength: number }

const sum = (layers: readonly Layer[], seed: number) => {
  const parts = layers.map(({ cells }, index) => patches(SIZE, cells, seed + index * 101))
  return (index: number) => parts.reduce((total, part, layer) => total + part[index] * layers[layer].strength, 0)
}

const ASPHALT = 'asfalto-grano'

/**
 * El asfalto de verdad es casi liso: cambia poco a poco de tono y su grano solo se adivina. El dibujo es más alto
 * que cualquier calle en pantalla: si fuera menor, MapLibre lo estiraría a lo ancho y las motas saldrían enormes.
 */
export function addAsphalt(map: MapLibreMap): string | null {
  if (!map.hasImage(ASPHALT)) {
    const tone = sum([{ cells: 5, strength: 9 }, { cells: 13, strength: 5 }, { cells: SIZE, strength: 7 }], 7)
    const data = new Uint8ClampedArray(SIZE * SIZE * 4)
    for (let index = 0; index < SIZE * SIZE; index += 1) {
      const value = tone(index)
      data.fill(value > 0 ? 255 : 0, index * 4, index * 4 + 3)
      data[index * 4 + 3] = Math.abs(value)
    }
    map.addImage(ASPHALT, { width: SIZE, height: SIZE, data })
  }
  return map.hasImage(ASPHALT) ? ASPHALT : null
}

export type Cover = 'cesped' | 'gravilla' | 'tierra'

const COVERS: Record<Cover, { from: string; to: string; layers: Layer[] }> = {
  // Hierba segada: rodales más secos y briznas.
  cesped: { from: '#647f3c', to: '#a3b06a', layers: [{ cells: 4, strength: .22 }, { cells: 11, strength: .2 }, { cells: 64, strength: .28 }, { cells: 128, strength: .3 }] },
  // Grava clara, de grano bien visible.
  gravilla: { from: '#8f7f69', to: '#d3c5ab', layers: [{ cells: 5, strength: .15 }, { cells: 85, strength: .5 }, { cells: 128, strength: .45 }] },
  // Corteza de pino, la que se pone al pie de las plantas.
  tierra: { from: '#4b3526', to: '#8c6a4e', layers: [{ cells: 7, strength: .2 }, { cells: 51, strength: .45 }, { cells: 128, strength: .5 }] },
}

export const coverImage = (cover: string, night: boolean) => `isla-${cover}${night ? '-noche' : ''}`

export function addCovers(map: MapLibreMap): void {
  Object.entries(COVERS).forEach(([cover, { from, to, layers }], order) => {
    if (map.hasImage(coverImage(cover, false))) return
    const tone = sum(layers, 31 + order * 977)
    for (const night of [false, true]) {
      const [a, b] = [from, to].map((colour) => night ? atNight(colour) : colour).map((colour) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)))
      const data = new Uint8ClampedArray(SIZE * SIZE * 4)
      for (let index = 0; index < SIZE * SIZE; index += 1) {
        const amount = Math.min(1, Math.max(0, .5 + tone(index)))
        for (let part = 0; part < 3; part += 1) data[index * 4 + part] = a[part] + (b[part] - a[part]) * amount
        data[index * 4 + 3] = 255
      }
      map.addImage(coverImage(cover, night), { width: SIZE, height: SIZE, data })
    }
  })
}
