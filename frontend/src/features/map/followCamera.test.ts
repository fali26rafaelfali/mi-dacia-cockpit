import { expect, test } from 'vitest'
import { autoZoom, blendCamera, boxAround, CAR_FRAMES, carOnScreen, COVERED, farCenter, farthestView, OVERVIEW_MAX_ZOOM, routeView, LANDSCAPE_PITCH_DEG, pitchForZoom, type CameraPose } from './followCamera'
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
  expect(carOnScreen(0, 58)).toMatchObject({ directionDeg: 0, leanDeg: 0, mixing: 0 })
  expect(carOnScreen(0, 58).views[0]).toEqual({ frame: 0, turnDeg: 0 })
  expect(carOnScreen(90, 58).directionDeg).toBeCloseTo(90, 6)
  expect(carOnScreen(-90, 58).directionDeg).toBeCloseTo(-90, 6)
  // Una calle a 45° sobre el suelo se ve mucho más tumbada con esta inclinación.
  expect(carOnScreen(45, 58).directionDeg).toBeCloseTo(62.1, 0)
  expect(carOnScreen(45, 0).directionDeg).toBeCloseTo(45, 6)
})

test('de espaldas, de lado y de frente se ve la cara que toca', () => {
  expect([0, 90, 180, 270].map((angle) => carOnScreen(angle, 58).views[0].frame)).toEqual([0, CAR_FRAMES / 4, CAR_FRAMES / 2, CAR_FRAMES * 3 / 4])
})

test('al girar, una vista se funde con la siguiente sin saltos y las dos apuntan a donde va el coche', () => {
  const step = 360 / CAR_FRAMES
  for (const pitch of [0, 35, 50, 58, 72]) {
    let previous = new Map<number, number>()
    for (let angle = -360; angle <= 360; angle += .25) {
      const { directionDeg, pitchDeg, leanDeg, views, mixing } = carOnScreen(angle, pitch)
      for (const { frame, turnDeg } of views) {
        expect(Number.isInteger(frame) && frame >= 0 && frame < CAR_FRAMES).toBe(true)
        expect(angleBetween(frame * step + turnDeg, angle)).toBeCloseTo(0, 6)
        // Deformar una vista más de un paso enseñaría partes del coche que en ella no se ven.
        expect(Math.abs(turnDeg)).toBeLessThanOrEqual(step + 1e-4)
      }
      const relative = angle * Math.PI / 180
      const drawn = Math.atan2(Math.sin(relative), Math.cos(relative) * Math.cos(pitchDeg * Math.PI / 180)) * 180 / Math.PI
      expect(angleBetween(drawn + leanDeg, directionDeg)).toBeCloseTo(0, 6)
      // Ninguna vista aparece ni desaparece de golpe.
      const current = new Map([[views[0].frame, 1 - mixing], [views[1].frame, mixing]])
      if (previous.size) for (const frame of new Set([...previous.keys(), ...current.keys()])) expect(Math.abs((current.get(frame) ?? 0) - (previous.get(frame) ?? 0))).toBeLessThan(.06)
      previous = current
    }
  }
})

test('con el mapa muy tumbado el coche no se estira: se queda en una inclinación que sus vistas admiten', () => {
  expect(carOnScreen(20, 58)).toMatchObject({ pitchDeg: 58, leanDeg: 0 })
  expect(carOnScreen(20, 72).pitchDeg).toBeLessThan(70)
  expect(carOnScreen(20, 72).leanDeg).toBeGreaterThan(3)
  expect(carOnScreen(0, 72).leanDeg).toBe(0)
  // Con las vistas de Paisaje sale con la inclinación justa.
  expect(carOnScreen(20, 72, LANDSCAPE_PITCH_DEG)).toMatchObject({ pitchDeg: 72, leanDeg: 0 })
})

test('de lejos cabe España entera y centrada en lo que dejan libre los botones, y el coche nunca se sale', () => {
  const car = [-5.35, 36.17] as const
  for (const [width, height] of [[590, 650], [1100, 550], [980, 420]]) {
    const far = farthestView([-5.4, 36.1, -5.3, 36.2], car, width, height)
    const world = ([longitude, latitude]: readonly [number, number]) => [(longitude + 180) / 360, (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2]
    const onScreen = (place: readonly [number, number], zoom: number) => world(place).map((value, axis) => [width, height][axis] / 2 + (value - world(farCenter(car, zoom, far))[axis]) * 512 * 2 ** zoom)
    const [[left, bottom], [right, top]] = [onScreen([-9.4, 35.95], far.zoom), onScreen([4.4, 43.85], far.zoom)]
    expect(left).toBeGreaterThan(COVERED.left - 1)
    expect(top).toBeGreaterThan(COVERED.top - 1)
    expect(right).toBeLessThan(width - COVERED.right + 1)
    expect(bottom).toBeLessThan(height - COVERED.bottom + 1)
    expect((left + right) / 2).toBeCloseTo((COVERED.left + width - COVERED.right) / 2, 0)
    for (let zoom = far.zoom; zoom < far.zoom + 4; zoom += .1) {
      const [x, y] = onScreen(car, zoom)
      expect(x).toBeGreaterThan(20)
      expect(y).toBeLessThan(height - 80)
    }
    expect(farCenter(car, far.zoom + 2, far)).toBe(car)
  }
})

test('la ruta entera cabe en lo que dejan libre los botones, sea larga, corta o solo quede la llegada', () => {
  const world = ([longitude, latitude]: readonly [number, number]) => [(longitude + 180) / 360, (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2]
  const trips = [[[-5.35, 36.17], [-3.7, 40.42]], [[-5.35, 36.17], [-5.38, 36.21]], [[-5.35, 36.17], [-5.35, 36.17]]] as const
  for (const [width, height] of [[590, 650], [1100, 550], [700, 460]]) {
    for (const trip of trips) {
      const { center, zoom } = routeView(boxAround(trip), width, height)
      expect(zoom).toBeLessThanOrEqual(OVERVIEW_MAX_ZOOM)
      for (const place of trip) {
        const [x, y] = world(place).map((value, axis) => [width, height][axis] / 2 + (value - world(center)[axis]) * 512 * 2 ** zoom)
        expect(x).toBeGreaterThan(COVERED.left - 1)
        expect(x).toBeLessThan(width - COVERED.right + 1)
        expect(y).toBeGreaterThan(COVERED.top - 1)
        expect(y).toBeLessThan(height - COVERED.bottom + 1)
        // Ni debajo de «Centrar».
        expect(x < width - 170 || y < height - 195).toBe(true)
      }
    }
  }
})

test('si la ruta sale de España también cabe entera', () => {
  const home = farthestView([-5.4, 36.1, -5.3, 36.2], [-5.35, 36.17], 800, 600)
  const paris = farthestView([-5.4, 36.1, 2.35, 48.86], [-5.35, 36.17], 800, 600)
  expect(paris.zoom).toBeLessThan(home.zoom)
  expect(paris.center[1]).toBeGreaterThan(home.center[1])
})
