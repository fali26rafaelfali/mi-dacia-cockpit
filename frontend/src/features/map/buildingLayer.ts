import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl'
import { ACCENTS, SHEET_LAYERS } from './buildingLooks'
import type { BuildingReply, BuildingRequest } from './buildingMessages'
import { cameraOf, compile, type Program } from './buildingProgram'
import { BuildingRelief, type NearView } from './buildingRelief'
import { BUILDING_VERTEX, buildingFragment, DEPTH_FRAGMENT, DETAIL_PX, ROAD_REACH_M, SHADOW_FRAGMENT, SHADOW_VERTEX } from './buildingShaders'
import { CHUNKS, CHUNK_FIELDS, metresPerUnit, PLACE_STEPS, TILE_UNITS, VERTEX_BYTES } from './buildingShapes'
import { createDrawQuality, mapQuality } from './drawQuality'
import { HORIZON_BLEND, type LandscapeLight } from './landscapeLight'
import { mercator, RouteCorridor, type Spot } from './routeCorridor'
import { laneMeasures, metresToPixels } from './scale'
import type { Coordinate } from './types'

/**
 * Edificios con fachada. Un proceso aparte convierte las huellas de cada tesela en triángulos una sola
 * vez; aquí solo se elige qué trozos se ven y se le piden a la tarjeta gráfica.
 */

/** Los edificios vienen en las teselas de este zoom, y antes no se dibujan. */
const TILE_ZOOM = 14
const TILES = 2 ** TILE_ZOOM
/** Memoria de la tarjeta para teselas que ya no se ven, por si se vuelve. */
const SPARE_BYTES = 40_000_000
const SPARE_DETAILS = 48
/** Cada cuánto se mira si faltan teselas. */
const LOOK_EVERY_MS = 150
const RETRY_MS = 12_000
const GIVE_UP_AFTER = 4
const SHADOW_PX = .55
const MAX_REQUESTS = 3
const FLAT_GRID = 17
/** Aire entre el borde de la calzada pintada y las fachadas que la pisaban. */
const KERB_M = .5

export interface BuildingSource {
  /** Dirección de una tesela de edificios, o null si aún no se sabe. */
  tileUrl(x: number, y: number): string | null
  reliefUrl(x: number, y: number): string | null
  /** Apagados a propósito, por ejemplo con el 3D de Google. */
  hidden(): boolean
}

interface Drawable {
  vertices: WebGLVertexArrayObject
  buffers: WebGLBuffer[]
  count: number
  bytes: number
}

interface Tile {
  key: string
  x: number
  y: number
  state: 'pending' | 'ready' | 'failed'
  retryAt: number
  usedAt: number
  mesh: Drawable | null
  chunks: Float32Array
  /** A cuántos trozos queda la ruta de cada uno. */
  route: Uint8Array
  routeVersion: number
  details: Map<number, Drawable | 'pending'>
  matrix: Float32Array<ArrayBuffer>
  camera: Float32Array<ArrayBuffer>
}

/** Un trozo que toca dibujar en esta imagen. */
interface Part {
  tile: Tile
  start: number
  count: number
  extra: Drawable | null
  clear: boolean
  shadow: boolean
}

/** Distancia a la que mira la cámara y a la que queda el mar, en píxeles, y cuánta bruma hay con esta inclinación. */
export function hazeRange(map: MapLibreMap, { nearZ, fov }: Pick<CustomRenderMethodInput, 'nearZ' | 'fov'>): { distancePx: number; seaPx: number; hazy: number } {
  // MapLibre pone el plano cercano a una cincuentava parte del alto del mapa.
  const distancePx = nearZ * 25 / Math.tan(fov / 2)
  const pitch = map.getPitch()
  const heightPx = (map.getCenterElevation() || 0) * metresToPixels(1, map.getZoom(), map.getCenter().lat)
  return {
    distancePx,
    seaPx: Math.max(distancePx / 2, distancePx + heightPx / Math.cos(Math.min(pitch, 89) * Math.PI / 180)),
    // La misma cuenta que hace con el terreno: por debajo de 60 grados no hay bruma.
    hazy: Math.min(1, Math.max(0, (pitch - 60) / 10)),
  }
}

