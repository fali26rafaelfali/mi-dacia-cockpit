import type { Cover } from './reliefPaint'
import type { TilePolygon } from './vectorTile'

/** Qué hay en el suelo según el mapa: bosque, casas, agua, cultivo o roca. Con ello se decide cómo se pinta una ladera. */

export type CoverKind = keyof Cover

export const COVER_LAYERS = ['landcover', 'landuse', 'water', 'aeroway'] as const

const BUILT = new Set(['residential', 'suburb', 'quarter', 'neighbourhood', 'commercial', 'retail', 'industrial', 'garages', 'railway', 'bus_station', 'school', 'university', 'college', 'kindergarten', 'library', 'hospital', 'stadium', 'theme_park'])

/** Lo que no está en la lista (hierba, monte bajo) es ladera sin más. */
export function coverKind(layer: string, { class: kind }: TilePolygon['properties']): CoverKind | null {
  if (layer === 'water') return 'water'
  if (layer === 'aeroway') return 'urban'
  if (layer === 'landcover') return kind === 'wood' ? 'wood' : kind === 'farmland' || kind === 'wetland' ? 'crop' : kind === 'rock' || kind === 'ice' ? 'bare' : kind === 'sand' ? 'urban' : null
  // Un cuartel, un zoo o un cementerio en el monte siguen siendo monte.
  return kind === 'quarry' ? 'bare' : BUILT.has(String(kind)) ? 'urban' : null
}

/** Terrenos que ya pinta el suelo del campo. Los que OSM no dice qué son se quedan como ladera. */
const FIELD = new Set(['wood', 'farmland', 'grass', 'wetland'])

export type CoverShapes = Partial<Record<CoverKind, { extent: number; polygons: TilePolygon['polygons'] }[]>>

export function sortCover(layers: Record<string, { extent: number; features: TilePolygon[] }>): CoverShapes {
  const shapes: CoverShapes = {}
  for (const [name, { extent, features }] of Object.entries(layers)) {
    for (const { properties, polygons } of features) {
      const kind = coverKind(name, properties)
      if (kind) (shapes[kind] ??= []).push({ extent, polygons })
      if (name === 'landcover' && FIELD.has(String(properties.class))) (shapes.field ??= []).push({ extent, polygons })
    }
  }
  return shapes
}

/** Cada cosa en un color de uno de los dos lienzos. El orden importa: lo de después tapa a lo de antes. */
const INKS: readonly (readonly [CoverKind, sheet: 0 | 1, ink: string])[] = [
  ['wood', 0, '#f00'], ['urban', 0, '#0f0'], ['water', 0, '#00f'], ['crop', 1, '#f00'], ['bare', 1, '#0f0'], ['field', 1, '#00f'], ['urban', 1, '#000'], ['water', 1, '#000'],
]
const MARGIN = 1

/** Dibuja lo que hay en un cuadrado. `place` dice dónde cae cada tesela: su esquina y su lado, en puntos. */
export function drawCover(pixels: number, tiles: readonly { shapes: CoverShapes; left: number; top: number; size: number }[]): (x: number, y: number, out: Cover) => void {
  const side = pixels + 2 * MARGIN
  const sheets = [0, 1].map((sheet) => {
    const context = new OffscreenCanvas(side, side).getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Sin lienzo para el suelo')
    context.fillStyle = '#000'
    context.fillRect(0, 0, side, side)
    for (const { shapes, left, top, size } of tiles) {
      context.save()
      // Las teselas traen un borde de más que pisaría a la de al lado.
      context.beginPath()
      const [fromX, fromY] = [left, top].map((from) => from < MARGIN ? 0 : from + MARGIN)
      const [toX, toY] = [left, top].map((from) => from + size > pixels - MARGIN ? side : from + size + MARGIN)
      context.rect(fromX, fromY, toX - fromX, toY - fromY)
      context.clip()
      for (const [kind, where, ink] of INKS) {
        if (where !== sheet) continue
        context.fillStyle = ink
        // Un cultivo es también suelo ya pintado: se suman en vez de taparse.
        context.globalCompositeOperation = kind === 'field' ? 'lighter' : 'source-over'
        for (const { extent, polygons } of shapes[kind] ?? []) {
          const scale = size / extent
          for (const rings of polygons) {
            context.beginPath()
            for (const ring of rings) {
              for (let at = 0; at < ring.length; at += 2) context[at ? 'lineTo' : 'moveTo'](ring[at] * scale + left + MARGIN, ring[at + 1] * scale + top + MARGIN)
              context.closePath()
            }
            context.fill('evenodd')
          }
        }
      }
      context.restore()
    }
    return context.getImageData(0, 0, side, side).data
  })
  const [first, second] = sheets
  return (x, y, out) => {
    const [u, v] = [Math.min(side - 1.001, Math.max(0, x * pixels + MARGIN - .5)), Math.min(side - 1.001, Math.max(0, y * pixels + MARGIN - .5))]
    const [column, row] = [Math.floor(u), Math.floor(v)]
    const [across, down] = [u - column, v - row]
    const at = (row * side + column) * 4
    const [nw, ne, sw, se] = [(1 - across) * (1 - down) / 255, across * (1 - down) / 255, (1 - across) * down / 255, across * down / 255]
    const mixed = (sheet: Uint8ClampedArray, part: number) => sheet[at + part] * nw + sheet[at + part + 4] * ne + sheet[at + part + side * 4] * sw + sheet[at + part + side * 4 + 4] * se
    out.wood = mixed(first, 0)
    out.urban = mixed(first, 1)
    out.water = mixed(first, 2)
    out.crop = mixed(second, 0)
    out.bare = mixed(second, 1)
    out.field = mixed(second, 2)
  }
}
