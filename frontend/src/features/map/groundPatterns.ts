import { TILE_UNITS } from './buildingShapes'
import { chance, clearanceOf, CROP, isCitrus, KIND, ORCHARD_M, parcelAt, regionGrid, townMap, treeMissing, VINE_M, WORLD_M, type FieldScene, type Parcel, type Region } from './fieldPlan'

/**
 * El dibujo del suelo del campo, hecho por cuentas: cada punto sale de su sitio en el mundo, así que casa entre
 * teselas y no se repite. En cada zoom solo entra lo que cabe en un píxel; lo más fino se queda en su color medio,
 * y por eso de lejos no hace aguas.
 */

const GRID = 512
/** Casillas del dibujo por cada mancha. */
const PER_SPOT = 4

/**
 * Manchas suaves repartidas por igual en todas direcciones: azar desenfocado y dado la vuelta por los bordes.
 * El ruido de cuadrícula de toda la vida es más corto de escribir, pero en el campo se le ven los cuadros.
 */
const spots = (() => {
  let from = Float32Array.from({ length: GRID * GRID }, (_, index) => chance(index % GRID, index / GRID, 77) - .5)
  const weights = Float32Array.from({ length: 11 }, (_, index) => Math.exp(-((index - 5) ** 2) / 6.5))
  for (const stride of [1, GRID]) {
    const to = new Float32Array(from.length)
    for (let row = 0; row < GRID; row += 1) {
      for (let column = 0; column < GRID; column += 1) {
        let sum = 0
        for (let near = 0; near < 11; near += 1) sum += weights[near] * from[stride === 1 ? row * GRID + ((column + near - 5) & (GRID - 1)) : ((row + near - 5) & (GRID - 1)) * GRID + column]
        to[row * GRID + column] = sum
      }
    }
    from = to
  }
  const spread = Math.sqrt(from.reduce((sum, value) => sum + value * value, 0) / from.length)
  return from.map((value) => Math.min(1, Math.max(0, .5 + value / spread * .2)))
})()

/** Ruido suave entre 0 y 1; una mancha por unidad. */
function noise(x: number, y: number): number {
  const across = x * PER_SPOT
  const down = y * PER_SPOT
  const left = Math.floor(across)
  const top = Math.floor(down)
  const fx = across - left
  const fy = down - top
  const l = left & (GRID - 1)
  const r = (left + 1) & (GRID - 1)
  const t = (top & (GRID - 1)) * GRID
  const b = ((top + 1) & (GRID - 1)) * GRID
  const upper = spots[t + l] + (spots[t + r] - spots[t + l]) * fx
  return upper + (spots[b + l] + (spots[b + r] - spots[b + l]) * fx - upper) * fy
}

/** De 0 a 1 entre dos valores, sin esquinas. También al revés, si el primero es el mayor. */
function ramp(from: number, to: number, value: number): number {
  const t = (value - from) / (to - from)
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
}

type Colour = readonly [number, number, number]
const hex = (colour: string): Colour => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as unknown as Colour

const C = {
  seco: hex('#cfbd8f'), pajizo: hex('#dccb9d'), tierra: hex('#c3a981'), apagado: hex('#b0ad7c'), mata: hex('#8f9462'), oscuro: hex('#757d50'),
  monte: hex('#aeac7c'), hojarasca: hex('#a8946a'), sombra: hex('#7d7a52'), copa: hex('#7d8d59'), copaClara: hex('#95a16b'), copaOscura: hex('#5f7044'),
  // Los del bosque visto de lejos son los de las montañas del fondo (`reliefPaint.ts`), para que casen.
  bosque: hex('#66764a'), bosqueClaro: hex('#7f8e58'), bosqueOscuro: hex('#48573a'),
  arado: hex('#b48f69'), surco: hex('#94714f'), rastrojo: hex('#dac68c'), verde: hex('#a3ae67'), verdeVivo: hex('#8ea054'), cereal: hex('#dcc27a'), lomo: hex('#c6a75f'),
  olivar: hex('#c4aa80'), calle: hex('#adac77'), cesped: hex('#a9bb78'), cespedOscuro: hex('#94aa66'), arena: hex('#eadab2'), arenaOscura: hex('#d8c498'),
  humedo: hex('#96a074'), junco: hex('#7b8c62'), charco: hex('#8fa7a4'), piedra: hex('#c4bcaa'), piedraOscura: hex('#a59d8c'), brezo: hex('#a4927c'), arcen: hex('#cdbf9e'),
}

