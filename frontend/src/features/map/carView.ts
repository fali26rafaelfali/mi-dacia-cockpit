import { CAR_FRAMES, type CarView } from './followCamera'

/** Lado en App.css de cada vista del coche, que abarca 4,7 m, y ancho de la carrocería dentro de ella. */
export const CAR_FRAME_PX = 160
export const CAR_BODY_PX = CAR_FRAME_PX * 1.85 / 4.7

/** Todas las vistas, cada 5°, a 320 px. */
const ALL = { file: 'dacia-stepway-3d.webp', columns: 9, rows: 8 }
/** Las de ir recto o girando hasta 25° a cada lado, al doble de resolución, para cuando se acerca el mapa. */
const NEAR = { file: 'dacia-stepway-near.webp', columns: 4, rows: 3, reach: 5 }
/** Con la carrocería más ancha que esto en píxeles reales, las vistas normales ya se verían borrosas. */
const SHARP_FROM_PX = 320 * 1.85 / 4.7

const image = ({ file }: { file: string }) => `url(${import.meta.env.BASE_URL}${file})`
const size = ({ columns, rows }: { columns: number; rows: number }) => `${columns * CAR_FRAME_PX}px ${rows * CAR_FRAME_PX}px`
const position = (index: number, { columns }: { columns: number }) => `${-(index % columns) * CAR_FRAME_PX}px ${-Math.floor(index / columns) * CAR_FRAME_PX}px`

export const needsSharpCar = (bodyWidthPx: number) => bodyWidthPx * (window.devicePixelRatio || 1) > SHARP_FROM_PX

/**
 * Dibuja una vista del coche. La nítida va encima de la normal, no en su lugar: mientras se descarga,
 * o si no hay cobertura, se sigue viendo el coche.
 */
export function paintCarView({ style }: HTMLElement, { frame, turnDeg, opacity }: CarView, sharp: boolean): void {
  style.opacity = String(opacity)
  if (opacity === 0) return
  const near = (frame + NEAR.reach) % CAR_FRAMES
  const isSharp = sharp && near <= NEAR.reach * 2
  style.backgroundImage = isSharp ? `${image(NEAR)}, ${image(ALL)}` : image(ALL)
  style.backgroundSize = isSharp ? `${size(NEAR)}, ${size(ALL)}` : size(ALL)
  style.backgroundPosition = isSharp ? `${position(near, NEAR)}, ${position(frame, ALL)}` : position(frame, ALL)
  style.transform = `rotate(${turnDeg}deg)`
}
