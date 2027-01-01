import type { Map as MapLibreMap } from 'maplibre-gl'
import { CAR_BODY_PX, type CarCanvas } from './carView'
import { drivePath } from './drivePath'
import { autoZoom, blendCamera, carOnScreen, farCenter, farthestView, landscapePitch, northUp, pitchForZoom, boxAround, routeView, type CameraPose, type FarView } from './followCamera'
import { createManeuverPreview } from './Maneuvers3D'
import { getNavigationInstruction } from './navigation'
import { distanceBetween } from './route'
import { createTrail } from './routeLayers'
import { createPacer } from './pacer'
import { laneMeasures } from './scale'
import { SEAT_ZOOM, seatCamera, steeringFor, type SeatView } from './seatView'
import type { Coordinate, DriveRoute, DriveTelemetry } from './types'
import { pointAtDistance } from './useDemoDrive'
import { angleBetween, chaseCoordinate, chaseDistance, followsRoute, moveCoordinate, routeHeading, spring } from './vehicleMotion'

/** Sin datos nuevos del GPS el coche sigue como mucho este tiempo (túneles). */
const MAX_PREDICTION_S = 2
const BLEND_S = .9
/** Tras mover el mapa con el dedo, vuelve solo al coche si se está circulando. */
const RETURN_AFTER_MS = 10_000
const RETURN_SPEED_KPH = 5
const MAX_ZOOM = 21
/** Lo que se sigue dibujando después de tocar algo: que la cámara acabe de girar y no se quede torcida. */
const SETTLE_MS = 2_500
/** Más lejos, el relieve es tan basto que en la costa daba alturas de −230 metros. */
const ELEVATION_MIN_ZOOM = 11
/** Rapidez con la que gira el coche: por la ruta sigue la curva; suelto, el GPS solo da un rumbo por segundo. */
const STEER_STIFFNESS = 25
const LOOSE_STEER_STIFFNESS = 5
/** Al volver a la ruta recupera la dirección firme poco a poco. */
const STEER_SETTLE_S = 1.5
/** Rapidez con la que la cámara gira hacia la calle y ajusta el zoom por velocidad. */
const TURN_STIFFNESS = 4.5
const ZOOM_STIFFNESS = 1.8
/** Lo que se adelanta la vista: menos de lo que tarda en girar, para que se vea al coche meterse en la curva. */
const VIEW_AHEAD_S = .35
/** Desde el asiento: la altura del suelo y la cuesta se siguen con suavidad, que el relieve viene a trozos. */
const GROUND_STIFFNESS = 7
const SLOPE_STIFFNESS = 2.5
const MAX_SLOPE_DEG = 9
const WHEEL_STIFFNESS = 9
/** En un móvil las etiquetas ocupan media pantalla: ahí el coche va más arriba para que no lo tapen. */
const NARROW_MAP_PX = 480
/** Estrecho pero así de alto es un móvil navegando: sobra sitio abajo, y por delante del coche se ve más calle. */
const TALL_MAP = 1.55

interface VehicleMarker {
  getElement(): HTMLElement
  setLngLat(coordinate: Coordinate): void
}

/** Lo que se conserva al recalcular la ruta: nadie espera que cambie la vista por eso. */
export interface CameraMemory {
  follow: boolean
  /** Zoom puesto a mano; null si lo elige la app según la velocidad. */
  manualZoom: number | null
  playing: boolean
  /** Se está mirando la ruta entera, hasta que se pida volver al coche. */
  overview?: boolean
  /** Sentado dentro del coche; null si se ve desde fuera. */
  seat?: SeatView | null
  /** Dónde se veía el coche, para seguir desde ahí con la ruta nueva. */
  vehicle?: { position: Coordinate; heading: number }
}

export interface DriveCamera {
  zoomBy(levels: number): void
  /** Vuelve al coche, con un zoom fijo o con el automático (null). */
  follow(zoom: number | null): void
  /** Deja el mapa suelto, sin seguir al coche. */
  release(): void
  /** Enseña todo lo que queda de ruta, del coche al destino. */
  showRoute(): void
  /** Entra en el coche o, con null, vuelve a verlo desde fuera como estaba. */
  sit(view: SeatView | null): void
  stop(): void
}

