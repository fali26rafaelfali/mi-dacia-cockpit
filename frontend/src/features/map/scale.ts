import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'

/** Metros por píxel en el ecuador con zoom 0 (mosaicos de 512 px). */
const EQUATOR_METRES_PER_PIXEL = 78_271.517
const ZOOM_STOPS = [5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]

/**
 * Las calles se dibujan algo más anchas que en la realidad, como en cualquier navegador: a su tamaño
 * exacto el carril sería tan fino que no cabría un coche que se distinga.
 */
const STRETCH = 1.5
const FAR_STRETCH = 1.7
/** Un carril de los normales. */
const LANE_M = 3.4
/** Del eje de la calle al centro del carril tal como se dibuja: aquí se circula por la derecha. */
export const LANE_OFFSET_M = 1.4 * STRETCH
/** Parte del carril que ocupa el coche. Siempre le queda sitio a los lados. */
const CAR_IN_LANE = .76
/** Por debajo de esto el coche no se distingue de un vistazo. */
const CAR_MIN_WIDTH_PX = 21

export function metresToPixels(metres: number, zoom: number, latitude: number): number {
  return metres * 2 ** zoom / (EQUATOR_METRES_PER_PIXEL * Math.cos(latitude * Math.PI / 180))
}

export const roadStretch = (zoom: number) => zoom <= 18 ? FAR_STRETCH : STRETCH

/** Grosor mínimo de la ruta para verla de un vistazo con el mapa lejos. */
const laneMinimum = (zoom: number) => zoom <= 9 ? 4 : zoom <= 13 ? 5 : zoom <= 15 ? 9 : zoom <= 16 ? 18 : zoom <= 17 ? 26 : 28

export const laneWidth = (latitude: number, factor = 1, extraPx = 0) => realWidth(LANE_M * factor, latitude, (zoom) => laneMinimum(zoom) + extraPx)

/** Las mismas medidas que las capas del mapa, para que el coche quepa siempre en su carril. */
export function laneMeasures(latitude: number) {
  const width = readZoomWidth(laneWidth(latitude))!
  return {
    widthPx: width,
    carWidthPx: (zoom: number) => Math.max(CAR_MIN_WIDTH_PX, width(zoom) * CAR_IN_LANE),
  }
}

/** De lejos, el ancho que se lea bien; de cerca, los metros reales. Entre paradas crece como el propio mapa. */
export function realWidth(metres: number, latitude: number, minimumPx: (zoom: number) => number): ExpressionSpecification {
  const stops = ZOOM_STOPS.flatMap((zoom) => [zoom, Number(Math.max(minimumPx(zoom), metresToPixels(metres * roadStretch(zoom), zoom, latitude)).toFixed(2))])
  return ['interpolate', ['exponential', 2], ['zoom'], ...stops] as unknown as ExpressionSpecification
}

/** Valor de un ancho "interpolate" por zoom del estilo base, o null si está escrito de otra forma. */
export function readZoomWidth(width: unknown): ((zoom: number) => number) | null {
  if (typeof width === 'number') return () => width
  if (!Array.isArray(width) || width[0] !== 'interpolate' || !Array.isArray(width[1]) || JSON.stringify(width[2]) !== '["zoom"]') return null
  const base = width[1][0] === 'exponential' ? Number(width[1][1]) : width[1][0] === 'linear' ? 1 : Number.NaN
  const stops = width.slice(3) as unknown[]
  if (!Number.isFinite(base) || stops.length < 2 || stops.length % 2 || !stops.every((value) => typeof value === 'number')) return null
  const pairs = Array.from({ length: stops.length / 2 }, (_, index) => [stops[index * 2], stops[index * 2 + 1]] as [number, number])
  return (zoom) => {
    if (zoom <= pairs[0][0]) return pairs[0][1]
    const next = pairs.findIndex(([stop]) => zoom <= stop)
    if (next < 0) return pairs[pairs.length - 1][1]
    const [fromZoom, from] = pairs[next - 1]
    const [toZoom, to] = pairs[next]
    const amount = base === 1 ? (zoom - fromZoom) / (toZoom - fromZoom) : (base ** (zoom - fromZoom) - 1) / (base ** (toZoom - fromZoom) - 1)
    return from + (to - from) * amount
  }
}

/** Ancho habitual de la calzada por tipo de vía. OSM casi nunca trae el ancho exacto de cada calle. */
export function streetWidthM(layerId: string): number | null {
  if (/rail/.test(layerId)) return null
  const metres = /motorway_link/.test(layerId) ? 6.5
    : /motorway/.test(layerId) ? 10.5
    : /trunk_primary/.test(layerId) ? 9
    : /secondary/.test(layerId) ? 7.5
    : /minor|street/.test(layerId) ? 6
    : /link/.test(layerId) ? 6
    : /service/.test(layerId) ? 4.5
    : /path|pedestrian/.test(layerId) ? 2.5
    : null
  return metres !== null && /casing/.test(layerId) ? metres * 1.16 : metres
}

const originalWidths = new WeakMap<MapLibreMap, Map<string, (zoom: number) => number>>()

/**
 * El estilo base casi no ensancha las calles al acercar el mapa, pero los edificios sí crecen:
 * quedaban rayas finas en medio de una explanada. Aquí crecen a la vez.
 */
export function scaleStreets(map: MapLibreMap, latitude: number): void {
  const widths = originalWidths.get(map) ?? new Map<string, (zoom: number) => number>()
  originalWidths.set(map, widths)
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'line' || layer['source-layer'] !== 'transportation') continue
    const metres = streetWidthM(layer.id)
    const original = widths.get(layer.id) ?? readZoomWidth(layer.paint?.['line-width'])
    if (metres === null || !original) continue
    widths.set(layer.id, original)
    map.setPaintProperty(layer.id, 'line-width', realWidth(metres, latitude, original))
  }
}
