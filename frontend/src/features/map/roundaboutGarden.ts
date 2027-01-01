import { varietyOf, type GardenKind, type StreetTree, type TreeKind } from './roadside'
import type { Spot } from './streetMap'

/** El jardín de una isleta. Es inventado, pero siempre el mismo para la misma rotonda y distinto del de las demás. */

interface Plant extends Omit<StreetTree, 'coordinate'> {
  /** Metros desde el centro. */
  spot: Spot
}

export interface Garden {
  /** Contornos de los arriates, cerrados. */
  beds: Spot[][]
  plants: Plant[]
}

/** Cada jardín: qué árbol manda, qué mata va en medio, cuál la rodea y cuál queda suelta por el césped. */
const STYLES: readonly { tree: TreeKind; heightM: number; tall: GardenKind; low: GardenKind; loose: GardenKind }[] = [
  { tree: 'palmera', heightM: 8, tall: 'adelfa', low: 'flores', loose: 'roca' },
  { tree: 'pino', heightM: 6.5, tall: 'arbusto', low: 'lavanda', loose: 'roca' },
  { tree: 'palmera', heightM: 7, tall: 'arbusto', low: 'lavanda', loose: 'adelfa' },
  { tree: 'ficus', heightM: 5, tall: 'adelfa', low: 'lavanda', loose: 'arbusto' },
  { tree: 'naranjo', heightM: 3.8, tall: 'arbusto', low: 'flores', loose: 'roca' },
]
const BED_CORNERS = 28
/** Con menos césped no cabe un árbol. */
const TREE_M = 2.4
/** A partir de aquí el centro solo se queda corto y se reparten grupos por el césped. */
const WIDE_M = 9
const MAX_GROUPS = 6

const polar = (angle: number, metres: number, [x, y]: Spot = [0, 0]): Spot => [x + Math.cos(angle) * metres, y + Math.sin(angle) * metres]

/** `lawnM`: radio del césped. */
export function planGarden(id: number, lawnM: number, hasTrees: boolean): Garden {
  const garden: Garden = { beds: [], plants: [] }
  let draw = 0
  const luck = () => varietyOf(id * 131 + (draw += 1))
  const style = STYLES[Math.floor(luck() * STYLES.length)]
  const add = (kind: Plant['kind'], spot: Spot, heightM?: number) => garden.plants.push({ kind, spot, variety: luck(), ...(heightM ? { heightM } : {}) })

  /** Un arriate de borde irregular con sus plantas: las altas dentro y las bajas siguiendo el borde. */
  const bed = (centre: Spot, radiusM: number, trees: number) => {
    const turn = luck() * 6.28
    const wobble = .1 + luck() * .08
    const reach = (angle: number) => radiusM * (1 + wobble * Math.sin(angle * 2 + turn) + wobble * .6 * Math.sin(angle * 3 - turn * 2))
    const corners = Array.from({ length: BED_CORNERS }, (_, index) => { const angle = index * 2 * Math.PI / BED_CORNERS; return polar(angle, reach(angle), centre) })
    garden.beds.push([...corners, corners[0]])
    for (let index = 0; index < trees; index += 1) {
      add(style.tree, trees === 1 ? polar(turn, radiusM * .1, centre) : polar(turn + index * 2 * Math.PI / trees, radiusM * .45, centre), style.heightM * (.8 + luck() * .35))
    }
    const tall = Math.min(7, Math.floor(radiusM * 1.7))
    for (let index = 0; index < tall; index += 1) add(style.tall, polar(turn + 1 + (index + luck() * .5) * 2 * Math.PI / tall, radiusM * (.42 + luck() * .16), centre))
    const low = Math.min(22, Math.round(radiusM * 2 * Math.PI * .78 / 1.25))
    for (let index = 0; index < low; index += 1) {
      const angle = turn + (index + luck() * .35) * 2 * Math.PI / low
      add(style.low, polar(angle, reach(angle) - .55, centre))
    }
  }

  const centreM = Math.min(5.5, Math.max(lawnM * .55, Math.min(lawnM - .2, 1.3)))
  bed([0, 0], centreM, hasTrees || lawnM < TREE_M ? 0 : centreM > 4 ? 3 : 1)
  if (lawnM < WIDE_M) {
    for (let index = 0; index < 3 && lawnM - centreM > 1.5; index += 1) add(style.loose, polar(luck() * 6.28, (centreM + lawnM) / 2 + .2))
    return garden
  }
  const groups = Math.min(MAX_GROUPS, Math.round(lawnM / 4))
  const turn = luck() * 6.28
  for (let index = 0; index < groups; index += 1) {
    const at = polar(turn + (index + luck() * .3) * 2 * Math.PI / groups, centreM + (lawnM - centreM) * .55)
    if (index % 2) { add(style.loose, at); add(style.loose, polar(luck() * 6.28, 1.9, at)) }
    else bed(at, Math.min(2.6, (lawnM - centreM) * .28), hasTrees ? 0 : 1)
  }
  return garden
}
