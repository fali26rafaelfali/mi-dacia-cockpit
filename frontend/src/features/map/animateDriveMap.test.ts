import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { animateDriveMap, type CameraMemory } from './animateDriveMap'
import { pitchForZoom } from './followCamera'
import { bearingBetween, buildDriveRoute, distanceBetween } from './route'
import type { Coordinate, DriveRoute, DriveTelemetry } from './types'
import { pointAtDistance } from './useDemoDrive'
import { LANE_OFFSET_M } from './scale'
import { angleBetween, chooseHeading, moveCoordinate } from './vehicleMotion'

const FRAME_MS = 34
const START: Coordinate = [-5.35, 36.17]
const CORNER = moveCoordinate(START, 0, 600)
/** 600 m al norte, esquina y 600 m al este. */
const route = buildDriveRoute([START, CORNER, moveCoordinate(CORNER, 90, 600)], 'osrm')

let now = 0
let frames: Map<number, FrameRequestCallback>

beforeEach(() => {
  now = 0
  frames = new Map()
  let id = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++id, callback); return id })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => { frames.delete(frame) })
})
afterEach(() => vi.restoreAllMocks())

function run(ms: number, eachFrame?: () => void) {
  for (const end = now + ms; now < end;) {
    now += FRAME_MS
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach((callback) => callback(now))
    eachFrame?.()
  }
}

function setup() {
  const view = { center: START as Coordinate, zoom: 12, bearing: 0, pitch: 35, padding: { top: 0 } }
  const events = new Map<string, () => void>()
  const surface = document.createElement('div')
  const container = document.createElement('div')
  Object.defineProperties(container, { clientHeight: { value: 600 }, clientWidth: { value: 620 } })
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn>; updateData: ReturnType<typeof vi.fn> }>()
  const getSource = (id: string) => {
    if (!sources.has(id)) sources.set(id, { setData: vi.fn(), updateData: vi.fn() })
    return sources.get(id)!
  }
  const nativeZoom = { enable: vi.fn(), disable: vi.fn() }
  const map = {
    on: (name: string, listener: () => void) => events.set(name, listener), off: vi.fn(),
    getCanvasContainer: () => surface, getContainer: () => container,
    getCenter: () => ({ lng: view.center[0], lat: view.center[1] }), getZoom: () => view.zoom, getBearing: () => view.bearing, getPitch: () => view.pitch, getPadding: () => view.padding, getVerticalFieldOfView: () => 36.87,
    getSource, scrollZoom: nativeZoom, touchZoomRotate: nativeZoom,
    jumpTo: vi.fn((next: Partial<typeof view>) => { Object.assign(view, next) }), easeTo: vi.fn(), isZooming: vi.fn(() => false), queryTerrainElevation: vi.fn<(at: Coordinate) => number | null>(() => 12),
  }
  const node = document.createElement('div')
  const marker = { getElement: () => node, setLngLat: vi.fn<(coordinate: Coordinate) => void>() }
  const memory: CameraMemory = { follow: false, manualZoom: null, playing: false }
  const live = { current: pose(route, 100, { isPlaying: false, speedKph: 0 }) }
  const onAwayChange = vi.fn()
  const onCloseChange = vi.fn()
  const onOverviewChange = vi.fn()
  const car = document.createElement('div')
  const carCanvas = { ready: true, framePx: 160, onChange: null as (() => void) | null, draw: vi.fn<(relativeDeg: number, mapPitchDeg: number, sidePx: number, eyePx: number) => void>() }
  const ground = document.createElement('div')
  const start = (with_: DriveRoute = route) => animateDriveMap({ map: map as unknown as MapLibreMap, marker, car, carCanvas, ground, pinCar: document.createElement('img'), route: with_, live, memory, onAwayChange, onOverviewChange, onCloseChange })
  const carAt = () => marker.setLngLat.mock.lastCall![0]
  const pointer = (type: string, pointerId: number, clientX: number, isPrimary = pointerId === 1) => {
    surface.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId, isPrimary, clientX, clientY: 0 }))
  }
  document.body.append(surface)
  return { map, view, live, memory, marker, node, car, carCanvas, ground, surface, getSource, events, onAwayChange, onOverviewChange, onCloseChange, start, carAt, pointer }
}

