import type { BusinessKind, GlyphName } from './businessKinds'

/** Los dibujos y las placas de los negocios, hechos por código como las señales de `signIcons.ts`. */

export interface GlyphPart {
  d: string
  /** Grosor si es un trazo; sin él, es un relleno. */
  stroke?: number
}

/** Rejilla de 24, macizos y sencillos: en el mapa miden unos 20 píxeles. También los usa la tarjeta. */
export const GLYPHS: Record<GlyphName, readonly GlyphPart[]> = {
  pump: [{ d: 'M5 5a2 2 0 0 1 2-2h5.5a2 2 0 0 1 2 2v14.5H16V22H3.5v-2.5H5zM7.3 5.5V10.5h4.9V5.5z' }, { d: 'M14.5 12.5h.8a1.7 1.7 0 0 1 1.7 1.7v2.6a1.65 1.65 0 0 0 3.3 0V9.7L17 6.4', stroke: 1.9 }],
  bolt: [{ d: 'M13.8 2L5 13.8h5.3L8.7 22 18.8 9.7h-5.6z' }],
  parking: [{ d: 'M8.2 21V4.6h5.2a4.7 4.7 0 0 1 0 9.4H8.2', stroke: 3.7 }],
  cross: [{ d: 'M8.8 3h6.4v5.8H21v6.4h-5.8V21H8.8v-5.8H3V8.8h5.8z' }],
  hospital: [{ d: 'M6.8 3.8v16.4M17.2 3.8v16.4M6.8 12h10.4', stroke: 3.7 }],
  tooth: [{ d: 'M8 3C5 3 3.5 5.3 3.5 8c0 3 1.4 4.7 1.8 7.6C5.7 18.4 6.1 21 7.6 21c1.9 0 1.3-5.7 4.4-5.7s2.5 5.7 4.4 5.7c1.5 0 1.9-2.6 2.3-5.4.4-2.9 1.8-4.6 1.8-7.6C20.5 5.3 19 3 16 3c-1.7 0-2.6.9-4 .9S9.7 3 8 3z' }],
  wrench: [{ d: 'M21.3 7.5a5.7 5.7 0 0 1-7.7 5.3l-6.9 7.3a2.5 2.5 0 0 1-3.6-3.6l7.3-6.9a5.7 5.7 0 0 1 7.1-7.4L14 5.7l.5 3.8 3.8.5z' }],
  car: [{ d: 'M5 10.3l1.7-4A2.6 2.6 0 0 1 9.1 4.7h5.8a2.6 2.6 0 0 1 2.4 1.6l1.7 4a2 2 0 0 1 1.8 2V20h-3.3v-2.2H6.5V20H3.2v-7.7a2 2 0 0 1 1.8-2zM7.7 10.2h8.6l-1.2-3H8.9zM6.9 12.6a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM17.1 12.6a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z' }],
  cart: [{ d: 'M2.3 3.8h2.9l2.5 10.7h10l2.5-7.7H6', stroke: 2.2 }, { d: 'M9 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM16.7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4z' }],
  bag: [{ d: 'M5 8.3h14L20.3 21H3.7z' }, { d: 'M8.3 9.5V6.9a3.7 3.7 0 0 1 7.4 0v2.6', stroke: 2 }],
  basket: [{ d: 'M2.8 10h18.4l-2.2 10.5H5zM8 12.5V18h1.7v-5.5zM11.15 12.5V18h1.7v-5.5zM14.3 12.5V18H16v-5.5z' }, { d: 'M6.5 10.5L10 3.8M17.5 10.5L14 3.8', stroke: 2 }],
  fork: [{ d: 'M7.2 3v18.2M4.2 3v4.8a3 3 0 0 0 6 0V3', stroke: 2.2 }, { d: 'M18.9 2.6v18.8h-2.5v-6.6h-3V8.9c0-3.5 2-6 5.5-6.3z' }],
  burger: [{ d: 'M3.3 10.3c0-4 3.7-6.3 8.7-6.3s8.7 2.3 8.7 6.3zM2.8 12.1h18.4v2.9H2.8zM3.6 16.8h16.8v.7a3 3 0 0 1-3 3H6.6a3 3 0 0 1-3-3z' }],
  cup: [{ d: 'M3.5 8.2h13.8v6.5a5.6 5.6 0 0 1-5.6 5.6H9.1a5.6 5.6 0 0 1-5.6-5.6z' }, { d: 'M17 10h1.2a2.5 2.5 0 0 1 0 5H17M8 6V3.6M12.6 6V3.6', stroke: 1.9 }],
  glass: [{ d: 'M5.3 2.8h13.4l-.9 6.7a5.2 5.2 0 0 1-4.5 4.4v4.6h3.4V21H7.3v-2.5h3.4v-4.6a5.2 5.2 0 0 1-4.5-4.4z' }],
  bed: [{ d: 'M2.9 4.8v14.7M2.9 16h18.2M21.1 19.5V13a3.2 3.2 0 0 0-3.2-3.2h-7V16', stroke: 2.3 }, { d: 'M7 9a2.2 2.2 0 1 0 0 4.4A2.2 2.2 0 0 0 7 9z' }],
  tent: [{ d: 'M12 3.5L22 20.5H2zM12 12l-4.4 8.5h8.8z' }],
  columns: [{ d: 'M12 2.5l9.5 5v2.3h-19V7.5zM4.3 11.3h3v6.2h-3zM10.5 11.3h3v6.2h-3zM16.7 11.3h3v6.2h-3zM2.5 19h19v2.5h-19z' }],
  euro: [{ d: 'M18.8 6.4a7.4 7.4 0 1 0 0 11.2M3.3 10.2h10.4M3.3 13.8h10.4', stroke: 2.5 }],
  cap: [{ d: 'M12 3.8L.9 9.1 12 14.4l11.1-5.3zM5.5 13v4c0 1.7 2.9 3.2 6.5 3.2s6.5-1.5 6.5-3.2v-4L12 16.1z' }],
  book: [{ d: 'M2.8 4.3c3.4-.9 6.4-.5 8.3 1.1v14.9c-2.2-1.6-5-2-8.3-1.1zM21.2 4.3c-3.4-.9-6.4-.5-8.3 1.1v14.9c2.2-1.6 5-2 8.3-1.1z' }],
  dumbbell: [{ d: 'M1.8 9h2.4v6H1.8zM5 6h3.6v12H5zM15.4 6H19v12h-3.6zM19.8 9h2.4v6h-2.4zM8.6 10.6h6.8v2.8H8.6z' }],
  bus: [{ d: 'M6 2.8h12a2.3 2.3 0 0 1 2.3 2.3v12.6h-1.5v2.9h-3.3v-2.9h-7v2.9H5.2v-2.9H3.7V5.1A2.3 2.3 0 0 1 6 2.8zM6 5.8v5.7h12V5.8zM7.2 13.3a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM16.8 13.3a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z' }],
  train: [{ d: 'M7.5 2.5h9A3 3 0 0 1 19.5 5.5v9a3 3 0 0 1-2.3 2.9l2 3.9h-2.7L14.6 17.6H9.4l-1.9 3.7H4.8l2-3.9a3 3 0 0 1-2.3-2.9v-9a3 3 0 0 1 3-3zM6.8 5.7v4.6h4.2V5.7zM13 5.7v4.6h4.2V5.7zM8.3 12.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM15.7 12.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z' }],
  anchor: [{ d: 'M12 7.5V20.5M8 11h8M3.9 13c0 4.5 3.6 7.5 8.1 7.5s8.1-3 8.1-7.5', stroke: 2.3 }, { d: 'M12 1.8a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3.7a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2z' }],
  plane: [{ d: 'M12 1.8c1.1 0 1.7 1.4 1.7 2.9v4.5l7.8 4.6v2.3l-7.8-2.3v4l2.2 1.7v1.9L12 20.3l-3.9 1.1v-1.9l2.2-1.7v-4l-7.8 2.3v-2.3l7.8-4.6V4.7c0-1.5.6-2.9 1.7-2.9z' }],
  shield: [{ d: 'M12 2l8.5 3.1v6c0 5.2-3.5 8.9-8.5 10.9-5-2-8.5-5.7-8.5-10.9v-6zM12 7.2l-1.5 3-3.3.5 2.4 2.3-.6 3.3 3-1.6 3 1.6-.6-3.3 2.4-2.3-3.3-.5z' }],
  townhall: [{ d: 'M11.2 1.5h6.3l-1.4 2 1.4 2h-4.4v2.2l7.9 4v2H3v-2l8.2-4zM4.7 15h2.9v4H4.7zM10.5 15h3v4h-3zM16.4 15h2.9v4h-2.9zM3 20.2h18v2H3z' }],
  envelope: [{ d: 'M2.5 7.2V19h19V7.2L12 14.3zM3 5h18l-9 6.8z' }],
  tree: [{ d: 'M12 2C8.5 2 6.1 4.3 6 7.1 4.1 7.8 2.9 9.5 2.9 11.4c0 2.8 2.2 4.8 5 4.8h2.8V22h2.6v-5.8h2.8c2.8 0 5-2 5-4.8 0-1.9-1.2-3.6-3.1-4.3C17.9 4.3 15.5 2 12 2z' }],
  church: [{ d: 'M10.8 1.5h2.4v2.2h2.2V6h-2.2v2.4l5.6 4.1V22h-4.7v-4.6a2.1 2.1 0 0 0-4.2 0V22H5.2v-9.5l5.6-4.1V6H8.6V3.7h2.2z' }],
  star: [{ d: 'M12 2.2l3 6.3 6.9.9-5 4.8 1.2 6.9-6.1-3.3-6.1 3.3 1.2-6.9-5-4.8 6.9-.9z' }],
  scissors: [{ d: 'M8.3 15L17.2 3M15.7 15L6.8 3M6.3 15.3a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8zM17.7 15.3a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8z', stroke: 2 }],
  paw: [{ d: 'M12 11.3c-3 0-6 3.3-6 6.2 0 2 1.4 3 3.1 3 1.1 0 1.9-.4 2.9-.4s1.8.4 2.9.4c1.7 0 3.1-1 3.1-3 0-2.9-3-6.2-6-6.2zM4.6 8.5a2 2.5 0 1 0 0 5 2 2.5 0 0 0 0-5zM19.4 8.5a2 2.5 0 1 0 0 5 2 2.5 0 0 0 0-5zM9 3.2a2.1 2.8 0 1 0 0 5.6 2.1 2.8 0 0 0 0-5.6zM15 3.2a2.1 2.8 0 1 0 0 5.6 2.1 2.8 0 0 0 0-5.6z' }],
  office: [{ d: 'M4.5 21.5V4a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 14.5 4v5H18a1.5 1.5 0 0 1 1.5 1.5v11h-5.8V17h-2.4v4.5zM7 5.5V8h2V5.5zM10.5 5.5V8h2V5.5zM7 10.5V13h2v-2.5zM10.5 10.5V13h2v-2.5z' }],
}

