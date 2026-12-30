import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createCarCanvas, needsSharpCar, viewUniforms } from './carView'

const views = (frame: number) => [{ frame, turnDeg: 2 }, { frame: (frame + 1) % 72, turnDeg: -3 }]

test('cada vista coge su casilla en la imagen del coche y en la de alturas', () => {
  const { tiles, heightTiles, turns } = viewUniforms(views(10), false)
  expect(tiles).toEqual([1, 1, 0, 2, 1, 0])
  expect(heightTiles).toEqual([1, 1, 2, 1])
  expect(Math.atan2(turns[1], turns[0]) * 180 / Math.PI).toBeCloseTo(2, 9)
  expect(Math.atan2(turns[3], turns[2]) * 180 / Math.PI).toBeCloseTo(-3, 9)
})

test('de cerca usa la nítida, y girando más de 25° se queda con la normal, no con una equivocada', () => {
  const isSharp = (frame: number) => viewUniforms([{ frame, turnDeg: 0 }], true).tiles[2] === 1
  for (const frame of [67, 71, 0, 5]) expect(isSharp(frame)).toBe(true)
  for (const frame of [6, 18, 36, 54, 66]) expect(isSharp(frame)).toBe(false)
  // De espaldas es la sexta de las once nítidas: fila 2, columna 2.
  expect(viewUniforms([{ frame: 0, turnDeg: 0 }], true).tiles).toEqual([1, 1, 1])
})

test('pide la nítida antes de que la normal se quede justa', () => {
  expect(needsSharpCar(200)).toBe(false)
  expect(needsSharpCar(300)).toBe(true)
})

/** Lo justo de WebGL para seguir qué se carga y qué se dibuja: el dibujo en sí se revisa en pantalla. */
function fakeGraphics() {
  const drawn = vi.fn()
  const loseContext = vi.fn()
  const special: Record<string, unknown> = {
    drawArrays: drawn, getProgramParameter: () => true, isContextLost: () => false, getExtension: () => ({ loseContext }),
    createProgram: () => ({}), createShader: () => ({}), createTexture: () => ({}), getUniformLocation: () => ({}),
  }
  const gl = new Proxy({}, { get: (_target, name: string) => special[name] ?? (/^[A-Z]/.test(name) ? 0 : () => undefined) })
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => gl) as unknown as HTMLCanvasElement['getContext']
  return { canvas, drawn, loseContext }
}

let asked: string[]
let online: boolean
beforeEach(() => {
  asked = []
  online = true
  vi.useFakeTimers()
  vi.stubGlobal('Image', class {
    src = ''
    decode() {
      asked.push(this.src.split('/').pop()!)
      return online ? Promise.resolve() : Promise.reject(new Error('sin cobertura'))
    }
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const settle = () => vi.advanceTimersByTimeAsync(0)

test('avisa cuando el coche ya se puede dibujar y pide la imagen nítida solo si hace falta', async () => {
  const { canvas, drawn } = fakeGraphics()
  const car = createCarCanvas(canvas)
  const changed = vi.fn()
  car.onChange = changed
  car.draw(0, 58, 200)
  expect(car.ready).toBe(false)
  expect(drawn).not.toHaveBeenCalled()
  await settle()
  expect(car.ready).toBe(true)
  expect(changed).toHaveBeenCalled()
  expect(asked).toEqual(['dacia-stepway-3d.webp', 'dacia-stepway-height.webp'])
  car.draw(0, 58, 200)
  expect(asked).toHaveLength(2)
  car.draw(0, 58, 500)
  car.draw(1, 58, 500)
  expect(asked.slice(2)).toEqual(['dacia-stepway-near.webp'])
})

test('parado no vuelve a dibujar y el lienzo tiene los mismos píxeles que la pantalla', async () => {
  const { canvas, drawn } = fakeGraphics()
  const car = createCarCanvas(canvas)
  await settle()
  for (let i = 0; i < 5; i++) car.draw(12, 58, 200)
  expect(drawn).toHaveBeenCalledTimes(1)
  expect(canvas.width).toBe(256)
  expect(canvas.style.transform).toBe(`scale(${256 / 200})`)
  car.draw(12.5, 58, 200)
  expect(drawn).toHaveBeenCalledTimes(2)
  // Muy de cerca no crece sin fin.
  car.draw(12.5, 58, 5000)
  expect(canvas.width).toBe(1024)
})

test('sin cobertura sigue intentándolo', async () => {
  online = false
  const car = createCarCanvas(fakeGraphics().canvas)
  await settle()
  expect(car.ready).toBe(false)
  online = true
  await vi.advanceTimersByTimeAsync(15_000)
  expect(car.ready).toBe(true)
})

test('si la tablet corta los gráficos vuelve el círculo, y al recuperarlos vuelve el coche', async () => {
  const { canvas } = fakeGraphics()
  const car = createCarCanvas(canvas)
  await settle()
  const changed = vi.fn()
  car.onChange = changed
  const lost = new Event('webglcontextlost', { cancelable: true })
  canvas.dispatchEvent(lost)
  expect(lost.defaultPrevented).toBe(true)
  expect(car.ready).toBe(false)
  expect(changed).toHaveBeenCalledTimes(1)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  await settle()
  expect(car.ready).toBe(true)
})

test('al cerrar el mapa suelta los gráficos y no carga nada más', async () => {
  const { canvas, loseContext } = fakeGraphics()
  const car = createCarCanvas(canvas)
  car.remove()
  await settle()
  expect(car.ready).toBe(false)
  expect(loseContext).toHaveBeenCalledTimes(1)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(asked).toHaveLength(2)
})

test('sin gráficos no falla: se queda el círculo', () => {
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  const car = createCarCanvas(canvas)
  expect(() => { car.draw(0, 58, 200); car.remove() }).not.toThrow()
  expect(car.ready).toBe(false)
})
