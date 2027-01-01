import { expect, test } from 'vitest'
import { planRoadside } from './roadside'
import { buildDriveRoute } from './route'
import { roundaboutsMissing, savedRoundabouts, unpackZone } from './zoneRoundabouts'

const packed = {
  kinds: ['primary', 'residential'],
  ways: [
    [7, 0, 1, 1, [-53500000, 362000000, 2000, 0, 0, 2000, -2000, -2000]],
    [8, 1, 2, 0, [-53500000, 362000000, -5001, -3]],
  ] as [number, number, number, number, number[]][],
  rings: [[-53500000, 362000000, -53498000, 362002000, [0, 1]]] as [number, number, number, number, number[]][],
}

test('los puntos se desempaquetan con los mismos números que da OSM', () => {
  const [{ ways: [ring, street] }] = unpackZone(packed)
  expect(ring.tags).toEqual({ highway: 'primary', oneway: 'yes', junction: 'roundabout' })
  expect(ring.geometry?.[0]).toEqual(ring.geometry?.[3])
  expect(street.tags).toEqual({ highway: 'residential', oneway: '-1' })
  expect(street.geometry).toEqual([{ lon: -5.35, lat: 36.2 }, { lon: -5.3505001, lat: 36.1999997 }])
})

test('lo descargado manda sobre lo guardado, y fuera del tramo no se pone nada', () => {
  const saved = unpackZone(packed)
  const [tile] = saved[0].tiles
  expect(roundaboutsMissing(saved, new Set([tile]), new Set())).toHaveLength(2)
  expect(roundaboutsMissing(saved, new Set([tile]), new Set(saved[0].tiles))).toHaveLength(0)
  expect(roundaboutsMissing(saved, new Set(['0:0']), new Set())).toHaveLength(0)
})

test('una rotonda de la zona sale con su jardín sin descargar nada', async () => {
  const saved = await savedRoundabouts()
  expect(saved.length).toBeGreaterThan(300)
  const planned = saved.filter((_, index) => index % 10 === 0).map(({ ways }) => {
    const { lon, lat } = ways.find(({ tags }) => tags?.junction)!.geometry![0]
    const { islands, signs } = planRoadside(ways, buildDriveRoute([[lon - .0008, lat], [lon + .0008, lat]], 'osrm'))
    expect(signs).toHaveLength(0)
    return islands.length
  })
  // Las pintadas en el suelo y las que cruza una calle se quedan sin isleta.
  expect(planned.filter(Boolean).length / planned.length).toBeGreaterThan(.7)
})