let red = 0
let green = 0
let blue = 0
const set = (colour: Colour) => { red = colour[0]; green = colour[1]; blue = colour[2] }
function blend(colour: Colour, amount: number): void {
  if (amount <= 0) return
  red += (colour[0] - red) * amount
  green += (colour[1] - green) * amount
  blue += (colour[2] - blue) * amount
}
function shade(amount: number): void { red *= amount; green *= amount; blue *= amount }

/** Lo que cabe a cada escala: 0 si un detalle de ese tamaño sería más fino que los píxeles, 1 si se ve entero. */
function scales(mpp: number) {
  const fits = (metres: number) => ramp(2, 5, metres / mpp)
  // Con el mapa cerca ya hay matas de verdad: las pintadas quedan como la maleza de debajo.
  const dots = fits(3.6) * (.3 + .7 * ramp(.2, .7, mpp))
  return { mpp, dots, fine: fits(.6), tuft: fits(1.4), furrow: fits(.9), bush: fits(3.6), pass: fits(4.8), row: fits(6), crown: fits(8), patch: fits(20), far: ramp(.25, 1.1, mpp) }
}
type Scales = ReturnType<typeof scales>

/** Hierba y terrones vistos a ras: el lado que mira a la luz, más claro. */
function grain(x: number, y: number, { fine, tuft }: Scales, strength = 1): void {
  if (tuft > 0) shade(1 + (noise(x / 1.4, y / 1.4) - noise(x / 1.4 + .3, y / 1.4 + .3)) * .22 * tuft * strength)
  if (fine > 0) shade(1 + (noise(x / .45, y / .45) - noise(x / .45 + .45, y / .45 + .45)) * .3 * fine * strength)
}

/** Matas sueltas y redondas, con su lado oscuro: como mucho una por casilla. `share`: en cuántas casillas hay. */
function bushes(x: number, y: number, size: number, share: number, colour: Colour, amount: number): void {
  if (amount <= 0 || share <= 0) return
  const row = Math.floor(y / size)
  const across = x / size + (row & 1) * .5
  const column = Math.floor(across)
  const luck = chance(column, row, 23)
  if (luck > share) return
  // Cada una cabe entera en su casilla: así no hay que mirar las de al lado.
  const wide = .2 + .24 * (luck * 431 % 1)
  const dx = across - column - wide - (1 - 2 * wide) * (luck * 97 % 1)
  const dy = y / size - row - wide - (1 - 2 * wide) * (luck * 1571 % 1)
  const away = (dx * dx + dy * dy) / (wide * wide)
  if (away >= 1) return
  const body = ramp(1, .45, away) * amount
  blend(colour, body)
  shade(1 - (dx + dy) / wide * .16 * body)
}

function open(x: number, y: number, s: Scales, wild: number): void {
  const big = noise(x / 210 + 9, y / 180)
  const mid = noise(x * .021 + y * .009, y * .021 - x * .009)
  const small = noise(x / 13, y / 11)
  set(C.seco)
  blend(C.apagado, ramp(.42, .72, big * .5 + mid * .5) * (.55 + wild * .35))
  blend(C.pajizo, ramp(.5, .78, noise(x / 88, y / 97 + 40)) * .7 * (1 - wild * .5))
  blend(C.tierra, ramp(.58, .74, small * .45 + mid * .55) * .75 * s.patch)
  // Rodales más verdes, sin borde, y dentro de ellos las matas.
  const lush = ramp(.4, .85, noise(x / 27, y / 24 + 9) * .6 + mid * .4)
  blend(C.mata, lush * (.2 + wild * .16) * (.4 + .6 * s.patch))
  bushes(x, y, 4.4, lush * (.55 + wild * .4), C.mata, .75 * s.dots)
  if (s.bush < 1) blend(C.mata, (.03 + wild * .08) * (1 - s.bush))
  grain(x, y, s)
}

const parcel: Parcel = { crop: 0, seed: 0, across: 0, along: 0, edgeM: 0 }

/** Surcos: una onda de lado a lado, algo torcida para que no parezca una reja. */
const wave = (metres: number, width: number) => Math.sin(metres / width * Math.PI * 2)

