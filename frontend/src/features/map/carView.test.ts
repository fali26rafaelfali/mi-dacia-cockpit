import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CAR_BODY_PX, createCarCanvas, needsSharpCar, viewUniforms } from './carView'

const EYE_PX = 900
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
  const createTexture = vi.fn(() => ({}))
  const deleteTexture = vi.fn()
  const special: Record<string, unknown> = {
    drawArrays: drawn, getProgramParameter: () => true, isContextLost: () => false, getExtension: () => ({ loseContext }),
    createProgram: () => ({}), createShader: () => ({}), createTexture, deleteTexture, getUniformLocation: () => ({}),
  }
  const gl = new Proxy({}, { get: (_target, name: string) => special[name] ?? (/^[A-Z]/.test(name) ? 0 : () => undefined) })
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => gl) as unknown as HTMLCanvasElement['getContext']
  return { canvas, drawn, loseContext, createTexture, deleteTexture }
}

let asked: string[]
let online: boolean
beforeEach(() => {
  asked = []
  online = true
  vi.useFakeTimers()
  vi.stubGlobal('Image', class {
    src = ''
    get naturalWidth() { return this.src.includes('near') ? 3840 : 2880 }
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
  const car = createCarCanvas(canvas, 'dacia')
  const changed = vi.fn()
  car.onChange = changed
  car.draw(0, 58, 200, EYE_PX)
  expect(car.ready).toBe(false)
  expect(drawn).not.toHaveBeenCalled()
  await settle()
  expect(car.ready).toBe(true)
  expect(changed).toHaveBeenCalled()
  expect(asked).toEqual(['dacia-stepway-3d.webp', 'dacia-stepway-height.webp'])
  car.draw(0, 58, 200, EYE_PX)
  expect(asked).toHaveLength(2)
  car.draw(0, 58, 500, EYE_PX)
  car.draw(1, 58, 500, EYE_PX)
  expect(asked.slice(2)).toEqual(['dacia-stepway-near.webp'])
})

test('parado no vuelve a dibujar y el lienzo tiene los mismos píxeles que la pantalla', async () => {
  const { canvas, drawn } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
  await settle()
  for (let i = 0; i < 5; i++) car.draw(12, 58, 200, EYE_PX)
  expect(drawn).toHaveBeenCalledTimes(1)
  expect(canvas.width).toBe(256)
  expect(canvas.style.transform).toBe(`scale(${256 / 200})`)
  car.draw(12.5, 58, 200, EYE_PX)
  expect(drawn).toHaveBeenCalledTimes(2)
  // Muy de cerca no crece sin fin.
  car.draw(12.5, 58, 5000, EYE_PX)
  expect(canvas.width).toBe(1024)
  // Con la cámara más cerca cambia la perspectiva: hay que dibujarlo otra vez.
  const times = drawn.mock.calls.length
  car.draw(12.5, 58, 5000, EYE_PX * 2)
  expect(drawn).toHaveBeenCalledTimes(times + 1)
})

test('en Paisaje usa sus propias vistas y no suelta las otras hasta tenerlas todas', async () => {
  const { canvas, drawn, deleteTexture } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
  await settle()
  car.draw(0, 58, 500, EYE_PX)
  await settle()
  asked = []
  car.draw(0, 72, 500, EYE_PX)
  expect(asked).toEqual(['dacia-stepway-3d-paisaje.webp', 'dacia-stepway-height-paisaje.webp', 'dacia-stepway-near-paisaje.webp'])
  expect(car.ready).toBe(true)
  expect(deleteTexture).not.toHaveBeenCalled()
  await settle()
  car.draw(0, 72, 500, EYE_PX)
  expect(deleteTexture).toHaveBeenCalledTimes(3)
  expect(car.ready).toBe(true)
  const times = drawn.mock.calls.length
  car.draw(0, 72, 500, EYE_PX)
  expect(drawn).toHaveBeenCalledTimes(times)
  // Al volver al mapa normal las pide otra vez.
  asked = []
  car.draw(0, 58, 500, EYE_PX)
  expect(asked).toHaveLength(3)
})

test('si sale de Paisaje antes de que carguen sus vistas, no se quedan ocupando memoria', async () => {
  const { canvas, createTexture } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
  await settle()
  const times = createTexture.mock.calls.length
  car.draw(0, 72, 200, EYE_PX)
  car.draw(0, 58, 200, EYE_PX)
  await settle()
  expect(createTexture).toHaveBeenCalledTimes(times)
  asked = []
  car.draw(0, 72, 200, EYE_PX)
  expect(asked).toHaveLength(2)
})

test('sin cobertura sigue intentándolo', async () => {
  online = false
  const car = createCarCanvas(fakeGraphics().canvas, 'dacia')
  await settle()
  expect(car.ready).toBe(false)
  online = true
  await vi.advanceTimersByTimeAsync(15_000)
  expect(car.ready).toBe(true)
})

test('si la tablet corta los gráficos vuelve el círculo, y al recuperarlos vuelve el coche', async () => {
  const { canvas } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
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
  const car = createCarCanvas(canvas, 'dacia')
  car.remove()
  await settle()
  expect(car.ready).toBe(false)
  expect(loseContext).toHaveBeenCalledTimes(1)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(asked).toHaveLength(2)
})

test('al cambiar de coche suelta las vistas del otro, vuelve el círculo mientras cargan y se ve más grande', async () => {
  const { canvas, drawn, deleteTexture } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
  await settle()
  car.draw(0, 58, 200, EYE_PX)
  expect(car.framePx).toBe(160)
  const changed = vi.fn()
  car.onChange = changed
  car.setCar('dacia')
  expect(changed).not.toHaveBeenCalled()

  asked = []
  car.setCar('kia')
  expect(deleteTexture).toHaveBeenCalledTimes(2)
  expect(car.ready).toBe(false)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(asked).toEqual(['kia-sportage-3d.webp', 'kia-sportage-height.webp'])
  // 5 m a la misma escala que los 4,7 m del Dacia.
  expect(car.framePx).toBeCloseTo(160 * 5 / 4.7, 6)
  expect(car.framePx / 5).toBeCloseTo(CAR_BODY_PX / 1.85, 6)
  await settle()
  expect(car.ready).toBe(true)
  // La misma postura que antes, pero es otro coche: hay que dibujarla.
  car.draw(0, 58, 200, EYE_PX)
  expect(drawn).toHaveBeenCalledTimes(2)
})

test('si se cambia de coche dos veces seguidas no se cuela el de en medio', async () => {
  const { canvas, createTexture } = fakeGraphics()
  const car = createCarCanvas(canvas, 'dacia')
  car.setCar('kia')
  car.setCar('dacia')
  await settle()
  expect(createTexture).toHaveBeenCalledTimes(2)
  expect(car.ready).toBe(true)
})

test('en Paisaje también cambia de coche con sus vistas de Paisaje', async () => {
  const car = createCarCanvas(fakeGraphics().canvas, 'dacia')
  await settle()
  car.draw(0, 72, 200, EYE_PX)
  await settle()
  car.draw(0, 72, 200, EYE_PX)
  asked = []
  car.setCar('kia')
  expect(asked).toEqual(['kia-sportage-3d-paisaje.webp', 'kia-sportage-height-paisaje.webp'])
})

test('sin gráficos no falla: se queda el círculo', () => {
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  const car = createCarCanvas(canvas, 'dacia')
  expect(() => { car.draw(0, 58, 200, EYE_PX); car.setCar('kia'); car.remove() }).not.toThrow()
  expect(car.ready).toBe(false)
})