/** Placa a la derecha o a la izquierda de su poste, para que nunca caiga hacia la ruta; centrada, la de dentro del coche. */
export type PlateSide = 'right' | 'left' | 'centre'
export interface PlateLook {
  side: PlateSide
  /** Poste largo: levanta la placa por encima de otra que tenga al lado. */
  tall: boolean
  night: boolean
  selected: boolean
}

export const PLATE_HEIGHT = 36
export const POST_PX = { short: 12, tall: 60 }
/** Del borde de la placa al centro del dibujo, que es donde está el poste. */
export const CHIP_CENTRE = PLATE_HEIGHT / 2
/** Hueco alrededor para la sombra. */
export const MARGIN = 7
const TEXT_LEFT = 7
const TEXT_RIGHT = 11
const MAX_TEXT = 124
/** Con dos palabras, a partir de aquí se parte: entre la ruta y los botones no cabe una placa más ancha. */
const ONE_LINE_TEXT = 84
const ONE_LINE = { px: 15, weight: 700 }
const TWO_LINES = { px: 12.5, weight: 700, leading: 14 }
const FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
/** Más finas que esto se verían dentadas en una tablet con poca resolución. */
const PIXEL_RATIO = 2

const font = ({ px, weight }: { px: number; weight: number }) => `${weight} ${px}px ${FONT}`

