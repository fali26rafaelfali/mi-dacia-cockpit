import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { drivePath } from './drivePath'
import { ON_THE_GROUND, createDrawing, type Drawn } from './mapDrawing'
import { laneMeasures, laneWidth, realWidth } from './scale'
import type { DriveRoute, RouteManeuver } from './types'
import { pointAtDistance } from './useDemoDrive'
import { sliceRoute } from './vehicleMotion'

const SHOW_FROM_M = 250
/** Metros de la flecha antes y después del giro. */
const BEFORE_M = 26
const AFTER_M = 24
/** Sigue pintada hasta que el coche ha terminado de girar. */
const KEEP_M = 12
const HEAD_IMAGE = 'maneuver-arrow-head'

const emptyCollection = { type: 'FeatureCollection' as const, features: [] }

function addArrowHead(map: MapLibreMap): void {
  if (map.hasImage(HEAD_IMAGE)) return
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 96
  const context = canvas.getContext('2d')
  if (!context) return
  context.fillStyle = '#fff'
  context.strokeStyle = '#0a2a52'
  context.lineWidth = 7
  context.lineJoin = 'round'
  context.beginPath()
  context.moveTo(48, 10)
  context.lineTo(88, 66)
  context.lineTo(8, 66)
  context.closePath()
  context.stroke()
  context.fill()
  map.addImage(HEAD_IMAGE, context.getImageData(0, 0, 96, 96), { pixelRatio: 6 })
}

/** Flecha blanca pintada sobre la propia calle con la forma del giro. */
export function installManeuverPreview(map: MapLibreMap, beforeLine?: string, beforeHead?: string): void {
  addArrowHead(map)
  map.addSource('next-maneuver', { ...ON_THE_GROUND, data: emptyCollection })
  const layout = { 'line-cap': 'butt' as const, 'line-join': 'round' as const }
  map.addLayer({ id: 'next-maneuver-casing', type: 'line', source: 'next-maneuver', minzoom: 15, filter: ['==', ['geometry-type'], 'LineString'], layout, paint: { 'line-color': '#0a2a52' } }, beforeLine)
  map.addLayer({ id: 'next-maneuver-line', type: 'line', source: 'next-maneuver', minzoom: 15, filter: ['==', ['geometry-type'], 'LineString'], layout, paint: { 'line-color': '#fff' } }, beforeLine)
  map.addLayer({
    id: 'next-maneuver-head', type: 'symbol', source: 'next-maneuver', minzoom: 15, filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'icon-image': HEAD_IMAGE, 'icon-rotate': ['get', 'bearing'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' },
  }, beforeHead)
}

/** Vista desde el asiento va dentro de la cinta de la ruta: con el tamaño de fuera tapaba la calle. */
export function scaleManeuverPreview(map: MapLibreMap, latitude: number, seat = false): void {
  map.setLayoutProperty('next-maneuver-casing', 'visibility', seat ? 'none' : 'visible')
  map.setPaintProperty('next-maneuver-casing', 'line-width', laneWidth(latitude, .46))
  map.setPaintProperty('next-maneuver-line', 'line-width', seat ? realWidth(.3, latitude, () => 1) : laneWidth(latitude, .32))
  // La punta mide 16 px y ocupa casi todo el carril.
  const { widthPx } = laneMeasures(latitude)
  const size = [15, 16, 17, 18, 19, 20, 21].flatMap((zoom) => [zoom, widthPx(zoom) * (seat ? .36 : .95) / 16])
  map.setLayoutProperty('next-maneuver-head', 'icon-size', ['interpolate', ['exponential', 2], ['zoom'], ...size] as unknown as ExpressionSpecification)
}

/** Próximo giro que se dibuja y dónde termina: en una rotonda, en su salida. */
function nextDrawnManeuver(route: DriveRoute, distanceM: number): { maneuver: RouteManeuver; lastM: number } | null {
  for (const [index, maneuver] of route.maneuvers.entries()) {
    const roundabout = /^(roundabout|rotary)/.test(maneuver.type)
    // Seguir recto no necesita flecha, y la salida de una rotonda ya va en la de su entrada.
    if (/^exit /.test(maneuver.type) || maneuver.type === 'arrive' || (maneuver.modifier === 'straight' && !roundabout)) continue
    const following = route.maneuvers[index + 1]
    const lastM = roundabout && following && /^exit /.test(following.type) ? following.distanceM : maneuver.distanceM
    if (lastM + KEEP_M > distanceM) return { maneuver, lastM }
  }
  return null
}

export function createManeuverPreview(map: MapLibreMap, route: DriveRoute) {
  const draw = createDrawing(map, 'next-maneuver')
  const path = drivePath(route)
  let drawnFromM = -1
  let drawnToM = -1
  let arrow: Drawn[] = []
  return (distanceM: number): void => {
    const next = nextDrawnManeuver(route, distanceM)
    if (!next || next.maneuver.distanceM - distanceM > SHOW_FROM_M) return draw([])
    const endM = Math.min(route.distanceM, next.lastM + AFTER_M)
    // Por detrás del coche ya no hace falta.
    const startM = Math.max(distanceM, next.maneuver.distanceM - BEFORE_M)
    if (startM !== drawnFromM || endM !== drawnToM) {
      const coordinates = sliceRoute(path, startM, endM).map((point) => [...point])
      const { bearingDeg } = pointAtDistance(path, endM)
      arrow = [
        { type: 'Feature', id: 1, properties: {}, geometry: { type: 'LineString', coordinates } },
        { type: 'Feature', id: 2, properties: { bearing: bearingDeg }, geometry: { type: 'Point', coordinates: coordinates[coordinates.length - 1] } },
      ]
      drawnFromM = startM
      drawnToM = endM
    }
    draw(arrow)
  }
}