function crop(region: Region, x: number, y: number, s: Scales): void {
  parcelAt(region, x, y, parcel)
  const { crop: kind, seed, across, along } = parcel
  const bent = across + noise(along / 31, across / 60) * 2.2
  const mid = noise(x / 37, y / 41)
  const pass = Math.floor(bent / 9.6)
  if (kind === CROP.arado) {
    set(C.arado)
    blend(C.surco, ramp(.35, .75, mid) * .4)
    shade(1 + wave(bent, .9) * .1 * s.furrow + wave(bent, 3.2) * .035 * s.bush)
  } else if (kind === CROP.rastrojo) {
    set(C.rastrojo)
    blend(C.tierra, ramp(.45, .8, mid) * .45)
    shade(1 + wave(bent, .9) * .06 * s.furrow + wave(bent, 3.2) * .025 * s.bush)
  } else if (kind === CROP.verde) {
    set(C.verde)
    blend(C.verdeVivo, ramp(.35, .7, mid) * .7)
    blend(C.surco, ramp(.55, .95, wave(bent, 1.5)) * .36 * s.furrow)
    shade(1 + wave(bent, 3) * .03 * s.bush)
  } else if (kind === CROP.cereal) {
    set(C.cereal)
    blend(C.lomo, ramp(.35, .75, mid) * .55)
    shade(1 + (noise(bent / .5, along / 5) - .5) * .16 * s.furrow)
  } else open(x, y, s, .25)
  // Cada parcela con su tono y con las pasadas del tractor.
  shade(.94 + chance(seed, 31) * .12)
  if (kind !== CROP.barbecho) {
    shade(1 + (chance(pass, seed) - .5) * .07 * s.pass)
    shade(1 - .09 * s.tuft * ramp(.9, 1, Math.cos((bent / 9.6 - pass - .5) * 12.6)))
    grain(x, y, s, .6)
  }
  border(ramp(3.2, .8, parcel.edgeM + noise(x / 4, y / 4) * 1.6) * ramp(2.6, .9, s.mpp), x, y, s)
}

/** Linde: la franja de hierba y matas que nadie labra. */
function border(amount: number, x: number, y: number, s: Scales): void {
  if (amount <= 0) return
  blend(C.apagado, amount * .75)
  bushes(x, y, 2.6, .8, C.mata, amount * s.bush)
  if (s.bush < 1) blend(C.mata, amount * .3 * (1 - s.bush))
}

function orchard(region: Region, x: number, y: number, s: Scales): void {
  const u = x * region.cos + y * region.sin
  const v = y * region.cos - x * region.sin
  const column = Math.floor(u / ORCHARD_M)
  const row = Math.floor(v / ORCHARD_M)
  const du = u - (column + .5) * ORCHARD_M
  const dv = v - (row + .5) * ORCHARD_M
  set(C.olivar)
  blend(C.tierra, ramp(.4, .75, noise(x / 29, y / 33)) * .6)
  shade(1 + wave(v, .9) * .05 * s.furrow)
  // Entre hileras crece la hierba; bajo los árboles, la tierra limpia y su sombra.
  blend(C.calle, ramp(1.5, 2.7, Math.abs(dv)) * .55 * s.row)
  if (!treeMissing(row, column, region.seed)) {
    const away = Math.sqrt(du * du + dv * dv)
    blend(isCitrus(region) ? C.copaOscura : C.copa, ramp(2.7, 1.7, away) * s.row * (.25 + .7 * s.far))
  }
  // De lejos ya no hay árboles encima y unas copas tapan a otras: el conjunto es casi todo copa.
  if (s.row < 1) {
    blend(isCitrus(region) ? C.copaOscura : C.copa, .66 * (1 - s.row))
    shade(1 - .1 * (1 - s.row))
  }
  grain(x, y, s, .7)
}

function vineyard(region: Region, x: number, y: number, s: Scales): void {
  const v = y * region.cos - x * region.sin
  set(C.olivar)
  blend(C.tierra, ramp(.4, .75, noise(x / 29, y / 33)) * .6)
  const line = Math.abs(v / VINE_M - Math.floor(v / VINE_M) - .5)
  const seen = ramp(2, 5, VINE_M / s.mpp)
  blend(C.verdeVivo, (ramp(.26, .12, line) * seen + .3 * (1 - seen)) * .8)
  grain(x, y, s, .7)
}

