import type { Map as MapLibreMap } from 'maplibre-gl'

/** Medidas del dibujo de una señal con su poste. La placa ocupa 100. */
const WIDTH = 128
const HEIGHT = 250
const CENTRE = WIDTH / 2
/** Centro de la placa. */
const FACE = 56
/** Ancho en pantalla de la placa cuando `icon-size` vale 1. */
export const PLATE_PX = 50

const RED = '#c4161c'
const BLUE = '#0b57a4'
const SPEEDS = [20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]

type Draw = (context: CanvasRenderingContext2D) => void

function polygon(context: CanvasRenderingContext2D, corners: readonly (readonly [number, number])[], radius = 0): void {
  context.beginPath()
  if (radius === 0) corners.forEach(([x, y], index) => index === 0 ? context.moveTo(x, y) : context.lineTo(x, y))
  else {
    const last = corners[corners.length - 1]
    context.moveTo((last[0] + corners[0][0]) / 2, (last[1] + corners[0][1]) / 2)
    corners.forEach(([x, y], index) => {
      const next = corners[(index + 1) % corners.length]
      context.arcTo(x, y, next[0], next[1], radius)
    })
  }
  context.closePath()
}

const octagon = (radius: number) => Array.from({ length: 8 }, (_, index) => {
  const angle = Math.PI / 8 + index * Math.PI / 4
  return [CENTRE + radius * Math.cos(angle), FACE + radius * Math.sin(angle)] as const
})

const circle = (context: CanvasRenderingContext2D, x: number, y: number, radius: number) => { context.beginPath(); context.arc(x, y, radius, 0, Math.PI * 2) }

/** Placa con canto: la misma silueta en gris, un poco desplazada, y encima la cara. */
function plate(context: CanvasRenderingContext2D, outline: Draw, color: string): void {
  context.save()
  context.translate(2.5, 2.5)
  outline(context)
  context.fillStyle = '#5d666c'
  context.fill()
  context.restore()
  outline(context)
  context.fillStyle = color
  context.fill()
}

function post(context: CanvasRenderingContext2D, top: number, width = 7): void {
  const shadow = context.createRadialGradient(0, 0, 1, 0, 0, 20)
  shadow.addColorStop(0, '#0a121870')
  shadow.addColorStop(1, '#0a121800')
  context.save()
  context.translate(CENTRE + 5, HEIGHT - 6)
  context.scale(1, .3)
  context.fillStyle = shadow
  context.beginPath()
  context.arc(0, 0, 20, 0, Math.PI * 2)
  context.fill()
  context.restore()
  const steel = context.createLinearGradient(CENTRE - width / 2, 0, CENTRE + width / 2, 0)
  steel.addColorStop(0, '#767f85')
  steel.addColorStop(.35, '#dfe4e7')
  steel.addColorStop(1, '#5f686e')
  context.fillStyle = steel
  context.fillRect(CENTRE - width / 2, top, width, HEIGHT - 5 - top)
}

/** R-2: octógono rojo con filo blanco. */
const stop: Draw = (context) => {
  post(context, FACE)
  plate(context, () => polygon(context, octagon(53)), RED)
  polygon(context, octagon(48))
  context.strokeStyle = '#fff'
  context.lineWidth = 3.5
  context.stroke()
  context.fillStyle = '#fff'
  context.font = '900 34px "Arial Narrow", Arial, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.save()
  context.translate(CENTRE, FACE + 2)
  context.scale(.88, 1.12)
  context.fillText('STOP', 0, 0)
  context.restore()
}

/** R-1: triángulo blanco con la punta hacia abajo y orla roja. */
const yieldSign: Draw = (context) => {
  post(context, FACE)
  plate(context, () => polygon(context, [[6, 12], [122, 12], [64, 112]], 9), RED)
  polygon(context, [[26.5, 23.5], [101.5, 23.5], [64, 88.5]], 3)
  context.fillStyle = '#fff'
  context.fill()
}

/** S-13: cuadrado azul, triángulo blanco y peatón cruzando. */
const crossing: Draw = (context) => {
  post(context, FACE)
  plate(context, () => { context.beginPath(); context.roundRect(CENTRE - 48, FACE - 48, 96, 96, 7) }, BLUE)
  context.strokeStyle = '#fff'
  context.lineWidth = 2.5
  context.beginPath()
  context.roundRect(CENTRE - 44, FACE - 44, 88, 88, 4)
  context.stroke()
  polygon(context, [[64, 16], [105, 92], [23, 92]], 3)
  context.fillStyle = '#fff'
  context.fill()
  context.fillStyle = '#14181b'
  for (const x of [34, 48, 62, 76]) polygonFill(context, [[x + 5, 80], [x + 13, 80], [x + 11, 88], [x + 1, 88]])
  circle(context, 66, 39, 5)
  context.fill()
  context.strokeStyle = '#14181b'
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = 7.5
  stroke(context, [[65, 49], [62, 61]])
  context.lineWidth = 4.5
  stroke(context, [[65, 49], [73, 56], [78, 54]])
  stroke(context, [[63, 49], [54, 56], [52, 62]])
  context.lineWidth = 5.5
  stroke(context, [[62, 61], [70, 68], [74, 77]])
  stroke(context, [[62, 61], [58, 70], [50, 77]])
}