function pose(on: DriveRoute, distanceM: number, extra: Partial<DriveTelemetry> = {}): DriveTelemetry {
  return { ...pointAtDistance(on.points, distanceM), speedKph: 50, progress: 0, elapsedS: 0, isPlaying: true, routeSource: on.source, ...extra } as DriveTelemetry
}

/** Coche con un dato de GPS por segundo. */
function drive({ live }: ReturnType<typeof setup>, seconds: number, fromM: number, noise: (second: number) => number = () => 0, eachFrame?: () => void) {
  for (let second = 0; second < seconds; second += 1) {
    live.current = pose(route, fromM + second * 50 / 3.6 + noise(second))
    run(1000, eachFrame)
  }
}

test('la rueda, los botones y dos dedos cambian el zoom sin girar el mapa ni soltar el coche', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 100)
  const { bearing } = scene.view
  const check = () => {
    expect(distanceBetween(scene.view.center, scene.carAt())).toBeLessThan(.01)
    expect(Math.abs(angleBetween(bearing, scene.view.bearing))).toBeLessThan(.5)
    expect(scene.view.padding.top).toBe(168)
  }
  const automatic = scene.view.zoom
  camera.zoomBy(-2)
  drive(scene, 1, 156, undefined, check)
  expect(scene.view.zoom).toBeCloseTo(automatic - 2, 1)
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(true)

  scene.surface.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, cancelable: true }))
  drive(scene, 1, 170, undefined, check)
  expect(scene.view.zoom).toBeCloseTo(automatic - 1, 1)

  scene.pointer('pointerdown', 1, 100)
  scene.pointer('pointerdown', 2, 200)
  scene.pointer('pointermove', 2, 300)
  drive(scene, 1, 184, undefined, check)
  scene.pointer('pointerup', 1, 100)
  scene.pointer('pointerup', 2, 300)
  // El doble de separación entre los dedos es un nivel de zoom.
  expect(scene.view.zoom).toBeCloseTo(automatic, 1)

  camera.follow(null)
  drive(scene, 2, 198)
  expect(scene.memory.manualZoom).toBeNull()
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(false)
  camera.stop()
})

test('al mover el mapa con el dedo suelta el coche y vuelve solo si se está circulando', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 3, 100)
  scene.pointer('pointerdown', 1, 100)
  scene.events.get('dragstart')!()
  scene.pointer('pointerup', 1, 160)
  const jumps = scene.map.jumpTo.mock.calls.length
  const before = scene.carAt()
  drive(scene, 8, 142)
  expect(scene.map.jumpTo).toHaveBeenCalledTimes(jumps)
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(true)
  expect(distanceBetween(before, scene.carAt())).toBeGreaterThan(80)
  drive(scene, 4, 253)
  expect(distanceBetween(scene.view.center, scene.carAt())).toBeLessThan(.01)
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(false)
  camera.stop()
})

test('con un dato de GPS por segundo y ruido, el coche avanza seguido y nunca marcha atrás', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 3, 60)
  let previous = scene.carAt()
  const steps: number[] = []
  drive(scene, 20, 102, (second) => second % 2 ? 4 : -4, () => {
    const current = scene.carAt()
    expect(current[1]).toBeGreaterThanOrEqual(previous[1])
    steps.push(distanceBetween(previous, current) / FRAME_MS * 3600)
    previous = current
  })
  // Va a 50 km/h: el ruido no puede hacer que parezca que frena y acelera.
  expect(Math.min(...steps)).toBeGreaterThan(35)
  expect(Math.max(...steps)).toBeLessThan(65)
  camera.stop()
})

test('en una esquina el coche y la cámara giran poco a poco hasta la calle nueva', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 500)
  expect(Math.abs(angleBetween(0, scene.view.bearing))).toBeLessThan(1)
  let previous = scene.view.bearing
  drive(scene, 7, 556, undefined, () => {
    expect(Math.abs(angleBetween(previous, scene.view.bearing))).toBeLessThan(8)
    previous = scene.view.bearing
  })
  expect(scene.view.bearing).toBeCloseTo(90, 0)
  camera.stop()
})

