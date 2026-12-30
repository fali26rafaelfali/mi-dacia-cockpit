import { expect, test } from 'vitest'
import { TILE_UNITS } from './buildingShapes'
import { chance, KIND, type FieldScene, type Kind, type Region } from './fieldPlan'
import { fineRelief, packPlant, PLANT_FIELDS, plantCell, plantOf, PLANTS, preparePlanting, TIER, TIER_CELLS, turnOf, type Plant, type Tier } from './fieldPlants'
import type { Ring } from './vectorTile'

const METRE = .48
const box = (x0: number, y0: number, x1: number, y1: number): Ring => [x0, y0, x1, y0, x1, y1, x0, y1]
const region = (kind: Kind, seed = 5, turn = 0): Region => ({ kind, seed, cos: Math.cos(turn), sin: Math.sin(turn), split: false })
const WHOLE = box(-64, -64, TILE_UNITS + 64, TILE_UNITS + 64)

/** Campo inventado: un terreno en una caja y, si se pide, calles, casas y agua. */
const field = (kind: Kind, outline: Ring = WHOLE, rest: Partial<FieldScene> = {}): FieldScene => ({
  regions: [region(KIND.nada), region(KIND.campo), region(kind)], shapes: [{ region: 2, rings: [outline] }], water: [], buildings: [], roads: [], streams: [], metre: METRE, ...rest,
})

interface Planted { x: number; y: number; z: number; size: number; plant: Plant; turn: number }

function plant(scene: FieldScene, tier: Tier, cells: readonly number[], tile = { x: 7001, y: 6502 }): Planted[] {
  const planting = preparePlanting(scene, tile)
  return cells.flatMap((cell) => {
    const data = plantCell(planting, tier, cell % TIER_CELLS[tier], Math.floor(cell / TIER_CELLS[tier]), (x, y) => x + y)
    return Array.from({ length: data.length / PLANT_FIELDS }, (_, index) => {
      const [x, y, z, size, packed] = data.subarray(index * PLANT_FIELDS, (index + 1) * PLANT_FIELDS)
      return { x, y, z, size, plant: plantOf(packed), turn: turnOf(packed) }
    })
  })
}
const every = (tier: Tier) => Array.from({ length: TIER_CELLS[tier] ** 2 }, (_, index) => index)

test('en el mismo sitio salen siempre las mismas plantas, y en otro, otras', () => {
  const first = plant(field(KIND.matorral), TIER.matas, [0, 1])
  expect(first.length).toBeGreaterThan(100)
  expect(plant(field(KIND.matorral), TIER.matas, [0, 1])).toEqual(first)
  expect(plant(field(KIND.matorral), TIER.matas, [0, 1], { x: 7002, y: 6502 })).not.toEqual(first)
})

test('cada planta cae dentro de su terreno y de su casilla', () => {
  const outline = box(1000, 1200, 2600, 2300)
  const scene = { ...field(KIND.bosque, outline), regions: [region(KIND.nada), region(KIND.nada), region(KIND.bosque)] }
  for (const tier of [TIER.arboles, TIER.masa, TIER.matas]) {
    const units = TILE_UNITS / TIER_CELLS[tier]
    let total = 0
    for (const cell of every(tier)) {
      for (const { x, y, z } of plant(scene, tier, [cell])) {
        total += 1
        expect(x >= 1000 && x <= 2600 && y >= 1200 && y <= 2300, `${x}, ${y}`).toBe(true)
        expect([Math.floor(x / units), Math.floor(y / units)]).toEqual([cell % TIER_CELLS[tier], Math.floor(cell / TIER_CELLS[tier])])
        expect(z).toBeCloseTo(x + y, 0)
      }
    }
    expect(total, `reparto ${tier}`).toBeGreaterThan(20)
  }
})