export interface DriveMapOptions {
  map: MapLibreMap
  marker: VehicleMarker
  /** Coche visto de cerca, el lienzo donde se dibuja y lo que va pintado en el suelo: sombra y faros. */
  car: HTMLElement
  carCanvas: Pick<CarCanvas, 'ready' | 'framePx' | 'draw' | 'onChange'>
  ground: HTMLElement
  /** Coche dentro del círculo, para ver el mapa de lejos. */
  pinCar: HTMLElement
  route: DriveRoute
  live: { current: DriveTelemetry }
  memory: CameraMemory
  landscape?: { current: boolean }
  /** null si desde tan lejos no se sabe. */
  onElevation?: (metres: number | null) => void
  /** El usuario ha movido el mapa o cambiado el zoom: hay que ofrecerle volver. */
  onAwayChange?: (away: boolean) => void
  onOverviewChange?: (shown: boolean) => void
  /** El coche se ve tan de cerca que se puede ofrecer entrar. */
  onCloseChange?: (close: boolean) => void
}

// Un indicador de navegación siempre visible no necesita leer la profundidad GPU.
export function createVehicleMarker(map: MapLibreMap, node: HTMLElement, initial: Coordinate) {
  let position = initial
  node.classList.add('maplibregl-marker', 'maplibregl-marker-anchor-bottom')
  const update = () => {
    const point = map.project([...position])
    node.style.transform = `translate(-50%, -100%) translate(${point.x}px, ${point.y}px)`
  }
  map.getCanvasContainer().appendChild(node)
  map.on('move', update)
  map.on('terrain', update)
  update()
  return {
    getElement: () => node,
    setLngLat: (coordinate: Coordinate) => { position = coordinate; update() },
    remove: () => { map.off('move', update); map.off('terrain', update); node.remove() },
  }
}

