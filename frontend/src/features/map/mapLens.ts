import type { Coordinate } from './types'

const METRES_PER_DEGREE = 111_194.93
const EQUATOR_METRES_PER_PIXEL = 78_271.517

/** La cámara del mapa en números, para saber dónde cae un punto en la pantalla y cuánto lo encoge la distancia. */
export interface Lens {
  center: Coordinate
  /** Altura sobre el mar del punto al que mira. */
  elevationM: number
  metresPerPixel: number
  /** Punto de la pantalla en el que está el centro, con los márgenes ya contados. */
  x: number
  y: number
  /** Píxeles de la cámara al centro. */
  focalPx: number
  pitchDeg: number
  bearingDeg: number
}

export interface Seen {
  x: number
  y: number
  /** 1 en el centro del mapa, más cerca de la cámara y menos lejos. Cero o menos: queda detrás. */
  ratio: number
}

export const metresPerPixel = (zoom: number, latitude: number) => EQUATOR_METRES_PER_PIXEL * Math.cos(latitude * Math.PI / 180) / 2 ** zoom

/** Metros al este y al norte de un punto a otro. Vale para los pocos kilómetros que se ven. */
export function metresBetween([fromLongitude, fromLatitude]: Coordinate, [longitude, latitude]: Coordinate): [east: number, north: number] {
  return [(longitude - fromLongitude) * METRES_PER_DEGREE * Math.cos(fromLatitude * Math.PI / 180), (latitude - fromLatitude) * METRES_PER_DEGREE]
}

/** Dónde se ve algo que está a esa altura sobre el mar. */
export function seeThrough(lens: Lens, coordinate: Coordinate, heightM: number): Seen {
  const [east, north] = metresBetween(lens.center, coordinate)
  const bearing = lens.bearingDeg * Math.PI / 180
  const pitch = lens.pitchDeg * Math.PI / 180
  const across = (east * Math.cos(bearing) - north * Math.sin(bearing)) / lens.metresPerPixel
  const ahead = (east * Math.sin(bearing) + north * Math.cos(bearing)) / lens.metresPerPixel
  const up = (heightM - lens.elevationM) / lens.metresPerPixel
  const depth = lens.focalPx + ahead * Math.sin(pitch) - up * Math.cos(pitch)
  const ratio = depth > 0 ? lens.focalPx / depth : 0
  return { ratio, x: lens.x + across * ratio, y: lens.y - (ahead * Math.cos(pitch) + up * Math.sin(pitch)) * ratio }
}

/** Lo que MapLibre agranda los símbolos de cerca y encoge los de lejos: la mitad de lo que haría la perspectiva. */
export const symbolScale = (ratio: number) => Math.min(4, .5 + .5 * ratio)
