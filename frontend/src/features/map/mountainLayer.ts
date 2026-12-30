import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl'
import { boxInView, hazeRange } from './buildingLayer'
import { areaMatrix, cameraOf, compile, type Program } from './buildingProgram'
import { mapQuality } from './drawQuality'
import { NIGHT_WINDOWS, type LandscapeLight, type Rgb } from './landscapeLight'
import { dropAt, PIECE_FIELDS, PLACE_BYTES, REACH_M, RENEW_M, UNDER_CLOSE, type Zone } from './mountainMesh'
import { CURTAIN_FRAGMENT, CURTAIN_VERTEX, MOUNTAIN_VERTEX, mountainFragment } from './mountainShaders'
import type { MountainGrid, ReliefReply, ReliefRequest, ReliefSources } from './reliefMessages'
import { createNoise, NOISE_SIZE, noiseBytes } from './reliefNoise'
import { WORLD_M } from './reliefPaint'
import { mercator } from './routeCorridor'
import { metresToPixels } from './scale'
import { horizonAt } from './skyLayer'

/**
 * Las montañas del horizonte: las de verdad, en su sitio y con su altura. MapLibre deja de dibujar terreno a pocos
 * kilómetros; esta capa pone detrás de todo el relieve de los alrededores hasta donde alcanza la vista.
 */

/** Desde dentro del coche, a partir de aquí MapLibre dibuja el terreno tan basto que ya mandan estas montañas. */
const SEAT_REACH_M = 3_000
/** Fuera del coche, hasta casi el fondo de lo que dibuja MapLibre. */
const FAR_PART = .9
/** El cambio de uno a otro se reparte en este tramo, corto: la loma o el bloque de pisos que caiga dentro sale a puntos, y en marcha centellean. */
const MELT = .985
const SEAT_MELT = .97
/** Lo que asoma una montaña por encima del horizonte, en mitades de pantalla: con él fuera ya no se ve ninguna. */
const ABOVE = .45
const LOWEST_ZOOM = 11.5
/** Hasta aquí no hay bruma ni con niebla cerrada, y MapLibre sigue mandando: la ruta tiene que verse entera. */
const CLEAR_ROAD_M = 1_500
const RETRY_MS = [15_000, 60_000, 240_000] as const

interface Drawable {
  vertices: WebGLVertexArrayObject
  buffers: WebGLBuffer[]
  colours: WebGLTexture
  shapes: WebGLTexture
  pieces: Float32Array
  stepM: number
  half: number
  under: number
}

interface Scene {
  zone: Zone
  grids: Drawable[]
}

