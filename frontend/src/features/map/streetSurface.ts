import type { ExpressionSpecification, FilterSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { GROUND_TILES } from './groundTiles'
import { metresToPixels, roadStretch, streetWidthM } from './scale'
import { asphaltByClass, SIDEWALK } from './streetColours'
import { addAsphalt } from './surfacePatterns'

/**
 * Lo que hace que una calle parezca de verdad al acercarse: aceras, líneas de los bordes y grano del asfalto.
 * Los bordes se pintan enteros y encima va otra vez el firme, algo más estrecho: así la línea se abre sola en
 * cada cruce, sin saber dónde están los cruces.
 */

const NEAR_STOPS = [15, 16, 17, 18, 19, 20, 21, 22]
/** Las que llevan línea en el borde. */
const MARKED = ['motorway', 'trunk', 'primary', 'secondary']
const WITH_SIDEWALK = ['primary', 'secondary', 'tertiary', 'minor']
const PAVED = [...MARKED, 'tertiary', 'minor', 'service', 'track']
const SIDEWALK_M = 1.8
/** Del borde del asfalto a la línea, y su grueso. */
const EDGE_IN_M = .35
const EDGE_M = .17

/** El nombre de la capa del estilo que pinta cada tipo de vía: de ahí sale su ancho. */
const LAYER_OF: Record<string, string> = { motorway: 'road_motorway', trunk: 'road_trunk_primary', primary: 'road_trunk_primary', secondary: 'road_secondary_tertiary', tertiary: 'road_secondary_tertiary', minor: 'road_minor', service: 'road_service_track', track: 'road_service_track' }
const widthM = (kind: string) => streetWidthM(LAYER_OF[kind])!

/** Por donde pisan las ruedas el asfalto está más oscuro y pulido: una banda en cada carril. */
const WORN = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']
const WORN_M = 1.7

const onlyIn = (kinds: readonly string[], bridge: boolean) => ['all', ['==', ['geometry-type'], 'LineString'], ['match', ['get', 'class'], [...kinds], true, false], [bridge ? '==' : '!=', ['get', 'brunnel'], 'bridge'], ['!=', ['get', 'brunnel'], 'tunnel']] as unknown as FilterSpecification

/** Un ancho distinto para cada tipo de vía, en metros de verdad. */
function widthByClass(kinds: readonly string[], latitude: number, metres: (kind: string) => number): ExpressionSpecification {
  const at = (zoom: number) => ['match', ['get', 'class'], ...kinds.flatMap((kind) => [kind, Number(metresToPixels(metres(kind) * roadStretch(zoom), zoom, latitude).toFixed(2))]), 0]
  return ['interpolate', ['exponential', 2], ['zoom'], ...NEAR_STOPS.flatMap((zoom) => [zoom, at(zoom)])] as unknown as ExpressionSpecification
}

/** `above`: la capa que va justo encima de las calles, normalmente la de los edificios. */
export function installStreetSurface(map: MapLibreMap, source: string, above: string | undefined): void {
  const from = { type: 'line' as const, source, 'source-layer': 'transportation' }
  const layout = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
  const order = map.getLayersOrder()
  // Por debajo del suelo del campo, que la tapa: así solo hay aceras en los pueblos.
  const ground = order.includes(GROUND_TILES) ? GROUND_TILES : order.find((id) => id.startsWith('road_') && id.endsWith('_casing'))
  map.addLayer({ ...from, id: 'acera', minzoom: 15, layout, filter: onlyIn(WITH_SIDEWALK, false), paint: { 'line-color': SIDEWALK, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, 1] } }, ground)
  for (const bridge of [false, true]) {
    // Las calles que pasan por debajo de un puente no pueden pintarse encima de él.
    const before = bridge ? above : order.find((id) => id.startsWith('bridge_')) ?? above
    const name = bridge ? '-puente' : ''
    map.addLayer({ ...from, id: `calzada-borde${name}`, minzoom: 16, layout, filter: onlyIn(MARKED, bridge), paint: { 'line-color': '#f1f0ea' } }, before)
    map.addLayer({ ...from, id: `calzada-firme${name}`, minzoom: 16, layout, filter: onlyIn(PAVED, bridge), paint: { 'line-color': asphaltByClass() } }, before)
  }
  const over = order.find((id) => id.startsWith('bridge_')) ?? above
  map.addLayer({ ...from, id: 'calzada-rodadas', minzoom: 16.5, layout: { 'line-join': 'round' }, filter: onlyIn(WORN, false), paint: { 'line-color': '#1c1d1f', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16.5, 0, 17.5, .17] } }, over)
  const grain = addAsphalt(map)
  if (grain) map.addLayer({ ...from, id: 'calzada-grano', minzoom: 16.5, layout, filter: ['all', onlyIn(PAVED.filter((kind) => kind !== 'track'), false)] as unknown as FilterSpecification, paint: { 'line-pattern': grain } }, over)
}

export function scaleStreetSurface(map: MapLibreMap, latitude: number): void {
  const set = (id: string, width: ExpressionSpecification) => { if (map.getLayer(id)) map.setPaintProperty(id, 'line-width', width) }
  set('acera', widthByClass(WITH_SIDEWALK, latitude, (kind) => widthM(kind) + 2 * SIDEWALK_M))
  set('calzada-grano', widthByClass(PAVED, latitude, widthM))
  set('calzada-rodadas', widthByClass(WORN, latitude, () => WORN_M))
  if (map.getLayer('calzada-rodadas')) {
    map.setPaintProperty('calzada-rodadas', 'line-gap-width', widthByClass(WORN, latitude, (kind) => widthM(kind) / 2 - WORN_M))
    map.setPaintProperty('calzada-rodadas', 'line-blur', widthByClass(WORN, latitude, () => WORN_M * .45))
  }
  for (const name of ['', '-puente']) {
    set(`calzada-borde${name}`, widthByClass(MARKED, latitude, (kind) => widthM(kind) - 2 * EDGE_IN_M))
    set(`calzada-firme${name}`, widthByClass(PAVED, latitude, (kind) => widthM(kind) - (MARKED.includes(kind) ? 2 * (EDGE_IN_M + EDGE_M) : 0)))
  }
}
