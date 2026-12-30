import { expect, test } from 'vitest'
import { landscapeLight } from './landscapeLight'
import { coverKind, sortCover } from './reliefCover'
import { DEM_PX, heightIn, joinWindow, readHeights, roughness, tilesUnder } from './reliefHeights'
import { createNoise, noiseAt, NOISE_SIZE, PATCHES } from './reliefNoise'
import { LATTICE, paintRelief, type Cover, type PaintJob } from './reliefPaint'
import { slopeLightOf } from './reliefSlopes'

const noise = createNoise()
const noon = slopeLightOf(landscapeLight({ isDay: true, code: 0, fog: false }, 12))
const SIZE = 64
const STEP_M = 4

/** Una tesela de un terreno inventado, dado por su altura en cada punto. */
function tile(height: (x: number, y: number) => number, change: Partial<PaintJob> = {}): Uint8ClampedArray | null {
  const { x = 0, y = 0 } = change
  const side = SIZE / LATTICE + 3
  const stepM = STEP_M * LATTICE
  const values = Float32Array.from({ length: side * side }, (_, at) => height(x + (at % side - 1) * stepM, y + (Math.floor(at / side) - 1) * stepM))
  return paintRelief({ x, y, stepM: STEP_M, size: SIZE, heights: { values, size: side, stepM }, rough: () => .3, cover: null, light: noon, noise, ...change })
}
const average = (pixels: Uint8ClampedArray, part: number) => pixels.reduce((sum, value, at) => at % 4 === part ? sum + value : sum, 0) / (pixels.length / 4)
const all = (kind: keyof Cover) => (_x: number, _y: number, out: Cover) => { Object.assign(out, { wood: 0, urban: 0, water: 0, crop: 0, bare: 0, field: 0, [kind]: 1 }) }

test('lo llano no se pinta', () => {
  expect(tile(() => 12, { rough: () => .01 })).toBeNull()
  expect(tile(() => 12)).not.toBeNull()
})

test('la ladera que mira al sol sale más clara que la de detrás', () => {
  // A mediodía el sol viene del sur: la y crece hacia allí.
  const [south, north] = [tile((_, y) => 400 - y * .35)!, tile((_, y) => 400 + y * .35)!]
  for (const part of [0, 1, 2]) expect(average(south, part)).toBeGreaterThan(average(north, part) * 1.08)
  expect(average(south, 3)).toBeGreaterThan(200)
})

test('la pared es de roca y la cuesta, verde', () => {
  const [wall, slope] = [tile((x) => 900 - x * 1.4)!, tile((x) => 900 - x * .25)!]
  const green = (pixels: Uint8ClampedArray) => average(pixels, 1) - average(pixels, 2)
  expect(green(wall)).toBeLessThan(green(slope) * .5)
})

test('las calles en cuesta y el agua quedan como estaban', () => {
  const steep = (x: number) => 300 - x * .3
  const bare = average(tile(steep)!, 3)
  expect(average(tile(steep, { cover: all('urban') })!, 3)).toBeLessThan(bare * .35)
  expect(average(tile(steep, { cover: all('water') })!, 3)).toBeLessThan(2)
  expect(average(tile(steep, { cover: all('wood') })!, 3)).toBeGreaterThan(bare * .6)
})

test('donde el campo ya tiene su suelo, solo se le pone la luz de la ladera, y la roca de las paredes', () => {
  const [steep, wall] = [(x: number) => 300 - x * .3, (x: number) => 900 - x * 1.4]
  const [whole, light] = [tile(steep)!, tile(steep, { cover: all('field') })!]
  // La ladera de levante, a mediodía: una sombra suave que deja ver lo de debajo.
  expect(average(light, 3)).toBeLessThan(average(whole, 3) * .4)
  expect(average(light, 3)).toBeGreaterThan(2)
  expect(average(tile(wall, { cover: all('field') })!, 3)).toBeGreaterThan(180)
})

