import type { ExpressionSpecification, Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl'
import { CHIP_CENTRE, MARGIN, drawPlate, fitName, measureText, plateWidth, type PlateText } from './businessIcons'
import { businessKind, businessName, type BusinessKind } from './businessKinds'
import { REST_MS, arrangePlates, lowestTier, plateBox, plateLimit, type Box, type Candidate, type Placed, type Scene } from './businessLayout'
import { createDrawing, type Drawn } from './mapDrawing'
import { metresBetween, metresPerPixel, seeThrough, symbolScale, type Lens } from './mapLens'
import { LANE_OFFSET_M, laneMeasures } from './scale'
import { distanceBetween } from './route'
import type { Coordinate, DriveRoute, DriveTelemetry, RoutePoint } from './types'
import { pointAtDistance } from './useDemoDrive'
import { projectOnRoute, routeHeading } from './vehicleMotion'

/** Los carteles de los negocios sobre el mapa: de dónde salen, cuáles se ponen y qué pasa al tocarlos. */

export interface Business {
  id: number
  name: string
  kind: BusinessKind
  coordinate: Coordinate
}

export interface BusinessSigns {
  setRoute(route: DriveRoute): void
  setNight(night: boolean): void
  /** Vista global: sin carteles. */
  setHidden(hidden: boolean): void
  /** Desde dentro del coche van en la acera, a la altura de las fachadas. */
  setInside(inside: boolean): void
  /** El que tiene la tarjeta abierta se marca y no se quita. */
  select(id: number | null): void
  stop(): void
}

interface Known extends Business {
  text: PlateText
  /** Dónde se clava, fuera de la calzada, y por dónde de la ruta queda. */
  spot: { coordinate: Coordinate; alongM: number; offsetM: number } | null
  /** Metro de la ruta y separación con los que se calculó: la ruta puede volver a pasar cerca más adelante. */
  spotAtM: number
  spotClearM: number
}

const TILES = 'openmaptiles'
const SOURCE = 'business-signs'
export const SIGNS_LAYER = 'business-signs'
export const SEAT_LAYER = 'business-seat-signs'
const FURNITURE = 'osm-road-furniture'

/** Cada cuánto se repasa lo que se ve mientras el mapa se mueve. */
const LOOK_EVERY_MS = 300
/** Leer los negocios de las teselas cuesta unos milisegundos: solo si han llegado nuevas, y no más a menudo. */
const READ_EVERY_MS = 1_500
/** Los botones y los avisos de encima del mapa cambian poco. */
const MEASURE_EVERY_MS = 1_000
/** Lo que tarda en apagarse uno que se quita. */
const FADE_MS = 280
const FADE_STEPS = 5
/** Conduciendo no sale ninguno que se vaya a ir antes de esto: no daría tiempo a leerlo. */
const STAY_S = 2.5
/** Una imagen sin usar se guarda un poco por si vuelve. */
const KEEP_IMAGE_MS = 8_000
/** Lo mínimo que se puede acertar con el dedo en marcha. */
const TOUCH_PX = 52
/** Del eje de la calle al poste: las calles se dibujan más anchas de lo que son, y de lejos la ruta aún más. */
const CLEAR_M = 12.5
const CLEAR_ROUTE_PX = 9
/** En marcha el mapa enseña unos 25 metros a cada lado: a una gasolinera que cae algo más allá se le pone el cartel al pie de la carretera. */
const ROADSIDE = { farM: 55, share: .34 }
/** De lo que no sirve para conducir, solo lo que da a la propia calle. */
const FILLER_M = 30
/** Más candidatos no caben ni de lejos. */
const MAX_CANDIDATES = 36
const SIGN_M = 3

/** Desde el asiento: solo los de la propia calle, ni encima de los ojos ni tan lejos que no se lean, y en la línea de las fachadas. */
const SEAT = { nearM: 14, farM: 85, sideM: 26, facadeM: 8.5, size: .72, limit: 3, halfRoadM: 4 }
/** Más que esto se tuerce la calle y el negocio queda detrás de una casa, que no lo taparía. */
const STRAIGHT_M = 5

/** El trozo de la ruta entre dos distancias, sin recorrerla entera: en un viaje largo son miles de puntos. */
export function routeWindow(points: RoutePoint[], fromM: number, toM: number): RoutePoint[] {
  const find = (metres: number) => {
    let low = 0
    let high = points.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (points[middle].distanceM < metres) low = middle + 1
      else high = middle
    }
    return low
  }
  return points.slice(Math.max(0, find(fromM) - 1), Math.min(points.length, find(toM) + 1))
}

