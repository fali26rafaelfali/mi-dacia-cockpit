import type { Map as MapLibreMap } from 'maplibre-gl'
import { atNight, toHex, type Rgb } from './landscapeLight'

/** El color de las calles, en un solo sitio: cambia de noche y al mirar desde dentro del coche. */

interface Look { night: boolean; inside: boolean }

interface Streets extends Look {
  /** Cómo venía cada una en el estilo, y lo último que se le ha puesto. */
  usual: Map<string, unknown>
  shown: Map<string, unknown>
}

const ASPHALT = '#63676c'
const KERB = '#a39d92'
/** Aceras y bordillos más marcados: las calles blancas se perdían sobre el suelo claro. */
const MARKED_KERB = '#aaa49c'
const MARKED = new Set(['road_minor_casing', 'road_service_track_casing', 'bridge_street_casing', 'bridge_service_track_casing'])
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

/** Desde dentro la calle es de asfalto; las vías y los caminos se quedan como en el mapa. */
function seen(id: string, usual: unknown, inside: boolean): unknown {
  if (!inside || /rail|path|pedestrian|waterway|aeroway/.test(id)) return usual
  return id === 'lane-centre' ? '#ffffff' : id.endsWith('_casing') ? KERB : ASPHALT
}

/** Sin `look` repasa las que haya nuevas; con él, solo hace algo si cambia. */
export function dressStreets(map: MapLibreMap, look?: Partial<Look>): void {
  const before = streets.get(map)
  if (before && look && (Object.keys(look) as (keyof Look)[]).every((key) => before[key] === look[key])) return
  const now: Streets = { night: false, inside: false, usual: new Map(), shown: new Map(), ...before, ...look }
  streets.set(map, now)
  for (const layer of map.getStyle().layers) {
    if (layer.type !== 'line' || !('source-layer' in layer) || !LINES.has(layer['source-layer'] ?? '')) continue
    const { id } = layer
    if (!now.usual.has(id)) {
      const styled = map.getPaintProperty(id, 'line-color')
      now.usual.set(id, MARKED.has(id) ? MARKED_KERB : styled)
      now.shown.set(id, styled)
    }
    const daylight = seen(id, now.usual.get(id), now.inside)
    const colour = now.night ? streetAtNight(daylight) : daylight
    if (colour === undefined || colour === now.shown.get(id)) continue
    now.shown.set(id, colour)
    map.setPaintProperty(id, 'line-color', colour as string)
  }
}