/** Matriz de MapLibre llevada a una tesela: posiciones en pasos y alturas en metros. */
export function tileMatrix(matrix: ArrayLike<number>, x: number, y: number, metreUp: number, out = new Float32Array(16)): Float32Array<ArrayBuffer> {
  const step = 1 / (TILES * TILE_UNITS * PLACE_STEPS)
  for (let row = 0; row < 4; row += 1) {
    out[row] = matrix[row] * step
    out[4 + row] = matrix[4 + row] * step
    out[8 + row] = matrix[8 + row] * metreUp
    out[12 + row] = matrix[row] * x / TILES + matrix[4 + row] * y / TILES + matrix[12 + row]
  }
  return out
}

/** ¿Se ve algo de esta caja? Se compara con los cuatro lados de la pantalla y con el plano de la cámara. */
export function boxInView(m: ArrayLike<number>, minX: number, minY: number, maxX: number, maxY: number, minZ: number, maxZ: number): boolean {
  for (let side = 0; side < 5; side += 1) {
    const row = side >> 1
    const sign = side === 4 ? 0 : side & 1 ? -1 : 1
    const a = m[3] + sign * m[row]
    const b = m[7] + sign * m[4 + row]
    const c = m[11] + sign * m[8 + row]
    const d = m[15] + sign * m[12 + row]
    if (a * (a > 0 ? maxX : minX) + b * (b > 0 ? maxY : minY) + c * (c > 0 ? maxZ : minZ) + d < 0) return false
  }
  return true
}