export class MountainLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  readonly id: string
  /** Ya se ven, o han dejado de poder verse: la bruma de cerca depende de ello. */
  onChange: () => void = () => undefined
  private readonly sources: () => ReliefSources | null
  private map: MapLibreMap | null = null
  private gl: WebGL2RenderingContext | null = null
  private programs: { fine: Program; plain: Program; curtain: Program } | null = null
  private noise: WebGLTexture | null = null
  private empty: WebGLVertexArrayObject | null = null
  private light: LandscapeLight | null = null
  private photo = false
  private scene: Scene | null = null
  private worker: Worker | null = null
  /** Lo que queda por subir a la tarjeta, un paso por imagen. */
  private steps: (() => void)[] = []
  private failures = 0
  private retryAt = 0

  constructor(id: string, sources: () => ReliefSources | null) {
    this.id = id
    this.sources = sources
  }

  /** Hay montañas que enseñar. */
  get ready(): boolean {
    return this.scene !== null && this.programs !== null
  }

  setLight(light: LandscapeLight): void {
    this.light = light
    this.map?.triggerRepaint()
  }

  /** Se está viendo la foto del satélite, más oscura que los colores del mapa. */
  setPhoto(photo: boolean): void {
    this.photo = photo
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    this.gl = gl
    try {
      this.programs = { fine: compile(gl, MOUNTAIN_VERTEX, mountainFragment(true)), plain: compile(gl, MOUNTAIN_VERTEX, mountainFragment(false)), curtain: compile(gl, CURTAIN_VERTEX, CURTAIN_FRAGMENT) }
    } catch (error) {
      console.warn('[Montañas]', error)
      return
    }
    this.empty = gl.createVertexArray()
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.drop(this.scene)
    for (const { program } of Object.values(this.programs ?? {})) gl.deleteProgram(program)
    gl.deleteTexture(this.noise)
    gl.deleteVertexArray(this.empty)
    this.forget()
  }

  /** La tarjeta gráfica se ha reiniciado: lo que tenía guardado ya no existe. */
  forget(): void {
    this.worker?.terminate()
    this.map = this.gl = this.programs = this.noise = this.empty = this.scene = this.worker = null
    this.steps = []
  }

  private drop(scene: Scene | null): void {
    for (const { vertices, buffers, colours, shapes } of scene?.grids ?? []) {
      this.gl?.deleteVertexArray(vertices)
      buffers.forEach((buffer) => this.gl?.deleteBuffer(buffer))
      this.gl?.deleteTexture(colours)
      this.gl?.deleteTexture(shapes)
    }
  }

  /** Se piden al llegar a un sitio y al alejarse unos kilómetros. El proceso solo vive mientras las hace. */
  private want(map: MapLibreMap): void {
    if (this.worker || this.steps.length || performance.now() < this.retryAt || typeof OffscreenCanvas === 'undefined') return
    const { lng, lat } = map.getCenter()
    if (this.scene) {
      const { zone: { centre, worldM } } = this.scene
      const { x, y } = mercator([lng, lat])
      if (Math.hypot(x - centre.x, y - centre.y) * worldM < RENEW_M) return
    }
    const sources = this.sources()
    if (!sources) return
    const done = () => { this.worker?.terminate(); this.worker = null }
    const fail = (reason: string) => {
      done()
      this.retryAt = performance.now() + RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)]
      this.failures += 1
      console.warn('[Montañas]', reason)
    }
    try {
      this.worker = new Worker(new URL('./reliefWorker.ts', import.meta.url), { type: 'module' })
    } catch (error) {
      return fail(String(error))
    }
    this.worker.onerror = (event) => { event.preventDefault(); fail(event.message) }
    this.worker.onmessage = ({ data }: MessageEvent<ReliefReply>) => {
      if (data.type === 'no-mountains') return fail(data.reason)
      if (data.type !== 'mountains') return
      done()
      this.failures = 0
      this.receive(data.zone, [data.wide, data.close])
      map.triggerRepaint()
    }
    const request: ReliefRequest = { type: 'mountains', coordinate: [lng, lat], sources }
    this.worker.postMessage(request)
  }

  /** Subirlo todo de golpe daría un tirón: cada cosa, en una imagen. Lo de antes se ve hasta que está completo. */
  private receive(zone: Zone, grids: readonly MountainGrid[]): void {
    const { gl } = this
    if (!gl) return
    const ready: Drawable[] = []
    for (const [index, { grid, places, indices, pieces, colours, shapes, pixels }] of grids.entries()) {
      const part = {} as Drawable
      this.steps.push(() => {
        const vertices = gl.createVertexArray()
        const [points, order] = [gl.createBuffer(), gl.createBuffer()]
        gl.bindVertexArray(vertices)
        gl.bindBuffer(gl.ARRAY_BUFFER, points)
        gl.bufferData(gl.ARRAY_BUFFER, places, gl.STATIC_DRAW)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order)
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
        gl.enableVertexAttribArray(0)
        gl.vertexAttribPointer(0, 4, gl.UNSIGNED_SHORT, false, PLACE_BYTES, 0)
        gl.bindVertexArray(null)
        gl.bindBuffer(gl.ARRAY_BUFFER, null)
        Object.assign(part, { vertices, buffers: [points, order], pieces, stepM: grid.step * zone.worldM, half: grid.cells / 2, under: index === 0 ? UNDER_CLOSE + 4 : 0 })
      })
      this.steps.push(() => { part.colours = this.picture(gl, colours, pixels, gl.CLAMP_TO_EDGE) })
      this.steps.push(() => { part.shapes = this.picture(gl, shapes, pixels, gl.CLAMP_TO_EDGE); ready.push(part) })
    }
    this.steps.push(() => {
      this.drop(this.scene)
      this.scene = { zone, grids: ready }
      // Cambiar la bruma toca el estilo, y eso no se puede hacer a mitad de una imagen.
      queueMicrotask(() => this.onChange())
    })
  }

  private picture(gl: WebGL2RenderingContext, pixels: Uint8Array<ArrayBuffer>, size: number, wrap: number): WebGLTexture {
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.generateMipmap(gl.TEXTURE_2D)
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    // El suelo se ve muy de lado: sin esto queda borroso.
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number))
    return texture
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData, projectionMatrix, nearZ, farZ, fov }: CustomRenderMethodInput): void {
    const { map, programs, light } = this
    if (!map || !programs || !light) return
    if ((defaultProjectionData.projectionTransition ?? 0) > .01 || map.getZoom() < LOWEST_ZOOM || map.getPitch() < 45 || !map.getTerrain()) return
    const main = defaultProjectionData.mainMatrix as ArrayLike<number>
    if (!(horizonAt(main, map.getBearing())[1] - ABOVE < 1)) return
    const seat = map.getPitch() > 85
    // Cuántas unidades de la matriz son un metro: las de la distancia a la que mira la cámara.
    const unit = metresToPixels(1, map.getZoom(), map.getCenter().lat)
    this.want(map)
    this.steps.shift()?.()
    if (this.steps.length) map.triggerRepaint()
    const { scene } = this
    if (!scene) return
    this.noise ??= this.picture(gl, noiseBytes(createNoise()), NOISE_SIZE, gl.REPEAT)

    const { zone: { centre, worldM } } = scene
    const perMetre = 1 / worldM
    const matrix = areaMatrix(main, centre, perMetre, perMetre)
    const camera = cameraOf(matrix)
    const { distancePx } = hazeRange(map, { nearZ, fov })
    // Con niebla se empieza antes: MapLibre a ras de suelo apenas nubla, y el fondo se veía como en un día claro.
    const reachM = Math.min(farZ * FAR_PART / unit, seat ? Math.min(SEAT_REACH_M, Math.max(CLEAR_ROAD_M, light.visibilityM)) : Number.POSITIVE_INFINITY)
    const fromM = reachM * (seat ? SEAT_MELT : MELT)
    const night = Math.min(1, light.litWindows / NIGHT_WINDOWS)
    const program = mapQuality(map).level() >= 2 ? programs.fine : programs.plain
    const { at } = program

    gl.useProgram(program.program)
    gl.uniform1i(at.u_colours, 0)
    gl.uniform1i(at.u_shapes, 1)
    gl.uniform1i(at.u_noise, 2)
    gl.uniformMatrix4fv(at.u_matrix, false, matrix)
    gl.uniform3fv(at.u_camera, camera)
    gl.uniform3f(at.u_from, Math.min(distancePx, reachM * unit) * .3, reachM * unit, reachM)
    gl.uniform3fv(at.u_sun, light.sun)
    gl.uniform3fv(at.u_sunColour, light.sunColour)
    gl.uniform3fv(at.u_skyLight, light.skyLight)
    gl.uniform3fv(at.u_groundLight, light.groundLight)
    gl.uniform3fv(at.u_water, light.water)
    // El aire de lejos azulea, salvo con niebla.
    gl.uniform4f(at.u_air, ...blend(light.haze, light.sky, (.42 - .22 * night) * Math.min(1, Math.max(0, light.visibilityM / CLEAR_ROAD_M - 1))), Math.min(fromM, Math.max(CLEAR_ROAD_M, light.visibilityM * .25)))
    gl.uniform4f(at.u_horizon, ...light.horizon, light.visibilityM)
    gl.uniform2f(at.u_night, night, light.litWindows * 2.4)
    gl.uniform3fv(at.u_tint, this.photo ? [.5, .58, .54] : [1, 1, 1])
    // Las repeticiones de todos los dibujos caben un número entero de veces en este tramo.
    gl.uniform2f(at.u_noiseAt, centre.x * WORLD_M % 1_043_100, centre.y * WORLD_M % 1_043_100)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.noise)
    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.frontFace(gl.CCW)
    for (const grid of [...scene.grids].reverse()) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, grid.colours)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, grid.shapes)
      gl.uniform3f(at.u_grid, grid.stepM, grid.half, grid.under)
      gl.bindVertexArray(grid.vertices)
      for (const [from, count] of visibleRuns(grid, matrix, camera, fromM)) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, from * 4)
    }
    gl.disable(gl.CULL_FACE)
    gl.activeTexture(gl.TEXTURE0)

    gl.useProgram(programs.curtain.program)
    gl.uniform4f(programs.curtain.at.u_depth, -projectionMatrix[10], projectionMatrix[14], fromM * unit, reachM * unit)
    gl.colorMask(false, false, false, false)
    gl.depthFunc(gl.ALWAYS)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
    gl.colorMask(true, true, true, true)
    gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.BLEND)
  }
}