test('dos teselas vecinas casan por el borde', () => {
  const hills = (x: number, y: number) => 200 + 30 * Math.sin(x / 90) + 22 * Math.cos(y / 70)
  const [left, right] = [tile(hills)!, tile(hills, { x: SIZE * STEP_M })!]
  let difference = 0
  let usual = 0
  for (let row = 0; row < SIZE; row += 1) for (const part of [0, 1, 2]) {
    difference += Math.abs(left[(row * SIZE + SIZE - 1) * 4 + part] - right[row * SIZE * 4 + part])
    usual += Math.abs(left[(row * SIZE + SIZE - 2) * 4 + part] - left[(row * SIZE + SIZE - 1) * 4 + part])
  }
  expect(difference).toBeLessThan(usual * 1.5)
})

test('los dibujos se repiten sin costura y de lejos quedan en su media', () => {
  const near = noiseAt(noise, 100, .1)
  expect(near(0, 40, PATCHES)).toBeCloseTo(near(100, 40, PATCHES), 5)
  expect(near(-3, 7, PATCHES)).toBeCloseTo(near(97, 107, PATCHES), 5)
  const [first] = noise.levels
  const mean = first.reduce((sum, value, at) => at % 4 === PATCHES ? sum + value : sum, 0) / NOISE_SIZE ** 2
  expect(noiseAt(noise, 100, 1_000)(33, 71, PATCHES)).toBeCloseTo(mean, 2)
})

test('las alturas se leen de los colores, y el fondo del mar cuenta como cero', () => {
  expect([...readHeights([129, 170, 128, 255, 127, 0, 0, 255])]).toEqual([426.5, 0])
})

test('un trozo de relieve se junta de varias teselas y, si falta una, repite el borde', () => {
  const ramp = (x: number) => new Float32Array(DEM_PX * DEM_PX).map((_, at) => x * DEM_PX + at % DEM_PX)
  const edge = 5 / 2 ** 4
  const asked = [edge - .01, .3, edge + .01, .32] as const
  expect(tilesUnder(4, ...asked).map(([x]) => x)).toEqual([4, 5, 4, 5])
  const whole = joinWindow(4, ...asked, 4, (x) => ramp(x))!
  expect(heightIn(whole, edge, .31)).toBeCloseTo(5 * DEM_PX - .5, 1)
  const half = joinWindow(4, ...asked, 4, (x) => x === 4 ? ramp(x) : undefined)!
  expect(heightIn(half, edge + .009, .31)).toBeCloseTo(5 * DEM_PX - 1, 1)
  expect(joinWindow(4, ...asked, 4, () => undefined)).toBeNull()
})

test('un monte entero es quebrado aunque tenga rellanos, y casa con la tesela de al lado', () => {
  const values = (left: number, size: number) => Float32Array.from({ length: size * size }, (_, at) => (left + at % size) % 40 < 20 ? 0 : 60)
  const [here, there] = [{ zoom: 4, left: 0, top: 0, width: 120, height: 120, values: values(0, 120) }, { zoom: 4, left: 80, top: 0, width: 120, height: 120, values: values(80, 120) }].map((window) => roughness(window, 30))
  const at = 100 / 2 ** 4 / DEM_PX
  expect(here(at, at)).toBeGreaterThan(.1)
  expect(there(at, at)).toBeCloseTo(here(at, at), 6)
})

test('del mapa se sabe qué es monte, qué es pueblo y qué es cantera', () => {
  expect(coverKind('water', {})).toBe('water')
  expect(coverKind('landcover', { class: 'wood' })).toBe('wood')
  expect(coverKind('landcover', { class: 'grass' })).toBeNull()
  expect(coverKind('landuse', { class: 'residential' })).toBe('urban')
  expect(coverKind('landuse', { class: 'military' })).toBeNull()
  expect(coverKind('landuse', { class: 'quarry' })).toBe('bare')
  const feature = (kind: string) => ({ properties: { class: kind }, polygons: [] })
  expect(Object.keys(sortCover({ landcover: { extent: 4_096, features: [feature('wood'), feature('grass')] }, landuse: { extent: 4_096, features: [feature('school')] } }))).toEqual(['wood', 'field', 'urban'])
})

test('con la luz casi igual no hace falta repintar', () => {
  const at = (hour: number, isDay = true) => JSON.stringify(slopeLightOf(landscapeLight({ isDay, code: 0, fog: false }, hour)))
  expect(at(12.01)).toBe(at(12))
  expect(at(16)).not.toBe(at(12))
  expect(at(23, false)).not.toBe(at(12))
})