test('el coche va por el carril derecho en los dos sentidos', () => {
  const back = buildDriveRoute([...route.points].reverse().map(({ coordinate }) => coordinate), 'osrm')
  for (const [way, fromM] of [[route, 100], [back, 700]] as const) {
    const scene = setup()
    const camera = scene.start(way)
    for (let second = 0; second < 5; second += 1) {
      scene.live.current = pose(way, fromM + second * 50 / 3.6)
      run(1000)
    }
    // Calle norte-sur: hacia el norte, la derecha es el este; hacia el sur, el oeste.
    const [longitude, latitude] = scene.carAt()
    const toTheEast = (longitude - START[0]) * 111_320 * Math.cos(latitude * Math.PI / 180)
    expect(LANE_OFFSET_M).toBeGreaterThan(1)
    expect(toTheEast * (way === route ? 1 : -1)).toBeCloseTo(LANE_OFFSET_M, 1)
    camera.stop()
  }
})

test('dobla la esquina trazando la curva: ni pivota en el sitio ni da saltos', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 500)
  let previous = scene.carAt()
  let direction = 0
  let passed = Number.POSITIVE_INFINITY
  drive(scene, 7, 556, undefined, () => {
    const current = scene.carAt()
    const step = distanceBetween(previous, current)
    // A 50 km/h son .47 m por imagen: en la esquina no puede parecer que se para.
    expect(step).toBeGreaterThan(.33)
    expect(step).toBeLessThan(.56)
    const next = Math.atan2((current[0] - previous[0]) * Math.cos(current[1] * Math.PI / 180), current[1] - previous[1]) * 180 / Math.PI
    // Antes pasaba de 0° a 90° de una imagen a la siguiente.
    expect(Math.abs(angleBetween(direction, next))).toBeLessThan(16)
    direction = next
    previous = current
    passed = Math.min(passed, distanceBetween(current, CORNER))
  })
  expect(direction).toBeCloseTo(90, 0)
  // Redondea la esquina, pero no la recorta por encima de la acera.
  expect(passed).toBeLessThan(8)
  camera.stop()
})

