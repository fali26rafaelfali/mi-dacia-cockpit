import { expect, test } from 'vitest'
import { countUpTo, keptAt, towards } from './fieldLayer'
import { packPlant, PLANT_FIELDS, PLANTS, TIER } from './fieldPlants'
import { groupOf } from './fieldShaders'

test('de cerca están todas, luego menos cuanto más lejos y al final ninguna', () => {
  expect(keptAt(0, 200, 1_000)).toBe(1)
  expect(keptAt(200, 200, 1_000)).toBe(1)
  expect(keptAt(400, 200, 1_000)).toBeCloseTo(.25)
  const kept = Array.from({ length: 30 }, (_, index) => keptAt(index * 40, 200, 1_000))
  kept.slice(1).forEach((value, index) => expect(value).toBeLessThanOrEqual(kept[index]))
  expect(keptAt(1_000, 200, 1_000)).toBe(0)
})

test('cuenta las plantas de una casilla que hacen falta para llegar a un turno', () => {
  const turns = [0, .1, .1, .5, .9]
  const cell = new Float32Array(turns.flatMap((turn) => [0, 0, 0, 1, packPlant(3, true, .5, turn)]))
  expect(cell.length).toBe(turns.length * PLANT_FIELDS)
  expect([0, .05, .3, .6, 1].map((turn) => countUpTo(cell, turn))).toEqual([0, 1, 3, 4, 5])
  expect(countUpTo(new Float32Array(), .5)).toBe(0)
})

test('cada dibujo se aclara con el reparto en el que sale', () => {
  const groups = Object.fromEntries(PLANTS.map((plant) => [plant, groupOf(plant)]))
  expect(groups).toMatchObject({ pino: TIER.arboles, naranjo: TIER.arboles, masa: TIER.masa, lentisco: TIER.matas, canas: TIER.matas, roca: TIER.matas, seca: TIER.hierba, cereal: TIER.hierba })
})

test('al bajar la calidad, lo que sobra se va poco a poco y acaba justo donde toca', () => {
  let share = [1, 1, 1, 1]
  const seen = [share]
  for (let frame = 0; frame < 40; frame += 1) seen.push(share = towards(share, [.5, .5, .5, 0], .03))
  seen.slice(1).forEach((now, index) => now.forEach((value, tier) => expect(seen[index][tier] - value).toBeLessThanOrEqual(.0301)))
  expect(share).toEqual([.5, .5, .5, 0])
  expect(towards([.3], [1], 5)).toEqual([1])
})
