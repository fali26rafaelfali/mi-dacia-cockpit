import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl'
import { areaMatrix, cameraOf, compile, type Program } from './buildingProgram'
import { mapQuality } from './drawQuality'
import { NIGHT_WINDOWS, type LandscapeLight, type Rgb } from './landscapeLight'
import { cubeSize, densityAt, MOST_DROPS, rainAmount, RainMotion, sheetAlpha, sheetRadii, wetter, type Vec3 } from './rainMotion'
import { BEAD_FRAGMENT, beadVertex, DROP_FRAGMENT, DROP_VERTEX, MOST_SPOTS, ROAD_FRAGMENT, ROAD_VERTEX, SHEET_FRAGMENT, SHEET_VERTEX, SHEET_VERTICES, SPLASH_FRAGMENT, SPLASH_VERTEX, VEIL_FRAGMENT, VEIL_VERTEX } from './rainShaders'
import { mercator, type Spot } from './routeCorridor'
import type { RainSpot } from './routeWeather'
import { metresToPixels } from './scale'
import type { Coordinate } from './types'
import { moveWipers, Wipers } from './wipers'

/**
 * La lluvia: gotas que caen en el mundo y no sobre la pantalla, salpicaduras, la calzada mojada y, de lejos, la cortina
 * gris bajo las nubes en el sitio de la ruta en el que va a llover. Va por delante de las casas, que la tapan cuando están
 * más cerca, y por detrás de señales, flechas y nombres. Sin lluvia no dibuja ni pide nada.
 */

export interface Weather {
  /** Lo que llueve donde está el coche, de 0 a 1. */
  strength: number
  snow: boolean
  /** Hacia dónde sopla el viento, en metros por segundo. */
  wind: readonly [east: number, north: number]
  /** Lo mojado que está el suelo, de 0 a 1: también cuando acaba de escampar. */
  wetness: number
  /** Lo que lloverá en cada punto de la previsión cuando se pase por él, y lo que abarca cada uno. */
  spots: readonly RainSpot[]
  reachM: number
  /** El coche está en marcha, aunque sea parado en un semáforo. */
  driving: boolean
}

const DRY: Weather = { strength: 0, snow: false, wind: [0, 0], wetness: 0, spots: [], reachM: 1, driving: false }

/** Más lejos no se ven gotas sueltas: solo la cortina. */
const DROPS_ZOOM = [12.6, 13.6] as const
const NO_SPLASH_M = 420
/** Con la inclinación de conducir no se ve el fondo. */
const SHEETS_PITCH = 62
/** Lo que se tarda en pasar de una fuerza a otra. */
const EASE_S = 2.5
/** Con el coche quieto el mapa no se mueve: la lluvia pide sus propias imágenes, a este ritmo. */
const OWN_FRAME_MS = 34
/** En pausa sigue lloviendo un rato y luego se queda la imagen quieta, sin gotas en el aire. */
const PAUSED_S = 20
const LONGEST_DT = .1
/** Trozo de calzada mojada que se prepara, y cada cuánto se rehace. */
const ROAD = { behindM: 60, stepM: 7, renewM: 25, renewMs: 1_500, rightM: 2.1, halfM: 4.6, wideM: 7.5 }
const ROAD_STRIDE = 5
/** Lo que tapa un kilómetro de lluvia fuerte. */
const PER_KM = .75