test('con el rumbo del GPS retrasado coge la curva sin saltos y sin ponerse de lado', () => {
  for (const [side, turnDeg] of [['derecha', 90], ['izquierda', -90]] as const) {
    const way = buildDriveRoute([START, CORNER, moveCoordinate(CORNER, turnDeg, 600)], 'osrm')
    const scene = setup()
    const camera = scene.start(way)
    const speedKph = 25
    const headingNow = () => scene.view.bearing + Number(/rotate\(([-\d.e]+)deg/.exec(scene.ground.style.transform)![1])
    let state = { bearingDeg: null as number | null, againstRoute: 0 }
    let previous = { at: scene.carAt, position: START, heading: 0, bearing: 0 }
    for (let second = 0; second < 18; second += 1) {
      const distanceM = 550 + second * speedKph / 3.6
      const gpsDeg = pointAtDistance(way.points, distanceM - 2 * speedKph / 3.6).bearingDeg
      state = chooseHeading({ points: way.points, distanceM, gpsDeg, offRoute: false, speedKph, previous: state })
      scene.live.current = pose(way, distanceM, { speedKph, bearingDeg: state.bearingDeg! })
      run(1000, () => {
        const current = { ...previous, position: scene.carAt(), heading: headingNow(), bearing: scene.view.bearing }
        if (second >= 3) {
          // Grados por segundo del coche y de la cámara. Antes, a mitad de la curva, pasaba de 800.
          expect(Math.abs(angleBetween(previous.heading, current.heading)) / FRAME_MS * 1000, side).toBeLessThan(85)
          expect(Math.abs(angleBetween(previous.bearing, current.bearing)) / FRAME_MS * 1000, side).toBeLessThan(70)
          // Avanza hacia donde mira, y en la pantalla se le ve meterse un poco en la curva, nunca atravesado.
          expect(Math.abs(angleBetween(bearingBetween(previous.position, current.position), current.heading)), side).toBeLessThan(8)
          expect(Math.abs(angleBetween(current.bearing, current.heading)), side).toBeLessThan(30)
        }
        previous = current
      })
    }
    expect(angleBetween(scene.view.bearing, turnDeg)).toBeCloseTo(0, 0)
    camera.stop()
  }
})

test('al arrancar y al frenar cambia de velocidad poco a poco', () => {
  const scene = setup()
  const camera = scene.start()
  run(500)
  let previous = scene.carAt()
  let speed = 0
  let fastest = 0
  const watch = () => {
    const current = scene.carAt()
    const next = distanceBetween(previous, current) / FRAME_MS * 3600
    expect(Math.abs(next - speed)).toBeLessThan(4)
    // Aunque el GPS se retrase al frenar, no da marcha atrás.
    expect(current[1]).toBeGreaterThanOrEqual(previous[1])
    speed = next
    fastest = Math.max(fastest, speed)
    previous = current
  }
  // Un semáforo: parado, 30, 50, 50 y otra vez parado.
  let distanceM = 100
  for (const speedKph of [0, 0, 30, 50, 50, 50, 20, 0, 0, 0]) {
    distanceM += speedKph / 3.6
    scene.live.current = pose(route, distanceM, { speedKph })
    run(1000, watch)
  }
  expect(fastest).toBeGreaterThan(35)
  expect(speed).toBeLessThan(1)
  camera.stop()
})

test('al recalcular la ruta la vista sigue donde estaba', () => {
  const scene = setup()
  let camera = scene.start()
  drive(scene, 5, 100)
  camera.zoomBy(-1)
  drive(scene, 1, 169)
  const before = { ...scene.view }
  camera.stop()
  const here = moveCoordinate(START, 0, 185)
  const next = buildDriveRoute([here, moveCoordinate(here, 0, 400)], 'osrm')
  scene.live.current = pose(next, 0)
  camera = scene.start(next)
  run(FRAME_MS)
  expect(distanceBetween(before.center, scene.view.center)).toBeLessThan(3)
  run(900, () => {
    // También conserva el zoom elegido a mano.
    expect(scene.view.zoom).toBeCloseTo(before.zoom, 1)
    expect(Math.abs(angleBetween(before.bearing, scene.view.bearing))).toBeLessThan(2)
  })
  camera.stop()
})

test('fuera de la ruta el coche va por donde dice el GPS, no por la línea azul', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 3, 100)
  const away = moveCoordinate(pointAtDistance(route.points, 140).coordinate, 90, 120)
  scene.live.current = pose(route, 140, { coordinate: away, bearingDeg: 90, speedKph: 0 })
  run(6000)
  expect(distanceBetween(scene.carAt(), away)).toBeLessThan(2)
  expect(scene.view.bearing).toBeCloseTo(90, 0)
  camera.stop()
})

test('mientras no se puede dibujar el coche se queda el círculo, y cambia solo en cuanto llega', () => {
  const scene = setup()
  scene.carCanvas.ready = false
  const camera = scene.start()
  drive(scene, 4, 100)
  expect(scene.node.classList.contains('is-close')).toBe(false)
  scene.carCanvas.ready = true
  scene.carCanvas.onChange!()
  expect(scene.node.classList.contains('is-close')).toBe(true)
  camera.stop()
  expect(scene.carCanvas.onChange).toBeNull()
})

