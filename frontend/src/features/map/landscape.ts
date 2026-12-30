import type { FilterSpecification, Map as MapLibreMap, VectorTileSource } from 'maplibre-gl'
import { BuildingLayer } from './buildingLayer'
import { drivePath } from './drivePath'
import { FieldLayer } from './fieldLayer'
import { GROUND_TILES, installGround } from './groundTiles'
import { atNight, HORIZON_BLEND, landscapeLight, NIGHT_WINDOWS, toHex, WATER, type LandscapeLight, type LightConditions } from './landscapeLight'
import { MountainLayer } from './mountainLayer'
import type { ReliefSources } from './reliefMessages'
import { createLightFade } from './lightFade'
import { RainLayer, type Weather } from './rainLayer'
import { SlopePainter } from './reliefSlopes'
import { SkyLayer } from './skyLayer'
import { dressStreets } from './streetColours'
import type { DriveRoute } from './types'

/** Edificios, cielo y colores del terreno: lo que hace que el mapa parezca un paisaje. */

/** La capa de siempre sigue en su sitio: la ruta se coloca justo debajo y es la reserva si algo falla. */
const BOXES = 'building-3d'
/** No la cumple ningún edificio: así la capa de siempre no gasta nada mientras se ven los nuevos. */
const NOTHING = ['==', ['get', 'render_height'], -1] as unknown as FilterSpecification

interface Landscape {
  light: LandscapeLight
  /** La de este tiempo sin contar lo que llueva: con ella se pintan las laderas, que no pueden repintarse a cada poco. */
  settled: LandscapeLight
  fade: ReturnType<typeof createLightFade>
  rain: RainLayer
  sky: SkyLayer
  buildings: BuildingLayer | null
  mountains: MountainLayer
  slopes: SlopePainter
  /** La vegetación del campo y su suelo; nada si el estilo del mapa no es el de siempre. */
  field: FieldLayer | null
  ground: ReturnType<typeof installGround>
  /** Lo que dibujaba la capa de siempre antes de apagarla. */
  usual: FilterSpecification | null
  /** Se está viendo la foto del satélite. */
  photo: boolean
  /** Los nombres de las calles van pintados en el suelo, detrás de los edificios. */
  namesOnGround: boolean
  /** Se mira desde el asiento del conductor. */
  inside: boolean
}

/** Con esta visibilidad o más, lo cercano no tiene bruma. */
const CLEAR_M = 20_000
/** Y con esta o menos, toda la que toca. Entre medias, según. */
const HAZY_M = 9_000
const NO_HAZE = .999
/** Niveles de detalle que puede haber a la vez en pantalla. Con menos se ve más nítido a lo lejos, pero gasta más memoria. */
const USUAL_LEVELS = 9.314
const SEAT_LEVELS = 8

const landscapes = new WeakMap<MapLibreMap, Landscape>()

/** Tonos de la costa del sur en vez de los pastel del estilo base. No toca calles ni nombres. */
const GROUND: readonly (readonly [layer: string, colour: string, opacity?: number])[] = [
  ['background', '#f1ece2'], ['landuse_residential', '#e3dccd', .6], ['park', '#c6d3ac'],
  ['landcover_wood', '#8fa878', .55], ['landcover_grass', '#b3bf8b', .45], ['landcover_sand', '#ecdfbd'],
  ['landuse_pitch', '#d6dcc0'], ['landuse_track', '#d6dcc0'], ['landuse_cemetery', '#cfd8ba'],
  ['landuse_school', '#e6e4cf'], ['landuse_hospital', '#eaddd3'], ['aeroway_fill', '#dfddd6'], ['water', WATER],
]

const setPaint = (map: MapLibreMap, layer: string, property: string, value: unknown) => {
  if (map.getLayer(layer)) (map.setPaintProperty as (layer: string, property: string, value: unknown) => void).call(map, layer, property, value)
}

const tilesOf = (map: MapLibreMap, source: string): string | null => (map.getSource(source) as VectorTileSource | undefined)?.tiles?.[0] ?? null