export class BuildingLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  readonly id: string
  /** Se llama una vez si no hay forma de dibujarlos: hay que volver a los de siempre. */
  onGiveUp: (reason: string) => void = () => undefined
  private readonly source: BuildingSource
  private readonly corridor = new RouteCorridor()
  private quality = createDrawQuality()
  private worker: Worker | null = null
  private map: MapLibreMap | null = null
  private gl: WebGL2RenderingContext | null = null
  private programs: { solid: Program; clear: Program; plain: Program; plainClear: Program; depth: Program; shadow: Program } | null = null
  private sheet: WebGLTexture | null = null
  /** Lo que ha mandado el proceso y aún no se ha subido a la tarjeta gráfica. */
  private inbox: BuildingReply[] = []
  private route: WebGLTexture | null = null
  private light: LandscapeLight | null = null
  private readonly tiles = new Map<string, Tile>()
  private lookedAt = Number.NEGATIVE_INFINITY
  private pending = 0
  private failures = 0
  private lastUpload = Number.NEGATIVE_INFINITY
  private parts: Part[] = []
  /** Se mira desde dentro del coche. */
  private inside = false
  private readonly relief = new BuildingRelief((request) => this.ask(request))

  constructor(id: string, source: BuildingSource) {
    this.id = id
    this.source = source
  }

  setRoute(route: readonly Coordinate[]): void {
    this.corridor.set(route)
    this.map?.triggerRepaint()
  }

  setLight(light: LandscapeLight): void {
    this.light = light
    this.map?.triggerRepaint()
  }

  /**
   * Desde dentro del coche los edificios no se transparentan: ni por tener la ruta detrás ni por estar cerca.
   * Solo se quita lo que pise la calzada de la ruta, que se dibuja más ancha de lo que es.
   */
  setInside(inside: boolean): void {
    if (this.inside === inside) return
    this.inside = inside
    this.map?.triggerRepaint()
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    this.gl = gl
    this.quality = mapQuality(map)
    const fragment = (corridor: boolean, plain: boolean) => compile(gl, BUILDING_VERTEX, buildingFragment({ corridor, plain }))
    try {
      this.programs = {
        solid: fragment(false, false), clear: fragment(true, false), plain: fragment(false, true), plainClear: fragment(true, true),
        depth: compile(gl, BUILDING_VERTEX, DEPTH_FRAGMENT), shadow: compile(gl, SHADOW_VERTEX, SHADOW_FRAGMENT),
      }
      this.startWorker()
    } catch (error) {
      // Se avisa en cuanto MapLibre termine de añadir la capa: aquí aún no se puede quitar.
      queueMicrotask(() => this.onGiveUp(String(error)))
      return
    }
  }

  /** Lo primero en cada imagen: MapLibre solo da por revuelto el estado de WebGL tras dibujar una capa propia. */
  private prepare(gl: WebGL2RenderingContext, map: MapLibreMap): void {
    if (!this.route) {
      this.route = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, this.route)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1))
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    }
    if (!this.sheet) this.uploadSheet(gl, null)
    // De uno en uno: subir varias teselas en la misma imagen daría un tirón.
    const reply = this.inbox.shift()
    if (reply) this.receive(gl, map, reply)
    if (this.inbox.length) map.triggerRepaint()
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    for (const tile of this.tiles.values()) this.drop(tile)
    for (const { program } of Object.values(this.programs ?? {})) gl.deleteProgram(program)
    gl.deleteTexture(this.sheet)
    gl.deleteTexture(this.route)
    this.relief.remove(gl)
    this.worker?.terminate()
    this.worker = null
    this.forget()
  }

  /** La tarjeta gráfica se ha reiniciado: lo que tenía guardado ya no existe. */
  forget(): void {
    this.tiles.clear()
    this.map = this.gl = this.programs = this.sheet = this.route = null
    this.pending = 0
    this.inbox = []
    this.relief.forget()
  }

  private startWorker(): void {
    this.worker ??= this.createWorker()
    const file = (name: string) => new URL(`${import.meta.env.BASE_URL}${name}`, location.href).href
    this.ask({ type: 'sheet', light: file('edificios-luz.webp'), kind: file('edificios-tipo.webp'), columns: 4, layers: SHEET_LAYERS })
  }

  private createWorker(): Worker {
    const worker = new Worker(new URL('./buildingWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<BuildingReply>) => {
      this.inbox.push(data)
      this.map?.triggerRepaint()
    }
    worker.onerror = (event) => { event.preventDefault(); this.onGiveUp(`El proceso de edificios ha fallado: ${event.message}`) }
    return worker
  }

  private ask(request: BuildingRequest): void {
    this.worker?.postMessage(request, 'grid' in request && request.grid ? [request.grid.buffer] : [])
  }

  private receive(gl: WebGL2RenderingContext, map: MapLibreMap, reply: BuildingReply): void {
    if (reply.type === 'sheet') return this.uploadSheet(gl, reply)
    if (reply.type === 'kit' || reply.type === 'picture' || reply.type === 'near' || reply.type === 'no-kit') return this.relief.receive(gl, reply)
    if (reply.type === 'failed') console.warn('[Edificios]', reply.reason)
    if (reply.key === null) return
    const tile = this.tiles.get(reply.key)
    if (reply.type === 'tile' || reply.type === 'failed') this.pending = Math.max(0, this.pending - 1)
    if (!tile) return
    this.lastUpload = performance.now()
    if (reply.type === 'tile') {
      this.drop(tile)
      this.failures = 0
      tile.state = 'ready'
      tile.mesh = this.upload(gl, reply.vertices, reply.indices)
      tile.chunks = reply.chunks
    } else if (reply.type === 'detail') tile.details.set(reply.chunk, this.upload(gl, reply.vertices, reply.indices))
    else if (reply.type === 'no-relief') this.request(tile, this.measureGround(map, tile))
    else if (reply.type === 'forgotten') {
      if (tile.state === 'ready') this.request(tile)
    } else {
      tile.state = 'failed'
      tile.retryAt = performance.now() + RETRY_MS
      this.failures += 1
      // Sin cobertura fallan también las del mapa: solo se abandona si nunca ha llegado ninguna.
      if (this.failures >= GIVE_UP_AFTER && navigator.onLine && ![...this.tiles.values()].some(({ state }) => state === 'ready')) queueMicrotask(() => this.onGiveUp(reply.reason))
    }
  }

  private upload(gl: WebGL2RenderingContext, vertices: ArrayBuffer, indices: Uint32Array): Drawable {
    const array = gl.createVertexArray()
    const [points, order] = [gl.createBuffer(), gl.createBuffer()]
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, points)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    for (const [location, size, type, offset] of [[0, 4, gl.SHORT, 0], [1, 2, gl.UNSIGNED_SHORT, 8], [2, 4, gl.UNSIGNED_BYTE, 12], [3, 4, gl.UNSIGNED_BYTE, 16]]) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, type, false, VERTEX_BYTES, offset)
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    return { vertices: array, buffers: [points, order], count: indices.length, bytes: vertices.byteLength + indices.byteLength }
  }

  private uploadSheet(gl: WebGL2RenderingContext, reply: Extract<BuildingReply, { type: 'sheet' }> | null): void {
    gl.deleteTexture(this.sheet)
    this.sheet = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.sheet)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    // Mientras no llegan los dibujos, o si no llegan, los edificios salen lisos con su color.
    const { pixels, size, layers } = reply ?? { pixels: new Uint8Array(SHEET_LAYERS * 4).map((_, index) => [199, 255, 0, 0][index % 4]), size: 1, layers: SHEET_LAYERS }
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, name, value)
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    // Paredes y tejados se ven muy de lado: sin esto de lejos quedan borrosos.
    if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number))
  }

  private drop(tile: Tile): void {
    const { gl } = this
    if (gl) for (const item of [tile.mesh, ...tile.details.values()]) {
      if (!item || item === 'pending') continue
      gl.deleteVertexArray(item.vertices)
      item.buffers.forEach((buffer) => gl.deleteBuffer(buffer))
    }
    tile.mesh = null
    tile.details.clear()
  }

  /** Alturas del terreno tomadas del propio mapa, para cuando el relieve de la tesela no se puede leer. */
  private measureGround(map: MapLibreMap, { x, y }: Tile): Float32Array {
    const grid = new Float32Array(FLAT_GRID * FLAT_GRID)
    for (let index = 0; index < grid.length; index += 1) {
      const place = new MercatorCoordinate((x + (index % FLAT_GRID + .5) / FLAT_GRID) / TILES, (y + (Math.floor(index / FLAT_GRID) + .5) / FLAT_GRID) / TILES)
      grid[index] = map.queryTerrainElevation(place.toLngLat()) ?? 0
    }
    return grid
  }

  private request(tile: Tile, grid?: Float32Array): void {
    const url = this.source.tileUrl(tile.x, tile.y)
    if (!url) return
    tile.state = 'pending'
    if (!grid) this.pending += 1
    this.ask({ type: 'tile', key: tile.key, x: tile.x, y: tile.y, url, reliefUrl: this.source.reliefUrl(tile.x, tile.y), grid })
  }

  /** Pide las teselas que hacen falta, las más cercanas primero, y suelta las que ya no. */
  private keepTiles(map: MapLibreMap, now: number): void {
    if (now - this.lookedAt < LOOK_EVERY_MS) return
    this.lookedAt = now
    for (const { canonical: { x, y } } of map.coveringTiles({ tileSize: 512, minzoom: TILE_ZOOM, maxzoom: TILE_ZOOM })) {
      const key = `${x}/${y}`
      let tile = this.tiles.get(key)
      if (!tile) {
        tile = { key, x, y, state: 'failed', retryAt: 0, usedAt: now, mesh: null, chunks: new Float32Array(0), route: new Uint8Array(64), routeVersion: -1, details: new Map(), matrix: new Float32Array(16), camera: new Float32Array(4) }
        this.tiles.set(key, tile)
      }
      tile.usedAt = now
      if (tile.state === 'failed' && now >= tile.retryAt && this.pending < MAX_REQUESTS) this.request(tile)
    }
    let spare = 0
    let details = 0
    for (const tile of [...this.tiles.values()].sort((a, b) => b.usedAt - a.usedAt)) {
      if (tile.usedAt === now) continue
      spare += tile.mesh?.bytes ?? 0
      details += tile.details.size
      if (tile.state === 'ready' && spare < SPARE_BYTES && details < SPARE_DETAILS) continue
      this.drop(tile)
      this.tiles.delete(tile.key)
    }
  }

  private nearView(map: MapLibreMap, distancePx: number, pixelsPerMetre: number, centre: Spot, metre: number, fov: number): NearView {
    const [bearing, pitch] = [map.getBearing() * Math.PI / 180, map.getPitch() * Math.PI / 180]
    const awayM = distancePx / pixelsPerMetre
    const { clientWidth, clientHeight } = map.getCanvas()
    const back = Math.sin(pitch) * awayM * metre
    return {
      eye: { x: centre.x - Math.sin(bearing) * back, y: centre.y + Math.cos(bearing) * back }, perMetre: metre,
      // El centro del mapa puede estar por encima o por debajo de la calle; unos metros no importan.
      heightM: Math.max(1, Math.cos(pitch) * awayM), bearing, pitch, sharp: distancePx * pixelsPerMetre,
      halfUp: fov / 2, halfAcross: Math.atan(Math.tan(fov / 2) * clientWidth / Math.max(1, clientHeight)),
    }
  }

  /** Qué trozos se ven, con cuánto detalle, y cuáles podrían tapar la ruta. */
  private plan(matrix: ArrayLike<number>, metreUp: number, pixelsPerMetre: number, distancePx: number): void {
    const { parts, corridor } = this
    parts.length = 0
    const level = this.quality.level()
    const full = TILE_UNITS * PLACE_STEPS
    for (const tile of this.tiles.values()) {
      if (!tile.mesh) continue
      const { matrix: m, camera, chunks } = tile
      tileMatrix(matrix, tile.x, tile.y, metreUp, m)
      if (!boxInView(m, 0, 0, full, full, -100, 4_000)) continue
      if (tile.routeVersion !== corridor.version) {
        tile.route = corridor.distances(tile.x, tile.y)
        tile.routeVersion = corridor.version
      }
      const step = metresPerUnit(tile.y, TILE_ZOOM) / PLACE_STEPS
      const [cx, cy, cz] = cameraOf(m)
      camera.set([cx * step, cy * step, cz, step])
      const chunkM = full / CHUNKS * step
      for (let chunk = 0; chunk < CHUNKS * CHUNKS; chunk += 1) {
        const at = chunk * CHUNK_FIELDS
        const count = chunks[at + 1]
        if (!count) continue
        const [minX, minY, maxX, maxY] = [chunks[at + 2] * PLACE_STEPS, chunks[at + 3] * PLACE_STEPS, chunks[at + 4] * PLACE_STEPS, chunks[at + 5] * PLACE_STEPS]
        const [minZ, maxZ] = [chunks[at + 6], chunks[at + 7]]
        if (!boxInView(m, minX, minY, maxX, maxY, minZ, maxZ)) continue
        const nearest = m[3] * (m[3] > 0 ? minX : maxX) + m[7] * (m[7] > 0 ? minY : maxY) + m[11] * minZ + m[15]
        const scale = pixelsPerMetre * distancePx / Math.max(nearest, distancePx * .2)
        let extra: Drawable | null = null
        if (level >= 2 && scale > DETAIL_PX[0]) {
          const known = tile.details.get(chunk)
          if (known && known !== 'pending') extra = known
          else if (!known) {
            tile.details.set(chunk, 'pending')
            this.ask({ type: 'detail', key: tile.key, chunk, y: tile.y })
          }
        }
        // Lo que tapa un edificio crece cuanto más tumbada va la vista: a lo lejos, varios trozos.
        const awayM = Math.hypot((minX + maxX) / 2 * step - camera[0], (minY + maxY) / 2 * step - camera[1])
        const hides = (maxZ - minZ) * awayM / Math.max(5, camera[2] - maxZ)
        const clear = this.inside ? tile.route[chunk] <= 1 : tile.route[chunk] <= 1 + Math.min(2, Math.ceil(hides / chunkM - .3)) || nearest < distancePx * .5
        parts.push({ tile, start: chunks[at], count, extra, clear, shadow: level >= 2 && scale > SHADOW_PX })
      }
    }
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData, farZ, nearZ, fov }: CustomRenderMethodInput): void {
    const { map, programs, light } = this
    if (!map || !programs) return
    this.prepare(gl, map)
    if (!light || this.source.hidden()) return
    const zoom = map.getZoom()
    if (zoom < TILE_ZOOM || (defaultProjectionData.projectionTransition ?? 0) > .01) return
    const now = performance.now()
    this.keepTiles(map, now)
    this.quality.frame(now, this.pending > 0 || this.relief.busy || now - this.lastUpload < 1_500)

    const { lng, lat } = map.getCenter()
    const centre = mercator([lng, lat])
    const metre = MercatorCoordinate.fromLngLat([lng, lat]).meterInMercatorCoordinateUnits()
    const pixelsPerMetre = 512 * 2 ** zoom * metre
    const { distancePx, seaPx, hazy } = hazeRange(map, { nearZ, fov })
    this.plan(defaultProjectionData.mainMatrix as ArrayLike<number>, metre, pixelsPerMetre, distancePx)
    if (!this.parts.length) return
    const { inside, relief } = this
    // El relieve es lo primero que se quita si la tablet no puede.
    const raised = this.quality.level() === 3
    if (raised) relief.want(gl, this.nearView(map, distancePx, pixelsPerMetre, centre, metre, fov), [...this.tiles.values()].filter(({ state }) => state === 'ready').map(({ key }) => key), now)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.route)
    const roadM = laneMeasures(lat).widthPx(zoom) * .58 / pixelsPerMetre
    const drawn = this.corridor.paint(centre, zoom, metre, roadM, inside ? ROAD_REACH_M : 0)
    if (drawn) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, drawn)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.sheet)

    const set = ({ program, at }: Program) => {
      gl.useProgram(program)
      gl.uniform1i(at.u_sheet, 0)
      gl.uniform1i(at.u_route, 1)
      gl.uniform3f(at.u_far, seaPx, farZ, hazy)
      gl.uniform3fv(at.u_sun, light.sun)
      gl.uniform3fv(at.u_sunColour, light.sunColour)
      gl.uniform3fv(at.u_skyLight, light.skyLight)
      gl.uniform3fv(at.u_groundLight, light.groundLight)
      gl.uniform3fv(at.u_accents, ACCENT_LIST)
      gl.uniform3fv(at.u_glass, [...light.glassDark, ...light.glassBright])
      gl.uniform1f(at.u_lit, light.litWindows)
      gl.uniform4f(at.u_haze, ...light.haze, hazy > 0 ? light.hazeStart : 9)
      gl.uniform4f(at.u_horizon, ...light.horizon, HORIZON_BLEND)
      gl.uniform1f(at.u_close, distancePx / pixelsPerMetre * .3)
      gl.uniform1f(at.u_road, inside ? roadM + KERB_M : 0)
      gl.uniform3fv(at.u_top, light.sky)
      const flat = Math.min(1.5, 1 / Math.tan(light.heightDeg * Math.PI / 180))
      const long = Math.hypot(light.sun[0], light.sun[1]) || 1
      gl.uniform2f(at.u_cast, -light.sun[0] / long * flat, -light.sun[1] / long * flat)
      gl.uniform1f(at.u_shadow, light.shadow)
    }
    const exaggeration = map.getTerrain()?.exaggeration ?? 0
    /** Dónde cae la cámara en el dibujo de la ruta. */
    const placeRoute = ({ at }: Program, eye: Spot) => {
      const { origin, size } = this.corridor
      gl.uniform3f(at.u_routeAt, (eye.x - origin.x) / size, (eye.y - origin.y) / size, metre / size)
    }
    const drawRelief = (pass: 'solid' | 'open') => { if (raised && relief.ready) relief.draw(gl, pass, defaultProjectionData.mainMatrix as ArrayLike<number>, metre, set, placeRoute, pixelsPerMetre * distancePx, exaggeration) }
    const draw = (program: Program, wanted: (part: Part) => boolean, details = true) => {
      const { at } = program
      let current: Tile | null = null
      let detailed: boolean | null = null
      let bound: WebGLVertexArrayObject | null = null
      const bind = (array: WebGLVertexArrayObject) => { if (bound !== array) { gl.bindVertexArray(array); bound = array } }
      for (const part of this.parts) {
        if (!wanted(part)) continue
        const { tile, extra } = part
        if (tile !== current) {
          current = tile
          gl.uniformMatrix4fv(at.u_matrix, false, tile.matrix)
          gl.uniform4fv(at.u_camera, tile.camera)
          placeRoute(program, { x: tile.x / TILES + tile.camera[0] * metre, y: tile.y / TILES + tile.camera[1] * metre })
          detailed = null
        }
        if (detailed !== !!extra) {
          detailed = !!extra
          gl.uniform3f(at.u_growth, exaggeration, detailed ? 1 : 0, pixelsPerMetre * distancePx)
        }
        bind(tile.mesh!.vertices)
        gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, part.start * 4)
        if (!extra || !details) continue
        bind(extra.vertices)
        gl.drawElements(gl.TRIANGLES, extra.count, gl.UNSIGNED_INT, 0)
      }
    }
    const { solid, clear } = this.quality.level() > 0 ? programs : { solid: programs.plain, clear: programs.plainClear }

    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.BLEND)
    if (light.shadow > 0 && this.parts.some(({ shadow }) => shadow)) {
      // Cada punto del suelo se oscurece una sola vez aunque caigan en él varias sombras.
      gl.depthMask(false)
      gl.disable(gl.CULL_FACE)
      gl.enable(gl.STENCIL_TEST)
      gl.stencilMask(255)
      gl.stencilFunc(gl.NOTEQUAL, 255, 255)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-6, -60)
      set(programs.shadow)
      draw(programs.shadow, ({ shadow }) => shadow, false)
      gl.disable(gl.POLYGON_OFFSET_FILL)
      gl.disable(gl.STENCIL_TEST)
    }

    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.frontFace(gl.CW)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    set(solid)
    draw(solid, (part) => !part.clear)
    if (!inside) {
      // Los que se transparentan: primero solo su bulto, para que detrás de uno se vea la calle y no otro edificio.
      gl.colorMask(false, false, false, false)
      set(programs.depth)
      draw(programs.depth, (part) => part.clear)
      gl.colorMask(true, true, true, true)
    }
    gl.enable(gl.BLEND)
    // El relieve va antes: los muros a los que tapa del todo ya no se pintan. Pegado aún a ellos, gana él.
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-1, -2)
    drawRelief('solid')
    gl.disable(gl.POLYGON_OFFSET_FILL)
    set(clear)
    draw(clear, (part) => part.clear)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    drawRelief('open')
    gl.depthMask(true)

    gl.bindVertexArray(null)
    gl.frontFace(gl.CCW)
    gl.disable(gl.CULL_FACE)
    gl.activeTexture(gl.TEXTURE0)
  }
}

const ACCENT_LIST = ACCENTS.flat().map((part) => part / 255)