test('el coche cambia a su vista de cerca, no reenvía la ruta sin parar y descansa en pausa', () => {
  const scene = setup()
  const camera = scene.start()
  run(100)
  expect(scene.node.classList.contains('is-close')).toBe(false)
  drive(scene, 4, 100)
  expect(scene.node.classList.contains('is-close')).toBe(true)
  expect(scene.car.style.transform).toContain('scale(')
  // Se dibuja con la inclinación del mapa y del tamaño del recuadro de 160 px ya escalado.
  const [relativeDeg, pitchDeg, sidePx, eyePx] = scene.carCanvas.draw.mock.lastCall!
  expect(relativeDeg).toBeCloseTo(Number(/rotate\(([-\d.e]+)deg/.exec(scene.ground.style.transform)![1]), 6)
  expect(pitchDeg).toBe(scene.view.pitch)
  const scale = Number(/scale\(([\d.]+)/.exec(scene.car.style.transform)![1])
  expect(sidePx).toBeCloseTo(160 * scale, 6)
  // El coche, su sombra y sus faros se ven con la perspectiva del mapa: la cámara está a 1,5 veces el alto.
  expect(eyePx).toBeCloseTo(900, 0)
  expect(scene.ground.style.transform).toMatch(/^perspective\(.*rotateX\(.*rotate\(/)
  expect(Number(/perspective\(([\d.]+)/.exec(scene.ground.style.transform)![1]) * scale).toBeCloseTo(eyePx, 3)
  // Lo recorrido y la flecha del giro: como mucho cuatro veces por segundo cada uno.
  const trail = scene.getSource('route-travelled')
  expect(trail.setData).toHaveBeenCalledOnce()
  expect(trail.updateData.mock.calls.length).toBeLessThanOrEqual(4 * 5)
  // Solo el trozo donde va el coche, no todo el recorrido.
  expect(Math.max(...trail.updateData.mock.calls.map(([{ add }]) => add.length))).toBeLessThanOrEqual(2)
  expect(scene.getSource('next-maneuver').updateData).not.toHaveBeenCalled()
  scene.live.current = { ...scene.live.current, isPlaying: false, speedKph: 0 }
  run(4000)
  const idle = scene.marker.setLngLat.mock.calls.length
  run(2000)
  expect(scene.marker.setLngLat).toHaveBeenCalledTimes(idle)
  camera.stop()
  expect(frames.size).toBe(0)
})

test('al alejar del todo el mapa se pone derecho y se ve España centrada; Centrar vuelve a la calle', () => {
  const scene = setup()
  const camera = scene.start()
  // Por la calle que va al este el mapa va girado 90°.
  drive(scene, 4, 800)
  expect(scene.view.bearing).toBeCloseTo(90, 0)
  camera.zoomBy(-30)
  drive(scene, 3, 856)
  expect(Math.abs(angleBetween(0, scene.view.bearing))).toBeLessThan(.5)
  expect(scene.view.pitch).toBe(0)
  expect(scene.view.padding.top).toBe(0)
  expect(scene.view.zoom).toBeGreaterThan(4)
  expect(scene.view.zoom).toBeLessThan(5.5)
  expect(scene.view.center[0]).toBeCloseTo(-2, 0)
  expect(scene.view.center[1]).toBeGreaterThan(38.5)
  camera.follow(null)
  drive(scene, 4, 898)
  expect(scene.view.bearing).toBeCloseTo(90, 0)
  expect(distanceBetween(scene.view.center, scene.carAt())).toBeLessThan(.01)
  camera.stop()
})

test('con el coche parado también acaba derecho del todo', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 800)
  scene.live.current = { ...scene.live.current, isPlaying: false, speedKph: 0 }
  run(3_000)
  camera.zoomBy(-7)
  run(4_000)
  expect(Math.abs(angleBetween(0, scene.view.bearing))).toBeLessThan(.5)
  camera.stop()
})

test('con el mapa suelto, al alejarlo se endereza solo', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 2, 800)
  scene.events.get('dragstart')!()
  Object.assign(scene.view, { zoom: 11, bearing: 90 })
  scene.events.get('zoomend')!()
  run(FRAME_MS)
  expect(scene.map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 0 }))
  // Ya derecho pero tumbado: al seguir alejando también se aplana.
  Object.assign(scene.view, { zoom: 9, bearing: 0, pitch: 32 })
  scene.events.get('zoomend')!()
  run(FRAME_MS)
  expect(scene.map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ bearing: 0, pitch: pitchForZoom(9) }))
  // En el tope, España entera y centrada aunque se hubiera arrastrado a otro lado.
  Object.assign(scene.view, { zoom: 3, bearing: 0, pitch: 32 })
  scene.events.get('zoomend')!()
  run(FRAME_MS)
  const [{ center, pitch }] = scene.map.easeTo.mock.lastCall as unknown as [{ center: [number, number]; pitch: number }]
  expect(pitch).toBe(0)
  expect(center[1]).toBeGreaterThan(38.5)
  camera.zoomBy(-1)
  expect(scene.map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ center, pitch: 0 }))
  scene.map.easeTo.mockClear()
  // El final de un zoom que otro ha cortado no puede arrancar un tercero.
  scene.map.isZooming.mockReturnValueOnce(true)
  scene.events.get('zoomend')!()
  expect(scene.map.easeTo).not.toHaveBeenCalled()
  run(FRAME_MS)
  expect(scene.map.easeTo).not.toHaveBeenCalled()
  Object.assign(scene.view, { zoom: 16, bearing: 90, pitch: 56 })
  scene.events.get('zoomend')!()
  run(FRAME_MS)
  expect(scene.map.easeTo).not.toHaveBeenCalled()
  camera.stop()
})