/** Dirección de una tesela de una fuente del mapa, o null si aún no se sabe. */
const tileAddress = (map: MapLibreMap, source: string, z: number, x: number, y: number) => tilesOf(map, source)?.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)) ?? null

/** Las mismas teselas que ya usa el mapa: las del relieve y las del suelo. */
function reliefSources(map: MapLibreMap): ReliefSources | null {
  const heights = tilesOf(map, 'terrain-dem')
  const ground = map.getLayer(BOXES)?.source
  return heights ? { heights, ground: ground ? tilesOf(map, ground) : null, plain: GROUND[0][1] } : null
}

/** Suelo y vegetación del campo. Van aparte de los edificios: si falla una cosa, la otra sigue. */
function installField(map: MapLibreMap): Pick<Landscape, 'field' | 'ground'> {
  const ground = installGround(map, (z, x, y) => tileAddress(map, map.getLayer('landcover_wood')!.source, z, x, y))
  const field = ground && new FieldLayer('campo-plantas', {
    tileUrl: (x, y) => tileAddress(map, map.getLayer('landcover_wood')!.source, 14, x, y),
    reliefUrl: (x, y) => map.getTerrain() ? tileAddress(map, 'terrain-dem', 15, x, y) : null,
    hidden: () => landscapes.get(map)?.photo === true || (map.getLayer(BOXES) !== undefined && map.getLayoutProperty(BOXES, 'visibility') === 'none'),
  })
  return { ground, field }
}

function installBuildings(map: MapLibreMap, usual: FilterSpecification | null): BuildingLayer | null {
  if (!map.getLayer(BOXES)) return null
  setPaint(map, BOXES, 'fill-extrusion-color', [
    'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8],
    0, '#ddd8cf', 18, '#d0c7ba', 55, '#b8afa4', 140, '#9b958f',
  ])
  setPaint(map, BOXES, 'fill-extrusion-vertical-gradient', true)
  const source = map.getLayer(BOXES)!.source
  const layer = new BuildingLayer('building-facades', {
    tileUrl: (x, y) => tileAddress(map, source, 14, x, y),
    reliefUrl: (x, y) => map.getTerrain() ? tileAddress(map, 'terrain-dem', 14, x, y) : null,
    hidden: () => landscapes.get(map)?.photo === true || map.getLayoutProperty(BOXES, 'visibility') === 'none',
  })
  layer.onGiveUp = (reason) => {
    console.warn('[Edificios]', reason, 'Se dibujan los sencillos.')
    if (map.getLayer(layer.id)) map.removeLayer(layer.id)
    if (map.getLayer(BOXES)) map.setFilter(BOXES, usual)
    const landscape = landscapes.get(map)
    if (landscape) landscape.buildings = null
  }
  // Los límites municipales pasan a ir debajo: encima obligaban a pintar el terreno entero otra vez.
  const order = map.getLayersOrder()
  for (const id of order.slice(order.indexOf(BOXES) + 1)) if (id.startsWith('boundary')) map.moveLayer(id, BOXES)
  map.setFilter(BOXES, NOTHING)
  return layer
}

/** Las capas propias, cada una en su sitio: al fondo el cielo, luego las montañas, y los edificios donde estaban los de siempre. */
function addLayers(map: MapLibreMap, { sky, mountains, buildings, field, rain }: Landscape): void {
  const order = map.getLayersOrder()
  const first = order.find((id) => id !== sky.id && id !== mountains.id)
  if (!order.includes(mountains.id)) map.addLayer(mountains, first)
  if (!order.includes(sky.id)) map.addLayer(sky, mountains.id)
  if (buildings && !order.includes(buildings.id)) map.addLayer(buildings, order[order.indexOf(BOXES) + 1])
  const above = order[order.indexOf(buildings && order.includes(buildings.id) ? buildings.id : BOXES) + 1]
  // Después de los edificios, que son los que tapan a las plantas.
  if (field && !order.includes(field.id)) map.addLayer(field, above)
  // Y la lluvia, por delante de todo ello y por detrás de señales, flechas y nombres.
  if (order.includes(BOXES) && !order.includes(rain.id)) map.addLayer(rain, above)
}