/** Un único reloj visual para coche y cámara, independiente de los renders de React. */
export function animateDriveMap({ map, marker, car, carCanvas, ground, pinCar, route, live, memory, landscape, onElevation, onAwayChange, onOverviewChange, onCloseChange }: DriveMapOptions): DriveCamera {
  const { points } = route
  const path = drivePath(route)
  const showTrail = createTrail(map, path)
  const showManeuver = createManeuverPreview(map, route)
  const lane = laneMeasures(points[0].coordinate[1])
  const routeBox = boxAround(points.map(({ coordinate }) => coordinate))
  const isDue = createPacer()
  const node = marker.getElement()
  const surface = map.getCanvasContainer()
  let frame = 0
  let previousTime = performance.now()
  let busyUntil = 0

  // Coche
  let lastPose: DriveTelemetry | undefined
  let poseAt = previousTime
  let alongRoute: boolean | null = null
  let shownM: number | null = null
  let shownSpeed = 0
  let freePosition: Coordinate | null = null
  let shown: Coordinate = memory.vehicle?.position ?? live.current.coordinate
  /** Lo que queda por corregir al pasar de la ruta al GPS suelto, o al revés, para que no dé un salto. */
  let leftover: [number, number] = [0, 0]
  let heading = memory.vehicle?.heading ?? live.current.bearingDeg
  let headingSpeed = 0
  let steadyS = memory.vehicle ? 0 : STEER_SETTLE_S
  let closeView = false

  // Cámara
  let zoom = map.getZoom()
  let zoomGoal = memory.manualZoom ?? zoom
  let zoomSpeed = 0
  let bearing = map.getBearing()
  let bearingSpeed = 0
  /** Tan lejos que el mapa va con el norte arriba. */
  let north = false
  /** Va por imágenes dibujadas, no por reloj: si la tablet se atasca no da un salto. */
  let blend: { from: CameraPose; elapsedS: number } | null = null
  let maneuverM = Number.POSITIVE_INFINITY
  let away = false
  let offered = false
  /** Con la ruta recién cambiada hay que saber antes por dónde va el coche. */
  let mustFrame = memory.overview === true

  // Asiento
  let groundM: number | null = null
  let groundSpeed = 0
  let slope = 0
  let slopeSpeed = 0
  let steer = 0
  let steerSpeed = 0

  // Dedos
  const pointers = new Map<number, { x: number; y: number }>()
  let lastPointerAt = previousTime
  let gestureStartedFollowing = false
  let pinch: { distance: number; zoom: number } | null = null

  let lastTrailTime = -Infinity
  let lastTrailDistance = -1
  let lastElevationTime = -Infinity

  const keepMoving = () => { busyUntil = performance.now() + SETTLE_MS }
  const farthest = () => {
    const { clientWidth, clientHeight } = map.getContainer()
    return farthestView(routeBox, shown, clientWidth, clientHeight)
  }
  const clampZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(farthest().zoom, value))
  const reportAway = () => {
    const next = away || (memory.manualZoom !== null && !landscape?.current)
    onAwayChange?.(next)
    onOverviewChange?.(memory.overview === true)
  }
  // Siguiendo al coche el zoom lo lleva este bucle: el de MapLibre soltaba el coche y giraba el mapa al volver.
  const setNativeZoom = (enabled: boolean) => {
    for (const handler of [map.scrollZoom, map.touchZoomRotate]) {
      if (enabled) handler.enable()
      else handler.disable()
    }
  }
  const currentCamera = (): CameraPose => {
    const { lng, lat } = map.getCenter()
    return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), top: map.getPadding().top ?? 0 }
  }
  const startFollowing = () => {
    memory.follow = true
    memory.overview = false
    away = false
    setNativeZoom(false)
    blend = { from: currentCamera(), elapsedS: 0 }
    keepMoving()
    reportAway()
  }
  const release = () => {
    memory.follow = false
    blend = null
    setNativeZoom(true)
  }
  const setManualZoom = (next: number) => {
    memory.manualZoom = clampZoom(next)
    zoomGoal = memory.manualZoom
    keepMoving()
    reportAway()
  }

  const present = () => {
    if (memory.seat) return
    const eyePx = map.getContainer().clientHeight / 2 / Math.tan(map.getVerticalFieldOfView() * Math.PI / 360)
    const mapZoom = map.getZoom()
    // Histéresis para que pin/coche no parpadeen cerca del umbral.
    closeView = closeView ? mapZoom >= 15.4 : mapZoom >= 15.5
    // Mientras se carga el coche se queda el círculo.
    node.classList.toggle('is-close', closeView && carCanvas.ready)
    const relative = heading - map.getBearing()
    const { directionDeg } = carOnScreen(relative, map.getPitch())
    const scale = lane.carWidthPx(mapZoom) / CAR_BODY_PX
    car.style.transform = `translateY(50%) scale(${scale})`
    const density = window.devicePixelRatio || 1
    if (closeView) carCanvas.draw(relative, map.getPitch(), carCanvas.framePx * scale * density, eyePx * density)
    // La sombra y los faros van tumbados en el suelo, con la misma perspectiva que la calle.
    ground.style.transform = `perspective(${eyePx / scale}px) rotateX(${map.getPitch()}deg) rotate(${relative}deg)`
    pinCar.style.transform = `rotate(${directionDeg}deg)`
  }

  const moveCar = (pose: DriveTelemetry, now: number, dt: number) => {
    const wasAlong = alongRoute
    if (pose !== lastPose) {
      const restarted = lastPose && !pose.isPlaying && pose.distanceM === 0 && lastPose.distanceM > 0
      if (restarted) shownM = null
      const onRoute = distanceBetween(pointAtDistance(points, pose.distanceM).coordinate, pose.coordinate) < 1
      alongRoute = onRoute && followsRoute(points, pose.distanceM, pose.bearingDeg, pose.speedKph / 3.6)
      poseAt = now
      lastPose = pose
      keepMoving()
    }
    const age = (now - poseAt) / 1000
    const poseSpeed = pose.isPlaying ? pose.speedKph / 3.6 : 0
    const ahead = poseSpeed * Math.min(MAX_PREDICTION_S, age)
    const speed = age < MAX_PREDICTION_S ? poseSpeed : 0
    let base: Coordinate
    let goalHeading: number
    let viewHeading: number
    if (alongRoute) {
      const next = chaseDistance(shownM === null ? null : { distanceM: shownM, speedMps: shownSpeed }, Math.min(route.distanceM, pose.distanceM + ahead), speed, dt)
      shownM = Math.min(route.distanceM, next.distanceM)
      shownSpeed = next.speedMps
      freePosition = null
      base = pointAtDistance(path, shownM).coordinate
      // Se mira un poco más allá lo justo para compensar la inercia: el coche apunta hacia donde va.
      goalHeading = pointAtDistance(path, Math.min(route.distanceM, shownM + shownSpeed * 2 / STEER_STIFFNESS)).bearingDeg
      // La cámara sigue al coche. Si gira antes que él, se le ve torcido y luego se endereza de golpe.
      viewHeading = routeHeading(path, shownM, 0, Math.max(2, shownSpeed * VIEW_AHEAD_S))
    } else {
      shownSpeed += (speed - shownSpeed) * (1 - Math.exp(-dt / .35))
      freePosition = chaseCoordinate(freePosition ?? shown, moveCoordinate(pose.coordinate, pose.bearingDeg, ahead), heading, shownSpeed, dt)
      shownM = pose.distanceM
      base = freePosition
      goalHeading = pose.bearingDeg
      viewHeading = pose.bearingDeg
    }
    // La primera vez se coloca ya en su carril; después de una ruta anterior, sigue desde donde se veía.
    const visible = wasAlong !== null || memory.vehicle !== undefined
    if (visible && wasAlong !== alongRoute) {
      steadyS = 0
      if (distanceBetween(shown, base) < 150) leftover = [shown[0] - base[0], shown[1] - base[1]]
    }
    const remaining = Math.exp(-dt / .4)
    leftover = [leftover[0] * remaining, leftover[1] * remaining]
    shown = [base[0] + leftover[0], base[1] + leftover[1]]
    steadyS += dt
    const steer = LOOSE_STEER_STIFFNESS + (alongRoute ? (STEER_STIFFNESS - LOOSE_STEER_STIFFNESS) * Math.min(1, steadyS / STEER_SETTLE_S) : 0)
    const [steerLeft, nextHeadingSpeed] = spring(angleBetween(goalHeading, heading), headingSpeed, steer, dt)
    heading = goalHeading + steerLeft
    headingSpeed = nextHeadingSpeed
    return viewHeading
  }

  const moveCamera = (pose: DriveTelemetry, viewHeading: number, dt: number) => {
    if (memory.manualZoom === null && (pose.isPlaying || blend)) {
      const next = autoZoom(pose.isPlaying ? pose.speedKph : 0, maneuverM)
      // Los pequeños cambios de velocidad no mueven el zoom.
      if (blend || Math.abs(next - zoomGoal) > .15) zoomGoal = next
    }
    if (blend) {
      zoom = zoomGoal
      zoomSpeed = 0
      north = northUp(zoom, north)
      bearing = north ? 0 : viewHeading
      bearingSpeed = 0
    } else {
      const [zoomLeft, nextZoomSpeed] = spring(zoom - zoomGoal, zoomSpeed, memory.manualZoom === null ? ZOOM_STIFFNESS : 14, dt)
      zoom = zoomGoal + zoomLeft
      zoomSpeed = nextZoomSpeed
      north = northUp(zoom, north)
      const facing = north ? 0 : viewHeading
      const [turnLeft, nextBearingSpeed] = spring(angleBetween(facing, bearing), bearingSpeed, TURN_STIFFNESS, dt)
      bearing = facing + turnLeft
      bearingSpeed = nextBearingSpeed
    }
    const { clientHeight, clientWidth } = map.getContainer()
    const goal: CameraPose = {
      center: farCenter(shown, zoom, farthest()), zoom, bearing,
      pitch: landscape?.current ? landscapePitch(zoom) : pitchForZoom(zoom),
      // En Paisaje se ve el horizonte, y MapLibre pinta el cielo como si el centro no se hubiera movido.
      // De lejos no hay carretera que ver por delante: el coche vuelve al centro.
      top: landscape?.current ? 0 : Math.round(clientHeight * (clientWidth < NARROW_MAP_PX && clientHeight < clientWidth * TALL_MAP ? .06 : .28) * Math.min(1, Math.max(0, (zoom - 11) / 2))),
    }
    if (blend) {
      blend.elapsedS += dt
      keepMoving()
    }
    const progress = blend ? blend.elapsedS / BLEND_S : 1
    const { center, top, ...view } = blend ? blendCamera(blend.from, goal, progress) : goal
    if (progress >= 1) blend = null
    map.jumpTo({ ...view, center: [...center], padding: { top, right: 0, bottom: 0, left: 0 } })
  }

  /** Null también si el mapa no lo sabe de verdad: sin medir da 32.768 m bajo el mar. */
  const terrainAt = (coordinate: Coordinate) => {
    const metres = map.queryTerrainElevation([...coordinate])
    return metres !== null && metres > -1_000 ? metres : null
  }
  const elevationAt = (aheadM: number) => terrainAt(moveCoordinate(shown, heading, aheadM))

  const moveSeat = (view: SeatView, dt: number) => {
    // El muelle va siempre algo por detrás: en una cuesta la cámara acabaría bajo el suelo si no se mira por delante.
    const lead = shownSpeed * 2 / GROUND_STIFFNESS
    const near = [-5, 0, 5].map((step) => elevationAt(lead + step))
    const known = near.filter((value) => value !== null)
    const goal = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : groundM ?? 0
    const climb = Math.atan2((elevationAt(20) ?? goal) - (elevationAt(-6) ?? goal), 26) * 180 / Math.PI
    if (groundM === null) {
      groundM = goal
      slope = Math.max(-MAX_SLOPE_DEG, Math.min(MAX_SLOPE_DEG, climb))
    }
    const [groundLeft, nextGroundSpeed] = spring(groundM - goal, groundSpeed, GROUND_STIFFNESS, dt)
    // Pase lo que pase, los ojos no se meten debajo del suelo que hay justo ahí.
    groundM = Math.max(goal + groundLeft, (elevationAt(0) ?? goal) - .5)
    groundSpeed = nextGroundSpeed
    const slopeGoal = Math.max(-MAX_SLOPE_DEG, Math.min(MAX_SLOPE_DEG, climb))
    const [slopeLeft, nextSlopeSpeed] = spring(slope - slopeGoal, slopeSpeed, SLOPE_STIFFNESS, dt)
    slope = slopeGoal + slopeLeft
    slopeSpeed = nextSlopeSpeed

    const along = alongRoute && shownM !== null
    const steerGoal = steeringFor(along
      ? angleBetween(routeHeading(path, shownM! - 2, 2, 2), routeHeading(path, shownM! + 4, 2, 2)) / 6
      : shownSpeed > 1 ? headingSpeed / shownSpeed : 0)
    const [steerLeft, nextSteerSpeed] = spring(steer - steerGoal, steerSpeed, WHEEL_STIFFNESS, dt)
    steer = steerGoal + steerLeft
    steerSpeed = nextSteerSpeed
    view.onSteer(steer)

    const { center, ...camera } = seatCamera(shown, heading, groundM, slope, view)
    map.jumpTo({ ...camera, center: [...center], padding: { top: 0, right: 0, bottom: 0, left: 0 } })
  }

  const offerSeat = () => {
    const next = !memory.seat && memory.follow && map.getZoom() >= SEAT_ZOOM - (offered ? .15 : 0)
    if (next === offered) return
    offered = next
    onCloseChange?.(next)
  }

  const tick = (now: number) => {
    frame = requestAnimationFrame(tick)
    if (!isDue(now)) return
    const dt = Math.min(.1, (now - previousTime) / 1000)
    previousTime = now
    if (document.hidden) return
    const pose = live.current
    if (pose === lastPose && !pose.isPlaying && now > busyUntil && !pinch && lastTrailDistance >= 0) return

    if (pose.isPlaying && !memory.playing) startFollowing()
    memory.playing = pose.isPlaying
    const viewHeading = moveCar(pose, now, dt)
    if (mustFrame && memory.overview) showRoute()
    mustFrame = false

    const touching = pointers.size > 0 && now - lastPointerAt < 4_000
    if (!memory.follow && !memory.overview && pose.isPlaying && !touching && pose.speedKph >= RETURN_SPEED_KPH && now - lastPointerAt > RETURN_AFTER_MS) startFollowing()
    // Con un dedo puesto se espera a ver si es un toque o si quiere mover el mapa.
    if (memory.seat) moveSeat(memory.seat, dt)
    else if (memory.follow && (!touching || pinch)) moveCamera(pose, viewHeading, dt)
    offerSeat()
    marker.setLngLat([...shown])
    present()

    if (onElevation && now - lastElevationTime >= 500) {
      const near = map.getZoom() >= ELEVATION_MIN_ZOOM
      const elevation = near ? terrainAt(shown) : null
      if (!near || elevation !== null) onElevation(elevation)
      lastElevationTime = now
    }

    // Esta geometría requiere trabajo de los workers: no reenviarla cada fotograma.
    const travelledM = shownM ?? 0
    const near = map.getZoom() >= 14
    // Hasta que cargue el mapa no hay dónde dibujar.
    if (map.getSource('next-maneuver') && Math.abs(travelledM - lastTrailDistance) > .5 && now - lastTrailTime >= (near ? 250 : 1_000)) {
      maneuverM = getNavigationInstruction(route, travelledM, '').distanceM
      showTrail(travelledM, near)
      showManeuver(travelledM)
      lastTrailTime = now
      lastTrailDistance = travelledM
    }
  }

  const spread = () => {
    const [a, b] = [...pointers.values()]
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  }
  const down = (event: PointerEvent) => {
    lastPointerAt = performance.now()
    // Un dedo nuevo como primero significa que los anteriores ya se levantaron.
    if (event.isPrimary) pointers.clear()
    if (memory.seat) return
    if (pointers.size === 0) gestureStartedFollowing = memory.follow
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 2 && gestureStartedFollowing) {
      if (!memory.follow) startFollowing()
      blend = null
      zoom = map.getZoom()
      zoomSpeed = 0
      bearing = map.getBearing()
      bearingSpeed = 0
      pinch = { distance: spread(), zoom }
    }
  }
  const move = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return
    lastPointerAt = performance.now()
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (!pinch || pointers.size < 2) return
    setManualZoom(pinch.zoom + Math.log2(spread() / pinch.distance))
    zoom = zoomGoal
    zoomSpeed = 0
  }
  const up = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return
    lastPointerAt = performance.now()
    if (pointers.size < 2) pinch = null
    if (pointers.size === 0) keepMoving()
  }
  const forgetPointers = () => { pointers.clear(); pinch = null }
  const drag = () => {
    if (pointers.size >= 2 || pinch) return
    release()
    away = true
    reportAway()
  }
  const wheel = (event: WheelEvent) => {
    if (memory.seat) { event.preventDefault(); return }
    if (!memory.follow) { lastPointerAt = performance.now(); return }
    event.preventDefault()
    const pixels = event.deltaY * (event.deltaMode === 1 ? 33 : 1)
    setManualZoom(zoomGoal - pixels / (event.ctrlKey ? 100 : 300))
  }
  const zoomBy = (levels: number) => {
    if (memory.follow) setManualZoom(zoomGoal + levels)
    else {
      lastPointerAt = performance.now()
      const goal = map.getZoom() + levels
      // En el tope también: pulsar «−» varias veces seguidas cortaba el centrado a medias.
      if (goal <= farthest().zoom + .05) showEverything()
      else map.easeTo({ zoom: Math.min(MAX_ZOOM, goal), duration: 250, essential: true })
    }
  }
  const showFlat = ({ center, zoom: level }: FarView, duration: number) => {
    map.easeTo({ center: [...center], zoom: level, bearing: 0, pitch: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration, essential: true })
  }
  const showEverything = () => showFlat(farthest(), 500)
  const showRoute = () => {
    release()
    memory.overview = true
    memory.manualZoom = null
    away = true
    const { clientWidth, clientHeight } = map.getContainer()
    const left = points.filter(({ distanceM }) => distanceM >= (shownM ?? live.current.distanceM))
    // El coche puede ir fuera de la ruta, así que entra aparte.
    showFlat(routeView(boxAround([shown, points[points.length - 1].coordinate, ...left.map(({ coordinate }) => coordinate)]), clientWidth, clientHeight), 1_000)
    keepMoving()
    reportAway()
  }
  // Con el mapa suelto el zoom lo lleva MapLibre, que lo dejaba girado con el rumbo que llevaba el coche.
  const straighten = () => {
    // Si mientras tanto ha empezado otro zoom, ya se enderezará cuando acabe ese.
    if (memory.follow || map.isZooming()) return
    const reached = map.getZoom()
    // Estos giros no cambian el zoom (salvo si se ha pasado del tope), así que no se llaman a sí mismos.
    if (reached <= farthest().zoom + .05) showEverything()
    else if (northUp(reached, false) && (Math.abs(map.getBearing()) > .5 || map.getPitch() > pitchForZoom(reached) + .5)) map.easeTo({ bearing: 0, pitch: pitchForZoom(reached), duration: 500, essential: true })
  }
  // En el fotograma siguiente: MapLibre avisa de que acaba un movimiento justo al empezar otro, y mover el mapa ahí dejaba dos en marcha.
  let straightenFrame = 0
  const zoomEnded = () => {
    cancelAnimationFrame(straightenFrame)
    straightenFrame = requestAnimationFrame(straighten)
  }
  const doubleClick = () => { if (!memory.seat) zoomBy(1) }

  setNativeZoom(!memory.follow)
  carCanvas.onChange = present
  map.on('move', present)
  map.on('dragstart', drag)
  map.on('zoomend', zoomEnded)
  surface.addEventListener('wheel', wheel, { passive: false })
  surface.addEventListener('dblclick', doubleClick)
  surface.addEventListener('pointerdown', down)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
  window.addEventListener('blur', forgetPointers)
  present()
  frame = requestAnimationFrame(tick)
  return {
    zoomBy,
    follow: (nextZoom) => {
      memory.manualZoom = nextZoom
      zoomGoal = nextZoom ?? autoZoom(live.current.isPlaying ? live.current.speedKph : 0, maneuverM)
      startFollowing()
    },
    release: () => { release(); away = false; memory.manualZoom = null; reportAway() },
    showRoute,
    sit: (view) => {
      const leaving = memory.seat && !view
      if (!memory.seat) groundM = null
      memory.seat = view
      // Con el coche parado, da tiempo a que cargue el relieve de cerca y la altura quede bien.
      busyUntil = performance.now() + 2 * SETTLE_MS
      if (!leaving) return
      startFollowing()
      // Fuera otra vez de golpe, sin sobrevolar el coche: la pantalla se funde mientras tanto.
      blend = null
      zoom = zoomGoal
      zoomSpeed = 0
      bearing = heading
      bearingSpeed = 0
    },
    stop: () => {
      cancelAnimationFrame(frame)
      memory.vehicle = { position: shown, heading }
      carCanvas.onChange = null
      map.off('move', present)
      map.off('dragstart', drag)
      map.off('zoomend', zoomEnded)
      cancelAnimationFrame(straightenFrame)
      surface.removeEventListener('wheel', wheel)
      surface.removeEventListener('dblclick', doubleClick)
      surface.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', forgetPointers)
    },
  }
}
