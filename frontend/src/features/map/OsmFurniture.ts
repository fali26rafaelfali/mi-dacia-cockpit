import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { ON_THE_GROUND } from './mapDrawing'
import { readSaved, saveBatch } from './osmStore'
import { roadsideQuery, tileBoxes, tilesAlong } from './osmTiles'
import { planRoadside, type OsmElement } from './roadside'
import { overpassEndpoints } from './routePlaces'
import { metresToPixels } from './scale'
import { PLATE_PX, addSignImages } from './signIcons'
import { lightOf } from './landscape'
import { TreeLayer } from './treeLayer'
import { ISLANDS, ISLAND_LAYERS, installIslands, islandFeatures } from './roundabouts'
import type { DriveRoute } from './types'
import { projectOnRoute } from './vehicleMotion'
import { roundaboutsMissing, savedRoundabouts, type SavedRoundabout } from './zoneRoundabouts'

interface OverpassResponse {
  elements?: OsmElement[]
  /** Overpass responde 200 aunque se quede a medias: lo dice aquí. */
  remark?: string
}

/** Datos ya descargados, por casillas del mapa: al recalcular la ruta solo se piden las que faltan. */
interface Batch {
  tiles: ReadonlySet<string>
  elements: OsmElement[]
}

interface Furniture {
  trees: TreeLayer
  batches: Batch[]
  peaks: OsmElement[]
  /** Las rotondas que la app lleva guardadas. */
  saved: readonly SavedRoundabout[]
  arranged: boolean
}

/** En un viaje largo se carga lo de los próximos kilómetros y se renueva al avanzar. */
const SECTION_M = 8_000
const BEHIND_M = 600
const RENEW_BEFORE_END_M = 3_000
const CHECK_EVERY_MS = 4_000
const RETRY_AFTER_MS = 30_000
/** Algo más de lo que el propio servidor se da para contestar. */
const ANSWER_WITHIN_MS = 28_000
const KEPT_BATCHES = 4

/** Ancho de la placa: las de la ruta, ensanchadas como las calles y el coche; las demás, bastante menores. */
const OWN_PLATE_M = 3
const SIDE_PLATE_M = 1.9
/** Mínimo para reconocerlas de lejos, en píxeles. */
const ownMinimum = (zoom: number) => zoom <= 15 ? 15 : zoom <= 16 ? 18 : zoom <= 17 ? 21 : 24
const sideMinimum = () => 11

const furniture = new WeakMap<MapLibreMap, Furniture>()
const emptyCollection = { type: 'FeatureCollection' as const, features: [] }

export function routeBounds(route: DriveRoute, buffer = .006): [number, number, number, number] {
  const longitudes = route.points.map((point) => point.coordinate[0])
  const latitudes = route.points.map((point) => point.coordinate[1])
  return [
    Math.min(...latitudes) - buffer,
    Math.min(...longitudes) - buffer,
    Math.max(...latitudes) + buffer,
    Math.max(...longitudes) + buffer,
  ]
}

/** De cerca, metros de verdad; de lejos, lo justo para reconocerla. */
export function plateSize(metres: number, latitude: number, minimumPx: (zoom: number) => number): ExpressionSpecification {
  const stops = [14, 15, 16, 17, 18, 19, 20, 21, 22].flatMap((zoom) => [zoom, Number((Math.max(minimumPx(zoom), metresToPixels(metres, zoom, latitude)) / PLATE_PX).toFixed(3))])
  return ['interpolate', ['exponential', 2], ['zoom'], ...stops] as unknown as ExpressionSpecification
}