test('no crece nada en la calzada, ni en las casas, ni en el agua', () => {
  const house = box(400, 400, 520, 500)
  const pond = box(700, 700, 900, 1000)
  const scene = field(KIND.matorral, WHOLE, { roads: [{ points: [0, 600, 4096, 600], halfM: 5 }], buildings: [[house]], water: [[pond]] })
  const inside = (ring: Ring, { x, y }: Planted) => x > ring[0] && x < ring[2] && y > ring[1] && y < ring[5]
  const found = [...plant(scene, TIER.matas, every(TIER.matas).filter((cell) => cell % 16 < 5 && cell < 80)), ...plant(scene, TIER.hierba, every(TIER.hierba).filter((cell) => cell % 64 < 16 && cell < 64 * 16))]
  expect(found.length).toBeGreaterThan(1000)
  expect(found.filter(({ y }) => Math.abs(y - 600) * METRE < 5)).toEqual([])
  expect(found.filter((each) => inside(house, each) || inside(pond, each))).toEqual([])
})

test('los olivos van en hileras', () => {
  const trees = plant(field(KIND.frutal), TIER.arboles, [9])
  expect(new Set(trees.map((each) => each.plant)).size).toBe(1)
  const lines = [...new Set(trees.map(({ y }) => Math.round(y * 100) / 100))].sort((a, b) => a - b)
  expect(trees.length / lines.length).toBeGreaterThan(20)
  const gaps = lines.slice(1).map((y, index) => y - lines[index])
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(.1)
})

test('sin datos de lo que hay, ni árboles ni bosque inventados; dentro de un pueblo, nada', () => {
  const empty: FieldScene = { ...field(KIND.campo), shapes: [] }
  expect(plant(empty, TIER.arboles, every(TIER.arboles))).toEqual([])
  expect(plant(empty, TIER.masa, every(TIER.masa))).toEqual([])
  expect(plant(empty, TIER.matas, [0]).length).toBeGreaterThan(5)
  const blocks = Array.from({ length: 400 }, (_, index) => [box(index % 20 * 50, Math.floor(index / 20) * 50, index % 20 * 50 + 40, Math.floor(index / 20) * 50 + 40)])
  expect(plant({ ...empty, buildings: blocks }, TIER.hierba, [0, 1, 64, 65])).toEqual([])
})

test('las de una casilla van por turnos, y los árboles sueltos antes que los del bosque', () => {
  const scene = field(KIND.bosque, box(0, 0, 256, 512))
  scene.regions.push(region(KIND.prado))
  scene.shapes.push({ region: 3, rings: [box(256, 0, 512, 512)] })
  const trees = plant(scene, TIER.arboles, [0])
  expect(trees.map(({ turn }) => turn)).toEqual(trees.map(({ turn }) => turn).sort((a, b) => a - b))
  const [loose, wood] = [trees.filter(({ x }) => x > 256), trees.filter(({ x }) => x < 256)]
  expect(loose.length).toBeGreaterThan(0)
  expect(Math.max(...loose.map(({ turn }) => turn))).toBeLessThanOrEqual(Math.min(...wood.map(({ turn }) => turn)))
})

test('cañas a la orilla del arroyo y no dentro del cauce', () => {
  const reeds = plant(field(KIND.campo, WHOLE, { streams: [{ points: [0, 100, 4096, 100], halfM: 1.5 }] }), TIER.matas, [0]).filter((each) => each.plant === 'canas')
  expect(reeds.length).toBeGreaterThan(10)
  for (const { y } of reeds) {
    expect(Math.abs(y - 100) * METRE).toBeGreaterThan(1.5)
    expect(Math.abs(y - 100) * METRE).toBeLessThan(6)
  }
})

test('lo que cabe en un número vuelve igual', () => {
  PLANTS.forEach((name, index) => {
    const turn = chance(index, 3)
    const packed = new Float32Array([packPlant(index, index % 2 > 0, .999, turn)])[0]
    expect(plantOf(packed)).toBe(name)
    expect(turnOf(packed)).toBeCloseTo(turn, 2)
  })
})

test('el relieve se lee como en el mapa: cada altura en su esquina y mezcla entre medias', () => {
  const height = fineRelief(new Float32Array([0, 10, 20, 30]), 2)
  expect(height(0, 0)).toBe(0)
  expect(height(TILE_UNITS / 2, 0)).toBe(10)
  expect(height(TILE_UNITS / 4, TILE_UNITS / 4)).toBe(15)
  expect(height(TILE_UNITS, TILE_UNITS)).toBe(30)
})
