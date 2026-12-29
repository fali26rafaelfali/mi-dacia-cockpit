import { fileStamp } from '../../core/format'
import type { TrackPoint } from '../../core/types'
import type { TripFix } from './tripMeter'

/** Con el GPS activo hay un punto cada pocos metros: un salto mayor es un tramo sin señal. */
const MAX_GAP_M = 300

const round = (degrees: number) => Number(degrees.toFixed(6))

/**
 * Añade al recorrido el punto que acaba de aceptar el cuentakilómetros.
 * Tras una pausa o un tramo sin señal abre un tramo nuevo, para no dibujar una recta por donde no se ha pasado.
 */
export function recordTrack(track: TrackPoint[][], previous: TripFix | null, { anchor, addedM }: { anchor: TripFix | null; addedM: number }) {
  if (!anchor || anchor === previous) return
  if (!previous || addedM === 0 || addedM > MAX_GAP_M) track.push([])
  const [longitude, latitude] = anchor.coordinate
  track[track.length - 1].push([round(latitude), round(longitude), Math.round(anchor.timestamp)])
}

const DEGREE_SCALE = 1e5

/** Guarda cada punto como diferencia con el anterior (en 0,00001° y segundos): ocupa cuatro veces menos. */
export function encodeTrack(track: TrackPoint[][]): number[][] {
  return track.map((points) => {
    let previous = [0, 0, 0]
    return points.flatMap(([latitude, longitude, timestamp]) => {
      const current = [Math.round(latitude * DEGREE_SCALE), Math.round(longitude * DEGREE_SCALE), Math.round(timestamp / 1000)]
      const delta = current.map((value, index) => value - previous[index])
      previous = current
      return delta
    })
  })
}

export function decodeTrack(encoded: number[][]): TrackPoint[][] {
  return encoded.map((values) => {
    const points: TrackPoint[] = []
    let [latitude, longitude, seconds] = [0, 0, 0]
    for (let index = 0; index + 2 < values.length; index += 3) {
      latitude += values[index]
      longitude += values[index + 1]
      seconds += values[index + 2]
      points.push([latitude / DEGREE_SCALE, longitude / DEGREE_SCALE, seconds * 1000])
    }
    return points
  })
}

export function gpxFileName(track: TrackPoint[][]): string {
  return `recorrido-dacia-${fileStamp(track[0][0][2])}.gpx`
}

export function buildGpx(track: TrackPoint[][]): string {
  const segments = track.map((points) => `<trkseg>${points.map(([latitude, longitude, timestamp]) =>
    `<trkpt lat="${latitude.toFixed(6)}" lon="${longitude.toFixed(6)}"><time>${new Date(timestamp).toISOString()}</time></trkpt>`).join('')}</trkseg>`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Mi Dacia" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Recorrido Mi Dacia</name>${segments.join('')}</trk></gpx>`
}