function forest(x: number, y: number, s: Scales): void {
  const big = noise(x / 140, y / 150)
  const mid = noise(x / 26, y / 23)
  // Lejos se ven las copas; cerca, donde ya hay árboles de verdad, el suelo de debajo.
  set(C.hojarasca)
  blend(C.sombra, ramp(.3, .7, mid) * .65)
  blend(C.apagado, ramp(.55, .8, noise(x / 9, y / 9 + 5)) * .6)
  if (s.far > 0) {
    const r = red
    const g = green
    const b = blue
    const here = noise(x / 7.5, y / 7.5)
    const lit = noise(x / 7.5 + .3, y / 7.5 + .4)
    set(C.bosque)
    blend(C.bosqueClaro, ramp(.45, .75, big) * .5)
    blend(C.bosqueOscuro, ramp(.35, .7, mid) * .5)
    blend(C.bosqueOscuro, ramp(.5, .25, here) * .6 * s.crown)
    shade(1 + (here - lit) * .55 * s.crown)
    const near = 1 - s.far
    red += (r - red) * near
    green += (g - green) * near
    blue += (b - blue) * near
  }
  grain(x, y, s)
}

function scrub(x: number, y: number, s: Scales, heath: boolean): void {
  open(x, y, s, .8)
  if (heath) blend(C.brezo, ramp(.4, .75, noise(x / 46 + 3, y / 39)) * .45)
  else blend(C.monte, .35)
  const thick = (heath ? .3 : .45) + .55 * ramp(.3, .7, noise(x / 41 + 6, y / 37))
  blend(C.oscuro, thick * .16)
  // Dos repartos girados cada uno a su aire: así no se adivinan las filas.
  bushes(x * .87 + y * .5, y * .87 - x * .5, 3.4, thick, C.oscuro, .62 * s.dots)
  bushes(x * .82 - y * .57, y * .82 + x * .57, 5.7, thick * .8, C.oscuro, .72 * s.dots)
  if (s.bush < 1) blend(C.oscuro, thick * .19 * (1 - s.bush))
}

function meadow(x: number, y: number, s: Scales): void {
  const big = noise(x / 160, y / 145 + 7)
  const mid = noise(x / 34 + y / 90, y / 38)
  set(C.seco)
  blend(C.pajizo, ramp(.35, .7, big) * .8)
  blend(C.apagado, ramp(.5, .8, mid * .6 + (1 - big) * .4) * .8)
  bushes(x, y, 6.5, .1, C.mata, .6 * s.dots)
  grain(x, y, s, 1.1)
}

function lawn(x: number, y: number, s: Scales, park: boolean): void {
  set(C.cesped)
  blend(C.cespedOscuro, ramp(.35, .75, noise(x / 31, y / 27)) * .7)
  blend(C.seco, ramp(.62, .85, noise(x / 17 + 8, y / 19)) * (park ? .45 : .25))
  grain(x, y, s, .8)
}

function sand(x: number, y: number, s: Scales): void {
  set(C.arena)
  blend(C.arenaOscura, ramp(.45, .8, noise(x / 24, y / 21)) * .55)
  shade(1 + (noise((x + y * .3) / 2.2, (y - x * .3) / .7) - .5) * .09 * s.tuft)
}

function wetland(x: number, y: number, s: Scales): void {
  const wet = noise(x / 33, y / 29) * .65 + noise(x / 9, y / 9) * .35
  set(C.humedo)
  blend(C.junco, ramp(.35, .6, noise(x / 15 + 4, y / 13)) * .8)
  blend(C.charco, ramp(.63, .7, wet) * .85)
  grain(x, y, s, .8)
}

function rock(x: number, y: number, s: Scales): void {
  set(C.piedra)
  blend(C.piedraOscura, ramp(.35, .75, noise(x / 13, y / 9)) * .7)
  blend(C.apagado, ramp(.6, .8, noise(x / 21 + 5, y / 24)) * .7)
  shade(1 + (noise(x / 3.4, y / 2.6) - noise(x / 3.4 + .35, y / 2.6 + .35)) * .5 * s.bush)
  grain(x, y, s, 1.2)
}

function paint(region: Region, x: number, y: number, s: Scales): void {
  switch (region.kind) {
    case KIND.natural: return open(x, y, s, .7)
    case KIND.cultivo: return crop(region, x, y, s)
    case KIND.frutal: return orchard(region, x, y, s)
    case KIND.vina: return vineyard(region, x, y, s)
    case KIND.prado: return meadow(x, y, s)
    case KIND.matorral: return scrub(x, y, s, false)
    case KIND.brezal: return scrub(x, y, s, true)
    case KIND.bosque: return forest(x, y, s)
    case KIND.cesped: return lawn(x, y, s, false)
    case KIND.parque: return lawn(x, y, s, true)
    case KIND.arena: return sand(x, y, s)
    case KIND.humedal: return wetland(x, y, s)
    case KIND.roca: return rock(x, y, s)
    default: return open(x, y, s, 0)
  }
}