export interface PlateText {
  lines: string[]
  widthPx: number
}

type Measure = (text: string, fontPx: number) => number

function shorten(text: string, fits: (text: string) => boolean): string {
  if (fits(text)) return text
  let end = text.length
  while (end > 1 && !fits(`${text.slice(0, end).trimEnd()}…`)) end -= 1
  return `${text.slice(0, end).trimEnd()}…`
}

/** Una línea si cabe; si no, dos lo más parejas posible; y si tampoco, se corta por el final. */
export function fitName(name: string, measure: Measure): PlateText {
  const oneLine = measure(name, ONE_LINE.px)
  const words = name.split(/\s+/)
  if (oneLine <= (words.length > 1 ? ONE_LINE_TEXT : MAX_TEXT)) return { lines: [name], widthPx: oneLine }
  const fits = (text: string) => measure(text, TWO_LINES.px) <= MAX_TEXT
  let best: [string, string] | null = null
  let bestWidth = Number.POSITIVE_INFINITY
  for (let cut = 1; cut < words.length; cut += 1) {
    const pair: [string, string] = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
    const width = Math.max(measure(pair[0], TWO_LINES.px), measure(pair[1], TWO_LINES.px))
    if (width < bestWidth) { best = pair; bestWidth = width }
  }
  let lines = best && bestWidth <= MAX_TEXT ? [...best] : null
  if (!lines) {
    let cut = 1
    while (cut < words.length && fits(words.slice(0, cut + 1).join(' '))) cut += 1
    lines = [shorten(words.slice(0, cut).join(' '), fits), ...(cut < words.length ? [shorten(words.slice(cut).join(' '), fits)] : [])]
  }
  return { lines, widthPx: Math.max(...lines.map((line) => measure(line, TWO_LINES.px))) }
}

