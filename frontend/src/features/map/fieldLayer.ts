import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl'
import { boxInView, hazeRange } from './buildingLayer'
import { areaMatrix, cameraOf, compile, type Program } from './buildingProgram'
import { ROAD_REACH_M } from './buildingShaders'
import { mapQuality, type DrawQuality } from './drawQuality'
import type { FieldReply, FieldRequest } from './fieldMessages'
import { PLANT_FIELDS, TIER, TIER_CELLS, turnOf, type Tier } from './fieldPlants'
import { FIELD_FRAGMENT, FIELD_VERTEX, PLANT_SHEET, SPROUT_MS } from './fieldShaders'
import { HORIZON_BLEND, type LandscapeLight } from './landscapeLight'
import { mercator, RouteCorridor, type Spot } from './routeCorridor'
import { laneMeasures } from './scale'
import type { Coordinate } from './types'

/**
 * La vegetación del campo. Un proceso aparte decide qué planta va en cada sitio; aquí se juntan las que se ven en
 * una sola lista, de cerca a lejos y menos cuanto más lejos, y la tarjeta gráfica las dibuja todas de una vez.
 */

const TILE_ZOOM = 14
const TILES = 2 ** TILE_ZOOM
/** Van creciendo al acercar el mapa entre estos dos zooms. */
const GROW_ZOOM = [14.6, 15.1] as const
/** Distancias de cada reparto, en el orden de `TIER`: hasta dónde están todas y dónde ya no queda ninguna. */
const REACH = {
  inside: { full: [260, 1_500, 110, 34], end: [1_600, 4_400, 650, 135] },
  // Por fuera la cámara está más lejos, pero se abarca menos campo.
  outside: { full: [430, 2_200, 330, 1], end: [1_500, 5_000, 1_250, 1] },
} as const
const MOST_PLANTS = 18_000
const LOOK_EVERY_MS = 200
const GATHER_EVERY_MS = 90
const RETRY_MS = 12_000
/** Lo que tarda en irse lo que sobra al bajar la calidad: despacio, que no se note. */
const THIN_MS = 2_500
const MAX_REQUESTS = 3
const CELLS_PER_REQUEST = 12
/** Repartos que se dibujan con cada calidad. */
const SHOWN: Record<DrawQuality, readonly Tier[]> = { 3: [TIER.arboles, TIER.masa, TIER.matas, TIER.hierba], 2: [TIER.arboles, TIER.masa, TIER.matas], 1: [TIER.arboles, TIER.masa], 0: [] }
/** Lo que se adelanta al pedir: lo que más se echa en falta es lo que más bulto hace. */
const HURRY = [1, .5, 2, 4]
/** Casillas guardadas de cada reparto, por si se vuelve. */
const SPARE_CELLS = [160, 80, 160, 140]
/** Con números de esta precisión, más lejos del punto de referencia las plantas temblarían. */
const ANCHOR_REACH_M = 40_000

export interface FieldSource {
  tileUrl(x: number, y: number): string | null
  /** Relieve de zoom 15. */
  reliefUrl(x: number, y: number): string | null
  hidden(): boolean
}

interface Cell {
  tier: Tier
  tile: { x: number; y: number }
  /** Número de casilla dentro de su tesela y esquinas en metros desde el punto de referencia. */
  index: number
  box: readonly [minX: number, minY: number, maxX: number, maxY: number]
  state: 'pending' | 'ready' | 'failed'
  retryAt: number
  usedAt: number
  data: Float32Array | null
  /** Cuándo llegaron sus plantas, para que broten en vez de salir de golpe. */
  born: number
  low: number
  high: number
}

interface View { x: number; y: number; z: number; bearing: number; pitch: number; zoom: number; inside: boolean; level: DrawQuality }

/** Parte de las plantas que queda a una distancia. La misma cuenta que hace la tarjeta gráfica con cada una. */
export function keptAt(away: number, full: number, end: number): number {
  const fade = Math.min(1, Math.max(0, (end - away) / (end * .3)))
  return Math.min(1, (full / Math.max(away, 1)) ** 2) * fade * fade * (3 - 2 * fade)
}

