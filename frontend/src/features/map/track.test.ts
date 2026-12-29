import { expect, test } from 'vitest'
import type { TrackPoint } from '../../core/types'
import { buildGpx, decodeTrack, encodeTrack, recordTrack } from './track'
import { advanceTrip, type TripFix } from './tripMeter'

// 0,0001° de latitud son unos 11,1 m.
const fix = (steps: number, seconds: number, speedMps = 11): TripFix =>
  ({ coordinate: [-5.4, 36.2 + steps * .0001], timestamp: seconds * 1000, accuracyM: 5, speedMps })

const record = (fixes: (TripFix | 'pausa')[]) => {
  const track: TrackPoint[][] = []
  let anchor: TripFix | null = null
  for (const next of fixes) {
    if (next === 'pausa') { anchor = null; continue }
    const step = advanceTrip(anchor, next)
    recordTrack(track, anchor, step)
    anchor = step.anchor
  }
  return track
}

test('graba los puntos por los que se pasa y no el baile del GPS parado', () => {
  const track = record([fix(0, 0), fix(1, 1), fix(2, 2), fix(2.9, 3, 0), fix(1.1, 4, 0), fix(3, 5)])
  expect(track.map((points) => points.map(([, , timestamp]) => timestamp / 1000))).toEqual([[0, 1, 2, 5]])
})

test('una pausa o un tramo sin señal no se unen con una recta', () => {
  expect(record([fix(0, 0), fix(1, 1), 'pausa', fix(20, 30), fix(21, 31)]).map(({ length }) => length)).toEqual([2, 2])
  expect(record([fix(0, 0), fix(1, 1), fix(200, 120), fix(201, 121)]).map(({ length }) => length)).toEqual([2, 2])
})

test('el GPX lleva cada posición con su hora', () => {
  const gpx = buildGpx(record([fix(0, 0), fix(1, 1), 'pausa', fix(20, 30), fix(21, 31)]))
  const xml = new DOMParser().parseFromString(gpx, 'application/xml')
  expect(xml.querySelector('parsererror')).toBeNull()
  expect(xml.querySelectorAll('trkseg')).toHaveLength(2)
  const point = xml.querySelectorAll('trkpt')[1]
  expect([point.getAttribute('lat'), point.getAttribute('lon'), point.textContent]).toEqual(['36.200100', '-5.400000', '1970-01-01T00:00:01.000Z'])
})

test('el recorrido archivado se recupera con un metro de precisión y ocupa mucho menos', () => {
  const start = 1_798_576_000_000
  const track = [0, 1].map((segment) => Array.from({ length: 500 }, (_, index): TrackPoint =>
    [36.198123 + index * .000173, -5.400456 - index * .000211, start + (segment * 1_000 + index) * 1_000]))
  const encoded = encodeTrack(track)
  decodeTrack(encoded).forEach((points, segment) => points.forEach((point, index) => {
    const [latitude, longitude, timestamp] = track[segment][index]
    expect(Math.abs(point[0] - latitude)).toBeLessThan(.00001)
    expect(Math.abs(point[1] - longitude)).toBeLessThan(.00001)
    expect(point[2]).toBe(timestamp)
  }))
  expect(JSON.stringify(encoded).length * 3).toBeLessThan(JSON.stringify(track).length)
})
