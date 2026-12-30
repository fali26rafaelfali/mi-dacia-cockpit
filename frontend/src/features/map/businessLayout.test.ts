import { expect, test } from 'vitest'
import { arrangePlates, lowestTier, onRoad, outOfSight, plateBox, plateLimit, type Candidate, type Placed, type Scene } from './businessLayout'

const scene = (change: Partial<Scene> = {}): Scene => ({ width: 472, height: 522, covered: [], busy: [], road: [], flat: 1, limit: 4, ...change })
const candidate = (id: number, x: number, y: number, change: Partial<Candidate> = {}): Candidate => ({ id, group: `g${id}`, foot: { x, y }, scale: 1, widthPx: 100, score: 50, ...change })
const plate = (id: number, change: Partial<Placed> = {}): Placed => ({ id, side: 'right', tall: false, since: 0, crowdedSince: null, ...change })
const none = new Map<number, number>()
const ids = (placed: Placed[]) => placed.map(({ id }) => id)
const road = [0, 522].map((y) => ({ x: 236, y, half: 20 }))

test('entran de dos en dos, de más a menos útil, y sin pasar del límite', () => {
  const candidates = [candidate(1, 60, 100), candidate(2, 60, 200, { score: 90 }), candidate(3, 60, 300, { score: 70 })]
  const first = arrangePlates([], candidates, scene({ limit: 3 }), none, 0)
  expect(ids(first.placed)).toEqual([2, 3])
  const second = arrangePlates(first.placed, candidates, scene({ limit: 3 }), none, 300)
  expect(ids(second.placed)).toEqual([2, 3, 1])
  expect(ids(arrangePlates(first.placed, candidates, scene({ limit: 2 }), none, 300).placed)).toEqual([2, 3])
})

test('uno distinto pasa por delante de otro más del mismo tipo', () => {
  const candidates = [candidate(1, 60, 80, { group: 'food', score: 52 }), candidate(2, 60, 170, { group: 'food', score: 51 }), candidate(3, 60, 260, { group: 'hotel', score: 40 })]
  expect(ids(arrangePlates([], candidates, scene(), none, 0).placed)).toEqual([1, 3])
})

test('de lado, el ancho de la calle no sube hasta las placas', () => {
  // Desde el asiento la calle se ve a ras: ancha a los lados y casi sin alto.
  const ahead = [{ x: 380, y: 246, half: 138 }, { x: 430, y: 210, half: 23 }]
  const box = { left: 500, top: 150, right: 600, bottom: 185 }
  expect(onRoad(box, scene({ road: ahead, flat: 1 }), 5)).toBe(true)
  expect(onRoad(box, scene({ road: ahead, flat: 0 }), 5)).toBe(false)
})

test('la placa sale hacia fuera de la ruta y nunca la tapa', () => {
  const { placed } = arrangePlates([], [candidate(1, 180, 200), candidate(2, 300, 200)], scene({ road }), none, 0)
  expect(placed.map(({ id, side }) => [id, side])).toEqual([[1, 'left'], [2, 'right']])
  expect(placed.some((slot) => onRoad(plateBox(candidate(slot.id, slot.id === 1 ? 180 : 300, 200), slot), scene({ road }), 0))).toBe(false)
})

test('no se pone encima de botones, señales ni de otra placa: usa el poste largo o espera', () => {
  const above = arrangePlates([], [candidate(1, 90, 300), candidate(2, 50, 300)], scene(), none, 0).placed
  expect(above.map(({ tall }) => tall)).toEqual([false, true])
  const all = [{ left: 0, top: 0, right: 472, bottom: 522 }]
  expect(arrangePlates([], [candidate(1, 60, 200)], scene({ covered: all }), none, 0).placed).toEqual([])
  expect(arrangePlates([], [candidate(1, 60, 200)], scene({ busy: all }), none, 0).placed).toEqual([])
})

test('el poste no sale de encima del coche', () => {
  const car = [{ left: 210, top: 240, right: 262, bottom: 330 }]
  expect(arrangePlates([], [candidate(1, 236, 290)], scene({ busy: car }), none, 0).placed).toEqual([])
})

test('conduciendo no entra uno que se va a ir enseguida por abajo, pero mirando el mapa sí', () => {
  expect(arrangePlates([], [candidate(1, 60, 420, { later: [{ x: 60, y: 500 }, { x: 60, y: 640 }] })], scene(), none, 0).placed).toEqual([])
  expect(ids(arrangePlates([], [candidate(1, 60, 420, { later: [{ x: 60, y: 450 }, { x: 60, y: 480 }] })], scene(), none, 0).placed)).toEqual([1])
  expect(ids(arrangePlates([], [candidate(1, 60, 420)], scene(), none, 0).placed)).toEqual([1])
})

test('de los dos lados elige el que no va a acabar cortado por el borde', () => {
  const side = (later: Candidate['later']) => arrangePlates([], [candidate(1, 120, 150, { later })], scene({ road }), none, 0).placed[0]?.side
  expect(side([{ x: 110, y: 200 }, { x: 100, y: 260 }])).toBe('left')
  expect(side([{ x: 90, y: 200 }, { x: 60, y: 260 }])).toBe('right')
})