const blend = (a: Rgb, b: Rgb, amount: number) => a.map((part, index) => part + (b[index] - part) * amount) as [number, number, number]

/** Qué trozos se ven, juntando los que van seguidos. Sobran los que MapLibre tapa del todo con su terreno. */
export function visibleRuns({ pieces, stepM, half }: Pick<Drawable, 'pieces' | 'stepM' | 'half'>, matrix: ArrayLike<number>, [x, y]: readonly number[], nearM: number): [from: number, count: number][] {
  const runs: [number, number][] = []
  for (let at = 0; at < pieces.length; at += PIECE_FIELDS) {
    const [from, count, minX, minY, maxX, maxY, minZ, maxZ] = pieces.subarray(at, at + PIECE_FIELDS)
    if (!count) continue
    const [west, north, east, south] = [(minX - half) * stepM, (minY - half) * stepM, (maxX - half) * stepM, (maxY - half) * stepM]
    const farthest = Math.hypot(Math.max(x - west, east - x), Math.max(y - north, south - y))
    const nearest = Math.hypot(Math.max(0, west - x, x - east), Math.max(0, north - y, y - south))
    if (farthest < nearM || nearest > REACH_M * 1.02) continue
    if (!boxInView(matrix, west, north, east, south, minZ - dropAt(farthest) - 25, maxZ)) continue
    const last = runs[runs.length - 1]
    if (last && last[0] + last[1] === from) last[1] += count
    else runs.push([from, count])
  }
  return runs
}