/** Aparta de la calzada lo que cae encima: en OSM muchos negocios están en la acera, y la calle se dibuja más ancha. */
export function besideRoute(points: RoutePoint[], coordinate: Coordinate, clearM: number): { coordinate: Coordinate; alongM: number; offsetM: number } {
  let best = { offsetM: Number.POSITIVE_INFINITY, alongM: 0, east: 0, north: 0, side: [0, 0] }
  let [ax, ay] = metresBetween(coordinate, points[0].coordinate)
  for (let index = 1; index < points.length; index += 1) {
    const [bx, by] = metresBetween(coordinate, points[index].coordinate)
    const [dx, dy] = [bx - ax, by - ay]
    const length = dx * dx + dy * dy
    const amount = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0
    const [east, north] = [ax + dx * amount, ay + dy * amount]
    const offsetM = Math.hypot(east, north)
    if (offsetM < best.offsetM && length > 0) {
      const alongM = points[index - 1].distanceM + (points[index].distanceM - points[index - 1].distanceM) * amount
      // Hacia el lado en el que ya está; si cae justo en el eje, a la derecha.
      const flip = north * dx - east * dy < 0 ? -1 : 1
      const size = Math.sqrt(length)
      best = { offsetM, alongM, east, north, side: [dy / size * flip, -dx / size * flip] }
    }
    ;[ax, ay] = [bx, by]
  }
  if (best.offsetM >= clearM) return { coordinate, alongM: best.alongM, offsetM: best.offsetM }
  const perDegree = metresBetween(coordinate, [coordinate[0] + 1, coordinate[1] + 1])
  return {
    coordinate: [coordinate[0] + (best.east + best.side[0] * clearM) / perDegree[0], coordinate[1] + (best.north + best.side[1] * clearM) / perDegree[1]],
    alongM: best.alongM, offsetM: clearM,
  }
}

/** Si desde un metro de la ruta se ve el otro sin que la calle doble. */
export function isStraight(points: RoutePoint[], fromM: number, toM: number): boolean {
  const start = pointAtDistance(points, fromM).coordinate
  const [endX, endY] = metresBetween(start, pointAtDistance(points, toM).coordinate)
  const length = Math.hypot(endX, endY)
  return length < 1 || points.every(({ coordinate, distanceM }) => {
    if (distanceM <= fromM || distanceM >= toM) return true
    const [x, y] = metresBetween(start, coordinate)
    return Math.abs(x * endY - y * endX) / length < STRAIGHT_M
  })
}

const nothing = { type: 'FeatureCollection' as const, features: [] }

