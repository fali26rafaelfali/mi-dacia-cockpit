/**
 * Qué aspecto se le da a cada edificio. El mapa solo sabe la huella, la altura y a veces el color: las
 * fachadas son decorativas. Lo que se elige sale siempre igual para el mismo edificio.
 */

export type Colour = readonly [red: number, green: number, blue: number]
export type BuildingKind = 'casa' | 'bloque' | 'oficina' | 'nave' | 'caseta'

/**
 * Casillas de la hoja de texturas, en el orden en que las monta `hoja.py`. Las once primeras son fachadas
 * y tienen además sus piezas con relieve; de bajos hay tres juegos seguidos.
 */
export const SHEET_LAYER = { forja: 0, llana: 1, cierro: 2, balcones: 3, ventanas: 4, nuevo: 5, oficina: 6, nave: 7, bajos: 8, liso: 11, teja: 12, terraza: 13, tela: 14, chapa: 15 } as const
export const SHEET_LAYERS = 16
export const FACADE_LAYERS = 11
export const GROUND_SETS = 3
/** Filas de cada casilla de bajos, desde abajo. */
export const GROUND_ROW = { comercio: 0, vivienda: 1, portal: 2, taller: 3 } as const

/** De qué está hecha la pared, visto de cerca. */
export const FINISH = { revoco: 0, ladrillo: 1, chapa: 2 } as const

/** Altura del pretil que rodea las azoteas. */
export const PARAPET_M = .95
/** Una planta con su forjado: así salen las plantas reales de las alturas que da OpenStreetMap. */
const FLOOR_M = 3.5
const MAX_FLOORS = 63

export interface BuildingFacts {
  /** Número propio y fijo del edificio. */
  seed: number
  areaM2: number
  /** Metros de alto, sin contar lo que haya debajo si es una parte elevada. */
  heightM: number
  /** Cuánto llena su huella el rectángulo que la rodea, de 0 a 1. */
  rectangular: number
  corners: number
  hasYards: boolean
  /** Uso del suelo donde está, si el mapa lo dice. */
  landuse?: string
  colour?: string
}

export interface BuildingLook {
  kind: BuildingKind
  floors: number
  /** Casilla de las plantas y fila de los bajos. */
  layer: number
  groundRow: number
  wall: Colour
  finish: number
  roof: 'plano' | 'cuatro aguas' | 'dos aguas'
  roofLayer: number
  roofColour: Colour
  parapet: boolean
  /** Manzanas enteras de casas dibujadas como un solo edificio: cada tramo de fachada lleva su color. */
  rowOfHouses: boolean
}

const hex = (value: string): Colour => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as unknown as Colour
const colours = (list: string) => list.split(' ').map(hex)

/** Los blancos se repiten porque son lo que más hay. */
const HOUSE_WALLS = colours('#f3f0e8 #f3f0e8 #eeeae0 #eeeae0 #f5f3ee #e9e2d3 #e9e2d3 #ebdcc0 #e2c893 #d8b283 #ddb59d #e4ccbd #d3cfc6 #d6dcdc')
const BLOCK_WALLS = colours('#e8e1d3 #e8e1d3 #ddd3c0 #e6e4de #d5c2a2 #cfc7ba #d8bb9d #cdd1d1 #ebe6da')
/** Ladrillo visto, el de los bloques de los setenta. */
const BRICK_WALLS = colours('#bd8263 #ad7455 #c79274 #a8694c #b98a6a')
const OFFICE_WALLS = colours('#d8dcde #c4cbd0 #e2dfd8 #cfc9bd')
const SHED_WALLS = colours('#d5d9dc #c3cacf #dfded8 #b9c2c7 #d6d0c2 #c9d0c8')
const TILE_ROOFS = colours('#b4694a #a95d41 #bd7755 #9f6147 #b87f61')
const TERRACES = colours('#b4806b #bb917c #c6a693 #cbb6a2 #c2ad98 #a97a67')
const PALE_ROOFS = colours('#d3cfc6 #dbd8d1 #c9c6be #b9b6af #c9c0b0 #bcae9d')
const METAL_ROOFS = colours('#b5bdc2 #a7b1b7 #c7cac9 #939d98 #bfb6a8')
/** Con `u % 8`: puertas, contraventanas, toldos y zócalos. */
export const ACCENTS = colours('#3f5f4c #6b4a35 #4f5a61 #7d5a3f #8a4a38 #355a78 #b08a4c #5e6b52')

export const pick = <T>(list: readonly T[], seed: number, shift: number): T => list[(seed >>> shift) % list.length]

/** Mezcla dos o tres números en uno de 32 bits que parece al azar pero es siempre el mismo. */
export function fixedSeed(...values: readonly number[]): number {
  let hash = 0x811c9dc5
  for (const value of values) {
    hash = Math.imul(hash ^ (value | 0), 0x01000193)
    hash = Math.imul(hash ^ hash >>> 15, 0x85ebca6b)
  }
  hash = Math.imul(hash ^ hash >>> 13, 0xc2b2ae35)
  return (hash ^ hash >>> 16) >>> 0
}

const NAMED: Record<string, string> = {
  white: '#f3f1ec', yellow: '#e3cb8c', red: '#a9553f', brown: '#8d6a50', gray: '#a9a9a6', grey: '#a9a9a6', beige: '#e3d8bf', black: '#4a4a4a',
  orange: '#cf8d5a', green: '#8fa184', blue: '#8ea6b8', pink: '#dfb9ae', lightyellow: '#efe6c8', silver: '#c3c6c8', cream: '#efe6d2', tan: '#cdb28c', maroon: '#7d4a40',
}

