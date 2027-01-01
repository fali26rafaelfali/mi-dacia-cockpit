import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { drivePath } from './drivePath'
import { installManeuverPreview, scaleManeuverPreview } from './Maneuvers3D'
import { ON_THE_GROUND, createDrawing } from './mapDrawing'
import { laneMeasures, laneWidth, realWidth, scaleStreets } from './scale'
import type { RouteIncident } from '../traffic/traffic'
import { dressStreets, nameOnAsphalt } from './streetColours'
import { installStreetSurface, scaleStreetSurface } from './streetSurface'
import type { Coordinate, DriveRoute, RoutePoint } from './types'
import { pointAtDistance } from './useDemoDrive'
import { sliceRoute } from './vehicleMotion'

const ARROW_EVERY_M = 25
const SEAT_ROUTE_M = .95
/** De cerca basta con lo último recorrido, y a trozos: así solo cambia el del coche. */
const TRAIL_M = 3_000
const PIECE_M = 150

const nothing = { type: 'FeatureCollection' as const, features: [] }
const line = (coordinates: readonly Coordinate[]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: coordinates.map((point) => [...point]) } })

function addImage(map: MapLibreMap, name: string, width: number, height: number, pixelRatio: number, draw: (context: CanvasRenderingContext2D) => void) {
  if (map.hasImage(name)) return
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  draw(context)
  map.addImage(name, context.getImageData(0, 0, width, height), { pixelRatio })
}

function addImages(map: MapLibreMap) {
  // Grandes de origen: al acercar mucho el mapa no se ven borrosas.
  addImage(map, 'route-direction-arrow', 72, 72, 6, (context) => {
    context.strokeStyle = '#fff'
    context.lineWidth = 13
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.beginPath()
    context.moveTo(14, 48)
    context.lineTo(36, 24)
    context.lineTo(58, 48)
    context.stroke()
  })
  for (const [name, colour] of [['route-destination-pin', '#e23b3b'], ['route-stop-pin', '#e8871e']]) addImage(map, name, 120, 156, 3, (context) => {
    context.fillStyle = colour
    context.strokeStyle = '#fff'
    context.lineWidth = 8
    context.beginPath()
    context.moveTo(60, 150)
    context.bezierCurveTo(48, 118, 12, 96, 12, 58)
    context.arc(60, 58, 48, Math.PI, 0)
    context.bezierCurveTo(108, 96, 72, 118, 60, 150)
    context.closePath()
    context.fill()
    context.stroke()
    context.fillStyle = '#fff'
    context.beginPath()
    context.arc(60, 58, 18, 0, Math.PI * 2)
    context.fill()
  })
}

/** Flechas fijas en el suelo. De lejos solo se ven algunas; si no, la ruta parece un alambre de espino. */
export function routeArrows(route: DriveRoute) {
  const features = []
  const path = drivePath(route)
  for (let index = 1; index * ARROW_EVERY_M < route.distanceM - 10; index += 1) {
    const { coordinate, bearingDeg } = pointAtDistance(path, index * ARROW_EVERY_M)
    features.push({
      type: 'Feature' as const,
      properties: { bearing: bearingDeg, minZoom: index % 8 === 0 ? 15 : index % 4 === 0 ? 16.5 : index % 2 === 0 ? 17.5 : 19 },
      geometry: { type: 'Point' as const, coordinates: [...coordinate] },
    })
  }
  return { type: 'FeatureCollection' as const, features }
}