export interface GroundTile {
  z: number
  x: number
  y: number
  /** Zoom de la tesela de datos con la que se pinta: 14 como mucho. */
  dataZoom: number
  size: number
}

const WILD = new Set<number>([KIND.campo, KIND.natural, KIND.prado, KIND.matorral, KIND.brezal])

/** Metros que se tuerce el borde entre dos terrenos: en el campo no hay líneas a regla. */
const RAGGED_M = 3.4

const BLOCK = 4

/** Bloques de 16 píxeles en los que, contando el margen, hay más de un terreno. */
function mixedBlocks(grid: Uint8Array, wide: number, margin: number, blocks: number): Uint8Array {
  const mixed = new Uint8Array(blocks * blocks)
  const side = 2 ** BLOCK + margin * 2
  for (let block = 0; block < mixed.length; block += 1) {
    const start = (Math.floor(block / blocks) * wide + block % blocks) * 2 ** BLOCK
    const first = grid[start]
    search: for (let row = 0; row < side; row += 1) {
      for (let at = start + row * wide, end = at + side; at < end; at += 1) if (grid[at] !== first) { mixed[block] = 1; break search }
    }
  }
  return mixed
}

/** Dibujo de una tesela en RGBA, o null si en ella no hay campo que pintar. */
export function paintGround(scene: FieldScene, { z, x, y, dataZoom, size }: GroundTile): Uint8ClampedArray<ArrayBuffer> | null {
  const parts = 2 ** (z - dataZoom)
  const step = TILE_UNITS / parts / size
  const [left, top] = [x % parts * TILE_UNITS / parts, y % parts * TILE_UNITS / parts]
  const mpp = WORLD_M / 2 ** z / size
  const bend = Math.min(40, RAGGED_M / mpp)
  const margin = Math.ceil(bend / 2) + 2
  const wide = size + margin * 2
  const grid = regionGrid(scene, { x: left - margin * step, y: top - margin * step, step, width: wide, height: wide })
  if (!grid.some((region) => region > 0)) return null
  const blocks = Math.ceil(size / 2 ** BLOCK)
  const mixed = mixedBlocks(grid, wide, margin, blocks)
  const town = townMap(scene)
  const s = scales(mpp)
  const verge = mpp < .7 ? clearanceOf(scene.roads, scene.metre) : null
  const brook = scene.streams.length && mpp < 5 ? clearanceOf(scene.streams, scene.metre) : null
  const [startX, startY] = [x * size * mpp, y * size * mpp]
  const pixels = new Uint8ClampedArray(size * size * 4)
  let any = false
  for (let row = 0, to = 0; row < size; row += 1) {
    const my = startY + (row + .5) * mpp
    const v = top + (row + .5) * step
    for (let column = 0; column < size; column += 1, to += 4) {
      const mx = startX + (column + .5) * mpp
      let from = (row + margin) * wide + column + margin
      // Solo se tuerce cerca de un borde: en medio de un terreno no cambiaría nada.
      if (bend > .8 && mixed[(row >> BLOCK) * blocks + (column >> BLOCK)]) from += Math.round((noise(mx / 5.3, my / 5.3) - .5) * bend) * wide + Math.round((noise(mx / 5.3 + 70, my / 5.3) - .5) * bend)
      const region = scene.regions[grid[from]]
      if (region.kind === KIND.nada) continue
      const u = left + (column + .5) * step
      let alpha = 1
      if (region.kind === KIND.campo) {
        alpha = 1 - town(u, v)
        if (alpha <= .02) continue
      }
      paint(region, mx, my, s)
      if (brook && WILD.has(region.kind)) {
        // A la orilla de los arroyos aguanta el verde.
        const away = brook(u, v) + (noise(mx / 9, my / 9) - .5) * 9
        if (away < 11) blend(C.junco, ramp(11, 1, away) * .7)
      }
      if (verge) {
        // Junto al asfalto, gravilla y polvo; un poco más allá ya manda el campo.
        const away = verge(u, v) + (noise(mx / 1.7, my / 1.7) - .5) * 1.4
        if (away < 2.2) blend(C.arcen, ramp(2.2, .3, away) * .85)
      }
      pixels[to] = red
      pixels[to + 1] = green
      pixels[to + 2] = blue
      pixels[to + 3] = alpha * 255
      any = true
    }
  }
  return any ? pixels : null
}
