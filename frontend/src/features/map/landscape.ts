import type { FilterSpecification, Map as MapLibreMap, VectorTileSource } from 'maplibre-gl'
import { BuildingLayer } from './buildingLayer'
import { drivePath } from './drivePath'
import { atNight, HORIZON_BLEND, landscapeLight, toHex, WATER, type LandscapeLight, type LightConditions } from './landscapeLight'
import { SkyLayer } from './skyLayer'
import type { DriveRoute } from './types'

/** Edificios, cielo y colores del terreno: lo que hace que el mapa parezca un paisaje. */

/** La capa de siempre sigue en su sitio: la ruta se coloca justo debajo y es la reserva si algo falla. */
const BOXES = 'building-3d'
/** No la cumple ningún edificio: así la capa de siempre no gasta nada mientras se ven los nuevos. */
const NOTHING = ['==', ['get', 'render_height'], -1] as unknown as FilterSpecification

interface Landscape {
  light: LandscapeLight
  sky: SkyLayer
  buildings: BuildingLayer | null
  /** Lo que dibujaba la capa de siempre antes de apagarla. */
  usual: FilterSpecification | null
  /** Se está viendo la foto del satélite. */
  photo: boolean
  /** Los nombres de las calles van pintados en el suelo, detrás de los edificios. */
  namesOnGround: boolean
}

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

function installBuildings(map: MapLibreMap, usual: FilterSpecification | null): BuildingLayer | null {
  if (!map.getLayer(BOXES)) return null
  setPaint(map, BOXES, 'fill-extrusion-color', [
    'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8],
    0, '#ddd8cf', 18, '#d0c7ba', 55, '#b8afa4', 140, '#9b958f',
  ])
  setPaint(map, BOXES, 'fill-extrusion-vertical-gradient', true)
  const source = map.getLayer(BOXES)!.source
  const address = (id: string, z: number, x: number, y: number) => {
    const [pattern] = (map.getSource(id) as VectorTileSource | undefined)?.tiles ?? []
    return pattern ? pattern.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)) : null
  }
  const layer = new BuildingLayer('building-facades', {
    tileUrl: (x, y) => address(source, 14, x, y),
    reliefUrl: (x, y) => map.getTerrain() ? address('terrain-dem', 14, x, y) : null,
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

/** Las capas propias, cada una en su sitio: el cielo al fondo y los edificios donde estaban los de siempre. */
function addLayers(map: MapLibreMap, { sky, buildings }: Landscape): void {
  const order = map.getLayersOrder()
  if (!order.includes(sky.id)) map.addLayer(sky, order[0])
  if (buildings && !order.includes(buildings.id)) map.addLayer(buildings, order[order.indexOf(BOXES) + 1])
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
  for (const [layer] of GROUND) if (layer !== 'background' && layer !== 'water' && map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', photo ? 'none' : 'visible')
  if (landscape.buildings) map.setFilter(BOXES, photo ? landscape.usual : NOTHING)
}

export function installLandscape(map: MapLibreMap): void {
  for (const [layer, , opacity] of GROUND) if (opacity !== undefined) setPaint(map, layer, 'fill-opacity', opacity)
  const hour = localHour()
  const usual = map.getLayer(BOXES) ? map.getFilter(BOXES) ?? null : null
  const landscape: Landscape = {
    // Hasta que llegue el tiempo real, un día despejado o una noche según la hora.
    light: landscapeLight({ isDay: hour >= 7.5 && hour < 20, code: 0, fog: false }, hour),
    sky: new SkyLayer('sky-backdrop'), buildings: installBuildings(map, usual), usual, photo: false, namesOnGround: false,
  }
  landscapes.set(map, landscape)
  addLayers(map, landscape)
  relight(map)
  // Si la tablet reinicia la tarjeta gráfica, MapLibre rehace sus capas, pero no las propias.
  map.on('webglcontextlost', () => landscape.buildings?.forget())
  map.on('webglcontextrestored', () => {
    map.once('styledata', () => {
      const onGround = landscape.namesOnGround
      addLayers(map, landscape)
      landscape.namesOnGround = false
      putNamesOnGround(map, onGround)
    })
  })
}

const localHour = () => { const now = new Date(); return now.getHours() + now.getMinutes() / 60 }

/** Vuelve a poner la luz y el cielo, por ejemplo al salir de la vista global. */
export function relight(map: MapLibreMap): void {
  const landscape = landscapes.get(map)
  if (!landscape) return
  const { light, sky, buildings } = landscape
  const night = light.litWindows > 0
  for (const [layer, colour] of GROUND) setPaint(map, layer, layer === 'background' ? 'background-color' : 'fill-color', night ? atNight(colour) : colour)
  // Sobre el suelo oscuro el azul de siempre se apagaba.
  setPaint(map, 'demo-route-line', 'line-color', night ? '#4da6ff' : '#1f86f5')
  sky.setLight(light)
  buildings?.setLight(light)
  map.setLight({ anchor: 'map', color: toHex(light.lightColour), intensity: light.lightStrength, position: [1.25, light.azimuthDeg, 90 - light.heightDeg] })
  map.setSky({
    'sky-color': toHex(light.sky), 'horizon-color': toHex(light.horizon), 'fog-color': toHex(light.haze),
    'fog-ground-blend': light.hazeStart, 'horizon-fog-blend': HORIZON_BLEND, 'atmosphere-blend': night ? .75 : .55,
  })
}

export function setLandscapeWeather(map: MapLibreMap, weather: LightConditions): void {
  const landscape = landscapes.get(map)
  if (!landscape) return
  landscape.light = landscapeLight(weather, localHour())
  relight(map)
}

/** Los edificios que taparían la ruta se transparentan. */
export function keepRouteClear(map: MapLibreMap, route: DriveRoute): void {
  landscapes.get(map)?.buildings?.setRoute(drivePath(route).map(({ coordinate }) => coordinate))
}

/**
 * Vista desde dentro del coche: los edificios se dibujan enteros aunque tengan la ruta detrás o estén pegados
 * a la cámara. Lo que pise la calzada de la ruta sigue sin dibujarse.
 */
export function showFromInside(map: MapLibreMap, inside: boolean): void {
  landscapes.get(map)?.buildings?.setInside(inside)
}