function polygonFill(context: CanvasRenderingContext2D, corners: readonly (readonly [number, number])[]): void {
  polygon(context, corners)
  context.fill()
}

function stroke(context: CanvasRenderingContext2D, points: readonly (readonly [number, number])[]): void {
  context.beginPath()
  points.forEach(([x, y], index) => index === 0 ? context.moveTo(x, y) : context.lineTo(x, y))
  context.stroke()
}

/** R-301: límite de velocidad. */
const speed = (limit: number): Draw => (context) => {
  post(context, FACE)
  plate(context, () => circle(context, CENTRE, FACE, 51), RED)
  circle(context, CENTRE, FACE, 38)
  context.fillStyle = '#fff'
  context.fill()
  context.fillStyle = '#14181b'
  context.font = `900 ${limit > 99 ? 40 : 50}px "Arial Narrow", Arial, sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.save()
  context.translate(CENTRE, FACE + 3)
  context.scale(limit > 99 ? .82 : .95, 1)
  context.fillText(String(limit), 0, 0)
  context.restore()
}

/** Marca dónde hay un semáforo, no su color en este momento: por eso lleva las tres luces encendidas. */
const signal: Draw = (context) => {
  post(context, FACE, 9)
  plate(context, () => { context.beginPath(); context.roundRect(CENTRE - 29, 3, 58, 126, 9) }, '#f4f6f7')
  context.beginPath()
  context.roundRect(CENTRE - 26, 6, 52, 120, 7)
  context.fillStyle = '#15191c'
  context.fill()
  for (const [color, bright, y] of [['#e3241f', '#ff8a80', 26], ['#f5a800', '#ffe08a', 66], ['#12a350', '#8df0b0', 106]] as const) {
    const lamp = context.createRadialGradient(CENTRE - 4, y - 5, 1, CENTRE, y, 16)
    lamp.addColorStop(0, bright)
    lamp.addColorStop(.55, color)
    lamp.addColorStop(1, color)
    circle(context, CENTRE, y, 15.5)
    context.fillStyle = lamp
    context.fill()
  }
}

/** Control de velocidad: panel azul con la cámara. */
const camera: Draw = (context) => {
  post(context, FACE)
  plate(context, () => { context.beginPath(); context.roundRect(CENTRE - 50, FACE - 48, 100, 96, 7) }, BLUE)
  context.strokeStyle = '#fff'
  context.lineWidth = 2.5
  context.beginPath()
  context.roundRect(CENTRE - 46, FACE - 44, 92, 88, 4)
  context.stroke()
  context.fillStyle = '#fff'
  context.beginPath()
  context.roundRect(26, 42, 48, 34, 5)
  context.fill()
  context.beginPath()
  context.roundRect(37, 34, 18, 12, 3)
  context.fill()
  context.fillRect(45, 76, 9, 16)
  circle(context, 50, 59, 11.5)
  context.fillStyle = BLUE
  context.fill()
  circle(context, 50, 59, 6)
  context.fillStyle = '#fff'
  context.fill()
  context.strokeStyle = '#fff'
  context.lineWidth = 5
  context.lineCap = 'round'
  for (const radius of [16, 28]) {
    context.beginPath()
    context.arc(72, 59, radius, -.62, .62)
    context.stroke()
  }
}

const SIGNS: Record<string, Draw> = {
  stop, yield: yieldSign, crossing, signal, camera, ...Object.fromEntries(SPEEDS.map((limit) => [`speed-${limit}`, speed(limit)])),
}

/** Cada señal en dos tamaños: reducir mucho el grande la dejaría dentada, y ampliar el pequeño, borrosa. */
export function addSignImages(map: MapLibreMap): void {
  for (const [name, draw] of Object.entries(SIGNS)) {
    for (const [suffix, pixelRatio] of [['', 1.5], ['-cerca', 4]] as const) {
      if (map.hasImage(`osm-${name}${suffix}`)) continue
      const scale = PLATE_PX / 100 * pixelRatio
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(WIDTH * scale)
      canvas.height = Math.round(HEIGHT * scale)
      const context = canvas.getContext('2d')
      if (!context) return
      context.scale(scale, scale)
      draw(context)
      map.addImage(`osm-${name}${suffix}`, context.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio })
    }
  }
}