export function installOsmFurniture(map: MapLibreMap): void {
  addSignImages(map)
  map.addSource('osm-road-furniture', { ...ON_THE_GROUND, data: emptyCollection })
  map.addLayer({
    id: 'osm-zebras', type: 'fill', source: 'osm-road-furniture', minzoom: 17,
    filter: ['==', ['get', 'kind'], 'zebra'],
    paint: { 'fill-color': '#ffffff', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 17, 0, 17.6, .92] },
  })
  installIslands(map)
  const trees = new TreeLayer('osm-trees', lightOf)
  map.addLayer(trees)
  furniture.set(map, { trees, batches: [], peaks: [], saved: [], arranged: false })
  // Si la tablet reinicia la tarjeta gráfica, MapLibre rehace sus capas, pero no las propias.
  map.on('webglcontextlost', () => trees.forget())
  map.on('webglcontextrestored', () => {
    map.once('styledata', () => { if (!map.getLayer(trees.id)) map.addLayer(trees, map.getLayer('building-3d') ? 'building-3d' : undefined) })
  })

  const signs = {
    type: 'symbol' as const, source: 'osm-road-furniture',
    layout: {
      'icon-image': ['step', ['zoom'], ['concat', 'osm-', ['get', 'icon']], 20, ['concat', 'osm-', ['get', 'icon'], '-cerca']] as unknown as ExpressionSpecification,
      'icon-anchor': 'bottom' as const, 'icon-allow-overlap': false, 'icon-padding': 0,
      'symbol-sort-key': ['get', 'rank'] as unknown as ExpressionSpecification,
      'icon-pitch-alignment': 'viewport' as const, 'icon-rotation-alignment': 'viewport' as const,
    },
  }
  // Las de otras calles, pequeñas y apagadas, y solo muy de cerca.
  map.addLayer({
    ...signs, id: 'osm-side-signs', minzoom: 18.4, filter: ['all', ['==', ['get', 'kind'], 'sign'], ['!', ['get', 'own']]],
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 18.4, 0, 18.8, .7] },
  })
  map.addLayer({
    ...signs, id: 'osm-signs', minzoom: 15.5, filter: ['all', ['==', ['get', 'kind'], 'sign'], ['get', 'own']],
    // Los pasos de peatones son muchos: no salen hasta estar a escala de calle.
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, ['case', ['==', ['get', 'icon'], 'crossing'], 0, 1], 17, 1] },
  })
  map.addLayer({
    id: 'osm-peaks', type: 'symbol', source: 'osm-road-furniture', minzoom: 10, maxzoom: 17.8,
    filter: ['==', ['get', 'kind'], 'peak'],
    layout: {
      'text-field': ['concat', '▲ ', ['get', 'name'], ['case', ['has', 'elevation'], ['concat', '\n', ['get', 'elevation'], ' m'], '']],
      'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 15, 13],
      'text-anchor': 'bottom', 'text-offset': [0, -.5], 'text-allow-overlap': false,
      'symbol-height-offset': 18, 'symbol-height-anchor': 'ground',
    },
    paint: { 'text-color': '#f1f5f7', 'text-halo-color': '#17242dcc', 'text-halo-width': 2 },
  })
}

/** Tamaños para esta latitud y cada cosa en su altura: las franjas sobre la ruta y los árboles tras los edificios. */
function arrange(map: MapLibreMap, state: Furniture, latitude: number): void {
  if (state.arranged || !map.getLayer('osm-signs')) return
  state.arranged = true
  map.setLayoutProperty('osm-signs', 'icon-size', plateSize(OWN_PLATE_M, latitude, ownMinimum))
  map.setLayoutProperty('osm-side-signs', 'icon-size', plateSize(SIDE_PLATE_M, latitude, sideMinimum))
  const buildings = map.getLayer('building-3d') ? 'building-3d' : undefined
  if (!buildings) return
  if (map.getLayer('osm-zebras')) map.moveLayer('osm-zebras', map.getLayer('next-maneuver-casing') ? 'next-maneuver-casing' : buildings)
  for (const id of [...ISLAND_LAYERS, 'osm-trees']) if (map.getLayer(id)) map.moveLayer(id, buildings)
}

/** Pinta lo que se sepa de este tramo de la ruta. */
function show(map: MapLibreMap, { trees, batches, peaks, saved }: Furniture, route: DriveRoute, fromM: number, toM: number): number {
  const elements = new Map<string, OsmElement>()
  for (const batch of batches) for (const element of batch.elements) elements.set(`${element.type}${element.id}`, element)
  const known = new Set(batches.flatMap(({ tiles }) => [...tiles]))
  for (const way of roundaboutsMissing(saved, tilesAlong(route, fromM, toM), known)) {
    const key = `${way.type}${way.id}`
    if (!elements.has(key)) elements.set(key, way)
  }
  const roadside = planRoadside([...elements.values()], route, fromM, toM)
  trees.set(roadside.trees, roadside.lamps)
  const features = [
    ...roadside.signs.map(({ coordinate, ...properties }) => ({ type: 'Feature' as const, properties: { kind: 'sign', ...properties }, geometry: { type: 'Point' as const, coordinates: [...coordinate] } })),
    ...roadside.zebras.map((stripes) => ({ type: 'Feature' as const, properties: { kind: 'zebra' }, geometry: { type: 'MultiPolygon' as const, coordinates: stripes.map((ring) => [ring.map((corner) => [...corner])]) } })),
    ...peaks.flatMap(({ lat, lon, tags }) => {
      if (lat === undefined || lon === undefined || !tags?.name) return []
      const elevation = tags.ele?.match(/-?\d+(?:\.\d+)?/)?.[0]
      return [{ type: 'Feature' as const, properties: { kind: 'peak', name: tags.name, ...(elevation ? { elevation } : {}) }, geometry: { type: 'Point' as const, coordinates: [lon, lat] } }]
    }),
  ]
  const source = map.getSource('osm-road-furniture') as GeoJSONSource | undefined
  source?.setData({ type: 'FeatureCollection', features })
  ;(map.getSource(ISLANDS) as GeoJSONSource | undefined)?.setData(islandFeatures(roadside.islands))
  return features.length + roadside.trees.length + roadside.lamps.length
}