/** Acerca lo que se dibuja de cada reparto a lo que toca, como mucho un paso cada uno, y sin pasarse. */
export function towards(share: readonly number[], wanted: readonly number[], step: number): number[] {
  return share.map((from, tier) => Math.abs(wanted[tier] - from) <= step ? wanted[tier] : from + Math.sign(wanted[tier] - from) * step)
}

/** Cuántas plantas de una casilla ordenada por turnos hacen falta para llegar a un turno. */
export function countUpTo(data: Float32Array, turn: number): number {
  let from = 0
  let to = data.length / PLANT_FIELDS
  while (from < to) {
    const middle = (from + to) >> 1
    if (turnOf(data[middle * PLANT_FIELDS + 4]) < turn) from = middle + 1
    else to = middle
  }
  return from
}

export class FieldLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  readonly id: string
  private readonly source: FieldSource
  private readonly corridor = new RouteCorridor()
  private map: MapLibreMap | null = null
  private worker: Worker | null = null
  private program: Program | null = null
  private vertices: WebGLVertexArrayObject | null = null
  private buffer: WebGLBuffer | null = null
  private route: WebGLTexture | null = null
  private pictures: { image: HTMLImageElement; texture: WebGLTexture | null }[] = []
  private light: LandscapeLight | null = null
  private inside = false
  private readonly cells = new Map<string, Cell>()
  private readonly asked = new Map<number, Cell[]>()
  private nextId = 0
  private anchor: (Spot & { metre: number }) | null = null
  private readonly gathered = new Float32Array(MOST_PLANTS * PLANT_FIELDS)
  private readonly births = new Float32Array(MOST_PLANTS)
  /** Las horas se cuentan desde aquí: con números más pequeños, la tarjeta gráfica no los redondea. */
  private readonly start = performance.now()
  private count = 0
  /** Parte que se dibuja de cada reparto, que va hacia la de la calidad poco a poco, y lo que hay que aclarar para que quepan. */
  private share: number[] | null = null
  private dense = 1
  private growingUntil = 0
  private drawnAt = 0
  /** Las primeras de la lista: hasta dónde llegan las sombras y los bordes finos. */
  private near = 0
  private from: View | null = null
  private changed = true
  private lookedAt = Number.NEGATIVE_INFINITY
  private gatheredAt = Number.NEGATIVE_INFINITY

  constructor(id: string, source: FieldSource) {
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

  /** Desde dentro del coche nada se transparenta, y la hierba sale alrededor. */
  setInside(inside: boolean): void {
    this.inside = inside
    this.map?.triggerRepaint()
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    try {
      this.program = compile(gl, FIELD_VERTEX, FIELD_FRAGMENT)
    } catch (error) {
      // Sin plantas se conduce igual: que no se lleve por delante el resto del mapa.
      console.warn('[Vegetación]', error)
      return
    }
    this.buffer = gl.createBuffer()
    this.vertices = gl.createVertexArray()
    gl.bindVertexArray(this.vertices)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.gathered.byteLength + this.births.byteLength, gl.DYNAMIC_DRAW)
    for (const [location, size, stride, offset] of [[0, 4, PLANT_FIELDS * 4, 0], [1, 1, PLANT_FIELDS * 4, 16], [2, 1, 4, this.gathered.byteLength]] as const) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
      gl.vertexAttribDivisor(location, 1)
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.changed = true
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.program) gl.deleteProgram(this.program.program)
    gl.deleteVertexArray(this.vertices)
    gl.deleteBuffer(this.buffer)
    gl.deleteTexture(this.route)
    this.pictures.forEach(({ texture }) => gl.deleteTexture(texture))
    this.worker?.terminate()
    this.worker = null
    this.cells.clear()
    this.asked.clear()
    this.forget()
  }

  /** La tarjeta gráfica se ha reiniciado: lo que tenía guardado ya no existe. Lo repartido sí sigue aquí. */
  forget(): void {
    this.map = this.program = this.vertices = this.buffer = this.route = null
    this.pictures.forEach((picture) => { picture.texture = null })
    this.changed = true
  }

  private startWorker(): Worker {
    const worker = new Worker(new URL('./fieldWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<FieldReply>) => this.receive(data)
    worker.onerror = (event) => {
      event.preventDefault()
      console.warn('[Vegetación] El proceso ha fallado:', event.message)
      for (const id of [...this.asked.keys()]) this.receive({ type: 'failed', id, reason: '' })
    }
    return worker
  }

  private receive(reply: FieldReply): void {
    const cells = this.asked.get(reply.id)
    this.asked.delete(reply.id)
    if (!cells) return
    if (reply.type === 'failed' && reply.reason) console.warn('[Vegetación]', reply.reason)
    const now = performance.now()
    this.growingUntil = now + SPROUT_MS
    cells.forEach((cell, index) => {
      if (reply.type !== 'plants') {
        cell.state = 'failed'
        cell.retryAt = now + RETRY_MS
        return
      }
      cell.state = 'ready'
      cell.born = now - this.start
      cell.data = reply.data.slice(reply.starts[index] * PLANT_FIELDS, reply.starts[index + 1] * PLANT_FIELDS)
      cell.low = Number.POSITIVE_INFINITY
      cell.high = Number.NEGATIVE_INFINITY
      for (let at = 2; at < cell.data.length; at += PLANT_FIELDS) {
        cell.low = Math.min(cell.low, cell.data[at])
        cell.high = Math.max(cell.high, cell.data[at])
      }
    })
    this.changed = true
    this.map?.triggerRepaint()
  }

  /** Apunta las casillas que hacen falta desde aquí y pide las que faltan, las más cercanas primero. */
  private keepCells(view: View, matrix: ArrayLike<number>, now: number): void {
    if (now - this.lookedAt < LOOK_EVERY_MS) return
    this.lookedAt = now
    const anchor = this.anchor!
    const { end } = view.inside ? REACH.inside : REACH.outside
    const missing: { cell: Cell; away: number }[] = []
    for (const tier of SHOWN[view.level]) {
      const reach = end[tier]
      const cellM = 1 / TILES / TIER_CELLS[tier] / anchor.metre
      const originX = -anchor.x / anchor.metre
      const originY = -anchor.y / anchor.metre
      for (let row = Math.floor((view.y - reach - originY) / cellM); row <= (view.y + reach - originY) / cellM; row += 1) {
        for (let column = Math.floor((view.x - reach - originX) / cellM); column <= (view.x + reach - originX) / cellM; column += 1) {
          const box = [originX + column * cellM, originY + row * cellM, originX + (column + 1) * cellM, originY + (row + 1) * cellM] as const
          const away = distanceTo(box, view)
          if (away > reach) continue
          const key = `${tier}/${column}/${row}`
          const known = this.cells.get(key)
          const [low, high] = known?.data?.length ? [known.low, known.high] : [view.z - 500, view.z + 500]
          if (!seen(matrix, box, low, high, away)) continue
          const cell = known ?? this.newCell(key, tier, column, row, box)
          cell.usedAt = now
          if (cell.state === 'failed' && now >= cell.retryAt) missing.push({ cell, away: away * HURRY[tier] })
        }
      }
    }
    missing.sort((a, b) => a.away - b.away)
    for (const { cell } of missing) {
      if (this.asked.size >= MAX_REQUESTS) break
      if (cell.state === 'failed') this.request(cell, missing.map((other) => other.cell))
    }
    this.dropSpare(now)
  }

  private newCell(key: string, tier: Tier, column: number, row: number, box: Cell['box']): Cell {
    const side = TIER_CELLS[tier]
    const tile = { x: Math.floor(column / side), y: Math.floor(row / side) }
    const cell: Cell = { tier, tile, index: (row - tile.y * side) * side + column - tile.x * side, box, state: 'failed', retryAt: 0, usedAt: 0, data: null, born: 0, low: 0, high: 0 }
    this.cells.set(key, cell)
    return cell
  }

  /** Pide una casilla y, de paso, las demás de su tesela que también faltan. */
  private request(first: Cell, missing: readonly Cell[]): void {
    const { tile: { x, y }, tier } = first
    const url = this.source.tileUrl(x, y)
    const relief = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => this.source.reliefUrl(x * 2 + dx, y * 2 + dy))
    if (!url || relief.some((part) => part === null)) { first.retryAt = performance.now() + 1_000; return }
    const cells = missing.filter((cell) => cell.state === 'failed' && cell.tier === tier && cell.tile.x === x && cell.tile.y === y).slice(0, CELLS_PER_REQUEST)
    cells.forEach((cell) => { cell.state = 'pending' })
    const id = this.nextId += 1
    this.asked.set(id, cells)
    this.worker ??= this.startWorker()
    this.worker.postMessage({ type: 'plants', id, tier, x, y, url, relief: relief as string[], cells: cells.map(({ index }) => index), anchor: this.anchor! } satisfies FieldRequest)
  }

  private dropSpare(now: number): void {
    const spare = [0, 0, 0, 0]
    for (const [key, cell] of [...this.cells].sort(([, a], [, b]) => b.usedAt - a.usedAt)) {
      if (cell.usedAt === now || cell.state === 'pending') continue
      spare[cell.tier] += 1
      if (spare[cell.tier] > SPARE_CELLS[cell.tier]) this.cells.delete(key)
    }
  }

  /** ¿Ha cambiado la vista lo bastante como para volver a elegir? */
  private moved(view: View): boolean {
    const { from } = this
    if (!from || from.inside !== view.inside || from.level !== view.level) return true
    const step = view.inside ? 2.5 : 10
    return Math.hypot(view.x - from.x, view.y - from.y, view.z - from.z) > step || Math.abs((view.bearing - from.bearing + 540) % 360 - 180) > 3
      || Math.abs(view.pitch - from.pitch) > 2 || Math.abs(view.zoom - from.zoom) > .15
  }

  /** Acerca lo que se dibuja de cada reparto a lo que pide la calidad. Devuelve si aún falta para llegar. */
  private ease(level: DrawQuality, now: number): boolean {
    const wanted = [0, 1, 2, 3].map((tier) => SHOWN[level].includes(tier as Tier) ? DENSITY[level] : 0)
    const step = (now - this.drawnAt) / THIN_MS
    this.drawnAt = now
    this.share = this.share ? towards(this.share, wanted, step) : wanted
    return this.share.some((share, tier) => share !== wanted[tier])
  }

  /** Junta las plantas que tocan en una lista, de cerca a lejos: así lo de delante evita pintar lo de detrás. */
  private gather(gl: WebGL2RenderingContext, view: View, matrix: ArrayLike<number>): void {
    const { full, end } = view.inside ? REACH.inside : REACH.outside
    const share = this.share!
    const visible: { data: Float32Array; born: number; away: number; kept: number }[] = []
    for (const cell of this.cells.values()) {
      const { tier, data, born, box } = cell
      if (!data?.length || share[tier] <= 0) continue
      const away = distanceTo(box, view, cell.high)
      if (away > end[tier] || !seen(matrix, box, cell.low, cell.high + 18, away)) continue
      visible.push({ data, born, away, kept: keptAt(away, full[tier], end[tier]) * 1.25 * share[tier] })
    }
    // Si no caben, se aclara todo por igual: cortar la lista dejaría pelado el monte del fondo.
    let fits = 1
    for (let tries = 0; tries < 4; tries += 1) {
      const wanted = visible.reduce((sum, { data, kept }) => sum + countUpTo(data, kept * fits), 0)
      if (wanted <= MOST_PLANTS) break
      fits *= MOST_PLANTS / wanted * .97
    }
    // Al volver a haber sitio se espesa poco a poco.
    this.dense = Math.min(fits, this.dense + .05)
    visible.sort((a, b) => a.away - b.away)
    let at = 0
    this.near = -1
    for (const { data, born, away, kept } of visible) {
      if (this.near < 0 && away > NEAR_M[view.inside ? 0 : 1]) this.near = at / PLANT_FIELDS
      const most = Math.min(countUpTo(data, kept * this.dense), MOST_PLANTS - at / PLANT_FIELDS)
      this.gathered.set(data.subarray(0, most * PLANT_FIELDS), at)
      this.births.fill(born, at / PLANT_FIELDS, at / PLANT_FIELDS + most)
      at += most * PLANT_FIELDS
      if (at >= this.gathered.length) break
    }
    this.count = at / PLANT_FIELDS
    if (this.near < 0) this.near = this.count
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    // Memoria nueva cada vez: así no hay que esperar a que termine de usarse la anterior.
    gl.bufferData(gl.ARRAY_BUFFER, this.gathered.byteLength + this.births.byteLength, gl.DYNAMIC_DRAW)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.gathered, 0, at)
    gl.bufferSubData(gl.ARRAY_BUFFER, this.gathered.byteLength, this.births, 0, this.count)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    this.from = view
    this.changed = this.dense < fits
  }

  /** Los dibujos, de uno en uno: subirlos juntos daría un tirón. */
  private prepare(gl: WebGL2RenderingContext, map: MapLibreMap): boolean {
    if (!this.pictures.length) {
      this.pictures = [PLANT_SHEET.plants, PLANT_SHEET.facing].map((file) => {
        const image = new Image()
        image.decoding = 'async'
        image.onload = () => map.triggerRepaint()
        image.src = `${import.meta.env.BASE_URL}${file}`
        return { image, texture: null }
      })
    }
    if (!this.route) {
      this.route = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, this.route)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1))
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    }
    const next = this.pictures.find(({ texture, image }) => !texture && image.complete && image.naturalWidth > 0)
    if (next) {
      next.texture = upload(gl, next.image, next === this.pictures[0])
      map.triggerRepaint()
    }
    return this.pictures.every(({ texture }) => texture)
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData, farZ, nearZ, fov }: CustomRenderMethodInput): void {
    const { map, program, light } = this
    if (!map || !program || !light || this.source.hidden()) return
    const zoom = map.getZoom()
    const grown = Math.min(1, (zoom - GROW_ZOOM[0]) / (GROW_ZOOM[1] - GROW_ZOOM[0]))
    const level = mapQuality(map).level()
    if (grown <= 0 || (defaultProjectionData.projectionTransition ?? 0) > .01 || !this.prepare(gl, map)) return
    const now = performance.now()
    if (this.ease(level, now)) this.changed = true
    if (this.share!.every((share) => share <= 0)) return

    const { lng, lat } = map.getCenter()
    const centre = mercator([lng, lat])
    const metre = MercatorCoordinate.fromLngLat([lng, lat]).meterInMercatorCoordinateUnits()
    if (!this.anchor || Math.hypot(centre.x - this.anchor.x, centre.y - this.anchor.y) > ANCHOR_REACH_M * this.anchor.metre) {
      this.anchor = { ...centre, metre }
      this.cells.clear()
      this.asked.clear()
      this.from = null
    }
    const matrix = areaMatrix(defaultProjectionData.mainMatrix as ArrayLike<number>, this.anchor, this.anchor.metre, metre)
    const [x, y, z] = cameraOf(matrix)
    const view: View = { x, y, z, bearing: map.getBearing(), pitch: map.getPitch(), zoom, inside: this.inside, level }
    this.keepCells(view, matrix, now)
    if (this.changed || this.moved(view)) {
      if (now - this.gatheredAt >= GATHER_EVERY_MS) {
        this.gatheredAt = now
        this.gather(gl, view, matrix)
      } else map.triggerRepaint()
    }
    if (now < this.growingUntil) map.triggerRepaint()
    if (this.count) this.draw(gl, program, light, view, matrix, { map, zoom, lat, metre, centre, farZ, nearZ, fov, grown })
  }

  private draw(gl: WebGL2RenderingContext, { program, at }: Program, light: LandscapeLight, view: View, matrix: Float32Array, scene: { map: MapLibreMap; zoom: number; lat: number; metre: number; centre: Spot; farZ: number; nearZ: number; fov: number; grown: number }): void {
    const { map, zoom, lat, metre, centre, farZ, nearZ, fov, grown } = scene
    const { distancePx, seaPx, hazy } = hazeRange(map, { nearZ, fov })
    const pixelsPerMetre = 512 * 2 ** zoom * metre
    const { full, end } = view.inside ? REACH.inside : REACH.outside
    const roadM = laneMeasures(lat).widthPx(zoom) * .58 / pixelsPerMetre
    const textures = [this.pictures[0].texture, this.pictures[1].texture, this.route]
    textures.forEach((texture, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture) })
    const drawn = this.corridor.paint(centre, zoom, metre, roadM, view.inside ? ROAD_REACH_M : 0)
    if (drawn) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, drawn)
    }
    gl.useProgram(program)
    gl.uniform1i(at.u_plants, 0)
    gl.uniform1i(at.u_facing, 1)
    gl.uniform1i(at.u_route, 2)
    gl.uniformMatrix4fv(at.u_matrix, false, matrix)
    gl.uniform3f(at.u_eye, view.x, view.y, view.z)
    gl.uniform4fv(at.u_full, full)
    gl.uniform4fv(at.u_end, end)
    gl.uniform4fv(at.u_share, this.share!.map((share) => share * this.dense))
    // Las que se van del todo, además, encogen: si solo se aclararan, las últimas desaparecerían a la vez.
    gl.uniform4fv(at.u_grown, this.share!.map((share) => grown * Math.min(1, share / DENSITY[1])))
    gl.uniform2f(at.u_now, performance.now() - this.start, map.getTerrain()?.exaggeration ?? 0)
    gl.uniform1f(at.u_near, NEAR_M[view.inside ? 0 : 1])
    gl.uniform3f(at.u_far, seaPx, farZ, hazy)
    gl.uniform3fv(at.u_sun, light.sun)
    gl.uniform3fv(at.u_sunColour, light.sunColour)
    gl.uniform3fv(at.u_skyLight, light.skyLight)
    gl.uniform3fv(at.u_groundLight, light.groundLight)
    gl.uniform4f(at.u_haze, ...light.haze, hazy > 0 ? light.hazeStart : 9)
    gl.uniform4f(at.u_horizon, ...light.horizon, HORIZON_BLEND)
    const flat = Math.min(1.5, 1 / Math.tan(light.heightDeg * Math.PI / 180))
    const long = Math.hypot(light.sun[0], light.sun[1]) || 1
    gl.uniform2f(at.u_cast, -light.sun[0] / long * flat, -light.sun[1] / long * flat)
    gl.uniform1f(at.u_shadow, light.shadow)
    gl.uniform1f(at.u_sharp, distancePx)
    gl.uniform1f(at.u_road, view.inside ? roadM : 0)
    gl.uniform1f(at.u_close, distancePx / pixelsPerMetre * .3)
    const { origin, size } = this.corridor
    const anchor = this.anchor!
    gl.uniform3f(at.u_routeAt, (anchor.x + view.x * anchor.metre - origin.x) / size, (anchor.y + view.y * anchor.metre - origin.y) / size, anchor.metre / size)

    gl.bindVertexArray(this.vertices)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.enable(gl.BLEND)
    const pass = (part: number, count: number) => { gl.uniform1i(at.u_part, part); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count) }
    if (light.shadow > 0 && view.level > 1) {
      // Cada punto del suelo se oscurece una sola vez, también si ya lo hacía la sombra de una casa.
      gl.depthMask(false)
      gl.enable(gl.STENCIL_TEST)
      gl.stencilMask(255)
      gl.stencilFunc(gl.NOTEQUAL, 255, 255)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-6, -60)
      pass(0, this.near)
      gl.disable(gl.POLYGON_OFFSET_FILL)
      gl.disable(gl.STENCIL_TEST)
    }
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    pass(1, this.count)
    gl.enable(gl.BLEND)
    gl.depthMask(false)
    pass(2, this.near)
    gl.depthMask(true)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)
  }
}

/** Parte de las plantas con cada calidad. */
const DENSITY: Record<DrawQuality, number> = { 3: 1, 2: .5, 1: .3, 0: 0 }
/** Hasta dónde se dibujan bordes finos y sombras, por dentro y por fuera del coche. */
const NEAR_M = [170, 480]

const distanceTo = ([minX, minY, maxX, maxY]: Cell['box'], { x, y, z }: View, top = z) => Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minY - y, 0, y - maxY), Math.max(0, z - top))

/** Con holgura: entre una elección y la siguiente la cámara puede girar y avanzar un poco. */
function seen(matrix: ArrayLike<number>, [minX, minY, maxX, maxY]: Cell['box'], low: number, high: number, away: number): boolean {
  const spare = 9 + away * .07
  return boxInView(matrix, minX - spare, minY - spare, maxX + spare, maxY + spare, low - 2, high)
}

function upload(gl: WebGL2RenderingContext, image: HTMLImageElement, colours: boolean): WebGLTexture {
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, colours)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  gl.generateMipmap(gl.TEXTURE_2D)
  // Hasta donde las casillas pequeñas aún no se mezclan con las de al lado.
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAX_LEVEL, colours ? 5 : 4]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
  return texture
}
