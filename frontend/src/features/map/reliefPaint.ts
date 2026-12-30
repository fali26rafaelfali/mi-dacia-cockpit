import type { LandscapeLight, Rgb } from './landscapeLight'
import { BUSHES, CRACKS, dice, GRAIN, noiseAt, PATCHES, type Noise } from './reliefNoise'

/**
 * Cómo es una ladera: monte bajo, pasto seco, bosque o roca según la pendiente, la altura y las vaguadas, con la luz
 * de la hora. Con esto se pintan las teselas del relieve cercano y los colores de las montañas del fondo, para que
 * casen donde se encuentran. En lo llano no pinta nada: ahí manda el mapa.
 */

/** Metros que mide el mundo entero a la latitud de Gibraltar. El tamaño de los dibujos del suelo se cuenta con ellos. */
export const WORLD_M = 32_300_000

/** Lo que ocupa cada cosa en un punto, de 0 a 1. */
export interface Cover {
  wood: number
  urban: number
  water: number
  crop: number
  bare: number
  /** Lo pinta ya el suelo del campo (`groundPatterns.ts`): aquí solo se le pone la luz de la ladera y la roca. */
  field: number
}

export type ReliefLight = Pick<LandscapeLight, 'sun' | 'sunColour' | 'skyLight' | 'groundLight'> & { night: boolean }

const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Rgb
const smooth = (from: number, to: number, value: number) => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t) }

export const TONES = {
  pasture: rgb('#b9b07d'), scrub: rgb('#8a9160'), bush: rgb('#5f6b41'), wood: rgb('#6a7b49'), canopy: rgb('#48573a'),
  earth: rgb('#b0946c'), rock: rgb('#b3aca0'), rockDark: rgb('#8b8478'), crop: rgb('#bdb585'), night: rgb('#1b2536'),
} as const

/** Lo quebrada que tiene que ser una zona para empezar a pintarla, y para pintarla del todo. */
const WILD = [.038, .11] as const
const ROCKY = [.56, .95] as const

export interface Slope {
  /** Metros que se sube por cada metro hacia el este y hacia el sur. */
  east: number
  south: number
  /** Hundido (positivo) o saliente (negativo) respecto a lo de alrededor, de -1 a 1. */
  hollow: number
  /** Lo quebrada que es la zona entera. */
  rough: number
}

/** Color natural de una ladera, sin luz, y cuánto tapa al mapa. Los dibujos (`large`, `small`) van de 0 a 1. */
export function hillside(slope: Slope, cover: Cover, large: number, small: number, out: Float32Array): number {
  const steep = Math.hypot(slope.east, slope.south)
  const rock = smooth(ROCKY[0], ROCKY[1], steep + (small - .5) * .3 - slope.hollow * .16 + cover.bare * .5)
  // Las vaguadas y las umbrías guardan humedad; las solanas y los cerros se secan.
  const lush = Math.min(1, Math.max(0, .5 + (large - .5) * 1.7 + slope.hollow * .55 + (slope.south > 0 ? 1 : -1) * Math.min(.18, Math.abs(slope.south) * .4) - (slope.south > 0 ? 0 : .04)))
  const dug = smooth(.62, .82, 1 - large + (small - .5) * .3) * smooth(.12, .3, steep) * .55
  for (let part = 0; part < 3; part += 1) {
    let tone = TONES.pasture[part] + (TONES.scrub[part] - TONES.pasture[part]) * lush
    tone += (TONES.earth[part] - tone) * dug
    tone += (TONES.crop[part] - tone) * cover.crop * .8
    tone += (TONES.wood[part] - tone) * cover.wood
    const stone = TONES.rock[part] + (TONES.rockDark[part] - TONES.rock[part]) * (1 - small)
    tone += (stone - tone) * rock * (1 - cover.wood * .5)
    out[part] = tone + (stone - tone) * cover.field
  }
  out[3] = rock
  const wild = smooth(WILD[0], WILD[1], slope.rough + (large - .5) * .035)
  const painted = Math.max(wild * (.86 + .12 * smooth(.02, .16, steep)), smooth(.16, .34, steep) * .6) * (1 - cover.crop * .45)
  return (painted + (rock * .9 - painted) * cover.field) * (1 - cover.urban * .92) * (1 - cover.water)
}