async function ask(endpoint: string, query: string, signal: AbortSignal): Promise<{ elements: OsmElement[]; complete: boolean }> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, ANSWER_WITHIN_MS)
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Overpass respondió ${response.status}`)
    const { elements, remark } = await response.json() as OverpassResponse
    if (remark && !elements?.length) throw new Error('Overpass no terminó la consulta')
    return { elements: elements ?? [], complete: !remark }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

async function download(query: string, signal: AbortSignal): Promise<{ elements: OsmElement[]; complete: boolean }> {
  let lastError: unknown
  for (const endpoint of overpassEndpoints()) {
    try {
      return await ask(endpoint, query, signal)
    } catch (error) {
      if (signal.aborted) throw error
      lastError = error
    }
  }
  throw lastError
}

/**
 * Señales, pasos de peatones, árboles y farolas reales de OSM junto a la ruta. Conviene llamarla con cada
 * ruta nueva, también al recalcular: qué señales son para el conductor depende de por dónde va.
 */
export async function loadRealOsmFurniture(map: MapLibreMap, route: DriveRoute, signal: AbortSignal): Promise<number> {
  const state = furniture.get(map)
  if (!state) return 0
  arrange(map, state, route.points[0].coordinate[1])
  if (!state.saved.length) state.saved = await savedRoundabouts()
  if (signal.aborted) return 0

  let shown = [0, 0]
  const loadFrom = async (startM: number): Promise<number> => {
    const [fromM, toM] = [startM - BEHIND_M, startM + SECTION_M]
    const wanted = tilesAlong(route, fromM, toM)
    const without = (tiles: ReadonlySet<string>, batches: readonly Batch[]) => {
      const known = new Set(batches.flatMap((batch) => [...batch.tiles]))
      return new Set([...tiles].filter((tile) => !known.has(tile)))
    }
    const keep = (tiles: ReadonlySet<string>, elements: OsmElement[]) => {
      const peaks = elements.filter(({ tags }) => tags?.natural === 'peak')
      if (peaks.length) state.peaks = peaks
      state.batches.push({ tiles, elements: elements.filter(({ tags }) => tags?.natural !== 'peak') })
    }
    const notLoaded = without(wanted, state.batches)
    if (notLoaded.size) {
      const saved = await readSaved(notLoaded)
      if (signal.aborted) return 0
      for (const { tiles, elements } of saved) keep(tiles, elements)
      // Mientras llega lo que falta, lo que ya había se recoloca para esta ruta.
      if (state.batches.length || roundaboutsMissing(state.saved, wanted, new Set()).length) show(map, state, route, fromM, toM)
      // Lo guardado hace mucho se vuelve a pedir, pero mientras tanto ya se ve.
      const missing = without(notLoaded, saved.filter(({ fresh }) => fresh))
      if (missing.size) {
        try {
          const { elements, complete } = await download(roadsideQuery(tileBoxes(missing), state.peaks.length ? undefined : routeBounds(route, .08).map((value) => value.toFixed(3)).join(',')), signal)
          if (signal.aborted) return 0
          keep(complete ? missing : new Set<string>(), elements)
          if (complete) void saveBatch(missing, elements)
        } catch (error) {
          if (signal.aborted || without(missing, saved).size) throw error
        }
      }
      // En memoria, solo lo de este tramo y lo último que se ha visto.
      state.batches = state.batches.filter(({ tiles }, index, all) => index >= all.length - KEPT_BATCHES || [...tiles].some((tile) => wanted.has(tile)))
    }
    const count = show(map, state, route, fromM, toM)
    shown = [fromM, toM]
    return count
  }

  let alongM = 0
  let busyUntil = Number.POSITIVE_INFINITY
  const timer = window.setInterval(() => {
    if (performance.now() < busyUntil || document.hidden) return
    const { lng, lat } = map.getCenter()
    const { distanceM, offsetM } = projectOnRoute(route.points, [lng, lat], alongM)
    if (offsetM < 300) alongM = distanceM
    const [fromM, toM] = shown
    // Hacia atrás solo pasa al repetir la demo o al mirar otra parte de la ruta con el dedo.
    if ((toM >= route.distanceM || alongM < toM - RENEW_BEFORE_END_M) && alongM >= fromM) return
    busyUntil = Number.POSITIVE_INFINITY
    loadFrom(alongM).then(() => { busyUntil = 0 }, () => { busyUntil = performance.now() + RETRY_AFTER_MS })
  }, CHECK_EVERY_MS)
  signal.addEventListener('abort', () => window.clearInterval(timer), { once: true })
  try {
    const count = await loadFrom(0)
    busyUntil = 0
    return count
  } catch (error) {
    // Sin cobertura o con Overpass saturado se vuelve a intentar solo.
    busyUntil = performance.now() + RETRY_AFTER_MS
    throw error
  }
}