export const plateWidth = ({ widthPx }: PlateText) => Math.ceil(PLATE_HEIGHT + TEXT_LEFT + widthPx + TEXT_RIGHT)

let ruler: CanvasRenderingContext2D | null = null
export const measureText: Measure = (text, fontPx) => {
  ruler ??= document.createElement('canvas').getContext('2d')
  if (!ruler) return text.length * fontPx * .6
  ruler.font = font({ px: fontPx, weight: 700 })
  return ruler.measureText(text).width
}

const shapes = new Map<GlyphName, { path: Path2D; stroke?: number }[]>()

function drawGlyph(context: CanvasRenderingContext2D, name: GlyphName, x: number, y: number, size: number): void {
  const parts = shapes.get(name) ?? GLYPHS[name].map(({ d, stroke }) => ({ path: new Path2D(d), stroke }))
  shapes.set(name, parts)
  context.save()
  context.translate(x - size / 2, y - size / 2)
  context.scale(size / 24, size / 24)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const { path, stroke } of parts) {
    if (stroke) { context.lineWidth = stroke; context.stroke(path) } else context.fill(path, 'evenodd')
  }
  context.restore()
}

/** Tono más claro (positivo) o más oscuro (negativo) del mismo color. */
export function shade(colour: string, amount: number): string {
  const target = amount > 0 ? 255 : 0
  const share = Math.abs(amount)
  return `#${[1, 3, 5].map((at) => Math.round(Number.parseInt(colour.slice(at, at + 2), 16) * (1 - share) + target * share).toString(16).padStart(2, '0')).join('')}`
}

function drawPost(context: CanvasRenderingContext2D, x: number, top: number, bottom: number): void {
  const shadow = context.createRadialGradient(0, 0, 0, 0, 0, 9)
  shadow.addColorStop(0, '#05090d99')
  shadow.addColorStop(1, '#05090d00')
  context.save()
  context.translate(x + 1.5, bottom)
  context.scale(1, .38)
  context.fillStyle = shadow
  context.beginPath()
  context.arc(0, 0, 9, 0, Math.PI * 2)
  context.fill()
  context.restore()
  const steel = context.createLinearGradient(x - 2, 0, x + 2, 0)
  steel.addColorStop(0, '#6d777f')
  steel.addColorStop(.4, '#e9edf0')
  steel.addColorStop(1, '#4f5960')
  context.fillStyle = '#1b242c'
  context.fillRect(x - 2.5, top, 5, bottom - top + .5)
  context.fillStyle = steel
  context.fillRect(x - 1.75, top, 3.5, bottom - top)
}