export function installRouteLayers(map: MapLibreMap): void {
  addImages(map)
  for (const source of ['demo-route', 'route-travelled', 'route-arrows', 'route-stops', 'route-destination', 'route-traffic']) map.addSource(source, { ...ON_THE_GROUND, data: nothing })
  const layers = map.getStyle().layers
  // Debajo de los edificios (se ve a través de ellos) y de los nombres de las calles.
  const buildings = layers.find(({ id }) => id === 'building-3d')?.id ?? layers.find(({ type }) => type === 'symbol')?.id
  const names = layers.find(({ id }) => id.startsWith('highway-name'))?.id
  const layout = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
  const roads = layers.find((layer) => 'source-layer' in layer && layer['source-layer'] === 'transportation')
  if (roads && 'source' in roads) {
    installStreetSurface(map, roads.source, buildings)
    // La raya del centro: sin ella no se ve que el coche va por su lado. En las de un sentido solo la hay si caben dos carriles.
    map.addLayer({
      id: 'lane-centre', type: 'line', source: roads.source, 'source-layer': 'transportation', minzoom: 17,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], true, false], ['any', ['!=', ['get', 'oneway'], 1], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false]], ['!=', ['get', 'ramp'], 1], ['!=', ['get', 'brunnel'], 'tunnel']],
      paint: { 'line-color': ['match', ['get', 'class'], 'minor', '#a3a5a6', '#f1f0ea'], 'line-dasharray': [11, 15] },
    }, buildings)
  }
  map.addLayer({ id: 'demo-route-casing', type: 'line', source: 'demo-route', layout, paint: { 'line-color': '#0a3a73' } }, buildings)
  map.addLayer({ id: 'demo-route-line', type: 'line', source: 'demo-route', layout, paint: { 'line-color': '#1f86f5' } }, buildings)
  map.addLayer({ id: 'route-traffic-line', type: 'line', source: 'route-traffic', layout, paint: { 'line-color': ['case', ['get', 'severe'], '#d8322a', '#f0861c'] } }, buildings)
  map.addLayer({ id: 'route-travelled-line', type: 'line', source: 'route-travelled', layout, paint: { 'line-color': '#8d9fb0' } }, buildings)
  map.addLayer({
    id: 'demo-route-arrows', type: 'symbol', source: 'route-arrows', minzoom: 15,
    filter: ['>=', ['zoom'], ['get', 'minZoom']] as unknown as FilterSpecification,
    layout: { 'icon-image': 'route-direction-arrow', 'icon-rotate': ['get', 'bearing'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' },
  }, names)
  installManeuverPreview(map, buildings, names)
  map.addLayer({
    id: 'route-stops', type: 'symbol', source: 'route-stops',
    layout: { 'icon-image': 'route-stop-pin', 'icon-size': .8, 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  })
  map.addLayer({
    id: 'route-destination', type: 'symbol', source: 'route-destination',
    layout: { 'icon-image': 'route-destination-pin', 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  })
  // Nombres de calle algo más grandes de cerca, que es cuando se leen conduciendo.
  for (const { id } of layers) {
    if (!id.startsWith('highway-name')) continue
    map.setLayoutProperty(id, 'text-size', ['interpolate', ['linear'], ['zoom'], 13, 12, 14, 13, 17, 14.5, 19, 18])
    if (!id.endsWith('path')) nameOnAsphalt(map, id)
  }
  // Los comercios estorban al conducir: solo salen si se acerca mucho el mapa.
  if (map.getLayer('poi_r20')) map.setLayerZoomRange('poi_r20', 19.3, 24)
  if (map.getLayer('poi_r7')) map.setLayerZoomRange('poi_r7', 18.7, 24)
  dressStreets(map)
  if (map.getLayer('highway-shield-non-us')) map.setLayoutProperty('highway-shield-non-us', 'symbol-spacing', 650)
}

/** Cambia la ruta sin volver a cargar el mapa: al recalcular conduciendo no se queda en blanco. */
export function showRoute(map: MapLibreMap, route: DriveRoute): void {
  const latitude = route.points[0].coordinate[1]
  const end = route.points[route.points.length - 1].coordinate
  const set = (id: string, data: Parameters<GeoJSONSource['setData']>[0]) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(data)
  set('demo-route', line(drivePath(route).map(({ coordinate }) => coordinate)))
  set('route-arrows', routeArrows(route))
  set('route-stops', { type: 'FeatureCollection', features: route.maneuvers.filter(({ type }) => type === 'waypoint').map(({ coordinate }) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [...coordinate] } })) })
  set('route-destination', { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [...end] } })
  scaleStreets(map, latitude)
  scaleStreetSurface(map, latitude)
  if (map.getLayer('lane-centre')) map.setPaintProperty('lane-centre', 'line-width', realWidth(.17, latitude, () => .9))
  scaleRoute(map, route, false)
  // La flecha mide 12 px; ocupa la mitad del carril.
  const { widthPx } = laneMeasures(latitude)
  const arrowSize = [15, 16, 17, 18, 19, 20, 21].flatMap((zoom) => [zoom, widthPx(zoom) * .5 / 12])
  map.setLayoutProperty('demo-route-arrows', 'icon-size', ['interpolate', ['exponential', 2], ['zoom'], ...arrowSize] as unknown as ExpressionSpecification)
}

