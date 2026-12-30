import { expect, test } from 'vitest'
import { autoZoom, blendCamera, CAR_FRAMES, carOnScreen, pitchForZoom, type CameraPose } from './followCamera'
import { angleBetween } from './vehicleMotion'

test('a más velocidad se ve más lejos y al llegar a un giro se acerca', () => {
  const far = 5_000
  const speeds = [0, 30, 50, 70, 90, 120, 180]
  const zooms = speeds.map((speed) => autoZoom(speed, far))
  expect(zooms).toEqual([...zooms].sort((a, b) => b - a))
  expect(zooms[0] - zooms[5]).toBeGreaterThan(2)
  expect(autoZoom(50, 30)).toBeGreaterThan(autoZoom(50, far) + .3)
  expect(autoZoom(0, 0)).toBeLessThanOrEqual(19.5)
})

test('la inclinación cambia sin escalones al acercar y alejar', () => {
  for (let zoom = 5; zoom < 21; zoom += .1) expect(Math.abs(pitchForZoom(zoom + .1) - pitchForZoom(zoom))).toBeLessThan(1)
})

test('la vuelta al coche empieza en la vista actual, acaba en él y gira por el lado corto', () => {
  const from: CameraPose = { center: [-5.36, 36.18], zoom: 13, bearing: 350, pitch: 40, top: 0 }
  const to: CameraPose = { center: [-5.35, 36.17], zoom: 18, bearing: 20, pitch: 58, top: 180 }
  expect(blendCamera(from, to, 0)).toEqual(from)
  const end = blendCamera(from, to, 1)
  expect(end.center[0]).toBeCloseTo(to.center[0], 8)
  expect(end).toMatchObject({ zoom: 18, bearing: 380, pitch: 58, top: 180 })
  const middle = blendCamera(from, to, .5)
  expect(middle.bearing).toBeCloseTo(365, 6)
  // Lo que falta para llegar al coche, medido en pantalla, no crece aunque el mapa se acerque.
  const left = (progress: number) => {
    const view = blendCamera(from, to, progress)
    return Math.abs(to.center[0] - view.center[0]) * 2 ** view.zoom
  }
  for (let progress = 0; progress < 1; progress += .1) expect(left(progress + .1)).toBeLessThanOrEqual(left(progress) + 1e-6)
})

test('el coche apunta igual que la calle también con el mapa inclinado', () => {
  expect(carOnScreen(0, 58).directionDeg).toBe(0)
  expect(carOnScreen(0, 58).views[0]).toEqual({ frame: 0, turnDeg: 0, opacity: 1 })
  expect(carOnScreen(90, 58).directionDeg).toBeCloseTo(90, 6)
  expect(carOnScreen(-90, 58).directionDeg).toBeCloseTo(-90, 6)
  // Una calle a 45° sobre el suelo se ve mucho más tumbada con esta inclinación.
  expect(carOnScreen(45, 58).directionDeg).toBeCloseTo(62.1, 0)
  expect(carOnScreen(45, 0).directionDeg).toBeCloseTo(45, 6)
})

test('al girar se ve la cara del coche que toca y una vista se funde con la siguiente, sin saltos', () => {
  const strongest = (angle: number, pitch = 58) => carOnScreen(angle, pitch).views.reduce((a, b) => b.opacity > a.opacity ? b : a)
  // De espaldas, de lado hacia la derecha, de frente y de lado hacia la izquierda.
  expect([0, 90, 180, 270].map((angle) => strongest(angle).frame)).toEqual([0, CAR_FRAMES / 4, CAR_FRAMES / 2, CAR_FRAMES * 3 / 4])
  for (const pitch of [0, 35, 50, 58, 72]) {
    let previous = new Map<number, number>()
    for (let angle = -360; angle <= 360; angle += .25) {
      const { directionDeg, views } = carOnScreen(angle, pitch)
      expect(views[0].opacity + views[1].opacity).toBeCloseTo(1, 9)
      for (const { frame, turnDeg } of views) {
        expect(Number.isInteger(frame) && frame >= 0 && frame < CAR_FRAMES).toBe(true)
        // Las dos apuntan justo hacia donde va el coche: la vista se hizo con 50° de inclinación y se gira lo que falte.
        const facing = frame * 2 * Math.PI / CAR_FRAMES
        const drawn = Math.atan2(Math.sin(facing), Math.cos(facing) * Math.cos(50 * Math.PI / 180)) * 180 / Math.PI + turnDeg
        expect(angleBetween(drawn, directionDeg)).toBeCloseTo(0, 6)
        expect(Math.abs(turnDeg)).toBeLessThan(8.5)
      }
      // Ninguna vista aparece ni desaparece de golpe.
      const current = new Map(views.map(({ frame, opacity }) => [frame, opacity]))
      if (previous.size) for (const frame of new Set([...previous.keys(), ...current.keys()])) expect(Math.abs((current.get(frame) ?? 0) - (previous.get(frame) ?? 0))).toBeLessThan(.35)
      previous = current
    }
  }
})
