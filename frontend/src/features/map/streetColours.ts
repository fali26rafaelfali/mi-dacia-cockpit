import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { atNight, toHex, type Rgb } from './landscapeLight'

/** El color de las calles, en un solo sitio: de lejos, los del mapa; de cerca, los de verdad. Y todo cambia de noche. */

interface Look { night: boolean }

interface Streets extends Look {
  /** Cómo venía cada una en el estilo, y lo último que se le ha puesto. */
  usual: Map<string, unknown>
  shown: Map<string, unknown>
}

/** Las vías principales, más oscuras: de cerca ya no las distingue el amarillo. */
const ASPHALT = { main: '#5f6062', middle: '#69696a', minor: '#747371' }
const DIRT = '#bda982'
const KERB = '#8d877d'
export const SIDEWALK = '#b9b0a2'
/** Por debajo es un mapa, con las vías principales en amarillo para orientarse; por encima, una calle. */
const MAP_ZOOM = 14.6
const STREET_ZOOM = 15.6
const LINES = new Set(['transportation', 'aeroway', 'waterway'])

const streets = new WeakMap<MapLibreMap, Streets>()

function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const part = (shift: number) => {
    const at = (shift + hue / 30) % 12
    return lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(at - 3, 9 - at, 1))
  }
  return [part(0), part(8), part(4)]
}

/** Un color como los escribe el estilo del mapa, con su transparencia; null si el texto es otra cosa. */
function readColour(text: string): { colour: Rgb; alpha: number } | null {
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(text)?.[1]
  if (hex) {
    const parts = hex.length === 3 ? [...hex].map((digit) => digit + digit) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)]
    return { colour: parts.map((part) => parseInt(part, 16) / 255) as unknown as Rgb, alpha: 1 }
  }
  const [, kind, inner] = /^(rgb|hsl)a?\((.+)\)$/i.exec(text) ?? []
  const [a, b, c, alpha = 1] = (inner?.match(/[\d.]+/g) ?? []).map(Number)
  if (c === undefined) return null
  return { colour: kind.toLowerCase() === 'hsl' ? fromHsl(a, b / 100, c / 100) : [a / 255, b / 255, c / 255], alpha }
}

/** El mismo color a la luz de la luna, esté suelto o repartido por dentro de una expresión. */
export function streetAtNight(value: unknown): unknown {
  if (typeof value === 'string') {
    const read = readColour(value)
    if (!read) return value
    const dark = atNight(toHex(read.colour))
    return read.alpha < 1 ? `${dark}${Math.round(read.alpha * 255).toString(16).padStart(2, '0')}` : dark
  }
  if (Array.isArray(value)) return value.map(streetAtNight)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, streetAtNight(part)]))
  return value
}

/** Los nombres, oscuros sobre el mapa y blancos sobre el asfalto. */
export function nameOnAsphalt(map: MapLibreMap, id: string): void {
  const near = { 'text-color': '#ffffff', 'text-halo-color': '#3c4046', 'text-halo-width': 1.6 } as const
  for (const [name, value] of Object.entries(near) as [keyof typeof near, string | number][]) {
    const styled = map.getPaintProperty(id, name)
    if (typeof styled === typeof value) map.setPaintProperty(id, name, ['step', ['zoom'], styled, STREET_ZOOM, value] as unknown as ExpressionSpecification)
  }
}

const unlessDirt = (asphalt: unknown) => ['case', ['any', ['==', ['get', 'surface'], 'unpaved'], ['all', ['==', ['get', 'class'], 'track'], ['!=', ['get', 'surface'], 'paved']]], DIRT, asphalt]

/** El mismo asfalto, para una capa que lleva todas las vías juntas. */
export const asphaltByClass = () => unlessDirt(['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], ASPHALT.main, ['secondary', 'tertiary'], ASPHALT.middle, ASPHALT.minor]) as ExpressionSpecification

/** De cerca la calle es de asfalto; las vías del tren y los caminos se quedan como en el mapa. */
function paved(id: string, styled: unknown): unknown {
  if (!/^(road|bridge|tunnel)_/.test(id) || /rail|path|pedestrian/.test(id)) return styled
  const near = id.endsWith('_casing') ? KERB : unlessDirt(/motorway|trunk/.test(id) ? ASPHALT.main : /secondary|_link/.test(id) ? ASPHALT.middle : ASPHALT.minor)
  // Algunos colores ya cambian con el zoom, y eso no se puede meter dentro de otro cambio: se alarga el suyo.
  const far = Array.isArray(styled) && styled[0] === 'interpolate' ? [...styled.slice(3), MAP_ZOOM, styled[styled.length - 1]] : [MAP_ZOOM, styled]
  return ['interpolate', ['linear'], ['zoom'], ...far, STREET_ZOOM, near]
}

/** Sin `look` repasa las que haya nuevas; con él, solo hace algo si cambia. */
export function dressStreets(map: MapLibreMap, look?: Partial<Look>): void {
  const before = streets.get(map)
  if (before && look && (Object.keys(look) as (keyof Look)[]).every((key) => before[key] === look[key])) return
  const now: Streets = { night: false, usual: new Map(), shown: new Map(), ...before, ...look }
  streets.set(map, now)
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'line' || !('source-layer' in layer) || !LINES.has(layer['source-layer'] ?? '')) continue
    const { id } = layer
    if (!now.usual.has(id)) {
      const styled = map.getPaintProperty(id, 'line-color')
      now.usual.set(id, paved(id, styled))
      now.shown.set(id, styled)
    }
    const daylight = now.usual.get(id)
    const colour = now.night ? streetAtNight(daylight) : daylight
    if (colour === undefined || colour === now.shown.get(id)) continue
    now.shown.set(id, colour)
    map.setPaintProperty(id, 'line-color', colour as string)
  }
}
