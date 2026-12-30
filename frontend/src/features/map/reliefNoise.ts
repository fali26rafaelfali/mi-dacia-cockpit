/**
 * Dibujos sin costuras con los que se pintan las laderas. Se hacen por código, siempre iguales, y los usan tanto
 * las teselas del relieve cercano como la tarjeta gráfica en las montañas del fondo.
 */

export const NOISE_SIZE = 256
/** Qué hay en cada color. */
export const PATCHES = 0
export const BUSHES = 1
export const CRACKS = 2
export const GRAIN = 3

export interface Noise {
  /** Tamaños cada vez menores, cuatro valores de 0 a 1 por punto: de lejos se usa la media y no centellea. */
  levels: Float32Array[]
}

export function dice(seed: number): () => number {
  let state = seed
  return () => {
    state = state + 0x6D2B79F5 | 0
    let value = Math.imul(state ^ state >>> 15, 1 | state)
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value
    return ((value ^ value >>> 14) >>> 0) / 4_294_967_296
  }
}

const ease = (value: number) => value * value * value * (value * (value * 6 - 15) + 10)

/** Manchas suaves de `cells` casillas por lado que casan por los bordes. */
function patches(cells: number, random: () => number): (x: number, y: number) => number {
  const grid = Float32Array.from({ length: cells * cells }, random)
  return (x, y) => {
    const [u, v] = [x / NOISE_SIZE * cells, y / NOISE_SIZE * cells]
    const [left, top] = [Math.floor(u), Math.floor(v)]
    const [across, down] = [ease(u - left), ease(v - top)]
    const [l, r, t, b] = [left % cells, (left + 1) % cells, top % cells * cells, (top + 1) % cells * cells]
    return (grid[t + l] * (1 - across) + grid[t + r] * across) * (1 - down) + (grid[b + l] * (1 - across) + grid[b + r] * across) * down
  }
}

/** Matas y copas: medias esferas repartidas sin orden, de tamaños distintos. */
function bushes(random: () => number): Float32Array {
  const out = new Float32Array(NOISE_SIZE * NOISE_SIZE)
  const across = 30
  const cell = NOISE_SIZE / across
  for (let index = 0; index < across * across; index += 1) {
    const [x, y] = [(index % across + random()) * cell, (Math.floor(index / across) + random()) * cell]
    const radius = cell * (.3 + .55 * random() ** 2.2)
    const high = .5 + .5 * random()
    // Cada mata, con su perfil: ninguna es redonda.
    const [turn, uneven] = [random() * 6.283, .12 + .2 * random()]
    if (random() < .42) continue
    for (let row = Math.floor(y - radius * 1.4); row <= y + radius * 1.4; row += 1) {
      for (let column = Math.floor(x - radius * 1.4); column <= x + radius * 1.4; column += 1) {
        const [dx, dy] = [column + .5 - x, row + .5 - y]
        const angle = Math.atan2(dy, dx)
        const away = Math.hypot(dx, dy) / radius / (1 + uneven * Math.sin(angle * 2 + turn) + uneven * .7 * Math.sin(angle * 5 - turn))
        if (away >= 1) continue
        const at = (row & NOISE_SIZE - 1) * NOISE_SIZE + (column & NOISE_SIZE - 1)
        out[at] = Math.max(out[at], high * Math.sqrt(1 - away * away))
      }
    }
  }
  return out
}

export function createNoise(seed = 36_170): Noise {
  const random = dice(seed)
  const soft = [4, 8, 16, 32, 64].map((cells) => patches(cells, random))
  const sharp = [6, 13, 27, 54].map((cells) => patches(cells, random))
  const fine = [64, 128].map((cells) => patches(cells, random))
  const round = bushes(random)
  let level = new Float32Array(NOISE_SIZE * NOISE_SIZE * 4)
  for (let y = 0, at = 0; y < NOISE_SIZE; y += 1) {
    for (let x = 0; x < NOISE_SIZE; x += 1, at += 4) {
      const smooth = soft.reduce((sum, layer, octave) => sum + layer(x, y) * .5 ** octave, 0) / 1.9375
      const ridges = sharp.reduce((sum, layer, octave) => sum + (1 - Math.abs(layer(x, y) * 2 - 1)) ** 2 * .55 ** octave, 0) / 2.05
      level[at + PATCHES] = Math.min(1, Math.max(0, (smooth - .5) * 1.75 + .5))
      level[at + BUSHES] = round[at / 4]
      level[at + CRACKS] = Math.min(1, ridges)
      level[at + GRAIN] = fine[0](x, y) * .45 + fine[1](x, y) * .3 + random() * .25
    }
  }
  const levels = [level]
  for (let size = NOISE_SIZE / 2; size >= 1; size /= 2) {
    const smaller = new Float32Array(size * size * 4)
    for (let y = 0, at = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        for (let part = 0; part < 4; part += 1, at += 1) {
          const from = (y * 2 * size * 2 + x * 2) * 4 + part
          smaller[at] = (level[from] + level[from + 4] + level[from + size * 8] + level[from + size * 8 + 4]) / 4
        }
      }
    }
    level = smaller
    levels.push(level)
  }
  return { levels }
}

/** El dibujo a un tamaño: `periodM` son los metros tras los que se repite y `stepM`, los que hay entre dos puntos de lo que se pinta. */
export function noiseAt({ levels }: Noise, periodM: number, stepM: number): (x: number, y: number, part: number) => number {
  const level = Math.min(levels.length - 1, Math.max(0, Math.round(Math.log2(Math.max(1, stepM * NOISE_SIZE / periodM)))))
  const table = levels[level]
  const size = NOISE_SIZE >> level
  const mask = size - 1
  const scale = size / periodM
  return (x, y, part) => {
    const [u, v] = [x * scale, y * scale]
    const [left, top] = [Math.floor(u), Math.floor(v)]
    const [across, down] = [u - left, v - top]
    const [l, r, t, b] = [(left & mask) * 4 + part, (left + 1 & mask) * 4 + part, (top & mask) * size * 4, (top + 1 & mask) * size * 4]
    return (table[t + l] * (1 - across) + table[t + r] * across) * (1 - down) + (table[b + l] * (1 - across) + table[b + r] * across) * down
  }
}

/** Lo mismo, para la tarjeta gráfica. */
export const noiseBytes = ({ levels: [first] }: Noise): Uint8Array<ArrayBuffer> => Uint8Array.from(first, (value) => Math.round(value * 255))