/** Un accidente es un punto: sin esto no se vería en la línea. */
const SHORTEST_TRAFFIC_M = 120

/** Los tramos con problemas, en naranja o en rojo sobre la línea de la ruta. Lo ya recorrido los tapa. */
export function showTraffic(map: MapLibreMap, route: DriveRoute, incidents: readonly Pick<RouteIncident, 'fromM' | 'toM' | 'severe'>[]): void {
  const path = drivePath(route)
  const source = map.getSource('route-traffic') as GeoJSONSource | undefined
  // Lo grave, encima.
  const features = incidents.toSorted((a, b) => Number(a.severe) - Number(b.severe)).map(({ fromM, toM, severe }) => ({
    ...line(sliceRoute(path, fromM, Math.max(toM, fromM + SHORTEST_TRAFFIC_M))), properties: { severe },
  }))
  source?.setData({ type: 'FeatureCollection', features })
}

/** Vista desde el asiento la ruta es una cinta estrecha sobre el asfalto: a todo lo ancho del carril no se veía la calle. */
export function scaleRoute(map: MapLibreMap, route: DriveRoute, seat: boolean): void {
  if (!map.getLayer('demo-route-line')) return
  const latitude = route.points[0].coordinate[1]
  map.setPaintProperty('demo-route-casing', 'line-width', laneWidth(latitude, 1.16, 4))
  for (const id of ['demo-route-line', 'route-traffic-line']) {
    map.setPaintProperty(id, 'line-width', seat ? realWidth(SEAT_ROUTE_M, latitude, () => 1) : laneWidth(latitude))
    map.setPaintProperty(id, 'line-opacity', seat ? .82 : 1)
  }
  map.setPaintProperty('route-travelled-line', 'line-width', laneWidth(latitude))
  for (const id of ['demo-route-casing', 'route-travelled-line']) map.setLayoutProperty(id, 'visibility', seat ? 'none' : 'visible')
  scaleManeuverPreview(map, latitude, seat)
}

/** Lo ya recorrido, en gris. */
export function createTrail(map: MapLibreMap, path: RoutePoint[]) {
  const draw = createDrawing(map, 'route-travelled')
  const finished = new Map<number, ReturnType<typeof piece>>()
  const piece = (id: number, fromM: number, toM: number) => ({ ...line(sliceRoute(path, fromM, toM)), id })
  return (travelledM: number, near: boolean): void => {
    if (travelledM <= 0) return draw([])
    if (!near) return draw([piece(1, 0, travelledM)])
    const pieces = []
    for (let index = Math.floor(Math.max(0, travelledM - TRAIL_M) / PIECE_M); index * PIECE_M < travelledM; index += 1) {
      const fromM = index * PIECE_M
      const whole = fromM + PIECE_M <= travelledM
      const drawn = whole && finished.get(index) || piece(index + 2, fromM, Math.min(fromM + PIECE_M, travelledM))
      if (whole) finished.set(index, drawn)
      pieces.push(drawn)
    }
    draw(pieces)
  }
}
