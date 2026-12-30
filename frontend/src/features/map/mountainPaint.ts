import type { Grid } from './mountainMesh'
import { CRACKS, GRAIN, noiseAt, PATCHES, type Noise } from './reliefNoise'
import { carve, hillside, TONES, WORLD_M, type Cover } from './reliefPaint'

/** Los dibujos que visten las montañas del fondo: su color, y su forma con más detalle que los triángulos. */

/** Inclinación (metros por metro) que cabe en un color. */
export const STEEPEST = 2

const tone = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
/** Lo llano, visto de lejos: pasto seco, pueblos y campos de cultivo. */
const DRY = tone('#cdc69d')
const TOWN = tone('#e6dfd2')
const FIELD = tone('#ccc497')

interface GroundJob {
  grid: Grid
  worldM: number
  heights: Float32Array
  /** Puntos por lado de los dibujos. */
  pixels: number
  rough: (x: number, y: number) => number
  cover: (x: number, y: number, out: Cover) => void
  noise: Noise
  /** Color del suelo llano en el mapa. */
  plain: string
}

export function paintMountains({ grid: { left, top, step, cells }, worldM, heights, pixels, rough, cover, noise, plain }: GroundJob): { colours: Uint8Array<ArrayBuffer>; shapes: Uint8Array<ArrayBuffer> } {
  const side = cells + 1
  const scale = cells / pixels
  const stepM = step * scale * worldM
  const cellM = step * worldM
  const [colours, shapes] = [new Uint8Array(pixels * pixels * 4), new Uint8Array(pixels * pixels * 4)]
  const heightAt = (u: number, v: number) => {
    const [column, row] = [Math.min(cells - 1, Math.max(0, Math.floor(u))), Math.min(cells - 1, Math.max(0, Math.floor(v)))]
    const [across, down] = [u - column, v - row]
    const at = row * side + column
    return (heights[at] * (1 - across) + heights[at + 1] * across) * (1 - down) + (heights[at + side] * (1 - across) + heights[at + side + 1] * across) * down
  }
  // Con puntos más finos que las casillas, la inclinación se mide igualmente de casilla en casilla.
  const reach = Math.max(1, scale)
  const [wide, broad, shrubs] = [noiseAt(noise, 2_300, stepM), noiseAt(noise, 410, stepM), noiseAt(noise, 128, stepM)]
  const open = tone(plain).map((part, index) => part + (DRY[index] - part) * .45)
  const kinds: Cover = { wood: 0, urban: 0, water: 0, crop: 0, bare: 0, field: 0 }
  const [seen, carved] = [new Float32Array(4), new Float32Array(3)]
  for (let row = 0, at = 0; row < pixels; row += 1) {
    for (let column = 0; column < pixels; column += 1, at += 4) {
      const [u, v] = [(column + .5) * scale, (row + .5) * scale]
      const [x, y] = [left + u * step, top + v * step]
      cover((column + .5) / pixels, (row + .5) / pixels, kinds)
      // Aquí no hay otro suelo debajo: el color lo pone todo este dibujo.
      kinds.field = 0
      const [west, east, north, south, here] = [heightAt(u - reach, v), heightAt(u + reach, v), heightAt(u, v - reach), heightAt(u, v + reach), heightAt(u, v)]
      let [slopeX, slopeY] = [(east - west) / (2 * reach * cellM), (south - north) / (2 * reach * cellM)]
      const [px, py] = [x * WORLD_M, y * WORLD_M]
      carve(px, py, slopeX, slopeY, stepM, carved)
      slopeX += carved[0]
      slopeY += carved[1]
      const hollow = Math.max(-1, Math.min(1, ((west + east + north + south) / 4 - here) / Math.max(reach * cellM, 24) * 9 + carved[2] * 1.6))
      // El mapa no siempre sabe de agua en alta mar: lo que está a cero lejos de la costa también lo es.
      const wet = Math.max(kinds.water, here <= 0 && east <= 0 && west <= 0 && north <= 0 && south <= 0 && kinds.urban + kinds.crop + kinds.wood < .5 ? 1 : 0)
      const [rx, ry] = [px * .819 + py * .574, py * .819 - px * .574]
      const large = wide(px, py, PATCHES) * .5 + broad(rx, ry, PATCHES) * .5
      const small = broad(px, py, CRACKS) * .5 + shrubs(rx, ry, GRAIN) * .5
      const painted = hillside({ east: slopeX, south: slopeY, hollow, rough: rough(x, y) }, kinds, large, small, seen)
      const thick = Math.min(1, Math.max(0, .62 + (large - .5) * 2.4 + hollow * .6)) * (1 - seen[3] * .85) * (1 - kinds.crop * .9)
      const deep = kinds.wood > .5 ? TONES.canopy : TONES.bush
      for (let part = 0; part < 3; part += 1) {
        // De lejos las matas no se distinguen, pero oscurecen la ladera lo mismo que de cerca.
        const slope = seen[part] + (deep[part] - seen[part]) * .3 * thick
        let flat = open[part] + (FIELD[part] - open[part]) * kinds.crop
        flat += (TONES.wood[part] - flat) * kinds.wood * .8
        flat += (TOWN[part] * (.86 + .28 * small) - flat) * kinds.urban
        colours[at + part] = Math.min(255, (flat + (slope - flat) * painted) * (1 - Math.max(0, hollow) * .2) * 255)
      }
      colours[at + 3] = wet * 255
      shapes[at] = Math.min(255, Math.max(0, (slopeX / STEEPEST * .5 + .5) * 255))
      shapes[at + 1] = Math.min(255, Math.max(0, (slopeY / STEEPEST * .5 + .5) * 255))
      shapes[at + 2] = seen[3] * 255
      shapes[at + 3] = kinds.urban * 255
    }
  }
  return { colours, shapes }
}