/** Luz que recibe una ladera respecto a la que recibe el suelo llano: 1, igual. Con la misma cuenta que los edificios. */
export function slopeLight({ sun, sunColour, skyLight, groundLight }: ReliefLight, east: number, south: number, out: Float32Array): void {
  const length = Math.sqrt(east * east + south * south + 1)
  const [x, y, z] = [-east / length, -south / length, 1 / length]
  const facing = Math.max(0, x * sun[0] + y * sun[1] + z * sun[2])
  const lean = 1 + .07 * x - .05 * y
  for (let part = 0; part < 3; part += 1) {
    const ambient = (groundLight[part] + (skyLight[part] - groundLight[part]) * (z * .5 + .5)) * lean
    out[part] = (ambient + sunColour[part] * facing * 1.2) / (skyLight[part] + sunColour[part] * sun[2] * 1.2)
  }
}

/** Las laderas se sombrean como si fueran algo más empinadas de lo que son; su forma no se toca. */
export const SHARPER = 1.5
/** De noche, además del tono azulado de todo el suelo, el monte se ve más oscuro que las calles. */
export const MOONLIT = .76

/** Alturas en metros cada `stepM`, con un punto de más por cada lado. */
export interface Heights {
  values: Float32Array
  size: number
  stepM: number
}

const CARVED: readonly (readonly [cellM: number, depth: number])[] = [[190, .34], [84, .26]]
const PHASES = 64
const COS = Float32Array.from({ length: PHASES + 1 }, (_, index) => Math.cos(index / PHASES * 2 * Math.PI))
const DOTS = (() => { const random = dice(411); return Float32Array.from({ length: 2_048 }, random) })()

/**
 * Barrancos que el relieve de 30 metros no trae: surcos que bajan por la ladera, más hondos cuanto más pendiente.
 * Devuelve cuánto cambian la inclinación y cuánto se hunde el punto.
 */
export function carve(x: number, y: number, east: number, south: number, stepM: number, out: Float32Array): void {
  out[0] = out[1] = out[2] = 0
  const steep = Math.hypot(east, south)
  if (steep < .06) return
  const strength = smooth(.06, .35, steep)
  // Los surcos van cuesta abajo, así que ondulan de lado.
  const [across, along] = [-south / steep, east / steep]
  for (const [cellM, depth] of CARVED) {
    if (cellM < stepM * 3) continue
    const [u, v] = [x / cellM, y / cellM]
    const [left, top] = [Math.floor(u), Math.floor(v)]
    let [wave, turn, total] = [0, 0, 0]
    for (let row = -1; row <= 1; row += 1) {
      for (let column = -1; column <= 1; column += 1) {
        const seed = ((left + column) * 73 ^ (top + row) * 157) & 1_023
        const [dx, dy] = [u - left - column - DOTS[seed], v - top - row - DOTS[seed + 1_024]]
        const weight = Math.max(0, 1 - dx * dx - dy * dy)
        if (weight === 0) continue
        const near = weight * weight
        const phase = ((dx * across + dy * along) * 1.15 % 1 + 1) % 1 * PHASES
        const at = phase | 0
        wave += (COS[at] + (COS[at + 1] - COS[at]) * (phase - at)) * near
        turn += COS[(at + PHASES / 4) % PHASES] * near
        total += near
      }
    }
    const amount = depth * strength / (total + .12)
    out[0] += turn * across * amount
    out[1] += turn * along * amount
    out[2] -= wave * amount
  }
}

/** Inclinación y vaguadas de un trozo de terreno, ya con sus barrancos. */
export function readSlopes({ values, size, stepM }: Heights, x: number, y: number, side: number): { slopes: Float32Array; steepest: number } {
  const slopes = new Float32Array(side * side * 3)
  const carved = new Float32Array(3)
  let steepest = 0
  for (let row = 0, at = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1, at += 3) {
      const here = (row + 1) * size + column + 1
      const east = (values[here + 1] - values[here - 1]) / (2 * stepM)
      const south = (values[here + size] - values[here - size]) / (2 * stepM)
      const around = (values[here + 1] + values[here - 1] + values[here + size] + values[here - size]) / 4 - values[here]
      const steep = Math.hypot(east, south)
      if (steep > steepest) steepest = steep
      carve(x + column * stepM, y + row * stepM, east, south, stepM, carved)
      slopes[at] = east + carved[0]
      slopes[at + 1] = south + carved[1]
      slopes[at + 2] = Math.max(-1, Math.min(1, around / Math.max(stepM, 24) * 9 + carved[2] * 1.6))
    }
  }
  return { slopes, steepest }
}