function addLayers(map: MapLibreMap): void {
  // No dibuja nada: de cerca, MapLibre tira de las teselas los datos que no use ninguna capa visible.
  map.addLayer({ id: 'business-data', type: 'circle', source: TILES, 'source-layer': 'poi', filter: ['literal', false] })
  map.addSource(SOURCE, { type: 'geojson', data: nothing })
  // Las señales de tráfico mandan: se dibujan encima.
  const under = ['osm-side-signs', 'osm-signs'].find((id) => map.getLayer(id))
  const foot = MARGIN + CHIP_CENTRE
  const layout = {
    'icon-image': ['get', 'image'] as unknown as ExpressionSpecification,
    // El reparto ya está hecho. Eso sí, los nombres de las calles se apartan de las placas.
    'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-padding': 0,
    'icon-pitch-alignment': 'viewport' as const, 'icon-rotation-alignment': 'viewport' as const,
    'symbol-sort-key': ['get', 'order'] as unknown as ExpressionSpecification,
  }
  const paint = { 'icon-opacity': ['number', ['feature-state', 'shown'], 1] as unknown as ExpressionSpecification }
  // Con icon-offset, MapLibre deja todas las placas del mismo tamaño, estén cerca o lejos: así se leen siempre.
  map.addLayer({
    id: SIGNS_LAYER, type: 'symbol', source: SOURCE, filter: ['!=', ['get', 'side'], 'centre'], paint,
    layout: {
      ...layout,
      'icon-anchor': ['match', ['get', 'side'], 'left', 'bottom-right', 'bottom-left'],
      'icon-offset': ['match', ['get', 'side'], 'left', ['literal', [foot, MARGIN]], ['literal', [-foot, MARGIN]]],
    },
  }, under)
  // Sin él crecen al acercarse, que es lo que toca desde el asiento.
  map.addLayer({
    id: SEAT_LAYER, type: 'symbol', source: SOURCE, filter: ['==', ['get', 'side'], 'centre'], paint,
    layout: { ...layout, 'icon-anchor': 'bottom', 'icon-size': SEAT.size },
  }, under)
}