test('Ver ruta enseña lo que queda hasta el destino y se queda ahí hasta que se pide volver', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 700)
  camera.showRoute()
  const framed = () => scene.map.easeTo.mock.lastCall as unknown as [{ center: Coordinate; zoom: number; bearing: number; pitch: number }]
  const [{ center, bearing, pitch }] = framed()
  // Va por la calle del este: la del norte ya la ha hecho y no hace falta verla.
  expect(center[0]).toBeGreaterThan(scene.carAt()[0])
  expect({ bearing, pitch }).toEqual({ bearing: 0, pitch: 0 })
  expect(scene.onOverviewChange).toHaveBeenLastCalledWith(true)
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(true)
  // Conduciendo no se vuelve solo al coche, ni aunque se mueva el mapa para mirar algo.
  const jumps = scene.map.jumpTo.mock.calls.length
  drive(scene, 8, 755)
  scene.pointer('pointerdown', 1, 100)
  scene.events.get('dragstart')!()
  scene.pointer('pointerup', 1, 160)
  drive(scene, 14, 866)
  expect(scene.map.jumpTo).toHaveBeenCalledTimes(jumps)
  camera.follow(null)
  drive(scene, 3, 1060)
  expect(distanceBetween(scene.view.center, scene.carAt())).toBeLessThan(.01)
  expect(scene.onOverviewChange).toHaveBeenLastCalledWith(false)
  expect(scene.onAwayChange).toHaveBeenLastCalledWith(false)
  camera.stop()
})

test('si se recalcula mirando la ruta entera, se ve entera la nueva; al arrancar se vuelve al coche', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 100)
  camera.showRoute()
  camera.stop()
  scene.map.easeTo.mockClear()
  const longer = buildDriveRoute([moveCoordinate(START, 0, 100), moveCoordinate(START, 0, 9_000)], 'osrm')
  const next = scene.start(longer)
  // Hasta el primer fotograma no se sabe por dónde de la ruta nueva va el coche.
  expect(scene.map.easeTo).not.toHaveBeenCalled()
  scene.live.current = pose(longer, 60)
  run(FRAME_MS)
  const [{ center }] = scene.map.easeTo.mock.lastCall as unknown as [{ center: Coordinate }]
  expect(distanceBetween(START, center)).toBeGreaterThan(3_000)
  scene.live.current = pose(longer, 60, { isPlaying: false, speedKph: 0 })
  run(500)
  expect(scene.memory.overview).toBe(true)
  scene.live.current = pose(longer, 60)
  run(2_000)
  expect(scene.memory).toMatchObject({ overview: false, follow: true })
  next.stop()
})

test('desde lejos no se inventa la altitud', () => {
  const scene = setup()
  const onElevation = vi.fn()
  const camera = animateDriveMap({ map: Object.assign(scene.map, { queryTerrainElevation: () => scene.view.zoom < 11 ? -230 : 9 }) as unknown as MapLibreMap, marker: scene.marker, car: scene.car, carCanvas: scene.carCanvas, ground: scene.ground, pinCar: document.createElement('img'), route, live: scene.live, memory: scene.memory, onElevation })
  drive(scene, 3, 100)
  expect(onElevation).toHaveBeenLastCalledWith(9)
  camera.zoomBy(-30)
  drive(scene, 3, 142)
  expect(onElevation).toHaveBeenLastCalledWith(null)
  expect(onElevation).not.toHaveBeenCalledWith(-230)
  camera.stop()
})

