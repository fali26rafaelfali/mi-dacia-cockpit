import { afterEach, expect, test, vi } from 'vitest'
import { CAR_FRAME_PX, needsSharpCar, paintCarView } from './carView'

afterEach(() => vi.unstubAllGlobals())

const painted = (frame: number, sharp: boolean, opacity = 1) => {
  const node = document.createElement('div')
  paintCarView(node, { frame, turnDeg: 2, opacity }, sharp)
  return node.style
}

test('de lejos usa solo las vistas normales y de cerca pone encima la nítida', () => {
  expect(painted(0, false).backgroundImage).not.toContain('near')
  const near = painted(0, true)
  expect(near.backgroundImage).toMatch(/near.*3d/)
  // De frente es la sexta de las once nítidas (fila 2, columna 2) y la primera de las normales.
  expect(near.backgroundPosition).toBe(`${-CAR_FRAME_PX}px ${-CAR_FRAME_PX}px, 0px 0px`)
  expect(near.transform).toBe('rotate(2deg)')
})

test('girando más de 25° no hay vista nítida: se queda con la normal, no con una equivocada', () => {
  for (const frame of [67, 71, 0, 5]) expect(painted(frame, true).backgroundImage).toContain('near')
  for (const frame of [6, 18, 36, 54, 66]) expect(painted(frame, true).backgroundImage).not.toContain('near')
})

test('la vista que no se ve no carga nada', () => {
  expect(painted(0, true, 0)).toMatchObject({ opacity: '0', backgroundImage: '' })
})

test('pide la nítida según los píxeles de verdad de la pantalla', () => {
  vi.stubGlobal('devicePixelRatio', 1)
  expect(needsSharpCar(100)).toBe(false)
  expect(needsSharpCar(130)).toBe(true)
  vi.stubGlobal('devicePixelRatio', 2)
  expect(needsSharpCar(40)).toBe(false)
  expect(needsSharpCar(70)).toBe(true)
})