export function installBusinessSigns(map: MapLibreMap, { live, following, onPick }: {
  live: () => DriveTelemetry
  /** La cámara va con el coche; si no, se está mirando el mapa con el dedo. */
  following: () => boolean
  onPick: (business: Business | null) => void
}): BusinessSigns {
  addLayers(map)
  for (const { id, type, ...layer } of map.getStyle().layers) {
    if (type === 'symbol' && 'source-layer' in layer && layer['source-layer'] === 'poi') map.setLayoutProperty(id, 'visibility', 'none')
  }

  let route: DriveRoute | null = null
  let night = false
  let hidden = false
  let seated = false
  let selected: number | null = null

  const known = new Map<number, Known>()
  let signs: Coordinate[] = []
  let covered: Box[] = []
  let placed: Placed[] = []
  /** Los que se están apagando, y cuándo se han quitado los últimos. */
  const fading = new Map<number, Placed>()
  const resting = new Map<number, number>()
  const images = new Map<string, number>()
  const drawPlates = createDrawing(map, SOURCE)
  let drawn = new Map<number, Drawn>()
  let staleTiles = true
  let staleSigns = true
  let readAt = Number.NEGATIVE_INFINITY
  let measuredAt = Number.NEGATIVE_INFINITY
  let lookedAt = Number.NEGATIVE_INFINITY
  let alongM = 0
  let roadsideM = Number.POSITIVE_INFINITY
  let timer = 0
  let restTimer = 0

  const readBusinesses = () => {
    const found = map.querySourceFeatures(TILES, { sourceLayer: 'poi' })
    const present = new Set<number>()
    for (const { id, properties, geometry } of found) {
      const kind = businessKind(properties.class, properties.subclass)
      const number = Number(id)
      if (!kind || !number || present.has(number) || geometry.type !== 'Point') continue
      present.add(number)
      if (known.has(number)) continue
      const name = businessName(kind, properties['name:latin'], properties.name)
      if (name) known.set(number, { id: number, name, kind, coordinate: geometry.coordinates as [number, number], text: fitName(name, measureText), spot: null, spotAtM: 0, spotClearM: 0 })
    }
    const shown = new Set([...placed, ...fading.values()].map(({ id }) => id))
    // Fuera los de las teselas que ya no están, salvo los que se ven.
    for (const id of known.keys()) if (!present.has(id) && !shown.has(id) && id !== selected) known.delete(id)
  }

  const readSigns = () => {
    if (!map.getSource(FURNITURE)) return
    signs = map.querySourceFeatures(FURNITURE, { filter: ['all', ['==', ['get', 'kind'], 'sign'], ['get', 'own']] })
      .flatMap(({ geometry }) => geometry.type === 'Point' ? [geometry.coordinates as [number, number]] : [])
  }

  /** Lo que hay encima del mapa, medido de la propia página: cambia con el tamaño, los carriles y la vista. */
  const measureCovered = () => {
    const container = map.getContainer()
    const origin = container.getBoundingClientRect()
    const stage = container.closest('.cockpit-center-stage') ?? container.parentElement
    covered = [...stage?.querySelectorAll('.cockpit-turn,.cockpit-map-tools,.cockpit-map-actions>button,.cockpit-map-place>span,.cockpit-eta,.cockpit-global-panel,.cockpit-seat-actions') ?? []].flatMap((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect()
      return right > left ? [{ left: left - origin.left, top: top - origin.top, right: right - origin.left, bottom: bottom - origin.top }] : []
    })
  }

  const elevationAt = (coordinate: Coordinate) => {
    const metres = map.queryTerrainElevation([...coordinate])
    return metres !== null && Number.isFinite(metres) ? metres : null
  }

  const readLens = (): Lens => {
    const { lng, lat } = map.getCenter()
    const { clientWidth, clientHeight } = map.getContainer()
    const { top = 0, bottom = 0, left = 0, right = 0 } = map.getPadding()
    return {
      center: [lng, lat], elevationM: map.getCenterElevation(), metresPerPixel: metresPerPixel(map.getZoom(), lat),
      x: (clientWidth + left - right) / 2, y: (clientHeight + top - bottom) / 2,
      focalPx: clientHeight / 2 / Math.tan(map.getVerticalFieldOfView() * Math.PI / 360),
      pitchDeg: map.getPitch(), bearingDeg: map.getBearing(),
    }
  }

  /** En el asiento la cámara mira por encima del suelo. */
  const groundM = (lens: Lens) => seated ? elevationAt(live().coordinate) ?? 0 : lens.elevationM
  const heightOf = (coordinate: Coordinate, lens: Lens) => elevationAt(coordinate) ?? groundM(lens)
  const see = (coordinate: Coordinate, lens: Lens) => seeThrough(lens, coordinate, heightOf(coordinate, lens))
  const plateScale = (ratio: number) => seated ? symbolScale(ratio) * SEAT.size : 1

  const findSpot = (business: Known, way: RoutePoint[], lens: Lens) => {
    const clearM = Math.max(CLEAR_M, LANE_OFFSET_M + (laneMeasures(lens.center[1]).widthPx(map.getZoom()) / 2 + CLEAR_ROUTE_PX) * lens.metresPerPixel)
    const outdated = Math.abs(business.spotClearM - clearM) > clearM * .15 || business.spot && business.spot.offsetM > clearM && Math.abs(business.spotAtM - alongM) > lens.metresPerPixel * 300
    if (!business.spot || outdated) {
      business.spot = way.length > 1 ? besideRoute(way, business.coordinate, clearM) : { coordinate: business.coordinate, alongM: 0, offsetM: Number.POSITIVE_INFINITY }
      business.spotAtM = alongM
      business.spotClearM = clearM
    }
    return business.spot
  }

  const stayM = () => Math.max(5, live().speedKph / 3.6 * STAY_S)
  /** Cómo se verá el mapa cuando el coche haya andado esos metros. La cámara mira hacia donde va la ruta, salvo con el norte arriba. */
  const lensAhead = (lens: Lens, way: RoutePoint[], metres: number): Lens => {
    const endM = way[way.length - 1].distanceM
    const [here, there] = [alongM, alongM + metres].map((at) => pointAtDistance(way, Math.min(endM, at)).coordinate)
    return {
      ...lens, bearingDeg: lens.bearingDeg === 0 ? 0 : routeHeading(way, Math.min(endM, alongM + metres), 0, 8),
      center: [lens.center[0] + there[0] - here[0], lens.center[1] + there[1] - here[1]],
    }
  }

  /** Negocios de los que merece la pena mirar si caben, con su sitio en la pantalla ahora y dentro de un momento. */
  const findCandidates = (lens: Lens, way: RoutePoint[], driving: boolean, ahead: readonly Lens[]): Candidate[] => {
    const zoom = map.getZoom()
    const tier = seated ? 2 : lowestTier(zoom, driving)
    const shown = new Set(placed.map(({ id }) => id))
    const { clientWidth, clientHeight } = map.getContainer()
    // Conduciendo por una calle no interesa lo que hay tres calles más allá.
    const widest = driving ? Math.max(60, Math.min(450, lens.metresPerPixel * 300)) : Number.POSITIVE_INFINITY
    const chosen: { business: Known; score: number }[] = []
    for (const business of known.values()) {
      const already = shown.has(business.id) || business.id === selected
      if (!already && business.kind.tier > tier) continue
      const { offsetM, alongM: at } = findSpot(business, way, lens)
      const { x, y, ratio } = seeThrough(lens, business.kind.roadside ? spotOf(business) : business.coordinate, lens.elevationM)
      if (ratio < .34 || (!seated && (x < -40 || x > clientWidth + 40 || y < -40 || y > clientHeight + 80))) continue
      if (seated) {
        const aheadM = at - alongM
        if (offsetM > SEAT.sideM || aheadM < SEAT.nearM + (already ? 0 : stayM()) || aheadM > SEAT.farM || !isStraight(way, alongM, at)) continue
        chosen.push({ business, score: 100 - aheadM + business.kind.weight / 5 })
        continue
      }
      if (driving && offsetM > (business.kind.tier > 1 ? FILLER_M : widest) * (already ? 1.4 : 1)) continue
      const far = Math.hypot(x - clientWidth / 2, y - clientHeight / 2) / clientHeight
      chosen.push({ business, score: already ? 1_000 : business.kind.weight - (driving ? offsetM / widest * 26 + far * 8 : far * 34) })
    }
    chosen.sort((a, b) => b.score - a.score)
    return chosen.slice(0, MAX_CANDIDATES).map(({ business, score }) => {
      const spot = spotOf(business)
      const heightM = heightOf(spot, lens)
      const { x, y, ratio } = seeThrough(lens, spot, heightM)
      return {
        id: business.id, group: business.kind.group, foot: { x, y }, scale: plateScale(ratio), widthPx: plateWidth(business.text), score,
        later: ahead.map((next) => seeThrough(next, spot, heightM)), filler: driving && business.kind.tier > 1,
      }
    })
  }

  /** Dónde se clava. En el asiento, en la línea de las fachadas: el punto de OSM suele estar dentro de la casa. */
  const spotOf = ({ coordinate, kind, spot, spotClearM }: Known): Coordinate => {
    if (!spot || !route) return spot?.coordinate ?? coordinate
    const closestM = seated ? SEAT.facadeM : kind.roadside && spot.offsetM < ROADSIDE.farM ? Math.max(spotClearM, roadsideM) : Number.POSITIVE_INFINITY
    if (spot.offsetM <= closestM) return spot.coordinate
    const axis = pointAtDistance(route.points, spot.alongM).coordinate
    const share = closestM / spot.offsetM
    return [axis[0] + (spot.coordinate[0] - axis[0]) * share, axis[1] + (spot.coordinate[1] - axis[1]) * share]
  }

  /** La ruta en la pantalla, ahora y en los próximos instantes. */
  const readRoads = (lenses: readonly Lens[], way: RoutePoint[]): Scene['road'][] => {
    const [lens] = lenses
    const half = laneMeasures(lens.center[1]).widthPx(map.getZoom()) / 2 + LANE_OFFSET_M / lens.metresPerPixel
    const marks: { coordinate: Coordinate; heightM: number }[] = []
    // Cada vez más separados: de lejos hacen falta menos.
    for (let step = 0, metres = way[0]?.distanceM; way.length > 1 && metres < way[way.length - 1].distanceM; step += 1, metres += Math.max(4, lens.metresPerPixel * (30 + step * 6))) {
      const { coordinate } = pointAtDistance(way, metres)
      marks.push({ coordinate, heightM: heightOf(coordinate, lens) })
    }
    return lenses.map((each) => marks.flatMap(({ coordinate, heightM }) => {
      const { x, y, ratio } = seeThrough(each, coordinate, heightM)
      return ratio > .2 ? [{ x, y, half: half * ratio }] : []
    }))
  }

  const readScene = (lens: Lens, way: RoutePoint[], driving: boolean, ahead: readonly Lens[]): Scene => {
    const { clientWidth: width, clientHeight: height } = map.getContainer()
    const box = ({ x, y }: { x: number; y: number }, half: number, up: number, down: number): Box => ({ left: x - half, right: x + half, top: y - up, bottom: y + down })
    if (seated) {
      const lane = [12, 20, 35, 60, 100].map((metres) => see(pointAtDistance(way, Math.min(way[way.length - 1].distanceM, alongM + metres)).coordinate, lens)).filter(({ ratio }) => ratio > 0)
      // Que no tape lo que viene de frente: ni la calle ni, al fondo, un semáforo.
      const busy = lane.slice(-1).map((end) => box(end, 34, 70, 10))
      return { width, height, covered, busy, road: lane.map(({ x, y, ratio }) => ({ x, y, half: SEAT.halfRoadM / lens.metresPerPixel * ratio })), flat: 0, limit: SEAT.limit, seated: true }
    }
    const busy = signs.flatMap((coordinate) => {
      const flat = seeThrough(lens, coordinate, lens.elevationM)
      if (flat.ratio < .3 || flat.x < 0 || flat.x > width || flat.y < 0 || flat.y > height + 60) return []
      const size = Math.max(24, SIGN_M / lens.metresPerPixel) * symbolScale(flat.ratio)
      return [box(see(coordinate, lens), size * .55, size * 2.3, 0)]
    })
    const car = see(live().coordinate, lens)
    const carPx = laneMeasures(lens.center[1]).widthPx(map.getZoom()) * car.ratio
    if (car.ratio > 0) busy.push(box(car, Math.max(24, carPx * .8), Math.max(44, carPx * 1.3), Math.max(12, carPx * 1.2)))
    if (route) {
      const end = see(route.points[route.points.length - 1].coordinate, lens)
      if (end.ratio > 0) busy.push(box(end, 22, 54, 4))
    }
    const [road, ...roadLater] = readRoads([lens, ...ahead], way)
    return {
      width, height, covered, busy, road, roadLater, browsing: !driving,
      flat: Math.cos(lens.pitchDeg * Math.PI / 180), limit: plateLimit(width, height, driving),
    }
  }

  const imageFor = ({ id, side, tall }: Placed, now: number): string => {
    const { kind, text } = known.get(id)!
    const look = { side, tall, night, selected: id === selected }
    const name = `negocio-${id}-${side}${tall ? '-alto' : ''}${night ? '-noche' : ''}${look.selected ? '-elegido' : ''}`
    if (!map.hasImage(name)) {
      const image = drawPlate(kind, text, look)
      if (image) map.addImage(name, image.data, { pixelRatio: image.pixelRatio })
    }
    images.set(name, now)
    return name
  }

  const draw = (now: number) => {
    const all = [...placed.map((plate) => ({ plate, leaving: false })), ...[...fading.values()].map((plate) => ({ plate, leaving: true }))]
    const features = all.flatMap(({ plate, leaving }) => {
      const business = known.get(plate.id)
      if (!business) return []
      const feature: Drawn = {
        type: 'Feature', id: plate.id,
        properties: { image: imageFor(plate, now), side: plate.side, order: leaving ? 0 : plate.id === selected ? 2 : 1 },
        geometry: { type: 'Point', coordinates: [...spotOf(business)] },
      }
      const before = drawn.get(plate.id)
      return [before && JSON.stringify(before) === JSON.stringify(feature) ? before : feature]
    })
    drawPlates(features)
    drawn = new Map(features.map((feature) => [feature.id, feature]))
    for (const [name, usedAt] of images) {
      if (now - usedAt < KEEP_IMAGE_MS) continue
      images.delete(name)
      if (map.hasImage(name)) map.removeImage(name)
    }
  }

  /** Quitar uno de golpe se ve como un parpadeo: se apaga en un cuarto de segundo. */
  const fadeOut = (plates: readonly Placed[], now: number) => {
    for (const plate of plates) {
      fading.set(plate.id, plate)
      resting.set(plate.id, now)
    }
    if (!plates.length) return
    for (let step = 1; step <= FADE_STEPS; step += 1) {
      window.setTimeout(() => {
        if (hidden || !map.getSource(SOURCE)) return
        for (const { id } of plates) {
          if (step < FADE_STEPS) map.setFeatureState({ source: SOURCE, id }, { shown: 1 - step / FADE_STEPS })
          else fading.delete(id)
        }
        if (step === FADE_STEPS) schedule()
      }, step * FADE_MS / FADE_STEPS)
    }
  }

  /** Con el mapa quieto nadie volvería a mirar si ya puede salir el que descansaba. */
  const wakeRested = (now: number) => {
    for (const [id, since] of resting) if (now - since >= REST_MS) resting.delete(id)
    window.clearTimeout(restTimer)
    if (resting.size) restTimer = window.setTimeout(schedule, Math.min(...resting.values()) + REST_MS - now)
  }

  const clear = () => {
    placed = []
    fading.clear()
    drawn.clear()
    drawPlates([])
  }

  const look = () => {
    timer = 0
    const now = performance.now()
    lookedAt = now
    if (hidden || !map.getSource(SOURCE)) return
    const zoom = map.getZoom()
    const driving = following()
    if (!seated && !lowestTier(zoom, driving)) {
      if (placed.length || fading.size) clear()
      return
    }
    if (now - readAt >= READ_EVERY_MS) {
      if (staleTiles) readBusinesses()
      if (staleSigns) readSigns()
      if (staleTiles || staleSigns) readAt = now
      staleTiles = staleSigns = false
    }
    if (now - measuredAt >= MEASURE_EVERY_MS) { measureCovered(); measuredAt = now }
    const lens = readLens()
    if (route) alongM = driving || seated ? live().distanceM : projectOnRoute(route.points, lens.center, alongM).distanceM
    // A saltos, para que el cartel no se vaya moviendo con cada cambio de zoom.
    roadsideM = driving ? 2 ** (Math.round(Math.log2(map.getContainer().clientWidth * ROADSIDE.share * lens.metresPerPixel) * 2) / 2) : Number.POSITIVE_INFINITY
    const reachM = lens.metresPerPixel * 2_600 + 60
    const way = route ? routeWindow(route.points, alongM - reachM / 4, alongM + reachM) : []
    if (seated && way.length < 2) return
    const ahead = driving && !seated && way.length > 1 ? [.5, 1].map((share) => lensAhead(lens, way, stayM() * share)) : []
    const candidates = findCandidates(lens, way, driving, ahead)
    const next = arrangePlates(placed, candidates, readScene(lens, way, driving, ahead), resting, now, selected)
    const added = next.placed.length > placed.length
    placed = next.placed
    for (const { id } of placed) {
      fading.delete(id)
      map.setFeatureState({ source: SOURCE, id }, { shown: 1 })
    }
    fadeOut(next.leaving, now)
    wakeRested(now)
    draw(now)
    // Con el mapa quieto solo se vuelve a mirar si ha quedado algo pendiente.
    if (added || placed.some(({ crowdedSince }) => crowdedSince !== null) || ((staleTiles || staleSigns) && !map.isMoving())) schedule()
  }

  const schedule = () => {
    if (timer || hidden) return
    timer = window.setTimeout(() => {
      try { look() } catch (error) { console.warn('[Negocios]', error) }
    }, Math.max(0, lookedAt + LOOK_EVERY_MS - performance.now()))
  }

  const dataArrived = ({ sourceId, tile }: { sourceId?: string; tile?: unknown }) => {
    if (sourceId === TILES && tile) staleTiles = true
    else if (sourceId === FURNITURE) staleSigns = true
    else return
    schedule()
  }

  /** El cartel que hay bajo el dedo, con margen: en marcha no se acierta a un dibujo de 30 píxeles. */
  const pick = ({ point }: Pick<MapMouseEvent, 'point'>): Business | null => {
    const lens = readLens()
    let best: { business: Known; distance: number } | null = null
    for (const plate of placed) {
      const business = known.get(plate.id)
      if (!business) continue
      const { x, y, ratio } = see(spotOf(business), lens)
      if (ratio <= 0) continue
      const box = plateBox({ foot: { x, y }, scale: plateScale(ratio), widthPx: plateWidth(business.text) }, plate)
      const extra = { x: Math.max(4, (TOUCH_PX - box.right + box.left) / 2), y: Math.max(4, (TOUCH_PX - box.bottom + box.top) / 2) }
      if (point.x < box.left - extra.x || point.x > box.right + extra.x || point.y < box.top - extra.y || point.y > box.bottom + extra.y) continue
      const distance = Math.abs(point.y - (box.top + box.bottom) / 2)
      if (!best || distance < best.distance) best = { business, distance }
    }
    return best && { id: best.business.id, name: best.business.name, kind: best.business.kind, coordinate: best.business.coordinate }
  }
  const click = (event: MapMouseEvent) => onPick(hidden ? null : pick(event))
  /** La tarjeta gráfica ha perdido las imágenes y los datos: se vuelven a poner. */
  const restore = () => { drawn.clear(); schedule() }
  const hover = (event: MapMouseEvent) => { map.getCanvas().style.cursor = placed.length && pick(event) ? 'pointer' : '' }

  map.on('move', schedule)
  map.on('resize', schedule)
  map.on('sourcedata', dataArrived)
  map.on('click', click)
  map.on('mousemove', hover)
  map.on('webglcontextrestored', restore)
  schedule()
  return {
    setRoute: (next) => {
      const same = route && distanceBetween(route.points[0].coordinate, next.points[0].coordinate) < 1 && route.distanceM === next.distanceM
      route = next
      alongM = live().distanceM
      if (!same) for (const business of known.values()) business.spot = null
      schedule()
    },
    setNight: (next) => { if (night !== next) { night = next; schedule() } },
    setHidden: (next) => {
      if (hidden === next) return
      hidden = next
      if (next) clear()
      else schedule()
    },
    setInside: (next) => {
      if (seated === next) return
      seated = next
      measuredAt = Number.NEGATIVE_INFINITY
      clear()
      schedule()
    },
    select: (id) => { if (selected !== id) { selected = id; schedule() } },
    stop: () => {
      window.clearTimeout(timer)
      window.clearTimeout(restTimer)
      hidden = true
      map.off('move', schedule)
      map.off('resize', schedule)
      map.off('sourcedata', dataArrived)
      map.off('click', click)
      map.off('mousemove', hover)
      map.off('webglcontextrestored', restore)
    },
  }
}