test('de cerca se ofrece entrar; dentro se ve desde el asiento, el volante sigue la curva y al salir todo vuelve', () => {
  const scene = setup()
  const camera = scene.start()
  drive(scene, 4, 100)
  expect(scene.onCloseChange).toHaveBeenLastCalledWith(true)
  const outside = { zoom: scene.view.zoom, pitch: scene.view.pitch }

  let steer = 0
  camera.sit({ fovDeg: 40, heightPx: 400, onSteer: (degrees) => { steer = degrees } })
  drive(scene, 3, 156)
  expect(scene.onCloseChange).toHaveBeenLastCalledWith(false)
  expect(scene.view.pitch).toBeCloseTo(90, 0)
  expect(Math.abs(angleBetween(scene.view.bearing, 6))).toBeLessThan(.1)
  expect(Math.abs(steer)).toBeLessThan(1)
  // El mapa mira a 60 m por delante del coche, que es donde están los ojos.
  expect(distanceBetween(scene.view.center, scene.carAt())).toBeCloseTo(60, 0)
  expect((scene.view as unknown as { elevation: number }).elevation).toBeCloseTo(13.45, 1)

  // Los gestos no sacan a nadie del coche.
  scene.surface.dispatchEvent(new WheelEvent('wheel', { deltaY: 900, cancelable: true }))
  scene.pointer('pointerdown', 1, 100)
  scene.pointer('pointerdown', 2, 200)
  scene.pointer('pointermove', 2, 120)
  scene.pointer('pointerup', 1, 100)
  scene.pointer('pointerup', 2, 120)
  expect(scene.memory.manualZoom).toBeNull()

  // La esquina, a la derecha: el volante gira de sobra, sin saltos, y luego vuelve al centro.
  let [most, jump, before] = [0, 0, steer]
  drive(scene, 14, 500, undefined, () => {
    most = Math.max(most, steer)
    jump = Math.max(jump, Math.abs(steer - before))
    before = steer
  })
  expect(most).toBeGreaterThan(120)
  expect(jump).toBeLessThan(40)
  expect(Math.abs(steer)).toBeLessThan(3)
  expect(Math.abs(angleBetween(scene.view.bearing, 96))).toBeLessThan(2)

  camera.sit(null)
  drive(scene, 2, 695)
  expect(scene.view.zoom).toBeCloseTo(outside.zoom, 0)
  expect(scene.view.pitch).toBeCloseTo(outside.pitch, 0)
  expect(distanceBetween(scene.view.center, scene.carAt())).toBeLessThan(.01)
  expect(scene.onCloseChange).toHaveBeenLastCalledWith(true)
})

test('en una cuesta los ojos suben con el suelo y nunca quedan debajo', () => {
  const scene = setup()
  const ground = ([, latitude]: Coordinate) => 12 + Math.max(0, distanceBetween(START, [START[0], latitude]) - 150) * .09
  scene.map.queryTerrainElevation.mockImplementation(ground)
  const camera = scene.start()
  drive(scene, 2, 100)
  camera.sit({ fovDeg: 40, heightPx: 400, onSteer: () => {} })
  let [lowest, highest] = [Infinity, -Infinity]
  drive(scene, 20, 128, undefined, () => {
    const { elevation, pitch } = scene.view as unknown as { elevation: number; pitch: number }
    const eye = elevation + 60 * Math.cos(pitch * Math.PI / 180) - ground(scene.carAt())
    lowest = Math.min(lowest, eye)
    highest = Math.max(highest, eye)
  })
  expect(lowest).toBeGreaterThan(.85)
  expect(highest).toBeLessThan(2.2)
  expect(scene.view.pitch).toBeGreaterThan(94)
})