/** Por debajo de esto en toda la tesela no hay nada que pintar. */
const FLAT = .05
/** Cada cuántos puntos se mide el terreno; entre medias se reparte. */
export const LATTICE = 4

export interface PaintJob {
  /** Esquina de arriba a la izquierda, en metros del mundo, y metros por punto. */
  x: number
  y: number
  stepM: number
  size: number
  /** Cada `LATTICE` puntos, con uno de más por cada lado: size / LATTICE + 3. */
  heights: Heights
  /** Lo quebrada que es la zona, en partes de la tesela. */
  rough: (x: number, y: number) => number
  cover: ((x: number, y: number, out: Cover) => void) | null
  light: ReliefLight
  noise: Noise
}

/** Una tesela con las laderas pintadas, transparente en lo llano. Nada si es toda llana. */
export function paintRelief({ x, y, stepM, size, heights, rough, cover, light, noise }: PaintJob): Uint8ClampedArray<ArrayBuffer> | null {
  const side = size / LATTICE + 1
  const { slopes, steepest } = readSlopes(heights, x, y, side)
  const roughs = new Float32Array(side * side)
  let roughest = 0
  for (let at = 0; at < roughs.length; at += 1) {
    roughs[at] = rough(at % side / (side - 1), Math.floor(at / side) / (side - 1))
    roughest = Math.max(roughest, roughs[at])
  }
  if (steepest < FLAT && roughest < WILD[0] - .02) return null
  const pixels = new Uint8ClampedArray(size * size * 4)
  const [wide, broad, clumps, shrubs] = [noiseAt(noise, 2_300, stepM), noiseAt(noise, 410, stepM), noiseAt(noise, 610, stepM), noiseAt(noise, 128, stepM)]
  const [strata, blades] = [noiseAt(noise, 300, stepM), noiseAt(noise, 37, stepM)]
  // De lejos la hierba es un color liso. Aumenta poco a poco para que no se note dónde cambia el nivel de detalle.
  const grassy = smooth(2.2, .35, stepM) * .26 + smooth(.45, .25, stepM) * .2
  const [tone, lit] = [new Float32Array(4), new Float32Array(3)]
  const kinds: Cover = { wood: 0, urban: 0, water: 0, crop: 0, bare: 0, field: 0 }
  const corners = new Float32Array(side * side * 6)
  if (cover) for (let row = 0, at = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1) {
      cover(column / (side - 1), row / (side - 1), kinds)
      corners[at++] = kinds.wood; corners[at++] = kinds.urban; corners[at++] = kinds.water; corners[at++] = kinds.crop; corners[at++] = kinds.bare; corners[at++] = kinds.field
    }
  }
  // Hacia dónde cae la luz, para dar bulto a matas y piedras.
  const flat = Math.hypot(light.sun[0], light.sun[1]) || 1
  const [towardX, towardY] = [light.sun[0] / flat, light.sun[1] / flat]
  const [bushM, clumpM] = [Math.max(1.1, stepM * .8), Math.max(5, stepM * .8)]
  const relief = light.night ? .35 : 1
  for (let row = 0, at = 0; row < size; row += 1) {
    const [v, top] = [(row + .5) / LATTICE, Math.floor((row + .5) / LATTICE)]
    const down = v - top
    for (let column = 0; column < size; column += 1, at += 4) {
      const [u, left] = [(column + .5) / LATTICE, Math.floor((column + .5) / LATTICE)]
      const across = u - left
      const [nw, ne, sw, se] = [(1 - across) * (1 - down), across * (1 - down), (1 - across) * down, across * down]
      const corner = top * side + left
      const [a, b, c, d] = [corner * 3, corner * 3 + 3, (corner + side) * 3, (corner + side) * 3 + 3]
      let east = slopes[a] * nw + slopes[b] * ne + slopes[c] * sw + slopes[d] * se
      let south = slopes[a + 1] * nw + slopes[b + 1] * ne + slopes[c + 1] * sw + slopes[d + 1] * se
      const steep = Math.sqrt(east * east + south * south)
      const wildness = roughs[corner] * nw + roughs[corner + 1] * ne + roughs[corner + side] * sw + roughs[corner + side + 1] * se
      if (steep < .03 && wildness < WILD[0] - .02) continue
      const hollow = slopes[a + 2] * nw + slopes[b + 2] * ne + slopes[c + 2] * sw + slopes[d + 2] * se
      if (cover) {
        const [e, f, g, h] = [corner * 6, corner * 6 + 6, (corner + side) * 6, (corner + side) * 6 + 6]
        const mixed = (part: number) => corners[e + part] * nw + corners[f + part] * ne + corners[g + part] * sw + corners[h + part] * se
        kinds.wood = mixed(0); kinds.urban = mixed(1); kinds.water = mixed(2); kinds.crop = mixed(3); kinds.bare = mixed(4); kinds.field = mixed(5)
      }
      const [px, py] = [x + (column + .5) * stepM, y + (row + .5) * stepM]
      // Girados entre sí: así no se ve la cuadrícula en la que se repiten.
      const [rx, ry] = [px * .819 + py * .574, py * .819 - px * .574]
      const large = wide(px, py, PATCHES) * .5 + broad(rx, ry, PATCHES) * .5
      const small = broad(px, py, CRACKS) * .5 + shrubs(rx, ry, GRAIN) * .5
      let alpha = hillside({ east, south, hollow, rough: wildness }, kinds, large, small, tone)
      const rock = tone[3]
      if (alpha > .02) {
        // Matas sueltas y, algo mayores, corros de monte: con su cara al sol y su sombra.
        const thick = Math.min(1, Math.max(0, .62 + (large - .5) * 2.4 + hollow * .6)) * (1 - rock * .85) * (1 - Math.max(kinds.crop * .9, kinds.field))
        const [bush, clump] = [shrubs(px, py, BUSHES), clumps(rx, ry, BUSHES)]
        const dark = smooth(.08, .6, bush) * .62 * thick + smooth(.05, .6, clump) * .42 * thick
        const deep = kinds.wood > .5 ? TONES.canopy : TONES.bush
        for (let part = 0; part < 3; part += 1) tone[part] += (deep[part] - tone[part]) * Math.min(.85, dark)
        const bump = (shrubs(px + towardX * bushM, py + towardY * bushM, BUSHES) - bush) * .34 * thick
          + (clumps(rx + (towardX * .819 + towardY * .574) * clumpM, ry + (towardY * .819 - towardX * .574) * clumpM, BUSHES) - clump) * .3 * thick
        if (rock > .02) {
          // La roca se ve a capas y agrietada.
          const layers = strata(rx * .16, (px - py) * .05 + steep * 90 + hollow * 60, PATCHES) - .5
          const cracks = strata(px, py, CRACKS) - .35
          east += (layers * .5 + cracks * .35) * rock * .7
          south += (layers * .35 - cracks * .4) * rock * .7
          for (let part = 0; part < 3; part += 1) tone[part] *= 1 + (layers * .3 - Math.max(0, cracks) * .22) * rock
        }
        if (grassy > 0) {
          const grain = 1 + (blades(px, py, GRAIN) - .5 + (blades(ry, rx, CRACKS) - .4) * .5) * grassy
          for (let part = 0; part < 3; part += 1) tone[part] *= grain
        }
        const lift = bump * smooth(.02, .3, alpha)
        east -= towardX * lift
        south -= towardY * lift
      }
      slopeLight(light, east * SHARPER, south * SHARPER, lit)
      const shown = smooth(.03, .12, steep) * relief * (1 - kinds.urban * .5) * (1 - kinds.water)
      const pit = 1 - Math.max(0, hollow) * .2 * shown
      if (kinds.wood > 0) alpha *= 1 - kinds.wood * .25
      let whole = 0
      for (let part = 0; part < 3; part += 1) {
        const bright = (1 + (lit[part] - 1) * shown) * pit
        let paint = tone[part] * bright
        if (light.night) paint = (paint + (TONES.night[part] - paint) * .42) * MOONLIT
        // Lo que tapa el color, más lo que oscurece o aclara la luz a lo que quede debajo.
        const under = (1 - alpha) * Math.min(1, bright)
        const glow = (1 - alpha) * Math.max(0, bright - 1) * .55
        pixels[at + part] = 0
        lit[part] = paint * alpha + glow
        whole += 1 - under + glow
      }
      whole = Math.min(1, whole / 3)
      if (whole < .004) continue
      for (let part = 0; part < 3; part += 1) pixels[at + part] = lit[part] / whole * 255
      pixels[at + 3] = whole * 255
    }
  }
  return pixels
}