test('mirando el mapa con el dedo, el que queda a medias se cambia de lado o se quita; en marcha se deja pasar', () => {
  const kept = (x: number, change: Partial<Scene>) => arrangePlates([plate(1, { side: 'left' })], [candidate(1, x, 200)], scene(change), none, 5_000).placed[0]
  expect(kept(40, {})).toMatchObject({ side: 'left', crowdedSince: null })
  expect(kept(40, { browsing: true })).toMatchObject({ side: 'left', crowdedSince: 5_000 })
  const late = (change: Partial<Scene>) => arrangePlates([plate(1, { side: 'left', crowdedSince: 4_000 })], [candidate(1, 40, 200)], scene({ browsing: true, ...change }), none, 5_000)
  expect(late({}).placed[0]).toMatchObject({ side: 'right', crowdedSince: null })
  expect(late({ busy: [{ left: 60, top: 0, right: 472, bottom: 522 }] })).toMatchObject({ placed: [], leaving: [{ id: 1 }] })
})

test('con dos a la vista ya no se rellena con lo que no sirve para conducir', () => {
  const candidates = [candidate(1, 60, 100), candidate(2, 60, 200), candidate(3, 60, 300, { filler: true }), candidate(4, 60, 400)]
  const first = arrangePlates([], candidates, scene(), none, 0)
  expect(ids(arrangePlates(first.placed, candidates, scene(), none, 300).placed)).toEqual([1, 2, 4])
  expect(ids(arrangePlates([], candidates.slice(2, 3), scene(), none, 0).placed)).toEqual([3])
})

test('un roce de un momento no lo quita; si dura, busca otro sitio o se va', () => {
  const close = [candidate(1, 100, 200), candidate(2, 60, 200)]
  const kept = [plate(1), plate(2, { since: 1 })]
  const first = arrangePlates(kept, close, scene(), none, 1_000)
  expect(ids(first.placed)).toEqual([1, 2])
  expect(first.placed[1].crowdedSince).toBe(1_000)
  const apart = [close[0], candidate(2, 60, 300)]
  expect(arrangePlates(first.placed, apart, scene(), none, 1_300).placed[1].crowdedSince).toBeNull()
  const moved = arrangePlates(first.placed, close, scene(), none, 1_800)
  expect(moved.placed[1]).toMatchObject({ id: 2, tall: true, crowdedSince: null })
  expect(moved.leaving).toEqual([])
  const blocked = scene({ busy: [{ left: 20, top: 90, right: 150, bottom: 150 }, { left: 64, top: 152, right: 182, bottom: 188 }] })
  expect(ids(arrangePlates(first.placed, [close[1]], blocked, none, 1_800).leaving)).toContain(2)
})

test('el que se ha quitado descansa antes de volver', () => {
  const candidates = [candidate(1, 60, 200)]
  const resting = new Map([[1, 10_000]])
  expect(arrangePlates([], candidates, scene(), resting, 12_000).placed).toEqual([])
  expect(ids(arrangePlates([], candidates, scene(), resting, 16_000).placed)).toEqual([1])
})

test('al salir del mapa desaparece sin más, y no se queda uno de cada', () => {
  expect(arrangePlates([plate(1)], [candidate(1, 60, 600)], scene(), none, 0)).toEqual({ placed: [], leaving: [] })
  expect(outOfSight({ left: 20, right: 60, top: 20, bottom: 40 }, { width: 100, height: 100, covered: [{ left: 0, top: 0, right: 100, bottom: 50 }] })).toBe(true)
})

test('el de la tarjeta abierta no se lo lleva otro', () => {
  const close = [candidate(1, 60, 200), candidate(2, 100, 212)]
  const crowded = [plate(1), plate(2, { since: 1, crowdedSince: 0 })]
  expect(ids(arrangePlates(crowded, close, scene(), none, 5_000, 2).placed)).toContain(2)
  expect(arrangePlates(crowded, close, scene(), none, 5_000, 2).placed[0]).toMatchObject({ id: 2, tall: false })
})

test('la ruta entera antes de salir y las vistas de lejos quedan sin carteles', () => {
  expect(lowestTier(15.8, false)).toBe(0)
  expect(lowestTier(13, true)).toBe(0)
  expect([15.5, 18, 18.7, 19.5].map((zoom) => lowestTier(zoom, true))).toEqual([1, 1, 2, 3])
  expect([16.5, 18, 19, 20].map((zoom) => lowestTier(zoom, false))).toEqual([1, 2, 3, 4])
})

test('conduciendo hay pocos, y en una pantalla grande alguno más', () => {
  expect(plateLimit(472, 522, true)).toBe(4)
  expect(plateLimit(1000, 680, true)).toBe(6)
  expect(plateLimit(472, 522, false)).toBeGreaterThan(plateLimit(472, 522, true))
})