export interface PlateImage {
  data: ImageData
  pixelRatio: number
}

/** Tamaño de la imagen, en píxeles de pantalla. */
export const imageSize = (text: PlateText, tall: boolean) => ({
  width: plateWidth(text) + MARGIN * 2,
  height: PLATE_HEIGHT + MARGIN * 2 + (tall ? POST_PX.tall : POST_PX.short),
})

/** La placa entera, con su nombre escrito: así se sabe justo lo que ocupa y se lee igual que el resto de la app. */
export function drawPlate(kind: Pick<BusinessKind, 'glyph' | 'colour'>, text: PlateText, look: PlateLook): PlateImage | null {
  const { width, height } = imageSize(text, look.tall)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * PIXEL_RATIO)
  canvas.height = Math.ceil(height * PIXEL_RATIO)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.scale(PIXEL_RATIO, PIXEL_RATIO)
  const plate = plateWidth(text)
  const mirrored = look.side === 'left'
  const chipX = mirrored ? MARGIN + plate - CHIP_CENTRE : MARGIN + CHIP_CENTRE
  const middle = MARGIN + PLATE_HEIGHT / 2
  const centred = look.side === 'centre'
  drawPost(context, centred ? width / 2 : chipX, MARGIN + PLATE_HEIGHT - 2, height - (centred ? 2 : MARGIN))

  const outline = (inset: number) => {
    context.beginPath()
    context.roundRect(MARGIN + inset, MARGIN + inset, plate - inset * 2, PLATE_HEIGHT - inset * 2, 11 - inset)
  }
  context.save()
  context.shadowColor = '#04080c8c'
  context.shadowBlur = 5 * PIXEL_RATIO
  context.shadowOffsetY = 1.5 * PIXEL_RATIO
  outline(0)
  context.fillStyle = look.selected ? '#f5b72e' : look.night ? '#0c1218' : '#8f9aa4'
  context.fill()
  context.restore()

  // El filo de abajo, más oscuro, le da canto.
  outline(look.selected ? 2.5 : 1)
  const face = context.createLinearGradient(0, MARGIN, 0, MARGIN + PLATE_HEIGHT)
  face.addColorStop(0, look.night ? '#2a3642' : '#ffffff')
  face.addColorStop(1, look.night ? '#19222b' : '#e9edf1')
  context.fillStyle = face
  context.fill()

  const chip = context.createLinearGradient(0, MARGIN, 0, MARGIN + PLATE_HEIGHT)
  chip.addColorStop(0, shade(kind.colour, .16))
  chip.addColorStop(1, shade(kind.colour, -.12))
  context.beginPath()
  context.roundRect(chipX - 14.5, middle - 14.5, 29, 29, 8)
  context.fillStyle = chip
  context.fill()
  context.fillStyle = '#ffffff'
  context.strokeStyle = '#ffffff'
  drawGlyph(context, kind.glyph, chipX, middle, 20)

  const { lines } = text
  const style = lines.length > 1 ? TWO_LINES : ONE_LINE
  context.font = font(style)
  context.fillStyle = look.night ? '#f6f8fa' : '#131b23'
  context.textBaseline = 'alphabetic'
  context.textAlign = mirrored ? 'right' : 'left'
  const textX = mirrored ? chipX - CHIP_CENTRE - TEXT_LEFT + 2 : chipX + CHIP_CENTRE + TEXT_LEFT - 2
  lines.forEach((line, index) => {
    const y = middle + style.px * .36 + (index - (lines.length - 1) / 2) * TWO_LINES.leading
    context.fillText(line, textX, y)
  })
  return { data: context.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: PIXEL_RATIO }
}