/** Color real del edificio, si OpenStreetMap lo trae, algo rebajado para que no chille. */
export function realColour(value: unknown): Colour | null {
  if (typeof value !== 'string') return null
  const name = value.trim().toLowerCase()
  const short = /^#[0-9a-f]{3}$/.test(name) ? `#${[...name.slice(1)].map((digit) => digit + digit).join('')}` : name
  const code = /^#[0-9a-f]{6}$/.test(short) ? short : NAMED[name.replace(/[\s_-]/g, '')]
  if (!code) return null
  const colour = hex(code)
  const grey = (colour[0] + colour[1] + colour[2]) / 3
  return colour.map((part) => Math.round((part * .72 + grey * .28) * .92 + 14)) as unknown as Colour
}

export function floorsFor(usableM: number): number {
  return Math.min(MAX_FLOORS, Math.max(1, Math.round(usableM / FLOOR_M)))
}

function kindFor({ areaM2, heightM, rectangular, corners, landuse, seed }: BuildingFacts): BuildingKind {
  if (areaM2 < 22 && heightM <= 6) return 'caseta'
  const working = landuse === 'industrial' || landuse === 'commercial' || landuse === 'retail'
  if (heightM <= 14 && (working ? areaM2 > 260 : areaM2 > 1_500 && rectangular > .93 && corners <= 6)) return 'nave'
  if (landuse === 'garages' && heightM <= 5) return 'caseta'
  if (heightM > 18 && working) return 'oficina'
  if (heightM >= 12) return heightM > 24 && seed % 6 === 0 ? 'oficina' : 'bloque'
  // De tres plantas las hay de todo tipo: las grandes suelen ser bloques.
  return heightM >= 10 && areaM2 > 320 ? 'bloque' : 'casa'
}

/** Las plantas de una casa. Aparte porque en una manzana dibujada de una pieza cada tramo lleva las suyas. */
export const houseLayer = (seed: number) => { const dice = (seed >>> 5) % 100; return dice < 34 ? SHEET_LAYER.forja : dice < 76 ? SHEET_LAYER.llana : SHEET_LAYER.cierro }
export const houseGround = (seed: number) => (seed >>> 21) % 100 < 12 ? GROUND_ROW.comercio : GROUND_ROW.vivienda

export function lookFor(facts: BuildingFacts): BuildingLook {
  const { seed, areaM2, heightM, corners, hasYards, rectangular } = facts
  const kind = kindFor(facts)
  const simple = corners === 4 && !hasYards && rectangular > .9
  const dice = (seed >>> 9) % 100
  const roof = !simple ? 'plano'
    : kind === 'nave' ? (dice < 80 ? 'dos aguas' : 'plano')
    : kind === 'casa' && areaM2 > 32 && areaM2 < 420 && dice < (heightM <= 9 ? 42 : 18) ? (dice % 3 ? 'cuatro aguas' : 'dos aguas')
    : 'plano'
  const parapet = roof === 'plano' && kind !== 'caseta' && heightM > 2.8
  const layer = kind === 'casa' ? houseLayer(seed) : kind === 'nave' ? SHEET_LAYER.nave : kind === 'oficina' ? SHEET_LAYER.oficina : kind === 'caseta' ? SHEET_LAYER.liso
    : (seed >>> 5) % 100 < 42 ? SHEET_LAYER.balcones : (seed >>> 5) % 100 < 78 ? SHEET_LAYER.ventanas : SHEET_LAYER.nuevo
  const real = realColour(facts.colour)
  const brick = kind === 'bloque' && layer !== SHEET_LAYER.nuevo && (real ? real[0] > real[2] + 45 : (seed >>> 15) % 100 < (layer === SHEET_LAYER.balcones ? 50 : 22))
  const walls = brick ? BRICK_WALLS : { casa: HOUSE_WALLS, bloque: BLOCK_WALLS, oficina: OFFICE_WALLS, nave: SHED_WALLS, caseta: HOUSE_WALLS }[kind]
  const paved = (seed >>> 17) % 10 < (kind === 'casa' ? 5 : 4)
  const flatLayer = kind === 'nave' ? SHEET_LAYER.chapa : paved ? SHEET_LAYER.terraza : SHEET_LAYER.tela
  return {
    kind, roof, parapet,
    floors: floorsFor(heightM - (parapet ? PARAPET_M : 0)),
    layer,
    groundRow: kind === 'nave' ? GROUND_ROW.taller
      : kind === 'casa' ? houseGround(seed)
      : (seed >>> 21) % 100 < 45 ? GROUND_ROW.comercio : GROUND_ROW.portal,
    wall: real ?? pick(walls, seed, 3),
    finish: brick ? FINISH.ladrillo : kind === 'nave' ? FINISH.chapa : FINISH.revoco,
    roofLayer: roof === 'plano' ? flatLayer : kind === 'nave' ? SHEET_LAYER.chapa : SHEET_LAYER.teja,
    roofColour: kind === 'nave' ? pick(METAL_ROOFS, seed, 12) : roof !== 'plano' ? pick(TILE_ROOFS, seed, 12)
      : paved ? pick(TERRACES, seed, 12) : pick(PALE_ROOFS, seed, 12),
    rowOfHouses: kind === 'casa' && areaM2 > 420,
  }
}