const clamp = (value: number, from: number, to: number) => Math.min(to, Math.max(from, value))
const smooth = (from: number, to: number, value: number) => { const t = clamp((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t) }
const blend = (a: Rgb, b: Rgb, amount: number) => a.map((part, index) => part + (b[index] - part) * amount) as [number, number, number]
const calm = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

interface PathPoint { coordinate: Coordinate; distanceM: number; roadClass?: string }

interface Programs { beads: Program; drops: Program; splashes: Program; road: Program; veil: Program; sheets: Program }

export class RainLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  readonly id: string
  private map: MapLibreMap | null = null
  private programs: Programs | null = null
  private empty: WebGLVertexArrayObject | null = null
  private seeds: { vertices: WebGLVertexArrayObject; buffer: WebGLBuffer } | null = null
  private road: { vertices: WebGLVertexArrayObject; buffer: WebGLBuffer } | null = null
  private light: LandscapeLight | null = null
  private weather = DRY
  /** Lo que había que ver la última vez que se pidió una imagen. */
  private asked = ''
  private inside = false
  /** Lo que se ve ahora, que va con retraso respecto a lo que toca. */
  private strength = 0
  private wetness = 0
  private falling = 1
  private motion = new RainMotion()
  private wipers = new Wipers()
  private before: { centre: Spot; camera: Vec3; car: Vec3; at: number } | null = null
  private turn = 0
  private pausedAt: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private ownFrame = false
  private path: { points: readonly PathPoint[]; places: Spot[] } = { points: [], places: [] }
  private strip = { origin: { x: 0, y: 0 }, count: 0, at: { x: 0, y: 0 }, time: Number.NEGATIVE_INFINITY, reachM: 0 }
  private plane: Vec3 = [0, 0, 0]
  private planeAt = { x: Number.NaN, y: Number.NaN, time: 0 }

  constructor(id: string) {
    this.id = id
  }

  setLight(light: LandscapeLight): void {
    this.light = light
  }

  setInside(inside: boolean): void {
    this.inside = inside
    this.park()
    this.strip.time = Number.NEGATIVE_INFINITY
  }

  private park(): void {
    this.wipers.park()
    moveWipers(0)
  }

  setRoute(points: readonly PathPoint[]): void {
    this.path = { points, places: points.map(({ coordinate }) => mercator(coordinate)) }
    this.strip.time = Number.NEGATIVE_INFINITY
  }

  setWeather(weather: Weather): void {
    const { driving } = this.weather
    this.weather = weather
    if (weather.driving) this.pausedAt = null
    else if (driving || this.pausedAt === null) this.pausedAt = performance.now()
    // Con el mapa quieto nadie más pediría la imagen en la que empieza a llover; pero solo si hay algo nuevo que ver.
    const tenth = (value: number) => Math.round(value * 20)
    const look = [tenth(weather.strength), tenth(weather.wetness), weather.snow, weather.driving, ...weather.spots.map((spot) => tenth(spot.strength))].join()
    if (look !== this.asked && !this.idle) this.map?.triggerRepaint()
    this.asked = look
  }

  /** Ni llueve, ni está mojado, ni se ve llover: no hay nada que hacer. */
  private get idle(): boolean {
    const { strength, wetness, spots } = this.weather
    return Math.max(strength, wetness, this.strength, this.wetness) < .004 && !spots.some((spot) => spot.strength > 0)
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    try {
      this.programs = {
        drops: compile(gl, DROP_VERTEX, DROP_FRAGMENT), splashes: compile(gl, SPLASH_VERTEX, SPLASH_FRAGMENT), road: compile(gl, ROAD_VERTEX, ROAD_FRAGMENT),
        veil: compile(gl, VEIL_VERTEX, VEIL_FRAGMENT), beads: compile(gl, beadVertex(), BEAD_FRAGMENT), sheets: compile(gl, SHEET_VERTEX, SHEET_FRAGMENT),
      }
    } catch (error) {
      // Se conduce igual sin verla: la luz y la etiqueta siguen diciendo que llueve.
      console.warn('[Lluvia]', error)
      return
    }
    this.empty = gl.createVertexArray()
    const attributes = (stride: number, divisor: number, ...sizes: number[]) => {
      const [vertices, buffer] = [gl.createVertexArray(), gl.createBuffer()]
      gl.bindVertexArray(vertices)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      sizes.reduce((offset, size, location) => {
        gl.enableVertexAttribArray(location)
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4)
        gl.vertexAttribDivisor(location, divisor)
        return offset + size
      }, 0)
      return { vertices, buffer }
    }
    this.seeds = attributes(4, 1, 4)
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({ length: MOST_DROPS * 4 }, () => Math.random()), gl.STATIC_DRAW)
    this.road = attributes(ROAD_STRIDE, 0, 3, 2)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.strip.time = Number.NEGATIVE_INFINITY
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    for (const { program } of Object.values(this.programs ?? {}) as Program[]) gl.deleteProgram(program)
    for (const drawn of [this.seeds, this.road]) if (drawn) { gl.deleteVertexArray(drawn.vertices); gl.deleteBuffer(drawn.buffer) }
    gl.deleteVertexArray(this.empty)
    this.forget()
  }

  /** La tarjeta gráfica se ha reiniciado: lo que tenía guardado ya no existe. */
  forget(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.map = this.programs = this.empty = this.seeds = this.road = this.timer = this.before = null
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData, farZ, fov }: CustomRenderMethodInput): void {
    const { map, programs, light, weather } = this
    if (!map || !programs || !light) return
    if (this.idle || (defaultProjectionData.projectionTransition ?? 0) > .01) {
      this.before = null
      this.park()
      return
    }

    const now = performance.now()
    const dt = this.before ? Math.min(LONGEST_DT, (now - this.before.at) / 1000) : 0
    // Con poco movimiento no hay gotas en el aire, pero sí cielo cerrado y suelo mojado.
    const still = calm()
    const paused = this.pausedAt !== null && now - this.pausedAt > PAUSED_S * 1000
    const ease = 1 - Math.exp(-dt / EASE_S)
    this.strength += (weather.strength - this.strength) * ease
    this.wetness = wetter(this.wetness, weather.wetness, dt)
    this.falling = clamp(this.falling + (paused || still ? -dt / 2 : dt / 2), 0, 1)
    if (weather.strength === 0 && this.strength < .004) this.strength = 0

    const zoom = map.getZoom()
    const { lng, lat } = map.getCenter()
    const centre = mercator([lng, lat])
    const worldM = 40_075_016.7 * Math.cos(lat * Math.PI / 180)
    const matrix = areaMatrix(defaultProjectionData.mainMatrix as ArrayLike<number>, centre, 1 / worldM, 1 / worldM)
    const camera = cameraOf(matrix)
    const target: Vec3 = [0, 0, map.getCenterElevation() || 0]
    const reachM = Math.hypot(...target.map((value, axis) => value - camera[axis]))
    const ahead = target.map((value, axis) => (value - camera[axis]) / reachM) as Vec3
    // Unidades de la matriz por metro: las de la distancia a la que mira la cámara.
    const unit = metresToPixels(1, zoom, lat)
    const { canvas } = gl
    const screen: Vec3 = [canvas.width / 2, canvas.height / 2, canvas.height / 2 / Math.tan(fov / 2)]
    const night = Math.min(1, light.litWindows / NIGHT_WINDOWS)
    const level = mapQuality(map).level()
    const amount = rainAmount(this.strength, level)
    const near = this.strength * smooth(DROPS_ZOOM[0], DROPS_ZOOM[1], zoom)

    const sizeM = cubeSize(reachM, this.inside)
    const cube = camera.map((value, axis) => value + ahead[axis] * sizeM * .47) as Vec3
    const groundM = this.inside ? 34 : Math.min(140, reachM * 1.1)
    if (dt > 0 || !this.before) {
      const last = this.before
      const shift: Vec3 = last ? [(centre.x - last.centre.x) * worldM, (centre.y - last.centre.y) * worldM, 0] : [0, 0, 0]
      const moved = last ? cube.map((value, axis) => value - last.camera[axis] + shift[axis]) as Vec3 : shift
      this.motion.step({ dt, sizeM, moved, car: shift, wind: [weather.wind[0], -weather.wind[1]], snow: weather.snow, timeS: now / 1000 }, groundM)
      this.before = { centre, camera: cube, car: shift, at: now }
    }

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)

    if (this.wetness > .01 && !weather.snow && reachM < 1_600) this.drawRoad(gl, programs.road, map, matrix, camera, centre, worldM, reachM, night)
    this.drawSheets(gl, programs.sheets, map, matrix, camera, centre, worldM, reachM, farZ / unit, fov, amount.sheets, now / 1000, night)

    if (near > .003) {
      // Lloviendo de verdad todo se ve algo más oscuro.
      gl.disable(gl.DEPTH_TEST)
      gl.useProgram(programs.veil.program)
      gl.uniform4f(programs.veil.at.u_colour, .13, .16, .19, .13 * near * (1 - .5 * night))
      gl.bindVertexArray(this.empty)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.enable(gl.DEPTH_TEST)
    }

    const shown = near > .003 ? this.falling * smooth(0, .12, near) : 0
    if (shown > 0 && this.seeds) {
      const drop = blend(blend([.86, .9, .93], light.horizon, .25), [.44, .5, .6], night)
      gl.bindVertexArray(this.seeds.vertices)
      if (amount.splashes && !weather.snow && reachM < NO_SPLASH_M) this.drawSplashes(gl, programs.splashes, map, matrix, centre, worldM, ahead, groundM, unit, screen, drop, shown, amount.splashes, now)
      const { program, at } = programs.drops
      const scale = sizeM / cubeSize(0, true)
      gl.useProgram(program)
      gl.uniformMatrix4fv(at.u_matrix, false, matrix)
      gl.uniform3fv(at.u_centre, cube)
      gl.uniform3fv(at.u_phase, this.motion.drops)
      gl.uniform3fv(at.u_trail, this.motion.trail)
      gl.uniform4f(at.u_size, sizeM, (weather.snow ? .026 : .005 + .0035 * this.strength) * scale, this.inside ? 1.3 : sizeM * .045, unit)
      gl.uniform3fv(at.u_screen, screen)
      gl.uniform1f(at.u_opacity, shown * (weather.snow ? .8 : .56 + .3 * this.strength) * (1 - .35 * night))
      gl.uniform3fv(at.u_colour, weather.snow ? blend([.96, .97, 1], [.55, .6, .7], night) : drop)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, amount.drops)
    }
    if (this.inside) {
      this.wipers.step(dt, this.falling > .5 ? this.strength : 0)
      moveWipers(this.wipers.angle)
      if (shown > 0 && this.seeds && !weather.snow) {
        const { wipers } = this
        const { program, at } = programs.beads
        gl.disable(gl.DEPTH_TEST)
        gl.useProgram(program)
        gl.uniform4f(at.u_wipe, wipers.phase, wipers.before, wipers.count, wipers.halfS)
        gl.uniform4f(at.u_glass, screen[2] / screen[0], screen[2] / screen[1], this.strength, now / 1000 % 3_600)
        gl.uniform3fv(at.u_screen, screen)
        gl.uniform1f(at.u_opacity, shown * .75 * (1 - .4 * night))
        gl.uniform3fv(at.u_colour, blend(blend([.9, .93, .95], light.horizon, .4), [.4, .46, .55], night))
        gl.bindVertexArray(this.seeds.vertices)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, amount.beads)
        gl.enable(gl.DEPTH_TEST)
      }
    }
    gl.bindVertexArray(null)
    gl.depthMask(true)
    this.askAgain(map, shown > 0 || this.wipers.moving || Math.abs(this.strength - weather.strength) > .004 || Math.abs(this.wetness - weather.wetness) > .01)
  }

  /** Si el mapa se mueve ya habrá otra imagen enseguida. Parado, la pide la lluvia, y solo mientras se la ve caer. */
  private askAgain(map: MapLibreMap, wanted: boolean): void {
    // Estas imágenes van despacio a propósito: que no se tomen por una tablet lenta.
    if (this.ownFrame) mapQuality(map).frame(performance.now(), true)
    this.ownFrame = false
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = wanted ? setTimeout(() => {
      this.timer = null
      this.ownFrame = true
      map.triggerRepaint()
    }, OWN_FRAME_MS) : null
  }

  /** El suelo cercano, como un plano: con él se sabe dónde salpica cada gota sin preguntar por todas. */
  private followGround(map: MapLibreMap, centre: Spot, worldM: number, x: number, y: number, groundM: number): void {
    const now = performance.now()
    const [atX, atY] = [centre.x * worldM + x, centre.y * worldM + y]
    if (Math.hypot(atX - this.planeAt.x, atY - this.planeAt.y) < groundM * .08 && now - this.planeAt.time < 700) return
    this.planeAt = { x: atX, y: atY, time: now }
    const away = groundM * .25
    const height = (dx: number, dy: number) => map.queryTerrainElevation(toCoordinate(centre, worldM, x + dx, y + dy)) ?? 0
    const [west, east, north, south] = [height(-away, 0), height(away, 0), height(0, -away), height(0, away)]
    this.plane = [(west + east + north + south) / 4, (east - west) / (2 * away), (south - north) / (2 * away)]
  }

  private drawSplashes(gl: WebGL2RenderingContext, { program, at }: Program, map: MapLibreMap, matrix: Float32Array<ArrayBuffer>, centre: Spot, worldM: number, ahead: Vec3, groundM: number, unit: number, screen: Vec3, colour: readonly number[], shown: number, count: number, now: number): void {
    // Desde el asiento, delante del capó; si no, alrededor del coche.
    const flat = Math.hypot(ahead[0], ahead[1]) || 1
    const back = this.inside ? -44 : 0
    const [x, y] = [ahead[0] / flat * back, ahead[1] / flat * back]
    this.followGround(map, centre, worldM, x, y, groundM)
    gl.useProgram(program)
    gl.uniformMatrix4fv(at.u_matrix, false, matrix)
    gl.uniform2f(at.u_phase, this.motion.ground[0], this.motion.ground[1])
    gl.uniform4f(at.u_place, x, y, groundM, now / 1000 % 3_600)
    gl.uniform3fv(at.u_plane, this.plane)
    gl.uniform3f(at.u_size, (this.inside ? .11 : .3) * (.8 + .4 * this.strength), unit, Math.max(.08, -ahead[2]))
    gl.uniform3fv(at.u_screen, screen)
    gl.uniform1f(at.u_opacity, shown * (.45 + .3 * this.strength))
    gl.uniform3fv(at.u_colour, colour)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
  }

  /** La cinta de calzada que va por delante, a la altura del terreno. */
  private layRoad(gl: WebGL2RenderingContext, map: MapLibreMap, centre: Spot, worldM: number, reachM: number): void {
    const { points, places } = this.path
    const { strip, road } = this
    const now = performance.now()
    const movedM = Math.hypot(centre.x - strip.at.x, centre.y - strip.at.y) * worldM
    if (!road || (movedM < Math.max(ROAD.renewM, reachM * .06) && now - strip.time < ROAD.renewMs && Math.abs(reachM - strip.reachM) < strip.reachM * .3)) return
    strip.at = centre
    strip.time = now
    strip.reachM = reachM
    strip.origin = centre
    strip.count = 0
    let nearest = 0
    let gap = Number.POSITIVE_INFINITY
    places.forEach(({ x, y }, index) => {
      const away = (x - centre.x) ** 2 + (y - centre.y) ** 2
      if (away < gap) { gap = away; nearest = index }
    })
    // Fuera de la ruta no se sabe por qué calle se va.
    if (!places.length || Math.sqrt(gap) * worldM > 150) return
    const fromM = points[nearest].distanceM - ROAD.behindM - (this.inside ? 60 : reachM * .5)
    const toM = points[nearest].distanceM + this.roadReach(reachM)
    const stepM = Math.max(ROAD.stepM, reachM * .03)
    const data: number[] = []
    let lastM = Number.NEGATIVE_INFINITY
    const add = (place: Spot, coordinate: Coordinate, eastward: number, southward: number, distanceM: number, roadClass: string | undefined) => {
      const half = roadClass === 'motorway' ? ROAD.wideM : ROAD.halfM
      const height = (map.queryTerrainElevation([...coordinate]) ?? 0) + .05
      const [x, y] = [(place.x - centre.x) * worldM, (place.y - centre.y) * worldM]
      // El coche va por su carril: el eje de la calzada queda a su izquierda.
      for (const side of [-1, 1]) {
        const across = side * half - ROAD.rightM
        data.push(x - southward * across, y + eastward * across, height, side, distanceM % 10_000)
      }
      lastM = distanceM
    }
    for (let index = 1; index < points.length; index += 1) {
      const [from, to] = [points[index - 1], points[index]]
      if (to.distanceM < fromM || from.distanceM > toM) continue
      const [a, b] = [places[index - 1], places[index]]
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const [eastward, southward] = [(b.x - a.x) / length, (b.y - a.y) / length]
      const pieces = Math.max(1, Math.ceil((to.distanceM - from.distanceM) / stepM))
      for (let piece = 0; piece < pieces; piece += 1) {
        const amount = piece / pieces
        const distanceM = from.distanceM + (to.distanceM - from.distanceM) * amount
        if (distanceM < fromM || distanceM > toM || distanceM - lastM < stepM * .3) continue
        const coordinate: Coordinate = [from.coordinate[0] + (to.coordinate[0] - from.coordinate[0]) * amount, from.coordinate[1] + (to.coordinate[1] - from.coordinate[1]) * amount]
        add({ x: a.x + (b.x - a.x) * amount, y: a.y + (b.y - a.y) * amount }, coordinate, eastward, southward, distanceM, to.roadClass)
      }
    }
    strip.count = data.length / ROAD_STRIDE
    gl.bindBuffer(gl.ARRAY_BUFFER, road.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
  }

  private readonly roadReach = (reachM: number) => this.inside ? 260 : clamp(reachM * 2.6, 220, 1_800)

  private drawRoad(gl: WebGL2RenderingContext, { program, at }: Program, map: MapLibreMap, matrix: Float32Array<ArrayBuffer>, camera: Vec3, centre: Spot, worldM: number, reachM: number, night: number): void {
    this.layRoad(gl, map, centre, worldM, reachM)
    const { strip, road, light } = this
    if (!road || !light || strip.count < 4) return
    // La cinta se hizo respecto a otro punto: se corre lo que el mapa ha avanzado desde entonces.
    const [x, y] = [(strip.origin.x - centre.x) * worldM, (strip.origin.y - centre.y) * worldM]
    const moved = new Float32Array(matrix)
    for (let row = 0; row < 4; row += 1) moved[12 + row] += matrix[row] * x + matrix[4 + row] * y
    gl.useProgram(program)
    gl.uniformMatrix4fv(at.u_matrix, false, moved)
    gl.uniform3f(at.u_camera, camera[0] - x, camera[1] - y, camera[2])
    gl.uniform1f(at.u_lift, this.inside ? .97 : .985)
    gl.uniform3fv(at.u_colour, blend(light.horizon, light.sky, .25))
    gl.uniform3f(at.u_wet, this.wetness, this.roadReach(reachM) + (this.inside ? 0 : reachM), night)
    gl.bindVertexArray(road.vertices)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, strip.count)
  }

  private drawSheets(gl: WebGL2RenderingContext, { program, at }: Program, map: MapLibreMap, matrix: Float32Array<ArrayBuffer>, camera: Vec3, centre: Spot, worldM: number, reachM: number, farM: number, fov: number, count: number, timeS: number, night: number): void {
    const { weather: { spots, reachM: spread }, light } = this
    if (!light || map.getPitch() < SHEETS_PITCH || !spots.length) return
    const near = spots.slice(0, MOST_SPOTS).map(({ coordinate, strength }) => {
      const { x, y } = mercator(coordinate)
      return [(x - centre.x) * worldM, (y - centre.y) * worldM, strength] as const
    })
    const nearM = this.inside ? 320 : Math.max(500, reachM * 1.1)
    // Lo que va más allá se dibuja justo delante de las montañas, que si no lo taparían.
    const limitM = this.inside ? Math.min(2_700, Math.max(1_400, light.visibilityM * .93)) : farM * .8
    const radii = sheetRadii(nearM, 15_000, count)
    const { width, height } = gl.canvas
    const half = Math.atan(Math.tan(fov / 2) * width / height / Math.max(.2, Math.sin(Math.min(90, map.getPitch()) * Math.PI / 180))) * 1.12
    const bearing = map.getBearing() * Math.PI / 180
    // Sin saltos al pasar por el sur: el dibujo de la cortina depende del ángulo.
    this.turn = bearing + Math.round((this.turn - bearing) / (2 * Math.PI)) * 2 * Math.PI
    const looked = [-1, -.5, 0, .5, 1].flatMap((side) => radii.map((radius) => densityAt(near, camera[0] + Math.sin(this.turn + side * half) * radius, camera[1] - Math.cos(this.turn + side * half) * radius, spread)))
    if (Math.max(...looked) < .02) return
    const alphas = sheetAlpha(radii, PER_KM)
    gl.useProgram(program)
    gl.uniformMatrix4fv(at.u_matrix, false, matrix)
    gl.uniform3fv(at.u_camera, camera)
    gl.uniform2fv(at.u_sheets, new Float32Array(radii.flatMap((radius, index) => [radius, alphas[index]])))
    gl.uniform3fv(at.u_spots, new Float32Array(near.flat()))
    gl.uniform1i(at.u_count, near.length)
    gl.uniform4f(at.u_view, this.turn, Math.min(half, 1.5), spread, limitM)
    gl.uniform1f(at.u_floor, map.getCenterElevation() || 0)
    gl.uniform1f(at.u_time, timeS % 10_000)
    gl.uniform3fv(at.u_rain, blend(blend(light.horizon, light.sky, .45), [.33, .38, .42], .72 * (1 - night)))
    gl.uniform3fv(at.u_cloud, night > .5 ? [.07, .09, .12] : blend(light.sky, [.22, .26, .3], .8))
    gl.bindVertexArray(this.empty)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, SHEET_VERTICES, count)
  }
}

/** De metros alrededor del centro a coordenadas. */
function toCoordinate(centre: Spot, worldM: number, x: number, y: number): [number, number] {
  const [east, south] = [centre.x + x / worldM, centre.y + y / worldM]
  return [east * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * south))) * 180 / Math.PI]
}