/**
 * En Paisaje las casas tapan los nombres de las calles de detrás, que si no quedan escritos sobre las
 * fachadas. Conduciendo van siempre por encima: ahí importa más leerlos.
 */
export function putNamesOnGround(map: MapLibreMap, onGround: boolean): void {
  const landscape = landscapes.get(map)
  if (!landscape?.buildings || landscape.namesOnGround === onGround) return
  const order = map.getLayersOrder()
  const names = order.filter((id) => id.startsWith('highway-name'))
  // Por encima de todo lo demás salvo los escudos de las carreteras, como venían en el estilo.
  const above = order.find((id) => id.startsWith('highway-shield'))
  if (!order.includes(landscape.buildings.id)) return
  for (const id of names) map.moveLayer(id, onGround ? landscape.buildings.id : above)
  landscape.namesOnGround = onGround
}

/**
 * Con la foto del satélite sobran las fachadas y los colores del suelo, que la tapaban casi entera:
 * vuelven los volúmenes transparentes de siempre y debajo se ven los tejados de verdad.
 */
export function showPhoto(map: MapLibreMap, photo: boolean): void {
  const landscape = landscapes.get(map)
  if (!landscape || landscape.photo === photo) return
  landscape.photo = photo
  landscape.mountains.setPhoto(photo)
  landscape.ground?.show(!photo)
  for (const [layer] of GROUND) if (layer !== 'background' && layer !== 'water' && map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', photo ? 'none' : 'visible')
  landscape.slopes.show(!photo)
  if (landscape.buildings) map.setFilter(BOXES, photo ? landscape.usual : NOTHING)
}

/** La luz que hay ahora en el paisaje, para lo que se dibuja en otras capas. */
export const lightOf = (map: MapLibreMap): LandscapeLight | null => landscapes.get(map)?.light ?? null

export function installLandscape(map: MapLibreMap): void {
  for (const [layer, , opacity] of GROUND) if (opacity !== undefined) setPaint(map, layer, 'fill-opacity', opacity)
  const hour = localHour()
  const usual = map.getLayer(BOXES) ? map.getFilter(BOXES) ?? null : null
  // Hasta que llegue el tiempo real, un día despejado o una noche según la hora.
  const light = landscapeLight({ isDay: hour >= 7.5 && hour < 20, code: 0, fog: false }, hour)
  const landscape: Landscape = {
    light, settled: light, fade: createLightFade((shown) => { landscape.light = shown; relight(map) }), rain: new RainLayer('rain'),
    sky: new SkyLayer('sky-backdrop'), buildings: installBuildings(map, usual), ...installField(map), usual, photo: false, namesOnGround: false, inside: false,
    mountains: new MountainLayer('mountains', () => reliefSources(map)), slopes: new SlopePainter(map, () => reliefSources(map)),
  }
  landscapes.set(map, landscape)
  landscape.mountains.onChange = () => relight(map)
  landscape.slopes.install(light)
  map.once('remove', landscape.fade.stop)
  addLayers(map, landscape)
  relight(map)
  // Si la tablet reinicia la tarjeta gráfica, MapLibre rehace sus capas, pero no las propias.
  map.on('webglcontextlost', () => {
    landscape.buildings?.forget()
    landscape.mountains.forget()
    landscape.field?.forget()
    landscape.rain.forget()
    // MapLibre volvería a usar los dibujos del suelo de antes, que ya no existen: se quedaba en blanco.
    map.terrain?.tileManager.releaseAllRTT()
  })
  map.on('webglcontextrestored', () => {
    map.once('styledata', () => {
      const onGround = landscape.namesOnGround
      addLayers(map, landscape)
      landscape.namesOnGround = false
      putNamesOnGround(map, onGround)
      showFromInside(map, landscape.inside)
    })
  })
}

const localHour = () => { const now = new Date(); return now.getHours() + now.getMinutes() / 60 }

/** Vuelve a poner la luz y el cielo, por ejemplo al salir de la vista global. */
export function relight(map: MapLibreMap): void {
  const landscape = landscapes.get(map)
  // En la vista global no hay paisaje, y ponerle cielo a la bola llena la consola de avisos.
  if (!landscape || map.getProjection?.()?.type === 'globe') return
  const { sky, buildings, mountains, slopes, field, ground, rain } = landscape
  mountains.setLight(landscape.light)
  slopes.setLight(landscape.settled)
  rain.setLight(landscape.light)
  // La bruma de MapLibre empieza a pocos metros porque tenía que esconder dónde se acaba el terreno. Con las montañas
  // detrás ya no hace falta, y lo cercano se ve limpio; lloviendo o con niebla sí es de verdad.
  const clear = mountains.ready ? Math.min(1, Math.max(0, (landscape.light.visibilityM - HAZY_M) / (CLEAR_M - HAZY_M))) : 0
  const light = { ...landscape.light, hazeStart: landscape.light.hazeStart + (NO_HAZE - landscape.light.hazeStart) * clear }
  const night = light.litWindows > NIGHT_WINDOWS / 2
  for (const [layer, colour] of GROUND) setPaint(map, layer, layer === 'background' ? 'background-color' : 'fill-color', night ? atNight(colour) : colour)
  dressStreets(map, { night })
  // Sobre el suelo oscuro el azul de siempre se apagaba.
  setPaint(map, 'demo-route-line', 'line-color', night ? '#4da6ff' : '#1f86f5')
  sky.setLight(light)
  buildings?.setLight(light)
  field?.setLight(light)
  ground?.setLook({ night })
  map.setLight({ anchor: 'map', color: toHex(light.lightColour), intensity: light.lightStrength, position: [1.25, light.azimuthDeg, 90 - light.heightDeg] })
  map.setSky({
    'sky-color': toHex(light.sky), 'horizon-color': toHex(light.horizon), 'fog-color': toHex(light.haze),
    'fog-ground-blend': light.hazeStart, 'horizon-fog-blend': HORIZON_BLEND, 'atmosphere-blend': night ? .75 : .55,
  })
}

/** `gradual`: la luz tarda unos segundos en llegar, como cuando se entra en un chaparrón. */
export function setLandscapeWeather(map: MapLibreMap, weather: LightConditions, gradual = false): void {
  const landscape = landscapes.get(map)
  if (!landscape) return
  const hour = localHour()
  const light = landscapeLight(weather, hour)
  landscape.settled = landscapeLight({ ...weather, rain: 0 }, hour)
  if (gradual) return landscape.fade.to(landscape.light, light)
  landscape.fade.stop()
  landscape.light = light
  relight(map)
}

/** Lo que cae aquí y lo que se ve caer más adelante. */
export function setRain(map: MapLibreMap, weather: Weather): void {
  landscapes.get(map)?.rain.setWeather(weather)
}

/** Los edificios que taparían la ruta se transparentan. */
export function keepRouteClear(map: MapLibreMap, route: DriveRoute): void {
  const path = drivePath(route), line = path.map(({ coordinate }) => coordinate)
  landscapes.get(map)?.buildings?.setRoute(line)
  landscapes.get(map)?.field?.setRoute(line)
  landscapes.get(map)?.rain.setRoute(path)
}

/**
 * Vista desde dentro del coche: los edificios se dibujan enteros aunque tengan la ruta detrás o estén pegados
 * a la cámara. Lo que pise la calzada de la ruta sigue sin dibujarse.
 */
export function showFromInside(map: MapLibreMap, inside: boolean): void {
  const landscape = landscapes.get(map)
  if (!landscape) return
  landscape.inside = inside
  landscape.buildings?.setInside(inside)
  landscape.field?.setInside(inside)
  landscape.rain.setInside(inside)
  // A ras de suelo MapLibre baja demasiado pronto el detalle del terreno: a treinta metros la calle ya se veía borrosa.
  if (!landscape.slopes.present) return
  const levels = inside ? SEAT_LEVELS : USUAL_LEVELS
  for (const source of ['terrain-dem', GROUND_TILES]) if (map.getSource(source)) map.setSourceTileLodParams(levels, 3, source)
  landscape.slopes.setLevels(levels)
}
